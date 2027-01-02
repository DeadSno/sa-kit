import { locateInSegment } from '../parser/index.js';
import type { ParsedDocument, SourceRange } from '../types/index.js';
import { isNormativeSection, sectionHeadingAt } from './helpers.js';
import { resolveUnit, UNIT_SRC } from './units.js';

/**
 * F-63.3: opt-in SA-STR-059 — размерностный анализ составных единиц NFR
 * («МБ/с», «Мбит/с», «мс/с»). Разбирает числитель/знаменатель, проверяет
 * вырожденность (одинаковые размерности сокращаются) и соответствие размерности
 * типу NFR-метрики (задержка vs пропускная способность).
 */

export interface CompoundUnit {
  raw: string;
  numerator?: string;
  denominator?: string;
  numDim?: string;
  denDim?: string;
  /** Каноническая размерность: `bytes/time`, `time/time`, `time` и т.п. */
  dimension: string;
  start: number;
  end: number;
}

export interface CompoundUnitIssue {
  message: string;
  range: SourceRange;
}

// Составные единицы: «100 МБ/с», «1500 мс/с», «500 КБ в секунду», «10 мс на запрос»,
// а также встроенные составные токены UNIT_SRC (мбит/с, RPS, запросов в секунду).
const COMPOUND_RE = new RegExp(
  `(?<num>\\d+(?:[.,]\\d+)?)\\s*(?<unit>(?:${UNIT_SRC})\\s*(?:/|\\s+(?:в|на)\\s+)\\s*(?:${UNIT_SRC})|(?:${UNIT_SRC}))(?![А-Яа-яЁёA-Za-z0-9])`,
  'giu',
);

const LATENCY_RE =
  /латентн|время\s+(?:отклика|ответа|обработки)|задержк|latency|response\s+time|\bp9[59]\b/i;
const THROUGHPUT_RE =
  /пропускн[а-я]*\s+способност|скорость\s+передач|поток\s+данных|throughput|bandwidth/i;

/** Разложить составную единицу на числитель/знаменатель и размерности. */
export function parseCompoundUnit(raw: string): CompoundUnit | undefined {
  const clean = raw.trim().replace(/\s+/g, ' ');
  const slash = clean.split('/');
  let numerator: string | undefined;
  let denominator: string | undefined;
  if (slash.length === 2) {
    numerator = slash[0]?.trim();
    denominator = slash[1]?.trim();
  } else {
    const words = /^(.+?)\s+(?:в|на)\s+(.+)$/i.exec(clean);
    if (words?.[1] && words[2]) {
      numerator = words[1].trim();
      denominator = words[2].trim();
    }
  }
  if (numerator && denominator) {
    const rawNumDim = resolveUnit(numerator).dim;
    // «мбит/с»: unitInfo('мбит') отдаёт bps — при разложении числитель — размерность данных.
    const numDim = rawNumDim === 'bps' ? 'bytes' : rawNumDim;
    const denDim = resolveUnit(denominator).dim;
    return {
      raw: clean,
      numerator,
      denominator,
      numDim,
      denDim,
      dimension: `${numDim}/${denDim}`,
      start: 0,
      end: raw.length,
    };
  }
  const info = resolveUnit(clean);
  if (info.dim === 'bps') {
    return { raw: clean, dimension: 'bytes/time', start: 0, end: raw.length };
  }
  if (info.dim === 'rps') {
    return { raw: clean, dimension: 'requests/time', start: 0, end: raw.length };
  }
  return { raw: clean, dimension: info.dim, start: 0, end: raw.length };
}

/**
 * Найти вырожденные составные единицы и несоответствие размерности типу NFR-метрики.
 * Работает только на нормативных разделах; opt-in включается конфигом.
 */
export function compoundUnitIssues(doc: ParsedDocument): CompoundUnitIssue[] {
  const isNfr = doc.frontmatter?.type === 'nfr' || /^NFR-/.test(doc.frontmatter?.id ?? '');
  const out: CompoundUnitIssue[] = [];
  for (const segment of doc.segments) {
    const section = sectionHeadingAt(doc, segment.range.start.line);
    if (section && !isNormativeSection(section.text)) continue;
    // Ищем по исходной строке сегмента (позиции в UTF-16 совпадают с doc.source).
    const re = new RegExp(COMPOUND_RE.source, COMPOUND_RE.flags);
    for (const m of segment.text.matchAll(re)) {
      const rawUnit = m.groups?.unit ?? '';
      const parsed = parseCompoundUnit(rawUnit);
      if (!parsed) continue;
      const range = locateInSegment(segment, m.index ?? 0, m[0].length);
      if (parsed.numDim && parsed.denDim && parsed.numDim === parsed.denDim) {
        out.push({
          message: `Вырожденная составная единица «${parsed.raw}» (${parsed.dimension}): размерности сокращаются; укажите простую единицу или корректную размерность`,
          range,
        });
        continue;
      }
      if (!isNfr) continue;
      if (
        LATENCY_RE.test(segment.text) &&
        /(?:bytes\/time|requests\/time|bps|rps)$/.test(parsed.dimension)
      ) {
        out.push({
          message: `Для метрики задержки указана пропускная способность «${parsed.raw}» (${parsed.dimension}): ожидается единица времени (мс, с)`,
          range,
        });
      } else if (
        THROUGHPUT_RE.test(segment.text) &&
        /^(?:time|percent|users|sessions)$/.test(parsed.dimension)
      ) {
        out.push({
          message: `Для пропускной способности указана не составная единица «${parsed.raw}» (${parsed.dimension}): ожидается МБ/с, Мбит/с или RPS`,
          range,
        });
      }
    }
  }
  return out;
}
