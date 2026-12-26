import { DEFAULT_CONFIG } from '../../src/core/index.js';
import {
  buildRequirementIndex,
  computeDocumentLinks,
  findDeclarationLocations,
  hoverForPosition,
  tokenAtLine,
} from '../../src/core/navigation/index.js';

const DOC = `---
id: US-001
type: user-story
title: Выбор слота
status: draft
---

# US-001 — Выбор слота

Система должна работать быстро.
`;

const TEMPLATE = `---
id: US-001
type: user-story
title: Название истории
status: draft
---

# US-001 — Название истории
`;

describe('navigation core', () => {
  it('tokenAtLine находит токен под курсором и miss вне токена', () => {
    expect(tokenAtLine('# US-001 — Выбор', 4)?.token).toBe('US-001');
    expect(tokenAtLine('# US-001 — Выбор', 0)).toBeUndefined();
  });

  it('findDeclarationLocations: fm-строка и заголовок', () => {
    const decls = findDeclarationLocations([{ path: 'us.md', source: DOC }], 'US-001');
    expect(decls.map((d) => d.line)).toEqual([1, 7]);
    expect(decls[0]?.path).toBe('us.md');
  });

  it('hoverForPosition: приоритет текущего файла при дублях ID', () => {
    const inputs = [
      { path: 'templates/user-story.md', source: TEMPLATE },
      { path: 'us.md', source: DOC },
    ];
    const hover = hoverForPosition(inputs, structuredClone(DEFAULT_CONFIG), 'us.md', {
      line: 7,
      character: 4,
    });
    expect(hover?.kind).toBe('requirement');
    if (hover?.kind === 'requirement') {
      expect(hover.info.title).toBe('Выбор слота');
      expect(hover.info.refs).toBeGreaterThanOrEqual(2);
    }
  });

  it('hoverForPosition: слово-туман и пустая позиция', () => {
    const inputs = [{ path: 'us.md', source: DOC }];
    const lineIdx = DOC.split('\n').length - 2;
    const hover = hoverForPosition(inputs, structuredClone(DEFAULT_CONFIG), 'us.md', {
      line: lineIdx,
      character: 25,
    });
    expect(hover?.kind).toBe('vague');

    const none = hoverForPosition(inputs, structuredClone(DEFAULT_CONFIG), 'us.md', {
      line: 0,
      character: 0,
    });
    expect(none).toBeNull();
  });

  it('computeDocumentLinks: токены и markdown-ссылки ведут на объявления', () => {
    const inputs = [
      { path: 'us.md', source: DOC },
      {
        path: 'link.md',
        source: '# T\n\nСм. US-001 и [FR-01](fr.md).\n',
      },
      {
        path: 'fr.md',
        source: '---\nid: FR-01\ntype: prd\ntitle: Слоты\nstatus: draft\n---\n\n# FR-01 — Слоты\n',
      },
    ];
    const links = computeDocumentLinks(inputs, 'link.md');
    expect(links.map((l) => l.targetPath)).toEqual(['us.md', 'fr.md']);
  });

  it('buildRequirementIndex считает упоминания по корпусу', () => {
    const index = buildRequirementIndex(
      [
        { path: 'us.md', source: DOC },
        { path: 'ref.md', source: '# T\n\nСм. US-001 и US-001.AC1.\n' },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(index.get('US-001')?.refs).toBe(4);
    expect(index.get('US-001')?.type).toBe('user-story');
  });
});
