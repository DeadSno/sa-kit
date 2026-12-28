import type { QualityMetrics, Report } from '../types/index.js';

/** F-37.2: запись JSONL-истории `lint --history` (score/metrics по прогонам). */
export interface HistoryEntry {
  ts?: string;
  score: number;
  errors?: number;
  warnings?: number;
  metrics?: QualityMetrics | null;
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
  opts: { title?: string; report?: Report; baselineDiff?: BaselineDiffSummary } = {},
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

  return `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;color:#111}table{border-collapse:collapse;margin:1rem 0}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}.big{font-size:2.5rem;font-weight:700}</style></head>
<body>
<h1>${escapeHtml(title)}</h1>
<p>Прогонов: ${entries.length}${delta !== undefined ? `, тренд score: ${delta >= 0 ? '+' : ''}${delta}` : ''}</p>
${last ? `<p class="big">${last.score}</p>` : '<p>Нет данных истории</p>'}
${sparkline}
<h2>История прогонов</h2>
<table><thead><tr><th>Время</th><th>Score</th><th>Ошибки</th><th>Предупреждения</th><th>Тестируемость</th><th>Трассируемость</th><th>Неоднозначность, %</th><th>Дубли, %</th></tr></thead>
<tbody>${rows}</tbody></table>
${baselineBlock}
${worstFiles}
</body>
</html>
`;
}
