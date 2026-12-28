import { parseHistory, renderDashboardHtml } from '../../src/core/index.js';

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
});
