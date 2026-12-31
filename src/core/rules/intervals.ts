import { locateInSegment } from '../parser/index.js';
import type { ParsedDocument, SourceRange } from '../types/index.js';
import { EARS_DOT, isNormativeSection, protectEarsDots, sectionHeadingAt } from './helpers.js';
import { UNIT_SRC, unitInfo } from './units.js';

/**
 * F-63.1: интервальные ограничения одного параметра («не менее/≥/от/не более/≤/до/±»)
 * в базовых единицах размерности из units.ts. Нужны для SA-STR-057 (несовместимость
 * нижней и верхней границ одного параметра в разных документах), без дубля SA-STR-043
 * (который сравнивает разные точки/диапазоны одного предиката).
 */
export interface IntervalConstraint {
  /** Нормализованный текстовый ключ параметра (все ограничения заменены на `<n>`). */
  key: string;
  dim: string;
  low?: number;
  high?: number;
  rawLow?: string;
  rawHigh?: string;
  path: string;
  line: number;
  range: SourceRange;
}

const NUM_SRC = '(?<a>\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](?<af>\\d+))?';
const NUM_SRC_2 = '(?<b>\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](?<bf>\\d+))?';
const OP_SRC = 'не\\s+менее|не\\s+более|не\\s+превышает|>=|<=|≥|≤|свыше|более|менее|от|до|±';
// «до»/«от» не должны совпадать внутри слов («должна», «отвечать»).
const OP_BOUNDED = `(?<![A-Za-zА-Яа-яЁё0-9])(?:${OP_SRC})(?![A-Za-zА-Яа-яЁё0-9])`;
// Оператор с допустимыми словами между ним и числом («не менее чем за 100 мс»),
// либо число без оператора (для диапазона/допуска вида «100 ± 10 мс»).
const CONSTRAINT_RE = new RegExp(
  `(?:(?<op>${OP_BOUNDED})[^\\d\\uE000]{0,30}|\\s*)${NUM_SRC}\\s*(?:(?:до|[-–—]|±)\\s*${NUM_SRC_2})?\\s*(?<unit>${UNIT_SRC})(?![A-Za-zА-Яа-яЁё0-9])`,
  'giu',
);

function numVal(intPart: string, fracPart?: string): number {
  return Number(`${intPart.replace(/[ \u00A0\u202F]/g, '')}${fracPart ? `.${fracPart}` : ''}`);
}

