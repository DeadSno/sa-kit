import { DEFAULT_CONFIG, planRename } from '../../src/core/index.js';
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

  it('P2-3.3: hoverForPosition с предсобранным индексом даёт тот же результат', () => {
    const inputs = [{ path: 'us.md', source: DOC }];
    const cfg = structuredClone(DEFAULT_CONFIG);
    const prebuilt = buildRequirementIndex(inputs, cfg);
    const withIndex = hoverForPosition(inputs, cfg, 'us.md', { line: 7, character: 4 }, prebuilt);
    const withoutIndex = hoverForPosition(inputs, cfg, 'us.md', { line: 7, character: 4 });
    expect(withIndex).toEqual(withoutIndex);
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

  it('P1-9: альтернативные объявления id в кавычках и ## US-002: Title', () => {
    const inputs = [
      {
        path: 'quoted.md',
        source: '---\nid: "US-002"\ntype: user-story\ntitle: Q\nstatus: draft\n---\n\n# Q\n',
      },
      {
        path: 'heading.md',
        source: '# T\n\n## FR-07: Заголовок через двоеточие\n\nСсылка на US-002.\n',
      },
    ];
    const decls = findDeclarationLocations(inputs, 'US-002');
    expect(decls.map((d) => `${d.path}:${d.line}`)).toEqual(['quoted.md:1']);
    const frDecls = findDeclarationLocations(inputs, 'FR-07');
    expect(frDecls.map((d) => `${d.path}:${d.line}`)).toEqual(['heading.md:2']);
  });

  it('P1-9: buildRequirementIndex и planRename видят heading-объявление (нет дубля при rename)', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const inputs = [
      { path: 'a.md', source: '# FR-07 — Слоты\n\nТекст требования.\n' },
      { path: 'b.md', source: '# T\n\nСм. FR-07.\n' },
    ];
    const index = buildRequirementIndex(inputs, config);
    expect(index.get('FR-07')?.path).toBe('a.md');
    expect(() => planRename(inputs, 'FR-07', 'FR-07', config)).toThrow(/совпадает/);
    const plan = planRename(inputs, 'FR-07', 'FR-08', config);
    expect(plan.files.map((f) => f.path).sort()).toEqual(['a.md', 'b.md']);
  });

  it('P2-55: rename TC с доменным суффиксом (TC-API-01 → TC-API-02) и без домена', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const inputs = [
      { path: 'tc.md', source: '# Тесты\n\n## TC-API-01 — Логин\n\nПокрывает US-001.\n' },
      { path: 'a.md', source: '# T\n\nСм. TC-API-01.\n' },
    ];
    const plan = planRename(inputs, 'TC-API-01', 'TC-API-02', config);
    expect(plan.files.map((f) => f.path).sort()).toEqual(['a.md', 'tc.md']);
    expect(planRename(inputs, 'TC-API-01', 'TC-02', config).newId).toBe('TC-02');
    expect(() => planRename(inputs, 'TC-API-01', 'TC-API', config)).toThrow(/TC-DOMAIN-NN/);
  });
});
