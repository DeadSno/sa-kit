import type { SaKitConfig } from '../config/index.js';
import {
  baseId,
  buildWorkspaceIndex,
  collectDeclaredIds,
  type WorkspaceIndex,
} from '../ids/index.js';
import { parseNfrSpec } from '../nfr/index.js';
import { acSectionRanges, docsOfInputs } from '../parser/index.js';
import { BENEFIT_RE, ROLE_GOAL_RE, triadScopeText } from '../rules/helpers.js';
import { isMeasurableAcItem, runStructuralRules } from '../rules/index.js';
import type {
  Diagnostic,
  FileReport,
  ParsedDocument,
  QualityMetrics,
  Report,
  ReportNotice,
  Severity,
} from '../types/index.js';

export const SEVERITY_PENALTY: Record<Severity, number> = { error: 10, warn: 3, info: 1 };

export function scoreFor(diagnostics: Diagnostic[]): number {
  const penalty = diagnostics.reduce((sum, d) => sum + SEVERITY_PENALTY[d.severity], 0);
  return Math.max(0, 100 - penalty);
}

function sortDiagnostics(diags: Diagnostic[]): Diagnostic[] {
  return [...diags].sort(
    (a, b) =>
      a.range.start.line - b.range.start.line ||
      a.range.start.column - b.range.start.column ||
      a.ruleId.localeCompare(b.ruleId),
  );
}

/**
 * P2-113.2: семейство ясности для clarity/ambiguityRate — advisory-набор правил
 * (без SA-STR-006 одного): 006/018/019/028/029/031/032/033.
 */
export const CLARITY_FAMILY_RULES: ReadonlySet<string> = new Set([
  'SA-STR-006',
  'SA-STR-018',
  'SA-STR-019',
  'SA-STR-028',
  'SA-STR-029',
  'SA-STR-031',
  'SA-STR-032',
  'SA-STR-033',
]);

/**
 * P2-113.1: полнота с учётом типа документа. База — 4 поля frontmatter
 * (id/type/title/status); поверх — обязательные по семантике типа элементы:
 * user-story: триада (роль→хочу, ценность — SA-STR-005); use-case: акторы, цель,
 * основной поток, альтернативный поток/исключения (SA-STR-042); nfr: поля схемы
 * metric/measurement/conditions/window (parseNfrSpec, как nfrCompleteness).
 */
export function completenessOf(doc: ParsedDocument): number {
  const fm = doc.frontmatter;
  let filled = ['id', 'type', 'title', 'status'].filter((k) => Boolean(fm?.[k])).length;
  let total = 4;
  const type = typeof fm?.type === 'string' ? fm.type : undefined;
  const id = typeof fm?.id === 'string' ? fm.id : '';
  if (type === 'user-story') {
    total += 2;
    const text = triadScopeText(doc);
    if (ROLE_GOAL_RE.test(text)) filled++;
    if (BENEFIT_RE.test(text)) filled++;
  } else if (type === 'use-case' || /^UC-/.test(id)) {
    total += 4;
    const haystack = `${doc.headings.map((h) => h.text).join(' ')} ${doc.segments.map((s) => s.text).join(' ')}`;
    if (/(актёр|актер|актор|actor|участник|роль|role)/i.test(haystack)) filled++;
    if (/(цел[ьи]|goal|назначение|purpose|предназначение)/i.test(haystack)) filled++;
    const headingsText = doc.headings.map((h) => h.text).join(' ');
    if (
      /(основн[а-яё]*\s+(поток|сценарий|flow|scenario)|main\s+(flow|scenario))/i.test(headingsText)
    )
      filled++;
    if (
      /(альтернатив|alternative|исключен|исключительн|exception|отклон|rejected|отмен|cancel)/i.test(
        haystack,
      )
    )
      filled++;
  } else if (type === 'nfr' || /^NFR-/.test(id)) {
    total += 4;
    const spec = parseNfrSpec(doc);
    filled += spec.declared ? Math.max(0, 4 - spec.missing.length) : 0;
  }
  return (filled / total) * 100;
}

