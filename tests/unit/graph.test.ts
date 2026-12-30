import {
  applyFrontmatterRelations,
  buildRequirementGraph,
  diffRequirementGraphs,
  findGraphCycles,
  formatGraph,
  graphHotspots,
  graphImpact,
  graphTestSelection,
  graphWhatIfRemove,
  parseDocument,
  parseRequirementGraph,
  queryGraph,
  suggestFrontmatterRelations,
} from '../../src/core/index.js';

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
      { from: 'FR-01', to: 'NFR-01', relation: 'depends-on', source: 'inline' },
      { from: 'US-001', to: 'FR-01', relation: 'implements', source: 'inline' },
    ]);
    expect(graph.nodes.find((n) => n.id === 'US-001')?.kind).toBe('user-story');
    expect(graph.nodes.find((n) => n.id === 'FR-01')?.kind).toBe('functional-requirement');
  });

  it('F-30.1: frontmatter relations/supersedes и явный маркер дают типизированные рёбра', () => {
    const relDocs = [
      parseDocument(
        'us.md',
        '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nrelations:\n  - relation: depends-on\n    target: FR-01\n    mandatory: true\n  - implements:FR-02\n  - verifies: FR-04\nsupersedes: FR-03\n---\n\n# T\n\nТекст без ссылок.\n',
      ),
      parseDocument('fr.md', wrap('FR-01', 'prd', 'Текст.')),
      parseDocument('fr2.md', wrap('FR-02', 'prd', 'Текст.')),
      parseDocument('fr3.md', wrap('FR-03', 'prd', 'Текст.')),
      parseDocument('fr4.md', wrap('FR-04', 'prd', 'Текст.')),
    ];
    const graph = buildRequirementGraph(relDocs);
    expect(graph.edges).toContainEqual({
      from: 'US-001',
      to: 'FR-01',
      relation: 'depends-on',
      source: 'frontmatter',
      mandatory: true,
    });
    expect(graph.edges).toContainEqual({
      from: 'US-001',
      to: 'FR-02',
      relation: 'implements',
      source: 'frontmatter',
    });
    expect(graph.edges).toContainEqual({
      from: 'US-001',
      to: 'FR-03',
      relation: 'supersedes',
      source: 'frontmatter',
    });
    // F-41: объектная форма «метка: цель» (YAML с пробелом) — метка есть тип связи,
    // а не 'references'.
    expect(graph.edges).toContainEqual({
      from: 'US-001',
      to: 'FR-04',
      relation: 'verifies',
      source: 'frontmatter',
    });
  });

  it('F-30.1: обязательность и кардинальность связи распознаются из прозы и frontmatter', () => {
    const relDocs = [
      parseDocument(
        'us.md',
        wrap(
          'US-001',
          'user-story',
          'US-001 обязательно связано с FR-01 (1..*). Система зависит от FR-02 (mandatory).',
        ),
      ),
      parseDocument('fr.md', wrap('FR-01', 'prd', 'Текст.')),
      parseDocument('fr2.md', wrap('FR-02', 'prd', 'Текст.')),
    ];
    const graph = buildRequirementGraph(relDocs);
    const fr1 = graph.edges.find((e) => e.from === 'US-001' && e.to === 'FR-01');
    expect(fr1?.mandatory).toBe(true);
    expect(fr1?.cardinality).toBe('1..*');
    const fr2 = graph.edges.find((e) => e.from === 'US-001' && e.to === 'FR-02');
    expect(fr2?.mandatory).toBe(true);
    // Обычный «должен» в нормативном предложении обязательной связью не считается.
    const plainDocs = [
      parseDocument('us.md', wrap('US-001', 'user-story', 'Система должна использовать FR-01.')),
      parseDocument('fr.md', wrap('FR-01', 'prd', 'Текст.')),
    ];
    const plain = buildRequirementGraph(plainDocs).edges.find((e) => e.to === 'FR-01');
    expect(plain?.mandatory).toBeUndefined();
    expect(plain?.cardinality).toBeUndefined();
  });

  it('P2-63: inline-code ссылка даёт ребро графа', () => {
    const inlineDocs = [
      parseDocument('us.md', wrap('US-001', 'user-story', 'Реализует `FR-01`.')),
      parseDocument('fr.md', wrap('FR-01', 'prd', 'Текст.')),
    ];
    expect(buildRequirementGraph(inlineDocs).edges).toEqual([
      { from: 'US-001', to: 'FR-01', relation: 'implements', source: 'inline' },
    ]);
  });

  it('F-30.4: schemaVersion графа и предложения миграции inline-связей во frontmatter', () => {
    const graph = buildRequirementGraph(docs);
    expect(graph.schemaVersion).toBe(1);
    const proposals = suggestFrontmatterRelations(docs, graph);
    expect(proposals).toEqual([
      { path: 'fr.md', from: 'FR-01', relation: 'depends-on', to: 'NFR-01', source: 'inline' },
      { path: 'us.md', from: 'US-001', relation: 'implements', to: 'FR-01', source: 'inline' },
    ]);
    // Уже объявленная во frontmatter связь не предлагается повторно.
    const withFm = [
      parseDocument(
        'us.md',
        '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nrelations:\n  - implements:FR-01\n---\n\n# T\n\nРеализует FR-01.\n',
      ),
      docs[1] as (typeof docs)[number],
      docs[2] as (typeof docs)[number],
    ];
    expect(
      suggestFrontmatterRelations(withFm, buildRequirementGraph(withFm)).some(
        (p) => p.from === 'US-001' && p.to === 'FR-01',
      ),
    ).toBe(false);
  });

  it('F-30.1: includeAc добавляет AC/Gherkin-узлы ID.ACn и рёбра derives; по умолчанию не добавляет', () => {
    const acDoc = parseDocument(
      'a.md',
      wrap('US-001', 'user-story', 'Текст.').replace(
        '- AC1: done',
        '- AC1: Система отвечает за 2 секунды.\n- AC2: Показывает ошибку.',
      ),
    );
    const plain = buildRequirementGraph([acDoc]);
    expect(plain.nodes.some((n) => n.id.includes('.AC'))).toBe(false);
    const withAc = buildRequirementGraph([acDoc], { includeAc: true });
    const acNodes = withAc.nodes.filter((n) => n.id.includes('.AC'));
    expect(acNodes.map((n) => n.id)).toEqual(['US-001.AC1', 'US-001.AC2']);
    expect(acNodes.every((n) => n.kind === 'acceptance')).toBe(true);
    expect(withAc.edges).toContainEqual({
      from: 'US-001',
      to: 'US-001.AC1',
      relation: 'derives',
      source: 'inline',
    });
    // Impact AC-узла включает требование-родителя.
    expect(graphImpact(withAc, 'US-001.AC1')).toContainEqual({ id: 'US-001', distance: 1 });
  });

  it('F-30.4: applyFrontmatterRelations добавляет relations и сохраняет frontmatter валидным', () => {
    const src =
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nРеализует FR-01.\n';
    const applied = applyFrontmatterRelations(src, [
      { relation: 'implements', to: 'FR-01' },
      { relation: 'depends-on', to: 'NFR-01' },
    ]);
    expect(applied).not.toBeNull();
    const parsed = parseDocument('a.md', applied as string);
    expect(parsed.frontmatterError).toBeNull();
    expect(Array.isArray(parsed.frontmatter?.relations)).toBe(true);
    expect(parsed.frontmatter?.relations as unknown[] | undefined).toHaveLength(2);
    // Повторное применение не дублирует (предложения уже во frontmatter → пусто).
    const again = applyFrontmatterRelations(applied as string, []);
    expect(again).toBeNull();
    // Расширение существующего relations.
    const existing =
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nrelations:\n  - related:FR-02\n---\n\n# T\n\nТекст.\n';
    const extended = applyFrontmatterRelations(existing, [{ relation: 'implements', to: 'FR-01' }]);
    const parsed2 = parseDocument('b.md', extended as string);
    expect(parsed2.frontmatterError).toBeNull();
    expect(parsed2.frontmatter?.relations as unknown[] | undefined).toHaveLength(2);
    // Без frontmatter — null.
    expect(
      applyFrontmatterRelations('# T\n\nТекст.\n', [{ relation: 'implements', to: 'FR-01' }]),
    ).toBeNull();
  });

  it('F-30.3: graphImpact транзитивен по слоям; findGraphCycles находит цикл supersedes', () => {
    const cyclic = [
      parseDocument('a.md', wrap('FR-01', 'prd', 'Заменяет FR-02.')),
      parseDocument('b.md', wrap('FR-02', 'prd', 'Заменяет FR-01.')),
      parseDocument('us.md', wrap('US-001', 'user-story', 'Реализует FR-01.')),
    ];
    const graph = buildRequirementGraph(cyclic);
    expect(graphImpact(graph, 'FR-01')).toEqual([
      { id: 'FR-02', distance: 1 },
      { id: 'US-001', distance: 1 },
    ]);
    expect(graphImpact(graph, 'US-001')).toEqual([]);
    const cycles = findGraphCycles(graph, ['supersedes']);
    expect(cycles.some((c) => c.join(' ') === 'FR-01 FR-02 FR-01')).toBe(true);
  });

  it('F-30.2: diff baseline графа — узлы/рёбра/изменённые рёбра и циклы без зависимости от точки старта', () => {
    const baseline = parseRequirementGraph({
      schemaVersion: 1,
      nodes: [
        { id: 'FR-01', kind: 'functional-requirement', path: 'a.md' },
        { id: 'FR-02', kind: 'functional-requirement', path: 'b.md' },
        { id: 'US-001', kind: 'user-story', path: 'us.md' },
      ],
      edges: [
        { from: 'FR-01', to: 'FR-02', relation: 'supersedes', source: 'frontmatter' },
        { from: 'FR-02', to: 'FR-01', relation: 'supersedes', source: 'frontmatter' },
        { from: 'US-001', to: 'FR-01', relation: 'implements', source: 'inline' },
      ],
    });
    const current = parseRequirementGraph({
      schemaVersion: 1,
      nodes: [
        { id: 'FR-02', kind: 'functional-requirement', path: 'b.md' },
        { id: 'FR-01', kind: 'functional-requirement', path: 'a.md' },
        { id: 'NFR-01', kind: 'nfr', path: 'nfr.md' },
      ],
      edges: [
        // Тот же цикл supersedes, но обход начнётся с FR-02 — новым цикл не считается.
        { from: 'FR-02', to: 'FR-01', relation: 'supersedes', source: 'frontmatter' },
        { from: 'FR-01', to: 'FR-02', relation: 'supersedes', source: 'frontmatter' },
        { from: 'FR-02', to: 'NFR-01', relation: 'depends-on', source: 'inline', mandatory: true },
      ],
    });
    const diff = diffRequirementGraphs(baseline, current);
    expect(diff.addedNodes.map((n) => n.id)).toEqual(['NFR-01']);
    expect(diff.removedNodes.map((n) => n.id)).toEqual(['US-001']);
    expect(diff.addedEdges).toEqual([
      {
        from: 'FR-02',
        to: 'NFR-01',
        relation: 'depends-on',
        source: 'inline',
        mandatory: true,
      },
    ]);
    expect(diff.removedEdges).toEqual([
      { from: 'US-001', to: 'FR-01', relation: 'implements', source: 'inline' },
    ]);
    expect(diff.changedEdges).toEqual([]);
    expect(diff.newCycles).toEqual([]);
    expect(diff.resolvedCycles).toEqual([]);

    // Изменение mandatory у той же тройки (from,to,relation) — changedEdges, не add/remove.
    const flipped = parseRequirementGraph({
      schemaVersion: 1,
      nodes: current.nodes,
      edges: current.edges.map((e) =>
        e.from === 'FR-02' && e.to === 'NFR-01' ? { ...e, mandatory: false } : e,
      ),
    });
    const flipDiff = diffRequirementGraphs(current, flipped);
    expect(flipDiff.addedEdges).toEqual([]);
    expect(flipDiff.removedEdges).toEqual([]);
    expect(flipDiff.changedEdges).toHaveLength(1);
    expect(flipDiff.changedEdges[0]?.before.mandatory).toBe(true);
    expect(flipDiff.changedEdges[0]?.after.mandatory).toBeUndefined();

    // Убранное ребро цикла — resolved cycle.
    const acyclic = parseRequirementGraph({
      schemaVersion: 1,
      nodes: baseline.nodes,
      edges: baseline.edges.filter((e) => !(e.from === 'FR-02' && e.to === 'FR-01')),
    });
    const cycleDiff = diffRequirementGraphs(baseline, acyclic);
    expect(cycleDiff.resolvedCycles).toHaveLength(1);
    expect(cycleDiff.newCycles).toEqual([]);
  });

  it('F-30.2: parseRequirementGraph отклоняет битую структуру с понятной ошибкой', () => {
    expect(() => parseRequirementGraph({ schemaVersion: 2, nodes: [], edges: [] })).toThrow(
      /schemaVersion 2/,
    );
    expect(() => parseRequirementGraph({ edges: [] })).toThrow(/nodes/);
    expect(() => parseRequirementGraph({ nodes: [{ kind: 'nfr' }], edges: [] })).toThrow(/id/);
    expect(() =>
      parseRequirementGraph({ nodes: [], edges: [{ from: 'FR-01', relation: 'depends-on' }] }),
    ).toThrow(/from\/to/);
    expect(() => parseRequirementGraph(null)).toThrow(/nodes и edges/);
  });

  it('P2-105: formatGraph экранирует враждебные ID в mermaid/dot и не сливает коллизии mermaidId', () => {
    const evil = 'FR-001"]; click A "javascript:alert(1)"';
    const graph = {
      schemaVersion: 1 as const,
      nodes: [
        { id: evil, kind: 'requirement' as const, path: 'a.md' },
        { id: 'FR-01', kind: 'requirement' as const, path: 'b.md' },
        { id: 'FR_01', kind: 'requirement' as const, path: 'c.md' },
      ],
      edges: [
        { from: 'FR-01', to: evil, relation: 'depends-on' as const, source: 'inline' as const },
        { from: 'FR_01', to: 'FR-01', relation: 'depends-on' as const, source: 'inline' as const },
      ],
    };
    const mermaid = formatGraph(graph, 'mermaid');
    expect(mermaid).toContain('FR-001#34;#93;#59; click A #34;javascript#58;alert#40;1#41;#34;');
    expect(mermaid).not.toContain('click A "javascript');
    expect(mermaid).toContain('n_FR01_2 --> n_FR01');
    expect(mermaid).toContain('#34;');
    const dot = formatGraph(graph, 'dot');
    expect(dot).toContain('"FR-001\\"]; click A \\"javascript:alert(1)\\"";');
    expect(dot).not.toContain('""; click A "javascript');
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

// F-47: GQL-lite запросы, hotspots, what-if и выбор тестов по impact.
describe('F-47: запросы графа, what-if, hotspots, test selection', () => {
  const relDoc = (id: string, type: string, rel?: string): string =>
    `---\nid: ${id}\ntype: ${type}\ntitle: ${id}\nstatus: draft\n${rel ? `relations:\n  - ${rel}\n` : ''}---\n\n# ${id}\n\nТекст.\n`;
  const graph = buildRequirementGraph([
    parseDocument('fr1.md', relDoc('FR-001', 'prd', 'depends-on: FR-002')),
    parseDocument('fr2.md', relDoc('FR-002', 'prd')),
    parseDocument('tc1.md', relDoc('TC-001', 'prd', 'verifies: FR-001')),
    parseDocument('us1.md', relDoc('US-001', 'user-story', 'implements: FR-001')),
  ]);

  it('impact/deps/without/cycles/orphans/hotspots', () => {
    expect(queryGraph(graph, 'impact FR-002').nodes).toEqual(
      expect.arrayContaining(['FR-001', 'US-001']),
    );
    expect(queryGraph(graph, 'deps US-001').nodes).toEqual(['FR-001', 'FR-002']);
    expect(queryGraph(graph, 'without ^FR- verifies ^TC-').nodes).toEqual(['FR-002']);
    expect(queryGraph(graph, 'orphans').nodes).toEqual([]);
    expect(queryGraph(graph, 'hotspots 1').hotspots?.[0]).toMatchObject({
      id: 'FR-001',
      degree: 3,
    });
    expect(() => queryGraph(graph, 'bogus x')).toThrow(/Неподдерживаемый запрос/);
    expect(() => queryGraph(graph, 'without ^FR- verifies (')).toThrow(/Некорректная регулярка/);
  });

  it('whatIfRemove находит осиротевших; graphTestSelection даёт pytest/jest', () => {
    const whatIf = graphWhatIfRemove(graph, 'FR-001');
    expect(whatIf.affectedDependents).toEqual(['TC-001', 'US-001']);
    expect(whatIf.affectedDependencies).toEqual(['FR-002']);
    expect(whatIf.orphaned).toEqual(['FR-002', 'TC-001', 'US-001']);
    expect(() => graphWhatIfRemove(graph, 'ZZ-404')).toThrow(/не найден/);

    const selection = graphTestSelection(graph, 'FR-001');
    expect(selection.tests).toEqual(['TC-001']);
    expect(selection.pytest).toContain('tc-001');
    expect(selection.jest).toContain('tc1.md');

    // FR-002/TC-001/US-001 все степень 1 — тай-брейк по id.
    expect(graphHotspots(graph, 2).map((h) => h.id)).toEqual(['FR-001', 'FR-002']);
  });
});
