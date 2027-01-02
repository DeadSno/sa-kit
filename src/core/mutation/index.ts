import { baseId } from '../ids/index.js';
import { kataRng } from '../kata/index.js';
import { acSectionRanges } from '../parser/index.js';
import { UNIT_SRC, unitInfo } from '../rules/units.js';
import type { ParsedDocument } from '../types/index.js';

/**
 * F-66: детерминированный мутатор требований и метрика адекватности тестов
 * (mutation score). Связанные TC/AC-ассерты «убивают» мутацию, если меняют
 * зафиксированное ассертом число/единицу/модальность/порог.
 * Без LLM и записи файлов; seed задаёт детерминированный выбор дельт.
 */

export type MutationKind =
  'number-delta' | 'unit-swap' | 'modality-negation' | 'threshold-boundary';

export interface NumericAnchor {
  value: number;
  unitRaw: string;
  dim: string;
  start: number;
  end: number;
}

export interface MutationAssertion {
  source: 'ac' | 'tc';
  id: string;
  value?: number;
  dim?: string;
  unitRaw?: string;
  /** Ассерт фиксирует положительную obligatory-модальность. */
  positiveModality?: boolean;
}

export interface RequirementMutation {
  id: string;
  docId: string;
  kind: MutationKind;
  from: string;
  to: string;
  /** Изменённый текст документа (для отладки/отчёта). */
  mutatedFragment: string;
}

export interface MutationResult {
  killed: RequirementMutation[];
  survived: RequirementMutation[];
  equivalent: RequirementMutation[];
  total: number;
  /** killed / (killed + survived) × 100; 100 при отсутствии живых мутаций. */
  score: number;
  assertions: MutationAssertion[];
}

const NUM_WITH_UNIT_RE = new RegExp(
  `(?<![A-Za-zА-Яа-яЁё0-9])(?<num>\\d+(?:[.,]\\d+)?)\\s*(?<unit>${UNIT_SRC})(?![A-Za-zА-Яа-яЁё0-9])`,
  'iu',
);
const POSITIVE_MODAL_RE =
  /(?<![А-Яа-яЁёA-Za-z])(?:должен|должна|должно|должны|обязан|обязана|shall|must)(?![А-Яа-яЁёA-Za-z])/i;
const NEGATED_MODAL_RE =
  /не\s+(?:должен|должна|должно|должны|обязан|обязана)|shall\s+not|must\s+not/i;

/** Первая нормативная строка документа (после frontmatter и заголовков, до ## Критерии приёмки). */
export function normativeStatement(doc: ParsedDocument): { text: string; line: number } {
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
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const line = raw.trim();
    if (!line || line === '---' || line.startsWith('#') || line.startsWith('|')) continue;
    if (/^##\s*(?:Критерии приёмки|Негативный сценарий)/i.test(line)) break;
    if (
      POSITIVE_MODAL_RE.test(line) ||
      NEGATED_MODAL_RE.test(line) ||
      NUM_WITH_UNIT_RE.test(line)
    ) {
      return { text: raw, line: i + 1 };
    }
  }
  return { text: '', line: 0 };
}

function numericAnchors(text: string): NumericAnchor[] {
  const out: NumericAnchor[] = [];
  // matchAll копирует lastIndex исходного глобального regex — создаём чистый экземпляр.
  const re = new RegExp(NUM_WITH_UNIT_RE.source, `${NUM_WITH_UNIT_RE.flags}g`);
  for (const m of text.matchAll(re)) {
    const info = unitInfo(m.groups?.unit ?? '');
    if (!info) continue;
    out.push({
      value: Number((m.groups?.num ?? '').replace(',', '.')),
      unitRaw: m.groups?.unit ?? '',
      dim: info.dim,
      start: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
    });
  }
  return out;
}

function docIdOf(doc: ParsedDocument): string {
  return doc.frontmatter?.id ? baseId(String(doc.frontmatter.id)) : baseId(doc.path);
}