export function computeQualityMetrics(
  docs: ParsedDocument[],
  fileReports: FileReport[],
  opts: { traceRequirementIds?: Iterable<string> } = {},
): QualityMetrics {
  const byPath = new Map(fileReports.map((f) => [f.path, f] as const));
  let completenessSum = 0;
  let claritySum = 0;
  // P1-25.2: testability — доля измеримых пунктов AC среди всех пунктов,
  // по тому же предикату, что и SA-STR-021 (не «хоть один пункт в документе»).
  let acMeasurable = 0;
  let acTotal = 0;
  let consistentCount = 0;
  let ambiguousCount = 0;
  let duplicateCount = 0;
  for (const doc of docs) {
    // P2-113.1: полнота зависит от типа документа, не только от 4 полей frontmatter.
    completenessSum += completenessOf(doc);
    const report = byPath.get(doc.path);
    const diags = report?.diagnostics ?? [];
    // P2-113.2: clarity/ambiguityRate — по семейству ясности, не только SA-STR-006:
    // документ с SA-STR-028 (и без 006) больше не выглядит идеально ясным.
    const clarityDiags = diags.filter((d) => CLARITY_FAMILY_RULES.has(d.ruleId)).length;
    if (clarityDiags > 0) ambiguousCount++;
    if (diags.some((d) => d.ruleId === 'SA-STR-025')) duplicateCount++;
    claritySum += Math.max(0, 100 - clarityDiags * 2);
    if (!diags.some((d) => d.severity === 'error')) consistentCount++;
    // P2-69.2: пункты считаются по всем AC-разделам документа.
    const acLines = doc.source.split('\n');
    for (const range of acSectionRanges(doc)) {
      for (let idx = range.fromLine - 1; idx < range.toLine; idx++) {
        const line = acLines[idx] ?? '';
        if (!/^\s*([-*]|(\d+)\.)\s+/.test(line)) continue;
        acTotal++;
        if (isMeasurableAcItem(line)) acMeasurable++;
      }
    }
  }
  const n = Math.max(1, docs.length);
  const pct = (v: number): number => Math.round(v);
  // F-37.1: traceability считается из trace-контура, когда он задан (lint --with-trace,
  // MCP sa_trace_*-контур): доля объявленных ID требований, покрытых тестами.
  let traceability: number | null = null;
  if (opts.traceRequirementIds !== undefined) {
    const covered = new Set([...opts.traceRequirementIds].map((id) => baseId(id)));
    const declared = new Set<string>();
    for (const doc of docs) {
      for (const id of collectDeclaredIds(doc)) declared.add(baseId(id));
    }
    const hit = [...declared].filter((id) => covered.has(id)).length;
    traceability = declared.size === 0 ? null : pct((hit / declared.size) * 100);
  }
  // F-37.1: NFR completeness — доля NFR-документов с полной схемой
  // metric/measurement/conditions/window (null, если NFR-документов нет).
  const nfrDocs = docs.filter(
    (d) => d.frontmatter?.type === 'nfr' || /^NFR-/.test(d.frontmatter?.id ?? ''),
  );
  const nfrComplete = nfrDocs.filter((d) => {
    const spec = parseNfrSpec(d);
    return spec.declared && spec.missing.length === 0;
  }).length;
  const nfrCompleteness = nfrDocs.length === 0 ? null : pct((nfrComplete / nfrDocs.length) * 100);
  // P2-114.2: плотность штрафа рядом со scoreBreakdown — длинный документ не должен
  // штрафоваться абсолютным счётом так же, как короткий с той же долей проблем.
  const round2 = (v: number): number => Math.round(v * 100) / 100;
  const totalPenalty = fileReports.reduce(
    (sum, f) => sum + f.diagnostics.reduce((s, d) => s + SEVERITY_PENALTY[d.severity], 0),
    0,
  );
  let totalWords = 0;
  for (const doc of docs) {
    for (const segment of doc.segments) totalWords += segment.text.match(/\S+/g)?.length ?? 0;
  }
  const penaltyPerRequirement = docs.length === 0 ? 0 : round2(totalPenalty / docs.length);
  const penaltyPerThousandWords =
    totalWords === 0 ? null : round2((totalPenalty / totalWords) * 1000);
  return {
    completeness: docs.length === 0 ? 100 : pct(completenessSum / n),
    clarity: docs.length === 0 ? 100 : pct(claritySum / n),
    // P2-69.2: нет AC-пунктов — null (как traceability), а не ложные 0%.
    testability: acTotal === 0 ? null : pct((acMeasurable / acTotal) * 100),
    traceability,
    consistency: pct((consistentCount / n) * 100),
    ambiguityRate: docs.length === 0 ? 0 : pct((ambiguousCount / n) * 100),
    duplicateRate: docs.length === 0 ? 0 : pct((duplicateCount / n) * 100),
    nfrCompleteness,
    penaltyPerRequirement,
    penaltyPerThousandWords,
  };
}

