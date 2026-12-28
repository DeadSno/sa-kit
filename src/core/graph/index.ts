import {
  baseId,
  collectDeclaredIds,
  ID_TOKEN_REGEX,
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
      const targetRaw = String(rec.target ?? rec.id ?? rec.to ?? '');
      if (!targetRaw) continue;
      out.push({
        relation: normalizeRelation(String(rec.relation ?? rec.type ?? 'references')),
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
      const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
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

function mermaidId(id: string): string {
  return `n_${id.replace(/[^A-Za-z0-9]/g, '')}`;
}

export function formatGraph(graph: RequirementGraph, format: GraphFormat): string {
  if (format === 'json') return JSON.stringify(graph, null, 2);
  if (format === 'mermaid') {
    const lines = ['flowchart TD'];
    for (const node of graph.nodes) lines.push(`  ${mermaidId(node.id)}["${node.id}"]`);
    for (const edge of graph.edges)
      lines.push(`  ${mermaidId(edge.from)} --> ${mermaidId(edge.to)}`);
    return lines.join('\n');
  }
  const lines = ['digraph requirements {'];
  for (const node of graph.nodes) lines.push(`  "${node.id}";`);
  for (const edge of graph.edges) lines.push(`  "${edge.from}" -> "${edge.to}";`);
  lines.push('}');
  return lines.join('\n');
}
