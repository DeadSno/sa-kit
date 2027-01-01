import type { ParsedDocument, QualityMetrics, Report } from '../types/index.js';

/** F-37.2: запись JSONL-истории `lint --history` (score/metrics по прогонам). */
export interface HistoryEntry {
  ts?: string;
  score: number;
  errors?: number;
  warnings?: number;
  metrics?: QualityMetrics | null;
  /** F-37.2: метки прогона для трендов (`lint --history-version/--history-team`). */
  version?: string;
  team?: string;
  /** F-37.1: exit-код прогона lint (для gate pass rate). */
  exitCode?: number;
  /** F-37.1: метки этапа/роли/домена прогона (`lint --gate/--role/--domain`). */
  gate?: string;
  role?: string;
  domain?: string;
  /** F-37.1 (остаток): запись помечена как утверждение (`lint --history-approved`); ts — время утверждения. */
  approved?: boolean;
}

export interface HistoryTrendSummary {
  runs: number;
  firstScore?: number;
  lastScore?: number;
  delta?: number;
  bestScore?: number;
  worstScore?: number;
  /** Наибольшее снижение score между соседними прогонами (0, если снижений не было). */
  maxDrop?: number;
  /** Доля переходов между прогонами со снижением score, %. */
  dropRate?: number;
  /** Прогонов с известным exitCode и доля успешных (exitCode===0), %. */
  gateRuns?: number;
  gatePassRate?: number;
  lastTs?: string;
  /** Полных дней с последнего прогона до `now`. */
  ageDays?: number;
  /** Последний прогон старше 30 дней. */
  stale?: boolean;
  /** F-37.1 (остаток): записей с `approved: true`. */
  approvals?: number;
  /** Длительности завершённых циклов утверждения в часах (от первого прогона цикла до утверждения), по порядку. */
  timeToApproveHours?: number[];
  medianTimeToApproveHours?: number;
  lastTimeToApproveHours?: number;
}

/**
 * F-37.1: трендовые метрики истории — крайние/лучшее score, максимальная просадка
 * и доля снижений между соседними прогонами, gate pass rate по exitCode записей,
 * возраст последнего прогона (stale > 30 дней). Time-to-approve (остаток): циклы между
 * утверждениями (`approved: true`) — от первого прогона цикла до записи утверждения;
 * цикл без прогонов перед утверждением или без валидных ts не измеряется.
 */
export function summarizeHistoryTrend(
  entries: HistoryEntry[],
  now: Date = new Date(),
): HistoryTrendSummary {
  const runs = entries.length;
  if (runs === 0) return { runs: 0 };
  const scores = entries.map((e) => e.score);
  const first = entries[0];
  const last = entries[runs - 1];
  let maxDrop = 0;
  let drops = 0;
  for (let i = 1; i < runs; i++) {
    const d = (entries[i - 1]?.score ?? 0) - (entries[i]?.score ?? 0);
    if (d > 0) drops++;
    if (d > maxDrop) maxDrop = d;
  }
  const gateEntries = entries.filter((e) => e.exitCode !== undefined);
  const gatePass = gateEntries.filter((e) => e.exitCode === 0).length;
  // F-37.1 (остаток): циклы утверждения — старт цикла: ts первого прогона после прошлого утверждения.
  const approvals = entries.filter((e) => e.approved === true).length;
  const durations: number[] = [];
  let cycleStartIdx = 0;
  const tsOf = (i: number): number => {
    const ts = entries[i]?.ts;
    return ts ? Date.parse(ts) : Number.NaN;
  };
  let cycleStartTs = tsOf(0);
  entries.forEach((e, idx) => {
    if (e.approved !== true) return;
    const approvalTs = e.ts ? Date.parse(e.ts) : Number.NaN;
    if (
      idx > cycleStartIdx &&
      Number.isFinite(cycleStartTs) &&
      Number.isFinite(approvalTs) &&
      approvalTs >= cycleStartTs
    ) {
      durations.push(Math.round(((approvalTs - cycleStartTs) / 3_600_000) * 10) / 10);
    }
    cycleStartIdx = idx + 1;
    cycleStartTs = tsOf(idx + 1);
  });
  const medianOf = (xs: number[]): number => {
    const sorted = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const value =
      sorted.length % 2 === 1
        ? (sorted[mid] ?? 0)
        : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
    return Math.round(value * 10) / 10;
  };
  const lastTime = last?.ts ? Date.parse(last.ts) : Number.NaN;
  const ageDays = Number.isFinite(lastTime)
    ? Math.max(0, Math.floor((now.getTime() - lastTime) / 86_400_000))
    : undefined;
  return {
    runs,
    firstScore: first?.score,
    lastScore: last?.score,
    ...(runs > 1 ? { delta: (last?.score ?? 0) - (first?.score ?? 0) } : {}),
    bestScore: Math.max(...scores),
    worstScore: Math.min(...scores),
    ...(runs > 1
      ? {
          maxDrop,
          dropRate: Math.round((drops / (runs - 1)) * 100),
        }
      : {}),
    ...(gateEntries.length > 0
      ? {
          gateRuns: gateEntries.length,
          gatePassRate: Math.round((gatePass / gateEntries.length) * 100),
        }
      : {}),
    ...(last?.ts ? { lastTs: last.ts } : {}),
    ...(ageDays !== undefined ? { ageDays, stale: ageDays > 30 } : {}),
    ...(approvals > 0 ? { approvals } : {}),
    ...(durations.length > 0
      ? {
          timeToApproveHours: durations,
          medianTimeToApproveHours: medianOf(durations),
          lastTimeToApproveHours: durations[durations.length - 1],
        }
      : {}),
  };
}

