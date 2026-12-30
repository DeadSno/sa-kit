import {
  baseId,
  collectDeclaredIds,
  idTokenRegex,
  type RelationType,
  resolveRelation,
} from '../ids/index.js';
import { acSectionRanges } from '../parser/index.js';
import type { ParsedDocument } from '../types/index.js';

/** F-30.1: тип узла графа трассировки. */
export type GraphNodeKind =
  | 'actor'
  | 'goal'
  | 'use-case'
  | 'user-story'
  | 'functional-requirement'
  | 'nfr'
  | 'business-rule'
  | 'acceptance'
  | 'test-case'
  | 'defect'
  | 'release'
  | 'adr'
  | 'term'
  | 'assumption'
  | 'risk'
  | 'requirement';

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  type?: string;
  path: string;
}

export type GraphRelation = RelationType;

export interface GraphEdge {
  from: string;
  to: string;
  relation: GraphRelation;
  source: 'frontmatter' | 'inline' | 'explicit-marker';
  /** Обязательность связи из frontmatter `relations` (F-30.1), если задана. */
  mandatory?: boolean;
  /** F-30.1: кардинальность связи из frontmatter или прозы, например `1..*`, `0..1`. */
  cardinality?: string;
}

export interface RequirementGraph {
  /** F-30.4: версия JSON-схемы графа (аддитивные поля не ломают потребителей). */
  schemaVersion: 1;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** F-30.4: предложение перенести inline-связь в frontmatter `relations` (без записи). */
export interface RelationMigrationProposal {
  path: string;
  from: string;
  relation: GraphRelation;
  to: string;
  source: 'inline' | 'explicit-marker';
}

/**
 * F-30.4: проецирует inline-связи графа в frontmatter `relations`.
 * Только значимые связи (не `references`) и ещё не объявленные во frontmatter.
 */
export function suggestFrontmatterRelations(
  docs: ParsedDocument[],
  graph: RequirementGraph,
): RelationMigrationProposal[] {
  const pathById = new Map(graph.nodes.map((n) => [n.id, n.path] as const));
  const declared = new Set<string>();
  for (const doc of docs) {
    const fmRel = frontmatterRelations(doc);
    const ids = collectDeclaredIds(doc).map(baseId);
    const supersedes = doc.frontmatter?.supersedes;
    for (const id of ids) {
      for (const r of fmRel) declared.add(`${id}|${r.relation}|${r.target}`);
      if (typeof supersedes === 'string' && supersedes.trim()) {
        declared.add(`${id}|supersedes|${baseId(supersedes.trim())}`);
      }
    }
  }
  const out: RelationMigrationProposal[] = [];
  for (const edge of graph.edges) {
    if (edge.source === 'frontmatter') continue;
    if (edge.relation === 'references') continue;
    const key = `${edge.from}|${edge.relation}|${edge.to}`;
    if (declared.has(key)) continue;
    const path = pathById.get(edge.from);
    if (!path) continue;
    out.push({
      path,
      from: edge.from,
      relation: edge.relation,
      to: edge.to,
      source: edge.source,
    });
  }
  return out.sort((a, b) =>
    `${a.path}|${a.relation}|${a.to}`.localeCompare(`${b.path}|${b.relation}|${b.to}`),
  );
}

export type GraphFormat = 'mermaid' | 'dot' | 'json';

const KIND_BY_TYPE: Record<string, GraphNodeKind> = {
  'user-story': 'user-story',
  'use-case': 'use-case',
  prd: 'functional-requirement',
  nfr: 'nfr',
  'business-rule': 'business-rule',
  actor: 'actor',
  goal: 'goal',
  'test-case': 'test-case',
  defect: 'defect',
  release: 'release',
  adr: 'adr',
  term: 'term',
  assumption: 'assumption',
  risk: 'risk',
  acceptance: 'acceptance',
  'acceptance-criteria': 'acceptance',
};

function kindOf(doc: ParsedDocument, id: string): GraphNodeKind {
  const fm = doc.frontmatter;
  // F-34.1: реестровый документ — вид узла по полю registry.
  const registry = typeof fm?.registry === 'string' ? fm.registry.toLowerCase() : undefined;
  const byRegistry: Record<string, GraphNodeKind> = {
    assumption: 'assumption',
    risk: 'risk',
    adr: 'adr',
    stakeholder: 'actor',
    constraint: 'requirement',
    question: 'requirement',
  };
  if (registry && byRegistry[registry]) return byRegistry[registry] as GraphNodeKind;
  const fmType = fm?.type;
  const fmId = fm?.id ? baseId(fm.id) : undefined;
  if (fmType && (!fmId || fmId === id)) {
    const byType = KIND_BY_TYPE[fmType.toLowerCase()];
    if (byType) return byType;
  }
  if (id.startsWith('US-')) return 'user-story';
  if (id.startsWith('UC-')) return 'use-case';
  if (id.startsWith('NFR-')) return 'nfr';
  if (id.startsWith('FR-')) return 'functional-requirement';
  if (id.startsWith('TC-')) return 'test-case';
  return 'requirement';
}

const KNOWN_RELATIONS = new Set<string>([
  'implements',
  'supersedes',
  'depends-on',
  'related',
  'covers',
  'verifies',
  'derives',
  'conflicts-with',
  'refines',
  'references',
]);

function normalizeRelation(raw: string): GraphRelation {
  const key = raw.trim().toLowerCase().replaceAll('_', '-');
  return (KNOWN_RELATIONS.has(key) ? key : 'references') as GraphRelation;
}

interface FrontmatterRelation {
  relation: GraphRelation;
  target: string;
  mandatory?: boolean;
  cardinality?: string;
}

/**
 * F-30.1: обязательность и кардинальность связи из прозы предложения вокруг ID.
 * Маркеры намеренно узкие (mandatory:/required:/обязательная связь/(mandatory),
 * `(1..*)`/`0..1`), чтобы обычный глагол «должен» в нормативных предложениях
 * не помечал каждую ссылку обязательной.
 */
function proseRelationMarks(
  beforeText: string,
  afterText: string,
): { mandatory?: boolean; cardinality?: string } {
  const both = `${beforeText} ${afterText}`;
  const mandatory =
    /\(mandatory\)|\bmandatory\s*:|\brequired\s*:|обязательн\w*\s+связ|обязательно\s+связан|required\s+relation/i.test(
      both,
    )
      ? true
      : undefined;
  const card =
    /\b([01])\.\.([01*])(?![\d*])|\b([01]):([01MN])(?![\dA-Za-z*])/.exec(afterText) ??
    /\b([01])\.\.([01*])(?![\d*])|\b([01]):([01MN])(?![\dA-Za-z*])/.exec(beforeText);
  const cardinality = card
    ? card[0].includes('..')
      ? `${card[1]}..${card[2]}`
      : `${card[3]}:${card[4]}`
    : undefined;
  return { ...(mandatory ? { mandatory } : {}), ...(cardinality ? { cardinality } : {}) };
}

/** F-30.1: связи из frontmatter `relations` (строки `relation:ID`/`ID` или объекты). */
function frontmatterRelations(doc: ParsedDocument): FrontmatterRelation[] {
  const raw = doc.frontmatter?.relations;
  if (!Array.isArray(raw)) return [];
  const out: FrontmatterRelation[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const m = /^([A-Za-z-]+)\s*:\s*(.+)$/.exec(entry.trim());
      if (m?.[1] && m[2] && /^[A-Z]{2,}/.test(m[2].trim())) {
        out.push({ relation: normalizeRelation(m[1]), target: baseId(m[2].trim()) });
      } else if (entry.trim()) {
        out.push({ relation: 'references', target: baseId(entry.trim()) });
      }
      continue;
    }
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      // P1-62: форма «метка связи — цель» одним объектом (`implements: FR-001`) —
      // цель из строкового значения не мета-ключа, а не только target/id/to.
      const labelled = Object.entries(rec).find(
        ([key, value]) =>
          !['relation', 'type', 'kind', 'mandatory', 'cardinality', 'target', 'id', 'to'].includes(
            key,
          ) &&
          typeof value === 'string' &&
          value.trim() !== '',
      );
      const targetRaw = String(rec.target ?? rec.id ?? rec.to ?? labelled?.[1] ?? '');
      if (!targetRaw) continue;
      out.push({
        // F-41: объектная форма «метка: цель» — метка и есть тип связи.
        relation: normalizeRelation(
          String(rec.relation ?? rec.type ?? labelled?.[0] ?? 'references'),
        ),
        target: baseId(targetRaw),
        ...(rec.mandatory === true ? { mandatory: true } : {}),
        ...(typeof rec.cardinality === 'string' && rec.cardinality.trim()
          ? { cardinality: rec.cardinality.trim() }
          : {}),
      });
    }
  }
  return out;
}

