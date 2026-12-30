import {
  buildRequirementGraph,
  buildVolatilityReport,
  computeVolatility,
  parseDocument,
  parseGitLogLines,
} from '../../src/core/index.js';

describe('F-48: volatility из git и defect-метрики', () => {
  it('parseGitLogLines разбирает формат %h<TAB>%ad<TAB>%s и пропускает мусор', () => {
    const parsed = parseGitLogLines(
      'abc123\t2026-12-20\tfix: вход\n\ndef456\t2026-12-01\tfeat: отчёты\nмусорная строка\n',
    );
    expect(parsed).toEqual([
      { hash: 'abc123', date: '2026-12-20', subject: 'fix: вход' },
      { hash: 'def456', date: '2026-12-01', subject: 'feat: отчёты' },
    ]);
  });

  const doc = (path: string, id: string, type = 'user-story', rel?: string) =>
    parseDocument(
      path,
      `---\nid: ${id}\ntype: ${type}\ntitle: ${id}\nstatus: draft\n${rel ? `relations:\n  - ${rel}\n` : ''}---\n\n# ${id}\n\nТекст.\n`,
    );

  it('computeVolatility сортирует по коммитам и считает commitsPer30Days', () => {
    const docs = [doc('a.md', 'US-001'), doc('b.md', 'US-002')];
    const commits = new Map([
      [
        'a.md',
        [
          { hash: '1', date: '2026-12-01', subject: 'x' },
          { hash: '2', date: '2026-12-11', subject: 'y' },
          { hash: '3', date: '2026-12-21', subject: 'z' },
        ],
      ],
      ['b.md', [{ hash: '4', date: '2026-12-05', subject: 'x' }]],
    ]);
    const report = computeVolatility(docs, commits);
    expect(report.mostVolatile[0]?.id).toBe('US-001');
    expect(report.mostVolatile[0]?.commits).toBe(3);
    // Span 20 дней, 3 коммита → 4.5 на 30 дней.
    expect(report.mostVolatile[0]?.commitsPer30Days).toBe(4.5);
    expect(report.mostVolatile[0]?.lastChanged).toBe('2026-12-21');
    expect(report.totalCommits).toBe(4);
    const us2 = report.requirements.find((r) => r.id === 'US-002');
    expect(us2?.daysSinceLastChange).toBe(16);
  });

  it('defect hotspots: дефектные узлы графа к требованиям', () => {
    const docs = [
      doc('fr.md', 'FR-001', 'prd'),
      doc('bug1.md', 'BUG-001', 'defect', 'related: FR-001'),
      doc('bug2.md', 'BUG-002', 'defect', 'related: FR-001'),
    ];
    const report = buildVolatilityReport(docs, new Map(), buildRequirementGraph(docs));
    expect(report.defectHotspots).toEqual([
      { id: 'FR-001', defects: 2, defectIds: ['BUG-001', 'BUG-002'] },
    ]);
  });
});
