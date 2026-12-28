import {
  buildRegistryOwners,
  collectReportBlockers,
  createBaseline,
  DEFAULT_CONFIG,
  diffBaseline,
  parseDocument,
  parseHistory,
  renderDashboardHtml,
  runStructural,
  summarizeHistoryBy,
  summarizeHistoryTrend,
} from '../../src/core/index.js';

describe('F-37.1: трендовые метрики истории', () => {
  it('gatePassRate/dropRate/maxDrop/stale считаются детерминированно от переданного now', () => {
    const entries = [
      { ts: '2026-01-01T00:00:00Z', score: 100, exitCode: 0 },
      { ts: '2026-01-02T00:00:00Z', score: 90, exitCode: 1 },
      { ts: '2026-01-03T00:00:00Z', score: 95, exitCode: 0 },
      { ts: '2026-01-04T00:00:00Z', score: 80 },
    ];
    const trend = summarizeHistoryTrend(entries, new Date('2026-03-01T00:00:00Z'));
    expect(trend).toMatchObject({
      runs: 4,
      firstScore: 100,
      lastScore: 80,
      delta: -20,
      bestScore: 100,
      worstScore: 80,
      maxDrop: 15,
      dropRate: 67,
      gateRuns: 3,
      gatePassRate: 67,
      ageDays: 56,
      stale: true,
    });
    expect(summarizeHistoryTrend([], new Date('2026-03-01T00:00:00Z'))).toEqual({ runs: 0 });
    const html = renderDashboardHtml(entries);
    expect(html).toContain('макс. просадка: 15');
    expect(html).toContain('gate пройден: 67%');
  });

  it('F-37.1 (остаток): time-to-approve по циклам утверждений (approved:true), медиана и последний цикл', () => {
    const entries = [
      { ts: '2026-01-01T00:00:00Z', score: 80 },
      { ts: '2026-01-03T00:00:00Z', score: 90 },
      { ts: '2026-01-05T00:00:00Z', score: 95, approved: true },
      { ts: '2026-01-06T00:00:00Z', score: 85 },
      { ts: '2026-01-09T00:00:00Z', score: 100, approved: true },
      { ts: '2026-01-20T00:00:00Z', score: 88 },
    ];
    const trend = summarizeHistoryTrend(entries, new Date('2026-03-01T00:00:00Z'));
    // Цикл 1: 01.01 → 05.01 = 96 ч; цикл 2: 06.01 → 09.01 = 72 ч; третий цикл не завершён.
    expect(trend).toMatchObject({
      approvals: 2,
      timeToApproveHours: [96, 72],
      medianTimeToApproveHours: 84,
      lastTimeToApproveHours: 72,
    });
    expect(renderDashboardHtml(entries)).toContain('медиана time-to-approve: 84 ч');
    // Утверждение первым прогоном цикла длительность не даёт, но счётчик утверждений растёт.
    const immediate = summarizeHistoryTrend(
      [{ ts: '2026-01-01T00:00:00Z', score: 90, approved: true }],
      new Date('2026-03-01T00:00:00Z'),
    );
    expect(immediate.approvals).toBe(1);
    expect(immediate.timeToApproveHours).toBeUndefined();
  });
});