/** Граф зависимостей: типизированные узлы и рёбра (F-30.1). */
export function buildRequirementGraph(
  docs: ParsedDocument[],
  opts: { includeAc?: boolean } = {},
): RequirementGraph {
  const nodes = new Map<string, GraphNode>();
  for (const doc of docs) {
    for (const id of collectDeclaredIds(doc)) {
      const base = baseId(id);
      if (!nodes.has(base)) {
        nodes.set(base, {
          id: base,
          kind: kindOf(doc, base),
          path: doc.path.split('#')[0] ?? doc.path,
          ...(doc.frontmatter?.type ? { type: doc.frontmatter.type } : {}),
        });
      }
    }
  }
  // F-30.1: AC/Gherkin-узлы `ID.ACn` (опционально) — для impact/трассировки AC.
  const acCounts = new Map<string, number>();
  if (opts.includeAc) {
    for (const doc of docs) {
      const declared = collectDeclaredIds(doc);
      const reqId = declared.length > 0 ? baseId(declared[0] ?? '') : undefined;
      if (!reqId) continue;
      const lines = doc.source.split('\n');
      let count = 0;
      for (const range of acSectionRanges(doc)) {
        for (let idx = range.fromLine - 1; idx < range.toLine; idx++) {
          if (!/^\s*([-*]|(\d+)\.)\s+/.test(lines[idx] ?? '')) continue;
          count++;
          const acId = `${reqId}.AC${count}`;
          if (!nodes.has(acId)) {
            nodes.set(acId, {
              id: acId,
              kind: 'acceptance',
              path: doc.path.split('#')[0] ?? doc.path,
            });
          }
        }
      }
      if (count > 0) acCounts.set(reqId, Math.max(acCounts.get(reqId) ?? 0, count));
    }
  }

  const edgeKeys = new Set<string>();
  const edges: GraphEdge[] = [];
  const addEdge = (edge: GraphEdge): void => {
    if (edge.from === edge.to) return;
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) return;
    const key = `${edge.from}|${edge.to}|${edge.relation}|${edge.source}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push(edge);
  };

  for (const doc of docs) {
    const sources = collectDeclaredIds(doc).map(baseId);
    if (sources.length === 0) continue;
    const ownBase = sources[0];
    if (opts.includeAc && ownBase) {
      const acCount = acCounts.get(ownBase) ?? 0;
      for (let i = 1; i <= acCount; i++) {
        addEdge({ from: ownBase, to: `${ownBase}.AC${i}`, relation: 'derives', source: 'inline' });
      }
    }

    // Frontmatter: relations[] и supersedes — источник 'frontmatter'.
    const fmEdges: GraphEdge[] = frontmatterRelations(doc).map((r) => ({
      from: ownBase as string,
      to: r.target,
      relation: r.relation,
      source: 'frontmatter',
      ...(r.mandatory !== undefined ? { mandatory: r.mandatory } : {}),
      ...(r.cardinality !== undefined ? { cardinality: r.cardinality } : {}),
    }));
    const supersedes = doc.frontmatter?.supersedes;
    if (typeof supersedes === 'string' && supersedes.trim()) {
      fmEdges.push({
        from: ownBase as string,
        to: baseId(supersedes.trim()),
        relation: 'supersedes',
        source: 'frontmatter',
      });
    }
    for (const e of fmEdges) addEdge(e);

    // Сегментные ссылки: тип связи из прозы/явного маркера в предложении (как SA-STR-010).
    for (const segment of doc.segments) {
      const re = idTokenRegex(doc.idPrefixes);
      for (const m of segment.text.matchAll(re)) {
        if (m.index === undefined) continue;
        const target = baseId(m[0]);
        const beforeId = segment.text.slice(0, m.index);
        const sentenceStart =
          Math.max(
            beforeId.lastIndexOf('.'),
            beforeId.lastIndexOf('!'),
            beforeId.lastIndexOf('?'),
            beforeId.lastIndexOf(';'),
            beforeId.lastIndexOf('\n'),
          ) + 1;
        const windowText = beforeId.slice(sentenceStart);
        let sentenceEnd = segment.text.length;
        for (const sep of ['.', '!', '?', ';', '\n']) {
          let pos = segment.text.indexOf(sep, m.index + m[0].length);
          while (pos !== -1) {
            // F-30.1: точка внутри кардинальности/диапазона (`1..*`, `2.5`) — не конец предложения.
            const prevCh = segment.text[pos - 1] ?? '';
            const prev2Ch = segment.text[pos - 2] ?? '';
            const nextCh = segment.text[pos + 1] ?? '';
            const isRangeDot =
              sep === '.' &&
              ((/\d/.test(prevCh) && /[\d.*]/.test(nextCh)) ||
                (prevCh === '.' && /\d/.test(prev2Ch) && /[\d*]/.test(nextCh)));
            if (isRangeDot) {
              pos = segment.text.indexOf(sep, pos + 1);
              continue;
            }
            break;
          }
          if (pos !== -1 && pos < sentenceEnd) sentenceEnd = pos;
        }
        let afterText = segment.text.slice(m.index + m[0].length, sentenceEnd);
        if (ownBase) {
          const ownPos = afterText.indexOf(ownBase);
          if (ownPos >= 0) afterText = afterText.slice(0, ownPos);
        }
        const resolved = resolveRelation(windowText, afterText);
        const relation: GraphRelation = resolved.matched ? resolved.relation : 'references';
        const marks = proseRelationMarks(windowText, afterText);
        for (const from of sources) {
          addEdge({
            from,
            to: target,
            relation,
            source: resolved.explicit ? 'explicit-marker' : 'inline',
            ...marks,
          });
        }
      }
    }

    // Inline-code ссылки: окно глагола из исходной строки.
    for (const ref of doc.inlineRefs ?? []) {
      const target = baseId(ref.id);
      const lineText = doc.source.split('\n')[ref.range.start.line - 1] ?? '';
      const col = Math.max(0, ref.range.start.column - 1);
      const beforeLine = lineText.slice(0, col);
      const lineSentenceStart =
        Math.max(
          beforeLine.lastIndexOf('.'),
          beforeLine.lastIndexOf('!'),
          beforeLine.lastIndexOf('?'),
          beforeLine.lastIndexOf(';'),
        ) + 1;
      const windowText = beforeLine.slice(lineSentenceStart);
      let afterText = lineText.slice(col + ref.id.length);
      const dotPos = (() => {
        const found = afterText.search(/[.!?;]/);
        if (found < 1) return found;
        // Точка в `1..*` после ID — не конец предложения (тот же приём, что выше).
        const prev = afterText[found - 1] ?? '';
        const prev2 = afterText[found - 2] ?? '';
        const next = afterText[found + 1] ?? '';
        const isRangeDot =
          (/\d/.test(prev) && /[\d.*]/.test(next)) ||
          (prev === '.' && /\d/.test(prev2) && /[\d*]/.test(next));
        return isRangeDot ? afterText.slice(found + 1).search(/[.!?;]/) + found + 1 : found;
      })();
      if (dotPos >= 0) afterText = afterText.slice(0, dotPos);
      if (ownBase) {
        const ownPos = afterText.indexOf(ownBase);
        if (ownPos >= 0) afterText = afterText.slice(0, ownPos);
      }
      const resolved = resolveRelation(windowText, afterText);
      const relation: GraphRelation = resolved.matched ? resolved.relation : 'references';
      const marks = proseRelationMarks(windowText, afterText);
      for (const from of sources) {
        addEdge({
          from,
          to: target,
          relation,
          source: resolved.explicit ? 'explicit-marker' : 'inline',
          ...marks,
        });
      }
    }
  }

  edges.sort((a, b) =>
    `${a.from}->${a.to}|${a.relation}`.localeCompare(`${b.from}->${b.to}|${b.relation}`),
  );
  return {
    schemaVersion: 1,
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    edges,
  };
}

/**
 * F-30.3: транзитивный impact — все узлы, достижимые из id по обратным рёбрам
 * (кто зависит/реализует/ссылается на изменённый узел), по слоям (hop → ids).
 */
export function graphImpact(
  graph: RequirementGraph,
  id: string,
): { id: string; distance: number }[] {
  // AC-узел (`ID.ACn`) существует в графе как есть; иначе нормализуем до baseId.
  const base = graph.nodes.some((n) => n.id === id) ? id : baseId(id);
  const reverse = new Map<string, string[]>();
  for (const e of graph.edges) {
    const list = reverse.get(e.to) ?? [];
    list.push(e.from);
    reverse.set(e.to, list);
  }
  const seen = new Map<string, number>([[base, 0]]);
  const queue: string[] = [base];
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    const dist = seen.get(cur) ?? 0;
    for (const prev of reverse.get(cur) ?? []) {
      if (!seen.has(prev)) {
        seen.set(prev, dist + 1);
        queue.push(prev);
      }
    }
  }
  return [...seen.entries()]
    .filter(([node]) => node !== base)
    .map(([node, distance]) => ({ id: node, distance }))
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
}

/** F-30.3: циклы в подграфе выбранных типов связей (DFS, каждый цикл — путь). */
export function findGraphCycles(graph: RequirementGraph, relations?: GraphRelation[]): string[][] {
  const allowed = relations && relations.length > 0 ? new Set(relations) : undefined;
  const adj = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (allowed && !allowed.has(e.relation)) continue;
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
  }
  const cycles: string[][] = [];
  const seenKeys = new Set<string>();
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const visit = (node: string): void => {
    state.set(node, 'visiting');
    stack.push(node);
    for (const next of adj.get(node) ?? []) {
      if (state.get(next) === 'visiting') {
        const start = stack.indexOf(next);
        const cycle = [...stack.slice(start), next];
        const key = cycle.join('->');
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          cycles.push(cycle);
        }
      } else if (!state.has(next)) {
        visit(next);
      }
    }
    stack.pop();
    state.set(node, 'done');
  };
  for (const node of graph.nodes) {
    if (!state.has(node.id)) visit(node.id);
  }
  return cycles;
}

/**
 * F-30.4: добавляет предложенные связи в frontmatter `relations` (YAML-список строк
 * `relation:target`), сохраняя остальной текст. Возвращает null, если frontmatter нет
 * или добавлять нечего.
 */
export function applyFrontmatterRelations(
  source: string,
  proposals: Pick<RelationMigrationProposal, 'relation' | 'to'>[],
): string | null {
  if (proposals.length === 0) return null;
  const lines = source.split('\n');
  if (lines[0]?.trim() !== '---') return null;
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === '---') {
      close = i;
      break;
    }
  }
  if (close < 0) return null;
  // Ищем существующий блок relations: верхнеуровневый ключ `relations:`.
  let relIdx = -1;
  for (let i = 1; i < close; i++) {
    if (/^relations\s*:/i.test(lines[i] ?? '')) {
      relIdx = i;
      break;
    }
  }
  if (relIdx >= 0) {
    // Дописываем в конец блока relations (строки с отступом или элементы списка).
    const isRelLine = (l: string | undefined): boolean =>
      l === undefined || l === '' || /^\s+/.test(l) || /^\s*-/.test(l);
    let insertAt = relIdx + 1;
    while (insertAt < close && isRelLine(lines[insertAt])) {
      if ((lines[insertAt] ?? '').trim() === '') break;
      insertAt++;
    }
    // Если существующий список без отступа (`- implements:FR-01`) — пишем в том же стиле.
    const firstItem = lines[relIdx + 1] ?? '';
    const indent = /^\s*-/.test(firstItem) ? (firstItem.match(/^\s*/)?.[0] ?? '') : '  ';
    const styledEntries = proposals.map((p) => `${indent}- ${p.relation}:${p.to}`);
    lines.splice(insertAt, 0, ...styledEntries);
    return lines.join('\n');
  }
  lines.splice(close, 0, 'relations:', ...proposals.map((p) => `  - ${p.relation}:${p.to}`));
  return lines.join('\n');
}

/** F-30.2 (остаток): diff текущего графа с baseline-графом прошлого прогона. */
export interface RequirementGraphDiff {
  addedNodes: GraphNode[];
  removedNodes: GraphNode[];
  addedEdges: GraphEdge[];
  removedEdges: GraphEdge[];
  /** Та же пара (from,to,relation), но изменились mandatory/cardinality. */
  changedEdges: {
    from: string;
    to: string;
    relation: GraphRelation;
    before: GraphEdge;
    after: GraphEdge;
  }[];
  newCycles: string[][];
  resolvedCycles: string[][];
}

const DIFF_CYCLE_RELATIONS: GraphRelation[] = ['supersedes', 'depends-on', 'refines'];

/** Ключ цикла без зависимости от точки старта обхода (вращения пути эквивалентны). */
function cycleKey(cycle: string[]): string {
  const body =
    cycle.length > 1 && cycle[0] === cycle[cycle.length - 1] ? cycle.slice(0, -1) : cycle;
  if (body.length === 0) return '';
  let best = '';
  for (let i = 0; i < body.length; i++) {
    const rotated = [...body.slice(i), ...body.slice(0, i)].join('->');
    if (i === 0 || rotated < best) best = rotated;
  }
  return best;
}

function edgeKey(e: { from: string; to: string; relation: string }): string {
  return `${e.from}|${e.to}|${e.relation}`;
}

export function diffRequirementGraphs(
  baseline: RequirementGraph,
  current: RequirementGraph,
): RequirementGraphDiff {
  const baseNodes = new Map(baseline.nodes.map((n) => [n.id, n] as const));
  const curNodes = new Map(current.nodes.map((n) => [n.id, n] as const));
  const addedNodes = current.nodes.filter((n) => !baseNodes.has(n.id));
  const removedNodes = baseline.nodes.filter((n) => !curNodes.has(n.id));

  const baseEdges = new Map<string, GraphEdge>();
  for (const e of baseline.edges) if (!baseEdges.has(edgeKey(e))) baseEdges.set(edgeKey(e), e);
  const curEdges = new Map<string, GraphEdge>();
  for (const e of current.edges) if (!curEdges.has(edgeKey(e))) curEdges.set(edgeKey(e), e);
  const addedEdges: GraphEdge[] = [];
  const changedEdges: RequirementGraphDiff['changedEdges'] = [];
  for (const e of current.edges) {
    const before = baseEdges.get(edgeKey(e));
    if (!before) {
      if (!addedEdges.some((x) => edgeKey(x) === edgeKey(e))) addedEdges.push(e);
    } else if (before.mandatory !== e.mandatory || before.cardinality !== e.cardinality) {
      if (!changedEdges.some((x) => edgeKey(x) === edgeKey(e))) {
        changedEdges.push({ from: e.from, to: e.to, relation: e.relation, before, after: e });
      }
    }
  }
  const removedEdges = baseline.edges.filter(
    (e, idx) =>
      !curEdges.has(edgeKey(e)) &&
      baseline.edges.findIndex((x) => edgeKey(x) === edgeKey(e)) === idx,
  );

  const baseCycles = findGraphCycles(baseline, DIFF_CYCLE_RELATIONS);
  const curCycles = findGraphCycles(current, DIFF_CYCLE_RELATIONS);
  const baseKeys = new Map(baseCycles.map((c) => [cycleKey(c), c] as const));
  const curKeys = new Map(curCycles.map((c) => [cycleKey(c), c] as const));
  const newCycles = curCycles.filter((c) => !baseKeys.has(cycleKey(c)));
  const resolvedCycles = baseCycles.filter((c) => !curKeys.has(cycleKey(c)));

  const byNode = (a: GraphNode, b: GraphNode): number => a.id.localeCompare(b.id);
  const byEdge = (a: GraphEdge, b: GraphEdge): number => edgeKey(a).localeCompare(edgeKey(b));
  return {
    addedNodes: [...addedNodes].sort(byNode),
    removedNodes: [...removedNodes].sort(byNode),
    addedEdges: [...addedEdges].sort(byEdge),
    removedEdges: [...removedEdges].sort(byEdge),
    changedEdges: changedEdges.sort((a, b) => edgeKey(a).localeCompare(edgeKey(b))),
    newCycles: newCycles.sort((a, b) => cycleKey(a).localeCompare(cycleKey(b))),
    resolvedCycles: resolvedCycles.sort((a, b) => cycleKey(a).localeCompare(cycleKey(b))),
  };
}

/**
 * F-30.2 (остаток): разбор baseline-графа из JSON (`graph --format json`).
 * Невалидная структура — ошибка с указанием источника, а не молча пустой граф.
 */
export function parseRequirementGraph(raw: unknown, source = 'baseline-граф'): RequirementGraph {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${source}: ожидается JSON-объект графа с полями nodes и edges`);
  }
  const rec = raw as Record<string, unknown>;
  if (rec.schemaVersion !== undefined && rec.schemaVersion !== 1) {
    throw new Error(
      `${source}: неподдерживаемая schemaVersion ${String(rec.schemaVersion)} (ожидается 1)`,
    );
  }
  if (!Array.isArray(rec.nodes)) throw new Error(`${source}: отсутствует массив nodes`);
  if (!Array.isArray(rec.edges)) throw new Error(`${source}: отсутствует массив edges`);
  const kinds = new Set<string>([
    'actor',
    'goal',
    'use-case',
    'user-story',
    'functional-requirement',
    'nfr',
    'business-rule',
    'acceptance',
    'test-case',
    'defect',
    'release',
    'adr',
    'term',
    'assumption',
    'risk',
    'requirement',
  ]);
  const nodes: GraphNode[] = [];
  for (const [idx, n] of rec.nodes.entries()) {
    if (!n || typeof n !== 'object')
      throw new Error(`${source}: nodes[${idx}] не является объектом`);
    const nodeRec = n as Record<string, unknown>;
    const id = typeof nodeRec.id === 'string' ? nodeRec.id.trim() : '';
    if (!id) throw new Error(`${source}: nodes[${idx}] без поля id`);
    const kindRaw = typeof nodeRec.kind === 'string' ? nodeRec.kind : 'requirement';
    const kind = (kinds.has(kindRaw) ? kindRaw : 'requirement') as GraphNodeKind;
    nodes.push({
      id,
      kind,
      path: typeof nodeRec.path === 'string' ? nodeRec.path : '',
      ...(typeof nodeRec.type === 'string' ? { type: nodeRec.type } : {}),
    });
  }
  const sources = new Set(['frontmatter', 'inline', 'explicit-marker']);
  const edges: GraphEdge[] = [];
  for (const [idx, e] of rec.edges.entries()) {
    if (!e || typeof e !== 'object')
      throw new Error(`${source}: edges[${idx}] не является объектом`);
    const edgeRec = e as Record<string, unknown>;
    const from = typeof edgeRec.from === 'string' ? edgeRec.from.trim() : '';
    const to = typeof edgeRec.to === 'string' ? edgeRec.to.trim() : '';
    if (!from || !to) throw new Error(`${source}: edges[${idx}] без полей from/to`);
    const relation = normalizeRelation(
      typeof edgeRec.relation === 'string' ? edgeRec.relation : 'references',
    );
    const srcRaw = typeof edgeRec.source === 'string' ? edgeRec.source : 'inline';
    edges.push({
      from,
      to,
      relation,
      source: (sources.has(srcRaw) ? srcRaw : 'inline') as GraphEdge['source'],
      ...(edgeRec.mandatory === true ? { mandatory: true } : {}),
      ...(typeof edgeRec.cardinality === 'string' && edgeRec.cardinality.trim()
        ? { cardinality: edgeRec.cardinality.trim() }
        : {}),
    });
  }
  return { schemaVersion: 1, nodes, edges };
}

