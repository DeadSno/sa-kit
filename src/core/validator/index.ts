import type { SaKitConfig } from '../config/index.js';
import { buildWorkspaceIndex, type WorkspaceIndex } from '../ids/index.js';
import { parseDocument, splitCollection } from '../parser/index.js';
import { indexDocCount, isMeasurableAcItem, runStructuralRules } from '../rules/index.js';
import type {
  Diagnostic,
  FileReport,
  ParsedDocument,
  QualityMetrics,
  Report,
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

export function computeQualityMetrics(
  docs: ParsedDocument[],
  fileReports: FileReport[],
): QualityMetrics {
  const byPath = new Map(fileReports.map((f) => [f.path, f] as const));
  let completenessSum = 0;
  let claritySum = 0;
  // P1-25.2: testability — доля измеримых пунктов AC среди всех пунктов,
  // по тому же предикату, что и SA-STR-021 (не «хоть один пункт в документе»).
  let acMeasurable = 0;
  let acTotal = 0;
  let consistentCount = 0;
  for (const doc of docs) {
    const fm = doc.frontmatter;
    const filled = ['id', 'type', 'title', 'status'].filter((k) => Boolean(fm?.[k])).length;
    completenessSum += (filled / 4) * 100;
    const report = byPath.get(doc.path);
    const diags = report?.diagnostics ?? [];
    const vague = diags.filter((d) => d.ruleId === 'SA-STR-006').length;
    claritySum += Math.max(0, 100 - vague * 2);
    if (!diags.some((d) => d.severity === 'error')) consistentCount++;
    const acHeading = doc.headings.find((h) =>
      /(критер|acceptance|постуслов|postcondition)/i.test(h.text),
    );
    if (acHeading) {
      const lines = doc.source.split('\n');
      const next = doc.headings.find((h) => h.depth <= acHeading.depth && h.line > acHeading.line);
      const end = Math.min(
        next ? next.line - 1 : lines.length,
        doc.collectionEndLine ?? lines.length,
      );
      const items = lines.slice(acHeading.line, end).filter((l) => /^\s*([-*]|(\d+)\.)\s+/.test(l));
      for (const item of items) {
        acTotal++;
        if (isMeasurableAcItem(item)) acMeasurable++;
      }
    }
  }
  const n = Math.max(1, docs.length);
  const pct = (v: number): number => Math.round(v);
  return {
    completeness: docs.length === 0 ? 100 : pct(completenessSum / n),
    clarity: docs.length === 0 ? 100 : pct(claritySum / n),
    testability: acTotal === 0 ? 0 : pct((acMeasurable / acTotal) * 100),
    traceability: null,
    consistency: pct((consistentCount / n) * 100),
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
  const score =
    files.length === 0 ? 100 : Math.round(files.reduce((s, f) => s + f.score, 0) / files.length);
  const exitCode: 0 | 1 = errors > 0 || score < config.thresholds.failUnder ? 1 : 0;
  const scoreBreakdown = scoreBreakdownOf(files);
  return {
    errors,
    warnings,
    infos,
    score,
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
}

export function runStructural(
  files: InputFile[],
  config: SaKitConfig,
  opts: RunStructuralOptions = {},
): Report {
  // Один путь — один вход (P0-18): дубли по пути схлопываются, побеждает последний.
  const deduped = new Map<string, InputFile>();
  for (const f of files) deduped.set(f.path, f);
  const parsed = [...deduped.values()].map((f) => parseDocument(f.path, f.source));
  const docs: ParsedDocument[] = [];
  for (const doc of parsed) {
    if (config.collections.enabled && !doc.frontmatter?.id) {
      const parts = splitCollection(doc);
      if (parts.length > 0) {
        docs.push(...parts);
        continue;
      }
    }
    docs.push(doc);
  }
  const index = opts.indexOverride ?? buildWorkspaceIndex(docs);
  const traceCoveredIds = opts.traceRequirementIds
    ? new Set([...opts.traceRequirementIds].map((i) => i.split('.')[0] ?? i))
    : undefined;
  const fileReports: FileReport[] = docs.map((doc) => {
    const diagnostics = sortDiagnostics(
      runStructuralRules({ doc, config, index, rootDir: opts.rootDir, traceCoveredIds }),
    );
    return {
      path: doc.path,
      id: doc.frontmatter?.id ?? null,
      score: scoreFor(diagnostics),
      diagnostics,
    };
  });
  const metrics = computeQualityMetrics(docs, fileReports);
  const { exitCode, ...summary } = summarize(fileReports, config, metrics);
  // Отключение проверки дубликатов по лимиту озвучиваем явно (P1-27.4), а не молча.
  // P2-49: лимит считается по документам в индексе (виртуальные — отдельно), не по уникальным ID.
  const indexedDocCount = indexDocCount(index);
  const notice =
    indexedDocCount > config.thresholds.dedupMaxDocs
      ? `Проверка дубликатов SA-STR-025 отключена: в индексе ${indexedDocCount} документов, лимит thresholds.dedupMaxDocs=${config.thresholds.dedupMaxDocs}`
      : undefined;
  return { schemaVersion: 1, ...(notice ? { notice } : {}), files: fileReports, summary, exitCode };
}

/** Пересобирает отчёт из файловых результатов (score, summary, exitCode). */
export function rebuildReport(
  files: FileReport[],
  config: SaKitConfig,
  metrics?: QualityMetrics,
  notice?: string,
): Report {
  const { exitCode, ...summary } = summarize(files, config, metrics);
  return { schemaVersion: 1, ...(notice ? { notice } : {}), files, summary, exitCode };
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
