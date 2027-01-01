import {
  buildReleaseNotes,
  collectSupersededIds,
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
