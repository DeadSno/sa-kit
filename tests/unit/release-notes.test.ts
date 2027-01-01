import {
  buildReleaseNotes,
  collectSupersededIds,
  createSemanticSnapshot,
  detectBreakingChanges,
  formatBreakingMd,
  formatReleaseNotesMd,
  parseDocument,
  type SemanticSnapshot,
} from '../../src/core/index.js';

// F-74.1: release-notes по семантическим снапшотам (added/removed/superseded/AC-changed).

const snap = (docs: SemanticSnapshot['docs']): SemanticSnapshot => ({ version: 1, docs });
const doc = (key: string, ac: string[] = []): SemanticSnapshot['docs'][number] => ({
  key,
  ...(key.startsWith('FR') || key.startsWith('US') ? { id: key } : {}),
  path: `spec/${key}.md`,
  ac,
  thresholds: [],
  nfrTargets: {},
  words: [],
  textHash: key,
});

describe('F-74.1: buildReleaseNotes', () => {
  const before = snap([
    doc('FR-001', ['AC1: Ответ за 2 секунды.']),
    doc('FR-002', ['AC1: Лимит 100 RPS.']),
  ]);
  const after = snap([
    doc('FR-001', ['AC1: Ответ за 1 секунду.']),
    doc('US-003', ['AC1: Польза за 3 секунды.']),
  ]);

  it('классифицирует added / removed / superseded / acChanged', () => {
    const supersededDoc = parseDocument(
      'spec/FR-001.md',
      '---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\nsupersedes: FR-002\n---\n\n# T\n\nТекст.\n',
    );
    const notes = buildReleaseNotes(before, after, { since: 'v0.0.5', afterDocs: [supersededDoc] });
    expect(notes.since).toBe('v0.0.5');
    expect(notes.added).toEqual(['US-003']);
    expect(notes.superseded).toEqual(['FR-002']);
    expect(notes.removed).toEqual([]);
    expect(notes.acChanged).toEqual([
      {
        id: 'FR-001',
        added: ['AC1: Ответ за 1 секунду.'],
        removed: ['AC1: Ответ за 2 секунды.'],
      },
    ]);
  });

  it('без supersedes удалённое требование попадает в removed', () => {
    const notes = buildReleaseNotes(before, after, { since: 'HEAD~1' });
    expect(notes.removed).toEqual(['FR-002']);
    expect(notes.superseded).toEqual([]);
  });

  it('collectSupersededIds читает frontmatter (строка/массив) и строку «supersedes:»', () => {
    const docs = [
      parseDocument(
        'a.md',
        '---\nid: FR-010\ntype: prd\ntitle: A\nstatus: draft\nsupersedes: FR-001\n---\n\n# A\n\nТекст.\n',
      ),
      parseDocument(
        'b.md',
        '---\nid: FR-011\ntype: prd\ntitle: B\nstatus: draft\n---\n\n# B\n\nsupersedes: FR-002.3\n',
      ),
    ];
    expect([...collectSupersededIds(docs)].sort()).toEqual(['FR-001', 'FR-002']);
  });

  it('formatReleaseNotesMd выводит все четыре раздела и +/- строки AC', () => {
    const notes = buildReleaseNotes(before, after, { since: 'abc1234', supersededIds: ['FR-002'] });
    const md = formatReleaseNotesMd(notes);
    expect(md).toContain('# Release notes (с abc1234)');
    expect(md).toContain('## Добавленные требования\n- US-003');
    expect(md).toContain('## Удалённые требования\n- (нет)');
    expect(md).toContain('## Заменённые требования (supersedes)\n- FR-002');
    expect(md).toContain('FR-001: − AC1: Ответ за 2 секунды.');
    expect(md).toContain('FR-001: + AC1: Ответ за 1 секунду.');
  });
});

