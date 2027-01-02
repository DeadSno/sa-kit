import type { SaKitConfig } from '../../config/index.js';
import { topRange } from '../../parser/index.js';
import type { Diagnostic } from '../../types/index.js';
import { compoundUnitIssues } from '../compound-units.js';
import { countCapped, diag, diagCap, finishDiagCap, type RuleDef } from '../context.js';
import {
  extractIntervalConstraints,
  findIntervalContradictions,
  type IntervalConstraint,
  type IntervalContradiction,
} from '../intervals.js';
import { extractPercentiles, percentileIssues } from '../percentiles.js';

/**
 * F-63.1: индекс воркспейса один на весь прогон runStructural — считаем кросс-документные
 * интервальные противоречия один раз на индекс, а не для каждого документа (O(N²)).
 */
const INTERVAL_CACHE = new WeakMap<
  object,
  { constraints: IntervalConstraint[]; contradictions: IntervalContradiction[] }
>();

/** F-63: семейство числовой консистентности (SA-STR-057/058). */
export const NUMERIC_RULES: RuleDef[] = [
  {
    // F-63.1: несовместимость нижней и верхней границ одного параметра кросс-документно.
    // SA-STR-043 сравнивает разные точки/диапазоны одного предиката, здесь —
    // инверсия границ («не менее 100 мс» vs «не более 50 мс»), без дублей с 043.
    id: 'SA-STR-057',
    title: 'Противоречие интервалов одного параметра между документами',
    defaultSeverity: 'warn',
    check: ({ doc, index, config }) => {
      let cached = INTERVAL_CACHE.get(index);
      if (!cached) {
        const docs = [...new Set([...index.values()].flat())];
        const constraints = docs.flatMap(extractIntervalConstraints);
        const contradictions = findIntervalContradictions(constraints);
        cached = { constraints, contradictions };
        INTERVAL_CACHE.set(index, cached);
      }
      const { constraints, contradictions } = cached;
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      const seen = new Set<string>();
      for (const c of contradictions) {
        const pairKey = `${c.path}|${c.otherPath}|${c.display}|${c.low}|${c.high}`;
        if (seen.has(pairKey)) continue;
        seen.add(pairKey);
        const message = `Противоречие интервалов с документом ${c.otherPath}:${c.otherLine}: «${c.display}»: ${c.lowRaw} vs ${c.highRaw}`;
        if (c.path === doc.path) {
          countCapped(cap, out, () => diag('SA-STR-057', message, c.range));
        }
        // Симметрично сообщаем и в документе с верхней границей (по его пути/строке).
        const upper = constraints.find(
          (x) => x.path === c.otherPath && x.high !== undefined && Math.abs(x.high - c.high) < 1e-9,
        );
        if (upper && upper.path === doc.path) {
          const reverse = `Противоречие интервалов с документом ${c.path}:${c.line}: «${c.display}»: ${c.highRaw} vs ${c.lowRaw}`;
          countCapped(cap, out, () => diag('SA-STR-057', reverse, upper.range));
        }
      }
      finishDiagCap(cap, out, 'SA-STR-057', topRange());
      return out;
    },
  },
  {
    // F-63.2: перцентильная консистентность в одном окне/операции.
    id: 'SA-STR-058',
    title: 'Перцентильная несогласованность (p50≤p90≤p95≤p99, среднее≤p95)',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      for (const issue of percentileIssues(extractPercentiles(doc))) {
        countCapped(cap, out, () => diag('SA-STR-058', issue.message, issue.range));
      }
      finishDiagCap(cap, out, 'SA-STR-058', topRange());
      return out;
    },
  },
  {
    // F-63.3: opt-in размерностный анализ составных единиц NFR (МБ/с, мс/с).
    id: 'SA-STR-059',
    title: 'Вырожденная или несоответствующая составная единица NFR',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      if (!isCompoundUnitsEnabled(config)) return [];
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      for (const issue of compoundUnitIssues(doc)) {
        countCapped(cap, out, () => diag('SA-STR-059', issue.message, issue.range));
      }
      finishDiagCap(cap, out, 'SA-STR-059', topRange());
      return out;
    },
  },
];

/** SA-STR-059 включается opt-in через `numeric.checkCompoundUnits` (или явный severity в `rules`). */
function isCompoundUnitsEnabled(config: SaKitConfig): boolean {
  return config.numeric.checkCompoundUnits === true || config.rules['SA-STR-059'] !== undefined;
}
