import { buildRequirementGraph, formatGraph, parseDocument } from '../../src/core/index.js';

const wrap = (id: string, type: string, body: string): string => `---
id: ${id}
type: ${type}
title: T
status: draft
---

# T

${body}

## Критерии приёмки

- AC1: done

## Негативный сценарий

Ошибка ввода.
`;

describe('requirement graph (F-11)', () => {
  const docs = [
    parseDocument('us.md', wrap('US-001', 'user-story', 'Реализует FR-01.')),
    parseDocument('fr.md', wrap('FR-01', 'prd', 'Зависит от NFR-01.')),
    parseDocument('nfr.md', wrap('NFR-01', 'nfr', 'Без ссылок наружу.')),
  ];

  it('строит цепочку US→FR→NFR и игнорирует отсутствующие цели и само-ссылки', () => {
    const graph = buildRequirementGraph(docs);
    expect(graph.nodes.map((n) => n.id)).toEqual(['FR-01', 'NFR-01', 'US-001']);
    expect(graph.edges).toEqual([
      { from: 'FR-01', to: 'NFR-01' },
      { from: 'US-001', to: 'FR-01' },
    ]);
  });

  it('P2-63: inline-code ссылка даёт ребро графа', () => {
    const inlineDocs = [
      parseDocument('us.md', wrap('US-001', 'user-story', 'Реализует `FR-01`.')),
      parseDocument('fr.md', wrap('FR-01', 'prd', 'Текст.')),
    ];
    expect(buildRequirementGraph(inlineDocs).edges).toEqual([{ from: 'US-001', to: 'FR-01' }]);
  });

  it('форматы mermaid/dot/json', () => {
    const graph = buildRequirementGraph(docs);
    const mermaid = formatGraph(graph, 'mermaid');
    expect(mermaid).toContain('flowchart TD');
    expect(mermaid).toContain('n_US001 --> n_FR01');
    const dot = formatGraph(graph, 'dot');
    expect(dot).toContain('digraph requirements');
    expect(dot).toContain('"US-001" -> "FR-01";');
    const json = JSON.parse(formatGraph(graph, 'json')) as { nodes: unknown[]; edges: unknown[] };
    expect(json.nodes).toHaveLength(3);
    expect(json.edges).toHaveLength(2);
  });
});