describe('F-74.2: breaking-change эвристики и draft-предложения', () => {
  const req = (id: string, body: string, ac: string, extra = ''): string =>
    `---\nid: ${id}\ntype: prd\ntitle: ${id}\nstatus: draft\n${extra}---\n\n# ${id}\n\n${body}\n\n## Критерии приёмки\n\n- ${ac}\n\n## Негативный сценарий\n\nОшибка.\n`;
  const docs = (sources: [string, string][]): ReturnType<typeof parseDocument>[] =>
    sources.map(([p, s]) => parseDocument(p, s));
  const build = (beforeSources: [string, string][], afterSources: [string, string][]) => {
    const before = docs(beforeSources);
    const after = docs(afterSources);
    const notes = buildReleaseNotes(createSemanticSnapshot(before), createSemanticSnapshot(after), {
      since: 'HEAD~1',
      afterDocs: after,
    });
    return { notes, breaking: detectBreakingChanges(notes, before, after), after };
  };

  it('находит удалённый AC и удалённое требование без supersedes + draft-цитаты', () => {
    const beforeSrc = req('FR-010', 'Система обрабатывает заявку.', 'AC1: за 2 с.');
    const beforeDel = req('FR-011', 'Старая обработка.', 'AC1: за 3 с.');
    const afterSrc = req('FR-010', 'Система обрабатывает заявку.', 'AC1: за 1 с.');
    // FR-011 удалён без supersedes; AC1 у FR-010 переформулирован (старый AC считается удалённым).
    const { breaking, after } = build(
      [
        ['a.md', beforeSrc],
        ['b.md', beforeDel],
      ],
      [['a.md', afterSrc]],
    );
    expect(breaking.some((b) => b.kind === 'requirement-removed' && b.id === 'FR-011')).toBe(true);
    expect(breaking.some((b) => b.kind === 'ac-removed' && b.id === 'FR-010')).toBe(true);
    const removed = breaking.find((b) => b.kind === 'requirement-removed');
    expect(removed?.proposal?.evidenceQuote).toBeTruthy();
    expect(beforeDel.includes(removed?.proposal?.evidenceQuote ?? '')).toBe(true);
    expect(after[0]?.source.includes('AC1: за 1 с.')).toBe(true);
  });

  it('находит усиление модальности should→shall, но игнорирует косметику', () => {
    const before = req('FR-020', 'Система should хранить журнал событий 30 дней.', 'AC1: за 2 с.');
    const after = req('FR-020', 'Система shall хранить журнал событий 30 дней.', 'AC1: за 2 с.');
    const tightened = build([['a.md', before]], [['a.md', after]]);
    expect(tightened.breaking.map((b) => b.kind)).toContain('modality-tightened');
    expect(after.includes(tightened.breaking[0]?.proposal?.evidenceQuote ?? '')).toBe(true);

    const cosmetic = req('FR-020', 'Система shall хранить журнал событий 30 дней!', 'AC1: за 2 с.');
    expect(build([['a.md', after]], [['a.md', cosmetic]]).breaking).toEqual([]);
  });

  it('находит ужесточённый числовой порог (не более 2 с → не более 1 с)', () => {
    const before = req('FR-030', 'Система должна отвечать не более чем за 2 с.', 'AC1: за 2 с.');
    const after = req('FR-030', 'Система должна отвечать не более чем за 1 с.', 'AC1: за 1 с.');
    const result = build([['a.md', before]], [['a.md', after]]);
    expect(result.breaking.some((b) => b.kind === 'threshold-tightened')).toBe(true);
    expect(result.breaking.find((b) => b.kind === 'threshold-tightened')?.detail).toMatch(
      /Ужесточён верхний порог/,
    );
  });

  it('formatBreakingMd выводит разрушающие изменения и draft-предложения', () => {
    const before = req('FR-020', 'Система should хранить журнал 30 дней.', 'AC1: за 2 с.');
    const after = req('FR-020', 'Система shall хранить журнал 30 дней.', 'AC1: за 2 с.');
    const { breaking } = build([['a.md', before]], [['a.md', after]]);
    const md = formatBreakingMd(breaking);
    expect(md).toContain('## Разрушающие изменения');
    expect(md).toContain('FR-020 [modality-tightened]');
    expect(md).toContain('Предложение (draft):');
  });
});