/** P2-105: Mermaid-подпись — специальные символы кодируются entity-кодами `#NNN;`,
 * чтобы кавычки, `]`, `;`, `<` из враждебного ID не могли выйти из `"..."`. */
function mermaidLabel(s: string): string {
  return s
    .replace(/[^\p{L}\p{N}\s._ -]/gu, (ch) => `#${ch.codePointAt(0)};`)
    .replace(/\r\n|\r|\n/g, '<br/>');
}

/** P2-105: строковый литерал DOT — экранируем `\`, `"` и переводы строк. */
function dotString(s: string): string {
  return s
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n');
}

export function formatGraph(graph: RequirementGraph, format: GraphFormat): string {
  if (format === 'json') return JSON.stringify(graph, null, 2);
  if (format === 'mermaid') {
    // P2-105: разные ID (`FR-01` и `FR_01`) не должны схлопываться в один узел;
    // для обычных ID суффикс не нужен, сохраняем прежние имена `n_US001` и т.п.
    const assigned = new Map<string, string>();
    const used = new Set<string>();
    const idOf = (id: string): string => {
      const known = assigned.get(id);
      if (known !== undefined) return known;
      const base = `n_${id.replace(/[^A-Za-z0-9]/g, '')}`;
      let unique = base || 'n_node';
      for (let i = 2; used.has(unique); i++) unique = `${base}_${i}`;
      assigned.set(id, unique);
      used.add(unique);
      return unique;
    };
    const lines = ['flowchart TD'];
    for (const node of graph.nodes) lines.push(`  ${idOf(node.id)}["${mermaidLabel(node.id)}"]`);
    for (const edge of graph.edges) lines.push(`  ${idOf(edge.from)} --> ${idOf(edge.to)}`);
    return lines.join('\n');
  }
  const lines = ['digraph requirements {'];
  for (const node of graph.nodes) lines.push(`  "${dotString(node.id)}";`);
  for (const edge of graph.edges)
    lines.push(`  "${dotString(edge.from)}" -> "${dotString(edge.to)}";`);
  lines.push('}');
  return lines.join('\n');
}

