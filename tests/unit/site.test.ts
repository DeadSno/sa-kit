import {
  buildRequirementGraph,
  buildSiteBundle,
  DEFAULT_CONFIG,
  parseDocument,
  readZipEntries,
  runStructural,
  type TraceReport,
} from '../../src/core/index.js';

// F-88.1: статичный портал корпуса (страницы, trace, граф, поиск, file:// ссылки).

const fr1 = parseDocument(
  'spec/FR-001.md',
  '---\nid: FR-001\ntype: prd\ntitle: Оплата <b>заказ</b>\nstatus: approved\nversion: "2"\npriority: must\n---\n\n# Оплата\n\nСистема должна проводить оплату за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Ответ за 2 секунды.\n\n## Негативный сценарий\n\nОшибка оплаты.\n',
);
const fr2 = parseDocument(
  'spec/FR-002.md',
  '---\nid: FR-002\ntype: prd\ntitle: Отчёт\nstatus: draft\nrelations:\n  - derives:FR-001\n---\n\n# Отчёт\n\nСистема формирует отчёт за 1 секунду.\n\n## Критерии приёмки\n\n- AC1: Отчёт готов за 1 секунду.\n\n## Негативный сценарий\n\nНет данных.\n',
);
const DOCS = [fr1, fr2];
const TRACE: TraceReport = {
  requirements: [
    {
      id: 'FR-001',
      refs: [
        { file: 'tests/pay.test.ts', line: 1, testName: 'test_pay', kind: 'covers', ac: 'AC1' },
      ],
      mentions: [],
    },
  ],
  orphans: [],
  coverage: { covered: 1, passed: 1, total: 2, percent: 50 },
  tests: [{ name: 'test_pay', requirements: ['FR-001'] }],
};

describe('F-88.1: buildSiteBundle', () => {
  const bundle = () =>
    buildSiteBundle({
      docs: DOCS,
      graph: buildRequirementGraph(DOCS),
      trace: TRACE,
      report: runStructural(DOCS, structuredClone(DEFAULT_CONFIG)),
    });

  it('собирает index/trace/graph, страницы требований и JSON-поиск', () => {
    const b = bundle();
    expect([...b.files.keys()].sort()).toEqual([
      'graph.html',
      'index.html',
      'req-FR-001.html',
      'req-FR-002.html',
      'search-index.json',
      'trace.html',
    ]);
    const index = JSON.parse(b.files.get('search-index.json') ?? '{}');
    expect(index.requirements.map((r: { id: string }) => r.id)).toEqual(['FR-001', 'FR-002']);
    expect(index.searchTerms.find((t: { id: string }) => t.id === 'FR-001')?.page).toBe(
      'req-FR-001.html',
    );
    expect(b.files.get('trace.html') ?? '').toContain('FR-001.AC1');
    expect(b.files.get('graph.html') ?? '').toContain('flowchart TD');
    expect(b.files.get('index.html') ?? '').toContain('Покрыто');
  });

  it('все внутренние href указывают на существующие файлы пакета (file://)', () => {
    const b = bundle();
    const hrefs = new Set<string>();
    for (const [name, content] of b.files) {
      if (!name.endsWith('.html')) continue;
      for (const m of content.matchAll(/href="([^"]+)"/g)) {
        const target = m[1] ?? '';
        if (/^(https?:|mailto:|#)/.test(target)) continue;
        hrefs.add(target.split('#')[0] ?? target);
      }
    }
    const missing = [...hrefs].filter((h) => h && !b.files.has(h));
    expect(missing).toEqual([]);
  });

  it('страница требования экранирует HTML и показывает поля/связи/покрытие', () => {
    const page = bundle().files.get('req-FR-001.html') ?? '';
    expect(page).toContain('Оплата &lt;b&gt;заказ&lt;/b&gt;');
    expect(page).not.toContain('<b>заказ</b>');
    expect(page).toContain('Версия');
    expect(page).toContain('2');
    expect(page).toContain('test_pay');
    const fr2Page = bundle().files.get('req-FR-002.html') ?? '';
    expect(fr2Page).toContain('derives');
    expect(fr2Page).toContain('req-FR-001.html');
  });

  it('страница FR-001 не содержит поисковой утечки и не зависит от сети', () => {
    const page = bundle().files.get('req-FR-001.html') ?? '';
    expect(page).not.toMatch(/https?:\/\//);
    expect(readZipEntries).toBeDefined();
  });
});
