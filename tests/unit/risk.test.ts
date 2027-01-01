import {
  buildRequirementGraph,
  buildVolatilityReport,
  computeGraphCentrality,
  computeRiskRadar,
  parseDocument,
  renderDashboardHtml,
  semanticChangedIds,
  type TraceReport,
} from '../../src/core/index.js';

// F-73: Risk Radar — детерминированная центральность и индекс риска.

const docs = [
  parseDocument(
    'spec/FR-001.md',
    '---\nid: FR-001\ntype: prd\ntitle: A\nstatus: draft\n---\n\n# A\n\nСистема должна обрабатывать заявку за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Ответ за 2 секунды.\n\n## Негативный сценарий\n\nОшибка.\n',
  ),
  parseDocument(
    'spec/FR-002.md',
    '---\nid: FR-002\ntype: prd\ntitle: B\nstatus: draft\nrelations:\n  - derives:FR-001\n---\n\n# B\n\nСистема детализирует заявку за 1 секунду.\n\n## Критерии приёмки\n\n- AC1: Видно за 1 секунду.\n\n## Негативный сценарий\n\nОшибка.\n',
  ),
  parseDocument(
    'spec/NFR-001.md',
    '---\nid: NFR-001\ntype: nfr\ntitle: Latency\nstatus: draft\nrelations:\n  - relates:FR-001\n---\n\n# Latency\n\nСистема должна отвечать за 200 мс по p95.\n\n## Критерии приёмки\n\n- AC1: p95 <= 200 мс.\n\n## Негативный сценарий\n\nДеградация.\n',
  ),
];

const TRACE: TraceReport = {
  requirements: [
    {
      id: 'FR-001',
      refs: [{ file: 'tests/a.test.ts', line: 3, testName: 'test_a', kind: 'covers', ac: 'AC1' }],
      mentions: [],
    },
  ],
  orphans: [],
  coverage: { covered: 1, passed: 1, total: 3, percent: 33 },
  tests: [{ name: 'test_a', requirements: ['FR-001'] }],
};

const COMMITS = new Map([
  [
    'spec/FR-001.md',
    [
      { hash: 'a1', date: '2026-06-01', subject: 'init' },
      { hash: 'a2', date: '2026-06-10', subject: 'fix' },
      { hash: 'a3', date: '2026-06-14', subject: 'churn' },
    ],
  ],
]);

describe('F-73.1: PageRank и индекс риска', () => {
  const graph = buildRequirementGraph(docs);
  const volatility = buildVolatilityReport(docs, COMMITS, graph);

  it('PageRank детерминирован и суммируется в 1; узел с входящими связями выше', () => {
    const rank = computeGraphCentrality(graph);
    expect([...rank.values()].reduce((s, v) => s + v, 0)).toBeCloseTo(1, 5);
    expect(computeGraphCentrality(graph)).toEqual(rank);
    expect(rank.get('FR-001')).toBeGreaterThan(rank.get('FR-002') ?? 0);
  });

  it('индекс риска учитывает churn, центральность, пробелы покрытия и семантику', () => {
    const diff = {
      addedDocs: [],
      removedDocs: [],
      acAdded: [{ id: 'FR-002', ac: 'new' }],
      acRemoved: [],
      thresholdsAdded: [],
      thresholdsRemoved: [],
      nfrTargetsChanged: [],
      rewritten: [],
      scopeCreep: [],
    };
    const radar = computeRiskRadar({
      graph,
      volatility,
      trace: TRACE,
      semanticDiff: diff,
      since: 'HEAD~1',
    });
    expect(radar.since).toBe('HEAD~1');
    expect(radar.items.map((i) => i.id)).toEqual(['FR-001', 'FR-002', 'NFR-001']);
    const fr1 = radar.items.find((i) => i.id === 'FR-001');
    const fr2 = radar.items.find((i) => i.id === 'FR-002');
    expect(fr1?.uncovered).toBe(0);
    expect(fr1?.volatility).toBe(1);
    expect(fr2?.semanticChange).toBe(1);
    expect(fr2?.uncovered).toBe(1);
    expect(fr1?.score).toBeGreaterThan(fr2?.score ?? 0);
    const repeat = computeRiskRadar({ graph, volatility, trace: TRACE, semanticDiff: diff });
    expect(repeat.items).toEqual(radar.items);
    expect(repeat.weights).toEqual(radar.weights);
    expect(repeat.since).toBeUndefined();
  });

  it('semanticChangedIds собирает ID из всех разделов diff', () => {
    const ids = semanticChangedIds({
      addedDocs: ['US-001.AC1'],
      removedDocs: [],
      acAdded: [{ id: 'FR-001', ac: 'x' }],
      acRemoved: [],
      thresholdsAdded: [],
      thresholdsRemoved: [],
      nfrTargetsChanged: [{ id: 'NFR-001', field: 'target', before: '1', after: '2' }],
      rewritten: [],
      scopeCreep: [],
    });
    expect([...ids].sort()).toEqual(['FR-001', 'NFR-001', 'US-001']);
  });

  it('dashboard рендерит секцию Risk Radar при передаче отчёта', () => {
    const radar = computeRiskRadar({ graph, volatility, trace: TRACE, since: 'HEAD~1' });
    const html = renderDashboardHtml([], { risk: radar });
    expect(html).toContain('<h2>Risk Radar (с HEAD~1)</h2>');
    expect(html).toContain('<td>FR-001</td>');
    expect(renderDashboardHtml([], {})).not.toContain('Risk Radar');
  });
});