/**
 * F-47.2: risk hotspots — узлы с наибольшей степенью (центральность по числу
 * различных соседей in+out): изменения в них затрагивают больше всего связей.
 */
export function graphHotspots(
  graph: RequirementGraph,
  limit = 10,
): { id: string; degree: number; inDegree: number; outDegree: number }[] {
  const incoming = new Map<string, Set<string>>();
  const outgoing = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, key: string, value: string): void => {
    const set = m.get(key) ?? new Set<string>();
    set.add(value);
    m.set(key, set);
  };
  for (const e of graph.edges) {
    add(outgoing, e.from, e.to);
    add(incoming, e.to, e.from);
  }
  return graph.nodes
    .map((n) => ({
      id: n.id,
      outDegree: outgoing.get(n.id)?.size ?? 0,
      inDegree: incoming.get(n.id)?.size ?? 0,
      degree: (outgoing.get(n.id)?.size ?? 0) + (incoming.get(n.id)?.size ?? 0),
    }))
    .sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id))
    .slice(0, Math.max(1, limit));
}

/**
 * F-47.2: what-if «удалить узел» — осиротевшие соседи (все их связи вели только
 * через удаляемый узел) и затронутые зависимые/зависимости числом.
 */
export function graphWhatIfRemove(
  graph: RequirementGraph,
  id: string,
): {
  removed: string;
  orphaned: string[];
  affectedDependents: string[];
  affectedDependencies: string[];
} {
  const base = graph.nodes.some((n) => n.id === id) ? id : baseId(id);
  if (!graph.nodes.some((n) => n.id === base)) {
    throw new Error(`Узел графа не найден: ${id}`);
  }
  const incomingFrom = new Map<string, Set<string>>();
  const outgoingTo = new Map<string, Set<string>>();
  for (const e of graph.edges) {
    const inc = incomingFrom.get(e.to) ?? new Set<string>();
    inc.add(e.from);
    incomingFrom.set(e.to, inc);
    const out = outgoingTo.get(e.from) ?? new Set<string>();
    out.add(e.to);
    outgoingTo.set(e.from, out);
  }
  const dependents = [...(incomingFrom.get(base) ?? [])].sort();
  const dependencies = [...(outgoingTo.get(base) ?? [])].sort();
  const orphaned = new Set<string>();
  for (const dep of dependencies) {
    const sources = incomingFrom.get(dep) ?? new Set<string>();
    if ([...sources].every((s) => s === base)) orphaned.add(dep);
  }
  for (const dep of dependents) {
    const targets = outgoingTo.get(dep) ?? new Set<string>();
    if ([...targets].every((t) => t === base)) orphaned.add(dep);
  }
  orphaned.delete(base);
  return {
    removed: base,
    orphaned: [...orphaned].sort(),
    affectedDependents: dependents,
    affectedDependencies: dependencies,
  };
}

