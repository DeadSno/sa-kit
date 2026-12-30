import type { RequirementGraph } from '../graph/index.js';

/**
 * F-55.2: импорт диаграмм как узлов/рёбер графа требований.
 * Поддерживаются BPMN XML (Camunda), draw.io (mxfile XML),
 * Structurizr DSL и текстовые IDEF0/IDEF1X-списки. Парсинг только regex/строки,
 * без внешних зависимостей и XML-парсера.
 */

export interface DiagramImportResult {
  nodes: RequirementGraph['nodes'];
  edges: RequirementGraph['edges'];
}

const attr = (tagBegin: string, name: string): string | undefined =>
  new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tagBegin)?.[1] ??
  new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i').exec(tagBegin)?.[1];

const decodeXml = (s: string): string =>
  s
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replace(/\s+/g, ' ')
    .trim();

/** BPMN 2.0 XML: flow-узлы (task/event/gateway) и sequenceFlow. */
export function parseBpmnDiagram(xml: string): DiagramImportResult {
  const nodes: RequirementGraph['nodes'] = [];
  const edges: RequirementGraph['edges'] = [];
  const nodeTags =
    /<(?:bpmn2?:)?(startEvent|endEvent|task|userTask|serviceTask|scriptTask|manualTask|businessRuleTask|sendTask|receiveTask|callActivity|subProcess|exclusiveGateway|parallelGateway|inclusiveGateway|eventBasedGateway|complexGateway|intermediateCatchEvent|intermediateThrowEvent|boundaryEvent)\b([^>]*)>/g;
  let m: RegExpExecArray | null = nodeTags.exec(xml);
  while (m !== null) {
    const id = attr(m[0] ?? '', 'id');
    if (id) {
      const name = decodeXml(attr(m[0] ?? '', 'name') ?? id);
      nodes.push({
        id,
        kind: m[1]?.endsWith('Gateway') ? 'actor' : 'requirement',
        path: `diagram:${name}`,
      });
    }
    m = nodeTags.exec(xml);
  }
  const flowRe = /<(?:bpmn2?:)?sequenceFlow\b([^>]*)>/g;
  let f: RegExpExecArray | null = flowRe.exec(xml);
  while (f !== null) {
    const source = attr(f[0] ?? '', 'sourceRef');
    const target = attr(f[0] ?? '', 'targetRef');
    if (source && target) {
      edges.push({ from: source, to: target, relation: 'depends-on', source: 'inline' });
    }
    f = flowRe.exec(xml);
  }
  return { nodes, edges };
}

/** draw.io mxfile: mxCell с value (кроме пустых) и рёбра source→target. */
export function parseDrawIoDiagram(xml: string): DiagramImportResult {
  const nodes: RequirementGraph['nodes'] = [];
  const edges: RequirementGraph['edges'] = [];
  const cells: { id: string; label: string; source?: string; target?: string }[] = [];
  const cellRe = /<mxCell\b([^>]*?)>/g;
  let m: RegExpExecArray | null = cellRe.exec(xml);
  const ids = new Set<string>();
  while (m !== null) {
    const begin = m[0] ?? '';
    const id = attr(begin, 'id');
    if (id) {
      const value = decodeXml((attr(begin, 'value') ?? '').replace(/<[^>]+>/g, ' '));
      const source = attr(begin, 'source');
      const target = attr(begin, 'target');
      cells.push({ id, label: value || id, source, target });
      ids.add(id);
    }
    m = cellRe.exec(xml);
  }
  for (const cell of cells) {
    if (cell.source && cell.target) {
      edges.push({ from: cell.source, to: cell.target, relation: 'depends-on', source: 'inline' });
    } else if (cell.label) {
      nodes.push({ id: cell.id, kind: 'requirement', path: `diagram:${cell.label}` });
    }
  }
  return { nodes, edges };
}