export interface HistoryGroupSummary {
  key: string;
  runs: number;
  lastScore: number;
  delta?: number;
  errors?: number;
  warnings?: number;
}

/** F-37.2: тренды по версиям/командам — группировка истории по метке. */
export function summarizeHistoryBy(
  entries: HistoryEntry[],
  field: 'version' | 'team',
): HistoryGroupSummary[] {
  const groups = new Map<string, HistoryEntry[]>();
  for (const e of entries) {
    const key = typeof e[field] === 'string' ? e[field].trim() : '';
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, list]) => {
      const first = list[0];
      const last = list[list.length - 1];
      return {
        key,
        runs: list.length,
        lastScore: last?.score ?? 0,
        ...(first && last && list.length > 1 ? { delta: last.score - first.score } : {}),
        ...(last?.errors !== undefined ? { errors: last.errors } : {}),
        ...(last?.warnings !== undefined ? { warnings: last.warnings } : {}),
      };
    });
}

/** F-32.3/F-37.2: владельцы и сроки записей реестров (frontmatter `registry`). */
export interface RegistryOwnerRow {
  id: string;
  path: string;
  registry: string;
  owner: string;
  due?: string;
  status?: string;
  overdue: boolean;
}

const TERMINAL_REGISTRY_STATUS_RE =
  /(resolved|closed|accepted|rejected|done|отклон|закрыт|решён|решен|принят[аоы]?)/;

export function buildRegistryOwners(docs: ParsedDocument[]): RegistryOwnerRow[] {
  const today = new Date();
  const todayText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const rows: RegistryOwnerRow[] = [];
  for (const doc of docs) {
    const fm = doc.frontmatter;
    const registry = typeof fm?.registry === 'string' ? fm.registry.trim().toLowerCase() : '';
    if (!registry) continue;
    const owner = typeof fm?.owner === 'string' ? fm.owner.trim() : '';
    const due = typeof fm?.due === 'string' ? fm.due.trim() : '';
    const status = typeof fm?.status === 'string' ? fm.status.trim() : '';
    const overdue =
      Boolean(due) &&
      /^\d{4}-\d{2}-\d{2}$/.test(due) &&
      !TERMINAL_REGISTRY_STATUS_RE.test(status.toLowerCase()) &&
      due < todayText;
    rows.push({
      id: fm?.id ? String(fm.id) : doc.path,
      path: doc.path,
      registry,
      owner,
      ...(due ? { due } : {}),
      ...(status ? { status } : {}),
      overdue,
    });
  }
  return rows;
}

export interface BlockerItem {
  path: string;
  id?: string;
  ruleId: string;
  line: number;
  message: string;
}

/** F-32.3: сводка блокеров (диагностики severity=error) текущего отчёта. */
export function collectReportBlockers(report: Report): { total: number; items: BlockerItem[] } {
  const items: BlockerItem[] = [];
  let total = 0;
  for (const f of report.files) {
    for (const d of f.diagnostics) {
      if (d.severity !== 'error') continue;
      total++;
      if (items.length < 100) {
        items.push({
          path: f.path,
          ...(f.id ? { id: f.id } : {}),
          ruleId: d.ruleId,
          line: d.range.start.line,
          message: d.message,
        });
      }
    }
  }
  return { total, items };
}

/** Разбор JSONL с толерантностью к битым строкам (число пропущенных возвращается). */
export function parseHistory(text: string): { entries: HistoryEntry[]; skipped: number } {
  const entries: HistoryEntry[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as HistoryEntry;
      if (typeof parsed.score !== 'number' || !Number.isFinite(parsed.score)) {
        skipped++;
        continue;
      }
      entries.push(parsed);
    } catch {
      skipped++;
    }
  }
  return { entries, skipped };
}

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function fmtMetric(v: number | null | undefined): string {
  return v === null || v === undefined ? 'n/a' : String(v);
}