/**
 * F-47.3: выбор тестов по impact — TC-узлы в транзитивном обратном конусе
 * изменения плюс готовые команды pytest/jest.
 */
export function graphTestSelection(
  graph: RequirementGraph,
  id: string,
): { forId: string; tests: string[]; pytest: string | null; jest: string | null } {
  const impacted = graphImpact(graph, id);
  const impactedIds = new Set(impacted.map((x) => x.id));
  const testNodes = graph.nodes.filter((n) => n.kind === 'test-case' || /^TC-/.test(n.id));
  const tests = testNodes
    .filter((n) => impactedIds.has(n.id))
    .map((n) => n.id)
    .sort();
  const pytest =
    tests.length > 0 ? `pytest -k "${tests.map((t) => t.toLowerCase()).join(' or ')}"` : null;
  const paths = [
    ...new Set(
      testNodes.filter((n) => impactedIds.has(n.id)).map((n) => n.path.split('#')[0] ?? n.path),
    ),
  ].sort();
  const jest = paths.length > 0 ? `npx jest --findRelatedTests ${paths.join(' ')}` : null;
  return { forId: id, tests, pytest, jest };
}

export type GraphQueryMode = 'impact' | 'deps' | 'without' | 'cycles' | 'orphans' | 'hotspots';

export interface GraphQueryResult {
  query: string;
  mode: GraphQueryMode;
  nodes: string[];
  cycles?: string[][];
  hotspots?: ReturnType<typeof graphHotspots>;
}