/** F-27.2: декомпозиция штрафа по правилам (сырые очки до floor/усреднения score). */
export function scoreBreakdownOf(
  files: FileReport[],
): NonNullable<Report['summary']['scoreBreakdown']> {
  const byRule = new Map<
    string,
    { ruleId: string; penalty: number; errors: number; warnings: number; infos: number }
  >();
  for (const f of files) {
    for (const d of f.diagnostics) {
      const entry = byRule.get(d.ruleId) ?? {
        ruleId: d.ruleId,
        penalty: 0,
        errors: 0,
        warnings: 0,
        infos: 0,
      };
      entry.penalty += SEVERITY_PENALTY[d.severity];
      if (d.severity === 'error') entry.errors++;
      else if (d.severity === 'warn') entry.warnings++;
      else entry.infos++;
      byRule.set(d.ruleId, entry);
    }
  }
  return {
    byRule: [...byRule.values()].sort(
      (a, b) => b.penalty - a.penalty || a.ruleId.localeCompare(b.ruleId),
    ),
  };
}

function summarize(
  files: FileReport[],
  config: SaKitConfig,
  metrics?: QualityMetrics,
): Report['summary'] & { exitCode: 0 | 1 } {
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const f of files) {
    for (const d of f.diagnostics) {
      if (d.severity === 'error') errors++;
      else if (d.severity === 'warn') warnings++;
      else infos++;
    }
  }
  // F-85.1: в режиме per-requirement штраф каждого файла-коллекции нормируется
  // на число требований (ID-секций) в нём; для обычных документов count=1 и score не меняется.
  const scoringMode = config.scoring?.mode ?? 'file';
  const effectiveScores = files.map((f) => {
    if (scoringMode !== 'per-requirement') return f.score;
    const count = Math.max(1, f.requirementCount ?? 1);
    if (count <= 1) return f.score;
    const penalty = f.diagnostics.reduce((s, d) => s + SEVERITY_PENALTY[d.severity], 0);
    return Math.max(0, Math.round(100 - penalty / count));
  });
  const score =
    files.length === 0
      ? 100
      : Math.round(effectiveScores.reduce((s, v) => s + v, 0) / files.length);
  const minScore = files.length === 0 ? 100 : Math.min(...effectiveScores);
  // P2-114.1: опциональный порог худшего файла (thresholds.minFileScore): катастрофический
  // документ не тонет в среднем score — minScore гейтится отдельно от failUnder.
  const minFileScore = config.thresholds.minFileScore;
  const exitCode: 0 | 1 =
    errors > 0 ||
    score < config.thresholds.failUnder ||
    (minFileScore !== undefined && minScore < minFileScore)
      ? 1
      : 0;
  const scoreBreakdown = scoreBreakdownOf(files);
  return {
    errors,
    warnings,
    infos,
    score,
    minScore,
    scoringMode,
    ...(metrics ? { metrics } : {}),
    ...(scoreBreakdown.byRule.length > 0 ? { scoreBreakdown } : {}),
    exitCode,
  };
}

export interface InputFile {
  path: string;
  source: string;
}

export interface RunStructuralOptions {
  /** Корень воркспейса для/confinement проверок ссылок. */
  rootDir?: string;
  /** ID требований, покрытых тестами (для SA-STR-024). */
  traceRequirementIds?: Iterable<string>;
  /** Предпостроенный индекс воркспейса (частичный пересчёт инкремента, P2-20.3). */
  indexOverride?: WorkspaceIndex;
  /** F-30.5: покрытые AC-токены (`US-001.AC1`) для SA-STR-036. */
  traceCoveredAcIds?: Iterable<string>;
  /** P2-86: фиксированные часы правил (реестры due) для детерминированных прогонов. */
  now?: Date;
}

