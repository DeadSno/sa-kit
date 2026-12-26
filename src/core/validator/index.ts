import type { SaKitConfig } from '../config/index.js';
import { buildWorkspaceIndex } from '../ids/index.js';
import { parseDocument, splitCollection } from '../parser/index.js';
import { runStructuralRules } from '../rules/index.js';
import type { Diagnostic, FileReport, ParsedDocument, Report, Severity } from '../types/index.js';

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

function summarize(
  files: FileReport[],
  config: SaKitConfig,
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
  return { errors, warnings, infos, score, exitCode };
}

export interface InputFile {
  path: string;
  source: string;
}

export interface RunStructuralOptions {
  /** Корень воркспейса для/confinement проверок ссылок. */
  rootDir?: string;
}

export function runStructural(
  files: InputFile[],
  config: SaKitConfig,
  opts: RunStructuralOptions = {},
): Report {
  const parsed = files.map((f) => parseDocument(f.path, f.source));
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
  const index = buildWorkspaceIndex(docs);
  const fileReports: FileReport[] = docs.map((doc) => {
    const diagnostics = sortDiagnostics(
      runStructuralRules({ doc, config, index, rootDir: opts.rootDir }),
    );
    return {
      path: doc.path,
      id: doc.frontmatter?.id ?? null,
      score: scoreFor(diagnostics),
      diagnostics,
    };
  });
  const { exitCode, ...summary } = summarize(fileReports, config);
  return { schemaVersion: 1, files: fileReports, summary, exitCode };
}

/** Пересобирает отчёт из файловых результатов (score, summary, exitCode). */
export function rebuildReport(files: FileReport[], config: SaKitConfig): Report {
  const { exitCode, ...summary } = summarize(files, config);
  return { schemaVersion: 1, files, summary, exitCode };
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
  const { exitCode, ...summary } = summarize(files, config);
  return { ...report, files, summary, exitCode };
}
