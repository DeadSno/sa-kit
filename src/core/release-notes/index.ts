import type { SemanticDiff, SemanticSnapshot } from '../baseline/index.js';
import { diffSemanticSnapshots } from '../baseline/index.js';
import { baseId } from '../ids/index.js';
import type { ParsedDocument } from '../types/index.js';

/**
 * F-74.1: release-notes по двум семантическим снапшотам (`semantic-diff`).
 * Категории: added / removed / superseded / acChanged. Всё детерминированно,
 * без обращений к git и сети — идеальная точка для юнит-тестов.
 */

export interface AcChange {
  id: string;
  added: string[];
  removed: string[];
}

export interface ReleaseNotes {
  since: string;
  added: string[];
  removed: string[];
  /** Удалённые требования, которые в новой ревизии объявлены через `supersedes`. */
  superseded: string[];
  acChanged: AcChange[];
  /** Сырой diff семантических снапшотов (пороги/NFR/переформулировки — для полноты). */
  semantic: SemanticDiff;
}

/** ID требований, которые новые документы объявляют заменёнными (`supersedes`). */
export function collectSupersededIds(docs: ParsedDocument[]): Set<string> {
  const out = new Set<string>();
  for (const doc of docs) {
    const fm = doc.frontmatter?.supersedes;
    const raw = Array.isArray(fm) ? fm.map((x) => String(x)) : fm ? [String(fm)] : [];
    for (const line of doc.source.split(/\r?\n/)) {
      const m = /(?:^|[\s(,])supersedes\s*:\s*([A-Z]{2,}(?:-[A-Z]{2,4})?-\d{2,6})/i.exec(line);
      if (m?.[1]) raw.push(m[1]);
    }
    for (const token of raw) {
      for (const m of token.matchAll(/\b[A-Z]{2,}(?:-[A-Z]{2,4})?-\d{2,6}\b/g)) {
        out.add(baseId(m[0]));
      }
    }
  }
  return out;
}

/** Сопоставить добавленные/удалённые AC по документу (по ID из снапшота). */
export function groupAcChanges(diff: SemanticDiff): AcChange[] {
  const byId = new Map<string, AcChange>();
  const bucket = (id: string): AcChange => {
    let item = byId.get(id);
    if (!item) {
      item = { id, added: [], removed: [] };
      byId.set(id, item);
    }
    return item;
  };
  for (const { id, ac } of diff.acAdded) bucket(id).added.push(ac);
  for (const { id, ac } of diff.acRemoved) bucket(id).removed.push(ac);
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * F-74.1: классификация изменений между ревизиями по снапшотам семантики.
 * Удалённый документ, объявленный в `supersedes` новой ревизии, попадает в
 * `superseded`, а не в `removed` (чтобы не создавать ложных breaking-изменений).
 */
export function buildReleaseNotes(
  before: SemanticSnapshot,
  after: SemanticSnapshot,
  opts: { since: string; afterDocs?: ParsedDocument[]; supersededIds?: Iterable<string> },
): ReleaseNotes {
  const semantic = diffSemanticSnapshots(before, after);
  const supersededCandidates = opts.supersededIds
    ? new Set([...opts.supersededIds].map((id) => baseId(id)))
    : opts.afterDocs
      ? collectSupersededIds(opts.afterDocs)
      : new Set<string>();
  const superseded = semantic.removedDocs
    .filter((id) => supersededCandidates.has(baseId(id)))
    .sort();
  const supersededSet = new Set(superseded);
  const removed = semantic.removedDocs.filter((id) => !supersededSet.has(id)).sort();
  return {
    since: opts.since,
    added: [...semantic.addedDocs].sort(),
    removed,
    superseded,
    acChanged: groupAcChanges(semantic),
    semantic,
  };
}

/** Markdown-отчёт «спецификация релиза» по четырём категориям (детерминированный порядок). */
export function formatReleaseNotesMd(notes: ReleaseNotes): string {
  const lines = [`# Release notes (с ${notes.since})`, ''];
  const section = (title: string, rows: string[]): void => {
    lines.push(`## ${title}`);
    if (rows.length === 0) lines.push('- (нет)');
    else for (const row of rows) lines.push(`- ${row}`);
    lines.push('');
  };
  section('Добавленные требования', notes.added);
  section('Удалённые требования', notes.removed);
  section('Заменённые требования (supersedes)', notes.superseded);
  section(
    'Изменённые критерии приёмки',
    notes.acChanged.flatMap((c) => [
      ...c.removed.map((ac) => `${c.id}: − ${ac}`),
      ...c.added.map((ac) => `${c.id}: + ${ac}`),
    ]),
  );
  return `${lines.join('\n').trimEnd()}\n`;
}