/**
 * F-47.1: GQL-lite над графом. Формы:
 * `impact <ID>` · `deps <ID>` · `without <PATTERN> <RELATION|any> <PATTERN>` ·
 * `cycles [RELATION]` · `orphans` · `hotspots [N]`.
 * PATTERN — регулярка по ID узла без пробелов (например `^FR-`).
 */
export function queryGraph(graph: RequirementGraph, query: string): GraphQueryResult {
  const parts = query.trim().split(/\s+/).filter(Boolean);
  const head = (parts[0] ?? '').toLowerCase();
  const patternOf = (token: string): RegExp => {
    try {
      return new RegExp(token, 'u');
    } catch (err) {
      throw new Error(
        `Некорректная регулярка «${token}» в запросе графа: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };
  if (head === 'impact' && parts[1]) {
    return {
      query,
      mode: 'impact',
      nodes: graphImpact(graph, parts[1]).map((x) => x.id),
    };
  }
  if (head === 'deps' && parts[1]) {
    const base = graph.nodes.some((n) => n.id === parts[1])
      ? (parts[1] as string)
      : baseId(parts[1]);
    const adj = new Map<string, string[]>();
    for (const e of graph.edges) {
      const list = adj.get(e.from) ?? [];
      list.push(e.to);
      adj.set(e.from, list);
    }
    const seen = new Set<string>([base]);
    const queue = [base];
    while (queue.length > 0) {
      const cur = queue.shift() as string;
      for (const next of adj.get(cur) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    seen.delete(base);
    return { query, mode: 'deps', nodes: [...seen].sort() };
  }
  if (head === 'without' && parts[1] && parts[2] && parts[3]) {
    const sourceRe = patternOf(parts[1]);
    const relation = parts[2];
    const targetRe = patternOf(parts[3]);
    const covered = new Set<string>();
    for (const e of graph.edges) {
      if (relation !== 'any' && e.relation !== relation) continue;
      if (targetRe.test(e.to)) covered.add(e.from);
      if (targetRe.test(e.from)) covered.add(e.to);
    }
    return {
      query,
      mode: 'without',
      nodes: graph.nodes
        .map((n) => n.id)
        .filter((id) => sourceRe.test(id) && !covered.has(id))
        .sort(),
    };
  }
  if (head === 'cycles') {
    const relations = parts[1] ? [parts[1] as GraphRelation] : undefined;
    const cycles = findGraphCycles(graph, relations);
    return {
      query,
      mode: 'cycles',
      nodes: [...new Set(cycles.flat())].sort(),
      cycles,
    };
  }
  if (head === 'orphans') {
    const touched = new Set<string>();
    for (const e of graph.edges) {
      touched.add(e.from);
      touched.add(e.to);
    }
    return {
      query,
      mode: 'orphans',
      nodes: graph.nodes
        .map((n) => n.id)
        .filter((id) => !touched.has(id))
        .sort(),
    };
  }
  if (head === 'hotspots') {
    const limit = parts[1] !== undefined ? Number(parts[1]) : 10;
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`Некорректный лимит hotspots «${parts[1]}»: ожидается целое ≥1`);
    }
    const hotspots = graphHotspots(graph, limit);
    return { query, mode: 'hotspots', nodes: hotspots.map((h) => h.id), hotspots };
  }
  throw new Error(
    `Неподдерживаемый запрос графа «${query}»: ожидается impact <ID> | deps <ID> | without <PATTERN> <RELATION|any> <PATTERN> | cycles [RELATION] | orphans | hotspots [N]`,
  );
}
