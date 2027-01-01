import type { SemanticDiff, SemanticSnapshot } from '../baseline/index.js';
import { diffSemanticSnapshots } from '../baseline/index.js';
import type { DraftProposal } from '../draft/index.js';
import { baseId } from '../ids/index.js';
import { extractIntervalConstraints } from '../rules/intervals.js';
import type { ParsedDocument } from '../types/index.js';

export * from './bom.js';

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

// F-74.2: эвристики разрушающих изменений между двумя ревизиями.

export type BreakingKind =
  'ac-removed' | 'modality-tightened' | 'requirement-removed' | 'threshold-tightened';

export interface BreakingChange {
  id: string;
  kind: BreakingKind;
  detail: string;
  /** Предложение через draft-контракт (text + evidenceQuote), без автоправки файлов. */
  proposal?: DraftProposal;
}

const WEAK_MODAL_RE =
  /\b(?:should|may|recommended|preferably)\b|(?<![А-Яа-яЁё])(?:рекомендуется|предпочтительно|может|може[т]?\s+быть)(?![А-Яа-яЁё])/i;
const STRONG_MODAL_RE =
  /\b(?:shall|must)\b|(?<![А-Яа-яЁё])(?:должен|должна|должно|должны|обязан|обязана|обязано|обязаны|обязательно)(?![А-Яа-яЁё])/i;

/** Прозовая формулировка требования без frontmatter и секций (чтобы не брать priority: must). */
function normativeStatement(doc: ParsedDocument): string {
  const lines = doc.source.split(/\r?\n/);
  let start = 0;
  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i]?.trim() === '---') {
        start = i + 1;
        break;
      }
    }
  }
  const out: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (/^##\s/.test(line)) break;
    out.push(line);
  }
  return out.join('\n');
}

/** Безопасная цитата для draft-контракта: дословная подстрока источника (≤300 символов). */
function quoteOf(source: string, fallback: string): string | undefined {
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('|') && l !== '---');
  const quote = (lines.find((l) => l.includes(fallback)) ?? lines[0] ?? '').slice(0, 300);
  return quote && source.includes(quote) ? quote : undefined;
}

/**
 * F-74.2: детерминированные эвристики breaking поверх release-notes и пар
 * документов: удалённый AC, усиление модальности should→shall, удаление
 * требования без supersedes, ужесточение числового порога (по key из F-63.1).
 * Косметические правки (пунктуация, переформулировка без смены модальности
 * или порога) не порождают находок.
 */
export function detectBreakingChanges(
  notes: ReleaseNotes,
  beforeDocs: ParsedDocument[],
  afterDocs: ParsedDocument[],
): BreakingChange[] {
  const out: BreakingChange[] = [];
  const push = (change: BreakingChange): void => {
    out.push(change);
  };
  const byId = (docs: ParsedDocument[]): Map<string, ParsedDocument> => {
    const map = new Map<string, ParsedDocument>();
    for (const doc of docs) {
      const id = doc.frontmatter?.id ? baseId(String(doc.frontmatter.id)) : undefined;
      if (id) map.set(id, doc);
    }
    return map;
  };
  const beforeById = byId(beforeDocs);
  const afterById = byId(afterDocs);

  // 1) Удалённое требование без supersedes.
  for (const id of notes.removed) {
    const beforeSource = beforeById.get(id)?.source ?? '';
    const quote = beforeSource ? quoteOf(beforeSource, id) : undefined;
    push({
      id,
      kind: 'requirement-removed',
      detail: 'Требование удалено без объявления supersedes',
      ...(quote
        ? {
            proposal: {
              text: `Добавить supersedes: ${id} в документ-преемник или поднять версию спецификации`,
              evidenceQuote: quote,
            },
          }
        : {}),
    });
  }

  // 2) Удалённый AC.
  for (const change of notes.acChanged) {
    const afterSource = afterById.get(change.id)?.source ?? '';
    const quote = afterSource ? quoteOf(afterSource, change.id) : undefined;
    for (const ac of change.removed) {
      push({
        id: change.id,
        kind: 'ac-removed',
        detail: `Удалён критерий приёмки: ${ac}`,
        ...(quote
          ? {
              proposal: {
                text: `Восстановить или заменить AC и поднять версию требования ${change.id}`,
                evidenceQuote: quote,
              },
            }
          : {}),
      });
    }
  }

  // 3) Модальность усилена (should→shall / рекомендуется→должен) и 4) ужесточён порог.
  for (const [id, afterDoc] of afterById) {
    const beforeDoc = beforeById.get(id);
    if (!beforeDoc) continue;
    const beforeStmt = normativeStatement(beforeDoc);
    const afterStmt = normativeStatement(afterDoc);
    if (
      WEAK_MODAL_RE.test(beforeStmt) &&
      !STRONG_MODAL_RE.test(beforeStmt) &&
      STRONG_MODAL_RE.test(afterStmt)
    ) {
      const quote = quoteOf(afterDoc.source, id);
      push({
        id,
        kind: 'modality-tightened',
        detail: 'Усилена модальность (should → shall): изменились обязательства',
        ...(quote
          ? {
              proposal: {
                text: `Поднять версию требования ${id}: обязательность усилена`,
                evidenceQuote: quote,
              },
            }
          : {}),
      });
    }

    const beforeC = new Map(extractIntervalConstraints(beforeDoc).map((c) => [c.key, c] as const));
    for (const afterC of extractIntervalConstraints(afterDoc)) {
      const beforeC0 = beforeC.get(afterC.key);
      if (!beforeC0) continue;
      let detail: string | undefined;
      if (beforeC0.high !== undefined && afterC.high !== undefined && afterC.high < beforeC0.high) {
        detail = `Ужесточён верхний порог «${afterC.key}»: ${beforeC0.rawHigh ?? beforeC0.high} → ${afterC.rawHigh ?? afterC.high}`;
      } else if (
        beforeC0.low !== undefined &&
        afterC.low !== undefined &&
        afterC.low > beforeC0.low
      ) {
        detail = `Ужесточён нижний порог «${afterC.key}»: ${beforeC0.rawLow ?? beforeC0.low} → ${afterC.rawLow ?? afterC.low}`;
      }
      if (!detail) continue;
      const quote = quoteOf(afterDoc.source, id);
      push({
        id,
        kind: 'threshold-tightened',
        detail,
        ...(quote
          ? {
              proposal: {
                text: `Поднять версию требования ${id}: ${detail}`,
                evidenceQuote: quote,
              },
            }
          : {}),
      });
    }
  }
  return out.sort(
    (a, b) =>
      a.id.localeCompare(b.id) || a.kind.localeCompare(b.kind) || a.detail.localeCompare(b.detail),
  );
}

/** Дополнить markdown-отчёт разделом разрушающих изменений и draft-предложений. */
export function formatBreakingMd(breaking: BreakingChange[]): string {
  const lines = ['## Разрушающие изменения'];
  if (breaking.length === 0) lines.push('- (нет)');
  else {
    for (const b of breaking) {
      lines.push(`- ${b.id} [${b.kind}]: ${b.detail}`);
      if (b.proposal) lines.push(`  Предложение (draft): ${b.proposal.text}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