/** Ассерты из AC самого требования и из связанных TC-документов (strict-covers). */
export function collectAssertions(
  doc: ParsedDocument,
  allDocs: ParsedDocument[],
): MutationAssertion[] {
  const ownId = docIdOf(doc);
  const out: MutationAssertion[] = [];
  const lines = doc.source.split('\n');
  for (const range of acSectionRanges(doc)) {
    for (let i = range.fromLine - 1; i < range.toLine; i++) {
      const line = lines[i] ?? '';
      if (!/^\s*([-*]|(\d+)\.)\s+/.test(line)) continue;
      const acNum = /AC(\d+)/i.exec(line)?.[1] ?? String(out.length + 1);
      const anchors = numericAnchors(line);
      const primary = anchors[0];
      out.push({
        source: 'ac',
        id: `${ownId}.AC${acNum}`,
        ...(primary ? { value: primary.value, dim: primary.dim, unitRaw: primary.unitRaw } : {}),
        positiveModality: POSITIVE_MODAL_RE.test(line) || anchors.length > 0,
      });
    }
  }
  for (const tc of allDocs) {
    const tcId = docIdOf(tc);
    if (!tcId.startsWith('TC-')) continue;
    const linkRe = new RegExp(`(?:verifies|covers)\\s*[:.]?\\s*${ownId}\\b`, 'i');
    if (!linkRe.test(tc.source)) continue;
    const stmt = normativeStatement(tc);
    const anchors = numericAnchors(stmt.text);
    const primary = anchors[0];
    out.push({
      source: 'tc',
      id: tcId,
      ...(primary ? { value: primary.value, dim: primary.dim, unitRaw: primary.unitRaw } : {}),
      positiveModality: POSITIVE_MODAL_RE.test(stmt.text) || anchors.length > 0,
    });
  }
  return out;
}

const UNIT_SWAPS: Record<string, string> = {
  с: 'мс',
  сек: 'мс',
  секунда: 'минута',
  секунды: 'минуты',
  секунд: 'минут',
  мс: 'с',
  миллисекунд: 'секунд',
  минута: 'секунда',
  минуты: 'секунды',
  RPS: 'МБ/с',
  'МБ/с': 'RPS',
};

function swapUnit(unit: string): string | undefined {
  return UNIT_SWAPS[unit] ?? UNIT_SWAPS[unit.toLowerCase()];
}

function negateModality(text: string): string | null {
  if (NEGATED_MODAL_RE.test(text)) return null;
  let replaced = false;
  const out = text.replace(
    /(?<![А-Яа-яЁёA-Za-z])(должен|должна|должно|должны|обязан|обязана|shall|must)(?![А-Яа-яЁёA-Za-z])/i,
    (m) => {
      replaced = true;
      return /^[A-Za-z]+$/.test(m) ? `${m} not` : `не ${m}`;
    },
  );
  return replaced ? out : null;
}

function boundaryMutation(text: string): string | null {
  // «не более чем за N» → «не менее чем за N» (инверсия границы); <= → >=; ≥ → ≤.
  if (/не\s+более(?:\s+чем)?/i.test(text)) {
    return text.replace(/не\s+более(?:\s+чем)?/i, 'не менее чем');
  }
  if (/не\s+менее(?:\s+чем)?/i.test(text)) {
    return text.replace(/не\s+менее(?:\s+чем)?/i, 'не более чем');
  }
  if (text.includes('<=')) return text.replace('<=', '>=');
  if (text.includes('>=')) return text.replace('>=', '<=');
  return null;
}

/**
 * F-66.1: сгенерировать детерминированные мутации для документа (seed → mulberry32).
 * Затрагивают только нормативную формулировку; при отсутствии якоря имена мутаций не создаются.
 */
export function generateRequirementMutations(
  doc: ParsedDocument,
  opts: { seed?: number; maxPerDoc?: number } = {},
): RequirementMutation[] {
  const rng = kataRng(opts.seed ?? 1);
  const max = opts.maxPerDoc ?? 16;
  const docId = docIdOf(doc);
  const { text, line } = normativeStatement(doc);
  if (!text) return [];
  const anchors = numericAnchors(text);
  const out: RequirementMutation[] = [];
  const push = (kind: MutationKind, from: string, mutated: string): void => {
    if (from === mutated || out.length >= max) return;
    out.push({
      id: `${docId}:${kind}:${out.length + 1}`,
      docId,
      kind,
      from,
      to: mutated,
      mutatedFragment: `${line}: ${mutated.trim()}`,
    });
  };

  for (const a of anchors) {
    const delta = Math.max(1, Math.floor(rng() * 3) + 1);
    const replacement = `${Number((a.value + delta).toFixed(4))
      .toString()
      .replace('.', ',')} ${a.unitRaw}`;
    push(
      'number-delta',
      `${a.value} ${a.unitRaw}`,
      `${text.slice(0, a.start)}${replacement}${text.slice(a.end)}`,
    );
    const alt = swapUnit(a.unitRaw);
    if (alt) {
      push(
        'unit-swap',
        a.unitRaw,
        `${text.slice(0, a.start)}${a.value} ${alt}${text.slice(a.end)}`,
      );
    }
  }

  const negated = negateModality(text);
  if (negated) push('modality-negation', 'утвердительная модальность', negated);

  const boundary = boundaryMutation(text);
  if (boundary) push('threshold-boundary', 'порог', boundary);

  return out;
}

