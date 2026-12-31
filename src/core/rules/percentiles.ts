import { locateInSegment } from '../parser/index.js';
import type { ParsedDocument, SourceRange } from '../types/index.js';
import { EARS_DOT, protectEarsDots } from './helpers.js';
import { UNIT_SRC, unitInfo } from './units.js';

/**
 * F-63.2: перцентильная консистентность в одном окне/операции (SA-STR-058).
 * Сравниваются заявленные пороги p50≤p90≤p95≤p99 и «среднее ≤ p95» внутри
 * одного предложения и одной размерности (не между разными метриками/окнами).
 */
export interface PercentileHit {
  kind: 'mean' | 'percentile';
  rank: number;
  label: string;
  value: number;
  raw: string;
  dim: string;
  offset: number;
  length: number;
  line: number;
  range: SourceRange;
}

export interface PercentileIssue {
  sentence: string;
  message: string;
  range: SourceRange;
}

const PERCENTILE_RE = new RegExp(
  `(?<kind>p50|p75|p90|p95|p99|среднее|average|mean)[^\\d\\n.;!?]{0,40}(?<op>≤|<=|≥|>=|=)?\\s*(?<a>\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](?<af>\\d+))?\\s*(?<unit>${UNIT_SRC})(?![A-Za-zА-Яа-яЁё0-9])`,
  'giu',
);

const RANKS: Record<string, number> = { p50: 50, p75: 75, p90: 90, p95: 95, p99: 99 };

function numVal(intPart: string, fracPart?: string): number {
  return Number(`${intPart.replace(/[ \u00A0\u202F]/g, '')}${fracPart ? `.${fracPart}` : ''}`);
}

/** Извлекает перцентили и среднее по предложениям документа. */
export function extractPercentiles(doc: ParsedDocument): {
  sentence: string;
  hits: PercentileHit[];
  range: SourceRange;
}[] {
  const out: { sentence: string; hits: PercentileHit[]; range: SourceRange }[] = [];
  for (const segment of doc.segments) {
    const text = protectEarsDots(segment.text);
    const sentenceRe = /[^.!?…\n]+/g;
    let s = sentenceRe.exec(text);
    while (s !== null) {
      PERCENTILE_RE.lastIndex = 0;
      const hits: PercentileHit[] = [];
      let m = PERCENTILE_RE.exec(s[0]);
      while (m !== null) {
        const g = m.groups ?? {};
        const info = unitInfo(g.unit ?? '');
        const value = numVal(g.a ?? '', g.af);
        const labelRaw = (g.kind ?? '').toLowerCase();
        const isMean = labelRaw === 'среднее' || labelRaw === 'average' || labelRaw === 'mean';
        const rank = isMean ? 0 : (RANKS[labelRaw] ?? 0);
        if (info && Number.isFinite(value) && (isMean || rank > 0)) {
          const offset = s.index + m.index;
          const range = locateInSegment(segment, offset, m[0].length);
          hits.push({
            kind: isMean ? 'mean' : 'percentile',
            rank,
            label: labelRaw,
            value: value * info.factor,
            raw: `${labelRaw} ${g.op ?? '≤'} ${(g.a ?? '').replace('.', ',')}${g.af ? `.${g.af}` : ''} ${g.unit ?? ''}`,
            dim: info.dim,
            offset,
            length: m[0].length,
            line: range.start.line,
            range,
          });
        }
        m = PERCENTILE_RE.exec(s[0]);
      }
      if (hits.length > 1) {
        out.push({
          sentence: s[0].replaceAll(EARS_DOT, '.').trim().slice(0, 140),
          hits,
          range: hits[0]?.range ?? segment.range,
        });
      }
      s = sentenceRe.exec(text);
    }
  }
  return out;
}

/** Проверяет монотонность порогов перцентилей и «среднее ≤ p95» внутри одного окна. */
export function percentileIssues(
  windows: ReturnType<typeof extractPercentiles>,
): PercentileIssue[] {
  const issues: PercentileIssue[] = [];
  for (const w of windows) {
    const byDim = new Map<string, PercentileHit[]>();
    for (const h of w.hits) {
      const list = byDim.get(h.dim) ?? [];
      list.push(h);
      byDim.set(h.dim, list);
    }
    for (const [dim, list] of byDim) {
      const percentiles = list.filter((h) => h.kind === 'percentile');
      const sorted = [...percentiles].sort((a, b) => a.rank - b.rank);
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const lo = sorted[i];
          const hi = sorted[j];
          if (!lo || !hi) continue;
          if (lo.value > hi.value + 1e-9) {
            issues.push({
              sentence: w.sentence,
              message: `Перцентили ${lo.label} (${lo.raw.replaceAll(EARS_DOT, '.')}) > ${hi.label} (${hi.raw.replaceAll(EARS_DOT, '.')}): порог верхнего перцентиля не может быть меньше нижнего (${dim})`,
              range: hi.range,
            });
          }
        }
      }
      const mean = list.find((h) => h.kind === 'mean');
      const p95 = percentiles.find((h) => h.label === 'p95');
      if (mean && p95 && mean.value > p95.value + 1e-9) {
        issues.push({
          sentence: w.sentence,
          message: `Среднее (${mean.raw.replaceAll(EARS_DOT, '.')}) > p95 (${p95.raw.replaceAll(EARS_DOT, '.')}): среднее не может превышать p95 (${dim})`,
          range: p95.range,
        });
      }
    }
  }
  return issues;
}