function normalizeKey(parts: string[]): string {
  const PLACEHOLDER = '\uE001';
  return parts
    .join('')
    .replaceAll('<n>', PLACEHOLDER)
    .replaceAll(EARS_DOT, '.')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[.,;:!?…()"«»≥≤<>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replaceAll(PLACEHOLDER, '<n>');
}

/** Извлекает интервальные ограничения из нормативных разделов одного документа. */
export function extractIntervalConstraints(doc: ParsedDocument): IntervalConstraint[] {
  const out: IntervalConstraint[] = [];
  for (const segment of doc.segments) {
    const section = sectionHeadingAt(doc, segment.range.start.line);
    if (section && !isNormativeSection(section.text)) continue;
    const text = protectEarsDots(segment.text);
    const sentenceRe = /[^.!?…\n]+/g;
    let s = sentenceRe.exec(text);
    while (s !== null) {
      const sentence = s[0];
      if (sentence.trim()) {
        CONSTRAINT_RE.lastIndex = 0;
        let m = CONSTRAINT_RE.exec(sentence);
        const hits: { c: IntervalConstraint; index: number; length: number }[] = [];
        const parts: string[] = [];
        let last = 0;
        while (m !== null) {
          const g = m.groups ?? {};
          const info = unitInfo(g.unit ?? '');
          const op = (g.op ?? '').trim().toLowerCase().replaceAll('ё', 'е');
          const a = numVal(g.a ?? '', g.af);
          const b = g.b !== undefined ? numVal(g.b, g.bf) : undefined;
          const rangeStr = m[0];
          const isTolerance = rangeStr.includes('±');
          const isRange = /^от(?![A-Za-zА-Яа-яЁё])|[-–—]/.test(rangeStr);
          let low: number | undefined;
          let high: number | undefined;
          let rawLow: string | undefined;
          let rawHigh: string | undefined;
          if (isTolerance && b !== undefined) {
            low = a - b;
            high = a + b;
            rawLow = `≥ ${(a - b).toString().replace('.', ',')} ${g.unit ?? ''}`;
            rawHigh = `≤ ${(a + b).toString().replace('.', ',')} ${g.unit ?? ''}`;
          } else if (isRange && b !== undefined) {
            low = Math.min(a, b);
            high = Math.max(a, b);
            rawLow = `≥ ${low.toString().replace('.', ',')} ${g.unit ?? ''}`;
            rawHigh = `≤ ${high.toString().replace('.', ',')} ${g.unit ?? ''}`;
          } else if (/^не\s+менее|^>=|^≥|^свыше|^более|^от$/.test(op)) {
            low = a;
            rawLow = rangeStr.replace(/\s+/g, ' ').trim();
          } else if (/^не\s+более|^не\s+превышает|^<=|^≤|^менее|^до$/.test(op)) {
            high = a;
            rawHigh = rangeStr.replace(/\s+/g, ' ').trim();
          }
          if (info && Number.isFinite(a) && (low !== undefined || high !== undefined)) {
            parts.push(sentence.slice(last, m.index), '<n>');
            last = m.index + m[0].length;
            const range = locateInSegment(segment, s.index + m.index, m[0].length);
            hits.push({
              c: {
                key: '',
                dim: info.dim,
                ...(low !== undefined ? { low: low * info.factor, rawLow } : {}),
                ...(high !== undefined ? { high: high * info.factor, rawHigh } : {}),
                path: doc.path,
                line: range.start.line,
                range,
              },
              index: s.index + m.index,
              length: m[0].length,
            });
          }
          m = CONSTRAINT_RE.exec(sentence);
        }
        if (hits.length > 0) {
          parts.push(sentence.slice(last));
          const key = normalizeKey(parts);
          if (key.replaceAll('<n>', '').replace(/[^a-zа-яе0-9]/g, '').length >= 12) {
            for (const h of hits) out.push({ ...h.c, key: `${h.c.dim}|${key}` });
          }
        }
      }
      s = sentenceRe.exec(text);
    }
  }
  return out;
}

export interface IntervalContradiction {
  path: string;
  line: number;
  range: SourceRange;
  otherPath: string;
  otherLine: number;
  display: string;
  low: number;
  high: number;
  lowRaw: string;
  highRaw: string;
}

/**
 * Кросс-документная несовместимость границ одного параметра: max(lower) > min(upper).
 * Пишет по одному сообщению в документ с каждой из конфликтующих границ.
 */
export function findIntervalContradictions(
  constraints: IntervalConstraint[],
): IntervalContradiction[] {
  const byKey = new Map<string, IntervalConstraint[]>();
  for (const c of constraints) {
    const list = byKey.get(c.key) ?? [];
    list.push(c);
    byKey.set(c.key, list);
  }
  const out: IntervalContradiction[] = [];
  for (const [key, list] of byKey) {
    const lows = list.filter((c) => c.low !== undefined);
    const highs = list.filter((c) => c.high !== undefined);
    for (const lo of lows) {
      for (const hi of highs) {
        if (lo.path === hi.path) continue;
        if (lo.low === undefined || hi.high === undefined) continue;
        if (lo.low <= hi.high + 1e-9) continue;
        const display = key.split('|').slice(1).join('|').slice(0, 70);
        out.push({
          path: lo.path,
          line: lo.line,
          range: lo.range,
          otherPath: hi.path,
          otherLine: hi.line,
          display,
          low: lo.low,
          high: hi.high,
          lowRaw: lo.rawLow ?? `≥ ${lo.low}`,
          highRaw: hi.rawHigh ?? `≤ ${hi.high}`,
        });
      }
    }
  }
  return out;
}