/** Классификация мутации по связанным ассертам AC/TC. */
function classify(
  mutation: RequirementMutation,
  doc: ParsedDocument,
  assertions: MutationAssertion[],
): 'killed' | 'survived' | 'equivalent' {
  const original = normativeStatement(doc).text;
  const relevant = assertions.filter(
    (a) => a.source === 'tc' || a.id.startsWith(`${mutation.docId}.`),
  );
  const changedAnchor = numericAnchors(mutation.mutatedFragment.replace(/^\d+:\s*/, ''))[0];
  const baseAnchor = numericAnchors(original)[0];

  if (mutation.kind === 'number-delta' || mutation.kind === 'unit-swap') {
    if (relevant.length === 0) return 'survived';
    const pinned = relevant.some((a) =>
      mutation.kind === 'unit-swap'
        ? a.dim !== undefined && a.dim === baseAnchor?.dim
        : a.dim !== undefined &&
          a.value !== undefined &&
          baseAnchor !== undefined &&
          a.dim === baseAnchor.dim &&
          a.value === baseAnchor.value,
    );
    if (pinned) return 'killed';
    return 'survived';
  }
  if (mutation.kind === 'modality-negation') {
    if (relevant.some((a) => a.positiveModality)) return 'killed';
    return 'survived';
  }
  if (mutation.kind === 'threshold-boundary') {
    if (changedAnchor && relevant.some((a) => a.value === changedAnchor.value)) return 'killed';
    if (relevant.length === 0) return 'survived';
    // Инверсия границы без числового ассерта не меняет проверяемое значение — эквивалентна для TC.
    return 'equivalent';
  }
  return 'survived';
}

/** F-66.2: mutation score корпуса — killed/survived/equivalent по связанным TC/AC. */
export function computeMutationScore(
  docs: ParsedDocument[],
  allDocs: ParsedDocument[] = docs,
  opts: { seed?: number; maxPerDoc?: number } = {},
): MutationResult {
  const killed: RequirementMutation[] = [];
  const survived: RequirementMutation[] = [];
  const equivalent: RequirementMutation[] = [];
  const assertionSet: MutationAssertion[] = [];
  for (const doc of docs) {
    const id = docIdOf(doc);
    if (id.startsWith('TC-')) continue;
    const assertions = collectAssertions(doc, allDocs);
    assertionSet.push(...assertions);
    const mutations = generateRequirementMutations(doc, opts);
    for (const m of mutations) {
      const verdict = classify(m, doc, assertions);
      if (verdict === 'killed') killed.push(m);
      else if (verdict === 'survived') survived.push(m);
      else equivalent.push(m);
    }
  }
  const actionable = killed.length + survived.length;
  return {
    killed,
    survived,
    equivalent,
    total: killed.length + survived.length + equivalent.length,
    score: actionable === 0 ? 100 : Math.round((killed.length / actionable) * 10000) / 100,
    assertions: [...new Map(assertionSet.map((a) => [`${a.source}|${a.id}`, a])).values()].sort(
      (a, b) => a.id.localeCompare(b.id),
    ),
  };
}

/** Текстовый отчёт mutation score. */
export function formatMutationScore(result: MutationResult): string {
  const lines = [
    `Mutation score: ${result.score}% (killed ${result.killed.length}, survived ${result.survived.length}, equivalent ${result.equivalent.length}, всего ${result.total})`,
  ];
  if (result.survived.length > 0) {
    lines.push('Выжившие мутации:');
    for (const m of result.survived) lines.push(`- ${m.id} [${m.kind}]: ${m.from} → ${m.to}`);
  }
  return `${lines.join('\n')}\n`;
}