/** Structurizr DSL: system/container/component/person + `->` связи. */
export function parseStructurizrDsl(source: string): DiagramImportResult {
  const nodes: RequirementGraph['nodes'] = [];
  const edges: RequirementGraph['edges'] = [];
  const elementRe = /^\s*(\w+)\s*=\s*(person|softwareSystem|container|component)\s+"([^"]*)"/gm;
  let m: RegExpExecArray | null = elementRe.exec(source);
  const declared = new Map<string, string>();
  while (m !== null) {
    const alias = m[1] ?? '';
    const kind = m[2] ?? '';
    const label = m[3] ?? alias;
    declared.set(alias, label);
    nodes.push({
      id: alias,
      kind: kind === 'person' ? 'actor' : 'requirement',
      path: `diagram:${label}`,
    });
    m = elementRe.exec(source);
  }
  const relRe = /^\s*(\w+)\s*->\s*(\w+)\b/gm;
  let r: RegExpExecArray | null = relRe.exec(source);
  while (r !== null) {
    const from = r[1] ?? '';
    const to = r[2] ?? '';
    if (from && to && from !== to) {
      edges.push({ from, to, relation: 'depends-on', source: 'inline' });
    }
    r = relRe.exec(source);
  }
  void declared;
  return { nodes, edges };
}

/** Текстовый IDEF0/IDEF1X: строки `A0 Описание` / `ENTITY Фаза` / стрелки. */
export function parseIdefText(source: string): DiagramImportResult {
  const nodes: RequirementGraph['nodes'] = [];
  const edges: RequirementGraph['edges'] = [];
  const seen = new Set<string>();
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    const ent = /^(?:ENTITY|СУЩНОСТЬ)\s+(.+)$/i.exec(line);
    const act = /^A?(\d+(?:\.\d+)*)\s+(.+)$/.exec(line);
    const label = ent?.[1]?.trim() ?? act?.[2]?.trim();
    if (!label) continue;
    const id = (ent?.[1] ? `IDEF1X-${label}` : `IDEF0-${act?.[1] ?? ''}`).replace(/\s+/g, '-');
    if (seen.has(id)) continue;
    seen.add(id);
    nodes.push({ id, kind: 'requirement', path: `diagram:${label}` });
  }
  const arrow = /(\S+)\s*(?:->|-->|=>)\s*(\S+)/g;
  let m: RegExpExecArray | null = arrow.exec(source);
  while (m !== null) {
    const from = m[1] ?? '';
    const to = m[2] ?? '';
    if (from && to && nodes.some((n) => n.id === from) && nodes.some((n) => n.id === to)) {
      edges.push({ from, to, relation: 'depends-on', source: 'inline' });
    }
    m = arrow.exec(source);
  }
  return { nodes, edges };
}

/** Автоопределение формата диаграммы по содержимому. */
export function parseDiagram(source: string): DiagramImportResult & { format: string } {
  if (/mxfile|mxCell/.test(source)) return { format: 'drawio', ...parseDrawIoDiagram(source) };
  if (/definitions|process|sequenceFlow/.test(source) && /<[^>]+>/.test(source))
    return { format: 'bpmn', ...parseBpmnDiagram(source) };
  if (/workspace\s*\{|softwareSystem\s+"|container\s+"/.test(source))
    return { format: 'structurizr', ...parseStructurizrDsl(source) };
  return { format: 'idef', ...parseIdefText(source) };
}

/** Слить граф требований с импортированной диаграммой (идемпотентно по id пары). */
export function mergeDiagramIntoGraph(
  graph: RequirementGraph,
  diagram: DiagramImportResult,
): RequirementGraph {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const nodes = [...graph.nodes];
  for (const node of diagram.nodes) {
    if (!nodeIds.has(node.id)) {
      nodes.push(node);
      nodeIds.add(node.id);
    }
  }
  const edgeKeys = new Set(graph.edges.map((e) => `${e.from}->${e.to}|${e.relation}`));
  const edges = [...graph.edges];
  for (const edge of diagram.edges) {
    // P1-65: сохраняем инвариант buildRequirementGraph — только рёбра между
    // существующими узлами, без петель.
    if (edge.from === edge.to || !nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    const key = `${edge.from}->${edge.to}|${edge.relation}`;
    if (!edgeKeys.has(key)) {
      edges.push(edge);
      edgeKeys.add(key);
    }
  }
  return {
    schemaVersion: graph.schemaVersion,
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) =>
      `${a.from}->${a.to}|${a.relation}`.localeCompare(`${b.from}->${b.to}|${b.relation}`),
    ),
  };
}
