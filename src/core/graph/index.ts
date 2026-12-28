import { baseId, collectDeclaredIds, extractAllReferences } from '../ids/index.js';
import type { ParsedDocument } from '../types/index.js';

export interface GraphNode {
  id: string;
  type?: string;
  path: string;
}

export interface GraphEdge {
  from: string;
  to: string;
}

export interface RequirementGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type GraphFormat = 'mermaid' | 'dot' | 'json';

/** Граф зависимостей: узлы — объявленные требования, рёбра — ссылки на другие требования. */
export function buildRequirementGraph(docs: ParsedDocument[]): RequirementGraph {
  const nodes = new Map<string, GraphNode>();
  for (const doc of docs) {
    for (const id of collectDeclaredIds(doc)) {
      const base = baseId(id);
      if (!nodes.has(base)) {
        nodes.set(base, {
          id: base,
          path: doc.path.split('#')[0] ?? doc.path,
          ...(doc.frontmatter?.type ? { type: doc.frontmatter.type } : {}),
        });
      }
    }
  }
  const edgeKeys = new Set<string>();
  const edges: GraphEdge[] = [];
  for (const doc of docs) {
    const sources = collectDeclaredIds(doc).map(baseId);
    if (sources.length === 0) continue;
    for (const ref of extractAllReferences(doc)) {
      const target = baseId(ref.id);
      if (!nodes.has(target)) continue;
      for (const from of sources) {
        if (from === target) continue;
        const key = `${from}->${target}`;
        if (!edgeKeys.has(key)) {
          edgeKeys.add(key);
          edges.push({ from, to: target });
        }
      }
    }
  }
  edges.sort((a, b) => `${a.from}->${a.to}`.localeCompare(`${b.from}->${b.to}`));
  return { nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)), edges };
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
