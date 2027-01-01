import { baseId, collectDeclaredIds } from '../ids/index.js';
import { acSectionRanges } from '../parser/index.js';
import { isMeasurableAcItem } from '../rules/helpers.js';
import type { ParsedDocument, TraceReport } from '../types/index.js';
import { normalizeWorkspacePath } from '../workspace/index.js';

/**
 * F-74.3: BOM «спецификация релиза» — требования с версиями, статусами,
 * приоритетами и покрытием AC тестами. Детерминированный порядок по ID.
 */

export interface BomEntry {
  id: string;
  type: string;
  title: string;
  status: string;
  version: string;
  priority: string;
  path: string;
  ac: { total: number; measurable: number; covered: number };
  tests: string[];
}

export interface ReleaseBom {
  version: 1;
  summary: {
    requirements: number;
    byStatus: Record<string, number>;
    byType: Record<string, number>;
    acTotal: number;
    acMeasurable: number;
    acCovered: number;
    coveragePercent: number | null;
  };
  entries: BomEntry[];
}

/** Пункты AC документа в порядке следования секций (та же нумерация, что SA-STR-036). */
function acItemsOf(doc: ParsedDocument): string[] {
  const lines = doc.source.split('\n');
  const out: string[] = [];
  for (const range of acSectionRanges(doc)) {
    for (let i = range.fromLine - 1; i < range.toLine; i++) {
      const line = lines[i] ?? '';
      if (/^\s*([-*]|(\d+)\.)\s+/.test(line)) out.push(line.trim());
    }
  }
  return out;
}

function str(v: unknown): string {
  return v === undefined || v === null ? '' : String(v).trim();
}

/** Построить BOM по документам и опциональному trace-отчёту (покрытие AC×TC). */
export function buildReleaseBom(docs: ParsedDocument[], trace?: TraceReport): ReleaseBom {
  const traceById = new Map<string, TraceReport['requirements'][number]>();
  for (const req of trace?.requirements ?? []) {
    traceById.set(baseId(req.id), req);
  }
  const entries: BomEntry[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    const declared = collectDeclaredIds(doc);
    const id = doc.frontmatter?.id ? baseId(String(doc.frontmatter.id)) : declared[0];
    // Тест-кейсы (TC-*) — не требования спецификации; они участвуют только в покрытии.
    if (!id || seen.has(id) || id.startsWith('TC-') || doc.frontmatter?.type === 'test-case') {
      continue;
    }
    seen.add(id);
    const acItems = acItemsOf(doc);
    const measurable = acItems.filter((line) => isMeasurableAcItem(line)).length;
    const refs = (traceById.get(id)?.refs ?? []).filter(
      (r) => r.kind !== 'mention' && r.status !== 'skipped',
    );
    const coveredTokens = new Set(
      refs.map((r) => (r.ac ?? '').trim().toUpperCase()).filter((t) => /^AC\d+$/.test(t)),
    );
    const covered = acItems.filter((_, idx) => coveredTokens.has(`AC${idx + 1}`)).length;
    const tests = [...new Set(refs.map((r) => r.testName ?? r.file))].sort();
    entries.push({
      id,
      type: str(doc.frontmatter?.type),
      title: str(doc.frontmatter?.title) || id,
      status: str(doc.frontmatter?.status),
      version: str(doc.frontmatter?.version),
      priority: str(doc.frontmatter?.priority),
      path: normalizeWorkspacePath((doc.path.split('#')[0] ?? doc.path).replaceAll('\\', '/')),
      ac: { total: acItems.length, measurable, covered },
      tests,
    });
  }
  entries.sort((a, b) => a.id.localeCompare(b.id));

  const byStatus: Record<string, number> = {};
  const byType: Record<string, number> = {};
  let acTotal = 0;
  let acMeasurable = 0;
  let acCovered = 0;
  for (const e of entries) {
    byStatus[e.status || '(нет)'] = (byStatus[e.status || '(нет)'] ?? 0) + 1;
    byType[e.type || '(нет)'] = (byType[e.type || '(нет)'] ?? 0) + 1;
    acTotal += e.ac.total;
    acMeasurable += e.ac.measurable;
    acCovered += e.ac.covered;
  }
  return {
    version: 1,
    summary: {
      requirements: entries.length,
      byStatus,
      byType,
      acTotal,
      acMeasurable,
      acCovered,
      coveragePercent: acTotal === 0 ? null : Math.round((acCovered / acTotal) * 100),
    },
    entries,
  };
}

function mdCell(v: string): string {
  return v.replaceAll('|', '\\|').replace(/\r?\n/g, ' ');
}

/** Markdown-таблица «спецификация релиза». */
export function formatReleaseBomMd(bom: ReleaseBom): string {
  const head =
    '| ID | Тип | Заголовок | Статус | Версия | Приоритет | AC (все/измеримые/покрыты) | Тесты |';
  const sep = '| --- | --- | --- | --- | --- | --- | --- | --- |';
  const rows = bom.entries.map(
    (e) =>
      `| ${[
        e.id,
        e.type,
        e.title,
        e.status,
        e.version,
        e.priority,
        `${e.ac.total}/${e.ac.measurable}/${e.ac.covered}`,
        e.tests.join(', '),
      ]
        .map((c) => mdCell(c))
        .join(' | ')} |`,
  );
  return [
    '# Спецификация релиза (BOM)',
    '',
    `Требований: ${bom.summary.requirements}; AC: ${bom.summary.acTotal} (измеримых ${bom.summary.acMeasurable}, покрыто ${bom.summary.acCovered}${bom.summary.coveragePercent === null ? '' : `, ${bom.summary.coveragePercent}%`})`,
    '',
    ...(rows.length > 0 ? [head, sep, ...rows] : ['(нет требований)']),
    '',
  ].join('\n');
}