export interface BaselineDiffSummary {
  newDiagnostics: { path: string; ruleId: string; severity?: string; message: string }[];
  resolved: { path: string; ruleId: string; message: string }[];
  suppressed: number;
}

/** Самодостаточный HTML-дашборд: тренд score (SVG), таблица прогонов, худшие файлы текущего отчёта. */
export function renderDashboardHtml(
  entries: HistoryEntry[],
  opts: {
    title?: string;
    report?: Report;
    baselineDiff?: BaselineDiffSummary;
    registry?: RegistryOwnerRow[];
    /** F-73.2: секция Risk Radar (топ требований по индексу риска). */
    risk?: import('../risk/index.js').RiskReport;
  } = {},
): string {
  const title = opts.title ?? 'SA-Kit — качество требований';
  const last = entries[entries.length - 1];
  const first = entries[0];
  const delta =
    last !== undefined && first !== undefined && entries.length > 1
      ? last.score - first.score
      : undefined;

  const width = 640;
  const height = 160;
  const pad = 8;
  let sparkline = '';
  if (entries.length > 0) {
    const scores = entries.map((e) => e.score);
    let min = Math.min(...scores, 0);
    let max = Math.max(...scores, 100);
    if (min === max) {
      min -= 1;
      max += 1;
    }
    const stepX = entries.length > 1 ? (width - pad * 2) / (entries.length - 1) : 0;
    const points = entries
      .map((e, i) => {
        const x = pad + i * stepX;
        const y = height - pad - ((e.score - min) / (max - min)) * (height - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    sparkline = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Тренд score"><polyline fill="none" stroke="#2563eb" stroke-width="2" points="${points}"/></svg>`;
  }

  const rows = entries
    .map((e) => {
      const m = e.metrics ?? undefined;
      return `<tr><td>${escapeHtml(e.ts ?? '')}</td><td>${e.score}</td><td>${e.errors ?? ''}</td><td>${e.warnings ?? ''}</td><td>${fmtMetric(m?.testability)}</td><td>${fmtMetric(m?.traceability)}</td><td>${fmtMetric(m?.ambiguityRate)}</td><td>${fmtMetric(m?.duplicateRate)}</td></tr>`;
    })
    .join('\n');

  let baselineBlock = '';
  if (opts.baselineDiff) {
    const d = opts.baselineDiff;
    const newRows = d.newDiagnostics
      .map(
        (x) =>
          `<tr><td>${escapeHtml(x.path)}</td><td>${escapeHtml(x.ruleId)}</td><td>${escapeHtml(x.severity ?? '')}</td><td>${escapeHtml(x.message)}</td></tr>`,
      )
      .join('\n');
    baselineBlock = `<h2>Baseline ↔ текущий отчёт</h2><p>Новых: ${d.newDiagnostics.length}, устранено: ${d.resolved.length}, подавлено: ${d.suppressed}</p>${
      d.newDiagnostics.length > 0
        ? `<table><thead><tr><th>Файл</th><th>Правило</th><th>Severity</th><th>Сообщение</th></tr></thead><tbody>${newRows}</tbody></table>`
        : ''
    }`;
  }

  let worstFiles = '';
  if (opts.report) {
    const worst = [...opts.report.files].sort((a, b) => a.score - b.score).slice(0, 10);
    worstFiles = `<h2>Худшие файлы (текущий отчёт)</h2><table><thead><tr><th>Файл</th><th>Score</th><th>Диагностик</th></tr></thead><tbody>${worst
      .map(
        (f) =>
          `<tr><td>${escapeHtml(f.path)}${f.id ? ` [${escapeHtml(f.id)}]` : ''}</td><td>${f.score}</td><td>${f.diagnostics.length}</td></tr>`,
      )
      .join('\n')}</tbody></table>`;
  }

  let blockersBlock = '';
  if (opts.report) {
    const blockers = collectReportBlockers(opts.report);
    const blockerRows = blockers.items
      .slice(0, 50)
      .map(
        (b) =>
          `<tr><td>${escapeHtml(b.path)}${b.id ? ` [${escapeHtml(b.id)}]` : ''}</td><td>${escapeHtml(b.ruleId)}</td><td>${b.line}</td><td>${escapeHtml(b.message)}</td></tr>`,
      )
      .join('\n');
    const more =
      blockers.total > blockers.items.length ? ` (показаны первые ${blockers.items.length})` : '';
    blockersBlock = `<h2>Блокеры (error)</h2><p>Всего: ${blockers.total}${more}</p>${
      blockerRows
        ? `<table><thead><tr><th>Файл</th><th>Правило</th><th>Строка</th><th>Сообщение</th></tr></thead><tbody>${blockerRows}</tbody></table>`
        : '<p>Блокеров нет.</p>'
    }`;
  }

  const trendTable = (title: string, groups: HistoryGroupSummary[]): string =>
    `<h2>${escapeHtml(title)}</h2><table><thead><tr><th>Метка</th><th>Прогонов</th><th>Последний score</th><th>Тренд</th><th>Ошибки</th><th>Предупреждения</th></tr></thead><tbody>${groups
      .map(
        (g) =>
          `<tr><td>${escapeHtml(g.key)}</td><td>${g.runs}</td><td>${g.lastScore}</td><td>${g.delta !== undefined ? `${g.delta >= 0 ? '+' : ''}${g.delta}` : '—'}</td><td>${g.errors ?? ''}</td><td>${g.warnings ?? ''}</td></tr>`,
      )
      .join('\n')}</tbody></table>`;
  const byVersion = summarizeHistoryBy(entries, 'version');
  const byTeam = summarizeHistoryBy(entries, 'team');
  const trend = summarizeHistoryTrend(entries);
  const trendParts = [
    trend.maxDrop !== undefined ? `макс. просадка: ${trend.maxDrop}` : '',
    trend.dropRate !== undefined ? `снижений: ${trend.dropRate}%` : '',
    trend.gatePassRate !== undefined
      ? `gate пройден: ${trend.gatePassRate}% (${trend.gateRuns} прогонов с exitCode)`
      : '',
    trend.ageDays !== undefined
      ? `последний прогон: ${trend.ageDays} дн. назад${trend.stale ? ' (stale >30 дн.)' : ''}`
      : '',
    trend.medianTimeToApproveHours !== undefined
      ? `медиана time-to-approve: ${trend.medianTimeToApproveHours} ч (утверждений: ${trend.approvals ?? 0})`
      : trend.approvals !== undefined
        ? `утверждений: ${trend.approvals} (time-to-approve не измерен)`
        : '',
  ].filter(Boolean);
  const trendLine = trendParts.length > 0 ? `<p>${escapeHtml(trendParts.join(', '))}</p>` : '';
  const trendsBlock = [
    byVersion.length > 0 ? trendTable('Тренды по версиям', byVersion) : '',
    byTeam.length > 0 ? trendTable('Тренды по командам', byTeam) : '',
  ]
    .filter(Boolean)
    .join('\n');

  let registryBlock = '';
  if (opts.registry && opts.registry.length > 0) {
    const registryRows = opts.registry
      .map(
        (r) =>
          `<tr><td>${escapeHtml(r.id)}</td><td>${escapeHtml(r.path)}</td><td>${escapeHtml(r.registry)}</td><td>${escapeHtml(r.owner || '—')}</td><td>${escapeHtml(r.due ?? '—')}</td><td>${escapeHtml(r.status ?? '')}</td><td>${r.overdue ? 'да' : 'нет'}</td></tr>`,
      )
      .join('\n');
    registryBlock = `<h2>Владельцы и сроки реестров</h2><table><thead><tr><th>ID</th><th>Файл</th><th>Реестр</th><th>Владелец</th><th>Срок</th><th>Статус</th><th>Просрочен</th></tr></thead><tbody>${registryRows}</tbody></table>`;
  }

  let riskBlock = '';
  if (opts.risk && opts.risk.items.length > 0) {
    const riskRows = opts.risk.top
      .map(
        (r) =>
          `<tr><td>${escapeHtml(r.id)}</td><td>${r.score}</td><td>${r.volatility}</td><td>${r.centrality}</td><td>${r.uncovered}</td><td>${r.semanticChange}</td><td>${escapeHtml(r.reasons.join('; '))}</td></tr>`,
      )
      .join('\n');
    riskBlock = `<h2>Risk Radar${opts.risk.since ? ` (с ${escapeHtml(opts.risk.since)})` : ''}</h2><table><thead><tr><th>ID</th><th>Риск</th><th>Volatility</th><th>Центральность</th><th>Без покрытия</th><th>Семантика</th><th>Факторы</th></tr></thead><tbody>${riskRows}</tbody></table>`;
  }

  return `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;color:#111}table{border-collapse:collapse;margin:1rem 0}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}.big{font-size:2.5rem;font-weight:700}</style></head>
<body>
<h1>${escapeHtml(title)}</h1>
<p>Прогонов: ${entries.length}${delta !== undefined ? `, тренд score: ${delta >= 0 ? '+' : ''}${delta}` : ''}</p>
${trendLine}
${last ? `<p class="big">${last.score}</p>` : '<p>Нет данных истории</p>'}
${sparkline}
<h2>История прогонов</h2>
<table><thead><tr><th>Время</th><th>Score</th><th>Ошибки</th><th>Предупреждения</th><th>Тестируемость</th><th>Трассируемость</th><th>Неоднозначность, %</th><th>Дубли, %</th></tr></thead>
<tbody>${rows}</tbody></table>
${trendsBlock}
${blockersBlock}
${registryBlock}
${baselineBlock}
${worstFiles}
${riskBlock}
</body>
</html>
`;
}
