import type { SemanticDiff } from '../baseline/index.js';
import type { RequirementGraph } from '../graph/index.js';
import { baseId } from '../ids/index.js';
import type { TraceReport } from '../types/index.js';
import type { VolatilityReport } from '../volatility/index.js';

/**
 * F-73.1: Risk Radar — детерминированная центральность графа (power-iteration
 * PageRank, фиксированные итерации/затухание) и индекс риска требования:
 *
 *   risk = 100 × (wV × volatilityNorm + wC × centralityNorm
 *                 + wU × (1 − coverage) + wS × semanticChangeFlag)
 *
 * где volatilityNorm = commitsPer30Days / max(commitsPer30Days),
 * centralityNorm = pageRank / max(pageRank), coverage ∈ {0,1} из trace-контура,
 * semanticChangeFlag ∈ {0,1} из SemanticDiff. При равенстве всех значений
 * нормализация даёт 0. Веса по умолчанию: 0.30 / 0.30 / 0.25 / 0.15.
 */

export interface RiskWeights {
  volatility: number;
  centrality: number;
  uncovered: number;
  semanticChange: number;
}

export const DEFAULT_RISK_WEIGHTS: RiskWeights = {
  volatility: 0.3,
  centrality: 0.3,
  uncovered: 0.25,
  semanticChange: 0.15,
};

export interface GraphCentralityOptions {
  damping?: number;
  iterations?: number;
}

export interface RiskItem {
  id: string;
  path: string;
  volatility: number;
  centrality: number;
  /** 0 — покрыто тестами, 1 — нет покрытия. */
  uncovered: number;
  /** 1 — требование изменилось семантически относительно базовой ревизии. */
  semanticChange: number;
  /** Итоговый индекс риска 0..100 (округлён до 2 знаков). */
  score: number;
  reasons: string[];
}

export interface RiskReport {
  since?: string;
  weights: RiskWeights;
  items: RiskItem[];
  top: RiskItem[];
}

/** Детерминированный PageRank: order узлов/рёбер фиксирован, затухание и число итераций константны. */
export function computeGraphCentrality(
  graph: RequirementGraph,
  opts: GraphCentralityOptions = {},
): Map<string, number> {
  const damping = opts.damping ?? 0.85;
  const iterations = opts.iterations ?? 20;
  const nodes = [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id));
  const n = nodes.length;
  const rank = new Map<string, number>();
  if (n === 0) return rank;
  for (const node of nodes) rank.set(node.id, 1 / n);

  const outLinks = new Map<string, string[]>();
  const inLinks = new Map<string, string[]>();
  for (const node of nodes) {
    outLinks.set(node.id, []);
    inLinks.set(node.id, []);
  }
  for (const edge of [...graph.edges].sort(
    (a, b) =>
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to) ||
      a.relation.localeCompare(b.relation),
  )) {
    const outs = outLinks.get(edge.from);
    const ins = inLinks.get(edge.to);
    if (outs && ins && !outs.includes(edge.to)) {
      outs.push(edge.to);
      ins.push(edge.from);
    }
  }

  for (let step = 0; step < iterations; step++) {
    let dangling = 0;
    for (const node of nodes) {
      if ((outLinks.get(node.id) ?? []).length === 0) dangling += rank.get(node.id) ?? 0;
    }
    const base = (1 - damping) / n + (damping * dangling) / n;
    const next = new Map<string, number>();
    for (const node of nodes) {
      let sum = 0;
      for (const from of inLinks.get(node.id) ?? []) {
        const outs = outLinks.get(from) ?? [];
        if (outs.length > 0) sum += (rank.get(from) ?? 0) / outs.length;
      }
      next.set(node.id, base + damping * sum);
    }
    for (const node of nodes) rank.set(node.id, next.get(node.id) ?? 0);
  }
  return rank;
}

/** ID требований, затронутых семантическим diff между ревизиями. */
export function semanticChangedIds(diff: SemanticDiff | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!diff) return out;
  for (const id of [
    ...diff.addedDocs,
    ...diff.removedDocs,
    ...diff.acAdded.map((x) => x.id),
    ...diff.acRemoved.map((x) => x.id),
    ...diff.thresholdsAdded.map((x) => x.id),
    ...diff.thresholdsRemoved.map((x) => x.id),
    ...diff.nfrTargetsChanged.map((x) => x.id),
    ...diff.rewritten.map((x) => x.id),
    ...diff.scopeCreep.map((x) => x.id),
  ]) {
    out.add(baseId(id));
  }
  return out;
}

export interface RiskRadarInput {
  graph: RequirementGraph;
  volatility: VolatilityReport;
  trace: TraceReport;
  semanticDiff?: SemanticDiff | null;
  since?: string;
  weights?: Partial<RiskWeights>;
}

/** Итоговый индекс риска по всем требованиям графа (убывание score, затем ID). */
export function computeRiskRadar(input: RiskRadarInput): RiskReport {
  const weights: RiskWeights = { ...DEFAULT_RISK_WEIGHTS, ...input.weights };
  const rank = computeGraphCentrality(input.graph);
  const maxRank = Math.max(0, ...rank.values());
  const byPath = new Map(input.volatility.requirements.map((r) => [r.path, r] as const));
  const maxCommits30 = Math.max(0, ...input.volatility.requirements.map((r) => r.commitsPer30Days));
  const covered = new Set(
    input.trace.requirements
      .filter((r) => r.refs.some((ref) => ref.kind !== 'mention' && ref.status !== 'skipped'))
      .map((r) => baseId(r.id)),
  );
  const changed = semanticChangedIds(input.semanticDiff);

  const items: RiskItem[] = input.graph.nodes
    .filter(
      (node) =>
        node.kind !== 'acceptance' &&
        node.kind !== 'defect' &&
        node.kind !== 'test-case' &&
        !node.id.startsWith('TC-'),
    )
    .map((node) => {
      const vol = byPath.get(node.path);
      const volatilityNorm = maxCommits30 > 0 ? (vol?.commitsPer30Days ?? 0) / maxCommits30 : 0;
      const centralityNorm = maxRank > 0 ? (rank.get(node.id) ?? 0) / maxRank : 0;
      const uncovered = covered.has(baseId(node.id)) ? 0 : 1;
      const semanticChange = changed.has(baseId(node.id)) ? 1 : 0;
      const score =
        Math.round(
          (weights.volatility * volatilityNorm +
            weights.centrality * centralityNorm +
            weights.uncovered * uncovered +
            weights.semanticChange * semanticChange) *
            10000,
        ) / 100;
      const reasons: string[] = [];
      if (volatilityNorm > 0) reasons.push(`churn ${vol?.commitsPer30Days ?? 0}/30д`);
      if (centralityNorm > 0) reasons.push(`центральность ${Math.round(centralityNorm * 100)}%`);
      if (uncovered > 0) reasons.push('нет покрытия тестами');
      if (semanticChange > 0) reasons.push('семантические изменения');
      return {
        id: node.id,
        path: node.path,
        volatility: Math.round(volatilityNorm * 100) / 100,
        centrality: Math.round(centralityNorm * 100) / 100,
        uncovered,
        semanticChange,
        score,
        reasons,
      };
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  return {
    ...(input.since ? { since: input.since } : {}),
    weights,
    items,
    top: items.slice(0, 10),
  };
}
