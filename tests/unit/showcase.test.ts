import { buildShowcase, DEFAULT_CONFIG, formatBadge, runStructural } from '../../src/core/index.js';

describe('F-54.3: витрина публикации с badge score', () => {
  const report = runStructural(
    [
      {
        path: 'spec/us.md',
        source:
          '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nПользователь должен быстро входить.\n',
      },
    ],
    structuredClone(DEFAULT_CONFIG),
  );

  it('Confluence storage: XHTML с бейджем, score и экранированием', () => {
    const html = buildShowcase(report, { target: 'confluence', title: 'Отчёт <A&B>' });
    expect(html).toContain('<h1>Отчёт &lt;A&amp;B&gt;</h1>');
    expect(html).toContain('sa-kit-badge.svg');
    expect(html).toContain(`score=${report.summary.score}`);
    expect(html).toContain('SA-STR-');
  });

  it('Notion blocks: heading + image + summary + пункты диагностик', () => {
    const parsed = JSON.parse(
      buildShowcase(report, { target: 'notion', badgeUrl: 'https://x/badge.svg' }),
    ) as {
      object: string;
      results: { type: string }[];
    };
    expect(parsed.object).toBe('list');
    expect(parsed.results[0]?.type).toBe('heading_1');
    expect(parsed.results[1]?.type).toBe('image');
    expect(parsed.results.some((b) => b.type === 'bulleted_list_item')).toBe(true);
  });

  it('badge: SVG совпадает с formatBadge', () => {
    expect(buildShowcase(report, { target: 'badge' })).toBe(formatBadge(report));
  });
});