export function runStructural(
  files: InputFile[],
  config: SaKitConfig,
  opts: RunStructuralOptions = {},
): Report {
  // Один путь — один вход (P0-18): дубли по пути схлопываются, побеждает последний.
  const deduped = new Map<string, InputFile>();
  for (const f of files) deduped.set(f.path, f);
  const docs: ParsedDocument[] = docsOfInputs([...deduped.values()], config);
  const index = opts.indexOverride ?? buildWorkspaceIndex(docs);
  const traceCoveredIds = opts.traceRequirementIds
    ? new Set([...opts.traceRequirementIds].map((i) => i.split('.')[0] ?? i))
    : undefined;
  const traceCoveredAcIds = opts.traceCoveredAcIds
    ? new Set([...opts.traceCoveredAcIds].map((i) => i.toUpperCase()))
    : undefined;
  const fileReports: FileReport[] = docs.map((doc) => {
    const diagnostics = sortDiagnostics(
      runStructuralRules({
        doc,
        config,
        index,
        rootDir: opts.rootDir,
        traceCoveredIds,
        traceCoveredAcIds,
        now: opts.now,
      }),
    );
    return {
      path: doc.path,
      id: doc.frontmatter?.id ?? null,
      score: scoreFor(diagnostics),
      diagnostics,
      // F-85.1: число требований в файле (для коллекций — все ID-секции; для обычного документа — 1).
      requirementCount: Math.max(1, collectDeclaredIds(doc).length),
    };
  });
  const metrics = computeQualityMetrics(docs, fileReports, {
    traceRequirementIds: opts.traceRequirementIds,
  });
  const { exitCode, ...summary } = summarize(fileReports, config, metrics);
  // P2-133: notice об отключении SA-STR-025 по dedupMaxDocs больше не формируется
  // (проверка не отключается, P2-112; мёртвые строки перевода удалены).
  // F-31.4: доменный профиль не заменяет проверку организацией — озвучиваем в отчёте явно.
  const domainNoticeText = config.domain
    ? `Доменный профиль «${config.domain}» требует валидации организации: проверки не являются сертификацией`
    : undefined;
  const notices = buildNotices(fileReports, domainNoticeText);
  return {
    schemaVersion: 1,
    ...(domainNoticeText ? { notice: domainNoticeText } : {}),
    ...(notices.length > 0 ? { notices } : {}),
    files: fileReports,
    summary,
    exitCode,
  };
}

/** P2-69.3: структурированные notices из строкового notice и info-диагностик усечения. */
function buildNotices(files: FileReport[], ...texts: (string | undefined)[]): ReportNotice[] {
  const out: ReportNotice[] = [];
  const seen = new Set<string>();
  const push = (n: ReportNotice): void => {
    const key = `${n.code}|${n.ruleId ?? ''}|${n.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(n);
  };
  for (const text of texts) {
    if (!text) continue;
    push({ code: 'notice', message: text });
  }
  for (const f of files) {
    for (const d of f.diagnostics) {
      if (d.severity === 'info' && d.message.startsWith('Показаны первые')) {
        push({ code: 'diagnostics-truncated', ruleId: d.ruleId, message: d.message });
      }
    }
  }
  return out;
}

/** Пересобирает отчёт из файловых результатов (score, summary, exitCode). */
export function rebuildReport(
  files: FileReport[],
  config: SaKitConfig,
  metrics?: QualityMetrics,
  notice?: string,
): Report {
  const { exitCode, ...summary } = summarize(files, config, metrics);
  const domainNoticeText = config.domain
    ? `Доменный профиль «${config.domain}» требует валидации организации: проверки не являются сертификацией`
    : undefined;
  const notices = buildNotices(files, notice, domainNoticeText);
  const combinedNotice = [notice, domainNoticeText].filter(Boolean).join('; ') || undefined;
  return {
    schemaVersion: 1,
    ...(combinedNotice ? { notice: combinedNotice } : {}),
    ...(notices.length > 0 ? { notices } : {}),
    files,
    summary,
    exitCode,
  };
}

/** Добавляет диагностики (например, семантические) в отчёт и пересчитывает score/exit. */
export function mergeDiagnostics(
  report: Report,
  path: string,
  extra: Diagnostic[],
  config: SaKitConfig,
): Report {
  const files = report.files.map((f) => {
    if (f.path !== path) return f;
    const diagnostics = sortDiagnostics([...f.diagnostics, ...extra]);
    return { ...f, score: scoreFor(diagnostics), diagnostics };
  });
  const { exitCode, ...summary } = summarize(files, config, report.summary.metrics);
  return { ...report, files, summary, exitCode };
}