describe('F-37.2: dashboard', () => {
  it('parseHistory пропускает битые строки и считает пропущенные', () => {
    const text = [
      '{"ts":"2026-01-01T00:00:00Z","score":80,"errors":1,"warnings":2,"metrics":null}',
      'не json',
      '{"score":"плохо"}',
      '{"ts":"2026-01-02T00:00:00Z","score":90}',
      '',
    ].join('\n');
    const { entries, skipped } = parseHistory(text);
    expect(entries.map((e) => e.score)).toEqual([80, 90]);
    expect(skipped).toBe(2);
  });

  it('renderDashboardHtml: тренд, таблица и худшие файлы, экранирование', () => {
    const html = renderDashboardHtml(
      [
        { ts: '2026-01-01', score: 80, errors: 1, warnings: 2, metrics: null },
        {
          ts: '2026-01-02',
          score: 95,
          errors: 0,
          warnings: 1,
          metrics: {
            completeness: 100,
            clarity: 98,
            testability: 50,
            traceability: 75,
            consistency: 100,
            ambiguityRate: 10,
            duplicateRate: 0,
            nfrCompleteness: null,
          },
        },
      ],
      {
        report: {
          schemaVersion: 1,
          files: [
            { path: 'bad<script>.md', id: 'US-1', score: 40, diagnostics: [] },
            { path: 'good.md', id: 'US-2', score: 100, diagnostics: [] },
          ],
          summary: { errors: 0, warnings: 0, infos: 0, score: 70 },
          exitCode: 1,
        },
      },
    );
    expect(html).toContain('<svg');
    expect(html).toContain('тренд score: +15');
    expect(html).toContain('bad&lt;script&gt;.md');
    expect(html).not.toContain('bad<script>');
    expect(html.indexOf('bad&lt;script&gt;')).toBeLessThan(html.indexOf('good.md'));
  });

  it('F-37.2: тренды по версиям/командам, блокеры и владельцы реестров в дашборде', () => {
    const entries = [
      { ts: '2026-01-01', score: 70, errors: 2, version: '1.0', team: 'core' },
      { ts: '2026-01-02', score: 80, errors: 1, version: '1.0', team: 'core' },
      { ts: '2026-01-03', score: 90, errors: 0, version: '1.1', team: 'qa' },
    ];
    expect(summarizeHistoryBy(entries, 'version')).toEqual([
      { key: '1.0', runs: 2, lastScore: 80, delta: 10, errors: 1 },
      { key: '1.1', runs: 1, lastScore: 90, errors: 0 },
    ]);
    expect(summarizeHistoryBy(entries, 'team').map((g) => g.key)).toEqual(['core', 'qa']);
    expect(summarizeHistoryBy([{ score: 50 }], 'team')).toEqual([]);

    const docs = [
      parseDocument(
        'risks-a.md',
        '---\nid: R-1\nregistry: risk\nowner: anna\ndue: 2020-01-01\nstatus: draft\n---\n\n# T\n',
      ),
      parseDocument(
        'questions-b.md',
        '---\nid: Q-1\nregistry: question\ndue: 2999-01-01\nstatus: closed\n---\n\n# T\n',
      ),
      parseDocument('fr-c.md', '---\nid: FR-1\ntype: prd\nstatus: draft\n---\n\n# T\n'),
    ];
    const owners = buildRegistryOwners(docs);
    expect(owners).toHaveLength(2);
    expect(owners[0]).toMatchObject({ id: 'R-1', owner: 'anna', overdue: true });
    expect(owners[1]).toMatchObject({ id: 'Q-1', owner: '', due: '2999-01-01', overdue: false });

    const report = {
      schemaVersion: 1 as const,
      files: [
        {
          path: 'bad.md',
          id: 'US-1',
          score: 40,
          diagnostics: [
            {
              ruleId: 'SA-STR-005',
              severity: 'error' as const,
              message: 'Нет триады',
              range: { start: { line: 3, column: 1 }, end: { line: 3, column: 1 } },
              source: 'structural' as const,
            },
            {
              ruleId: 'SA-STR-006',
              severity: 'warn' as const,
              message: 'Туман',
              range: { start: { line: 4, column: 1 }, end: { line: 4, column: 1 } },
              source: 'structural' as const,
            },
          ],
        },
      ],
      summary: { errors: 1, warnings: 1, infos: 0, score: 40 },
      exitCode: 1 as const,
    };
    const blockers = collectReportBlockers(report);
    expect(blockers.total).toBe(1);
    expect(blockers.items[0]).toMatchObject({ path: 'bad.md', ruleId: 'SA-STR-005', line: 3 });

    const html = renderDashboardHtml(entries, { report, registry: owners });
    expect(html).toContain('Тренды по версиям');
    expect(html).toContain('Тренды по командам');
    expect(html).toContain('Блокеры (error)');
    expect(html).toContain('Всего: 1');
    expect(html).toContain('SA-STR-005');
    expect(html).toContain('Владельцы и сроки реестров');
    expect(html).toContain('anna');
    expect(html).toContain('<td>да</td>');
  });

  it('F-37.2: diffBaseline отделяет новые диагностики от устранённых', () => {
    const docBad =
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nСистема должна работать быстро.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    const docGood = docBad.replace('работать быстро', 'работать за 2 секунды');
    const cfg = structuredClone(DEFAULT_CONFIG);
    const baseline = createBaseline(runStructural([{ path: 'a.md', source: docBad }], cfg));
    const same = diffBaseline(runStructural([{ path: 'a.md', source: docBad }], cfg), baseline);
    expect(same.newDiagnostics).toEqual([]);
    expect(same.resolved).toEqual([]);
    const fixed = diffBaseline(runStructural([{ path: 'a.md', source: docGood }], cfg), baseline);
    expect(fixed.resolved.length).toBeGreaterThan(0);
    expect(fixed.newDiagnostics).toEqual([]);
  });
});
