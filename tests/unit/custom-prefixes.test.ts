import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../../src/core/config/index.js';
import {
  buildRequirementGraph,
  buildRequirementIndex,
  buildWorkspaceIndex,
  collectDeclaredIds,
  DEFAULT_CONFIG,
  extractReferences,
  parseDocument,
  patternForType,
  runStructural,
  tokenAtLine,
  typeForIdPrefix,
} from '../../src/core/index.js';
import { callTool } from '../../src/mcp/tools.js';

const doc = (id: string, type: string, body: string, fmExtra = ''): string => `---
id: ${id}
type: ${type}
title: T
status: draft
${fmExtra}---

# ${id} — Документ

Как пользователь, я хочу действие, чтобы была польза.

${body}

## Критерии приёмки

- AC1: Обработка занимает не более 2 секунд.

## Негативный сценарий

При ошибке система возвращает код 400.
`;

describe('P2-94: кастомные префиксы ID', () => {
  const cfg = structuredClone(DEFAULT_CONFIG);
  cfg.ids.prefixes = { REQ: 'prd', STORY: 'user-story' };

  it('валидация конфига: формат префикса, запрет переопределения встроенных, разрешение в ids.patterns', () => {
    expect(() => parseConfig({ ids: { prefixes: { req: 'prd' } } }, 'x.json')).toThrow(
      /2–6 заглавных/,
    );
    expect(() => parseConfig({ ids: { prefixes: { US: 'prd' } } }, 'x.json')).toThrow(
      /встроенный префикс/,
    );
    expect(() => parseConfig({ ids: { patterns: { prd: '^REQ-\\d{4}$' } } }, 'x.json')).toThrow(
      /кастомный префикс/,
    );
    expect(() =>
      parseConfig(
        { ids: { prefixes: { REQ: 'prd' }, patterns: { prd: '^REQ-\\d{4}$' } } },
        'x.json',
      ),
    ).not.toThrow();
  });

  it('patternForType/typeForIdPrefix понимают встроенные и кастомные префиксы', () => {
    expect(patternForType('prd', {}, cfg.ids.prefixes).test('REQ-101')).toBe(true);
    expect(patternForType('prd', {}, cfg.ids.prefixes).test('FR-001')).toBe(true);
    expect(patternForType('nfr', {}, cfg.ids.prefixes).test('REQ-101')).toBe(false);
    expect(typeForIdPrefix('REQ-101', cfg.ids.prefixes)).toBe('prd');
    expect(typeForIdPrefix('STORY-001', cfg.ids.prefixes)).toBe('user-story');
    expect(typeForIdPrefix('FR-001')).toBe('prd');
  });

  it('документы с кастомными ID индексируются, граф и ссылки их видят, формат не ругается', () => {
    const source = doc('REQ-101', 'prd', 'Связано с STORY-001 и REQ-999.');
    const story = doc('STORY-001', 'user-story', 'Реализует REQ-101.');
    const report = runStructural(
      [
        { path: 'req.md', source },
        { path: 'story.md', source: story },
      ],
      cfg,
    );
    const reqDiags = report.files
      .find((f) => f.path === 'req.md')
      ?.diagnostics.map((d) => d.ruleId);
    expect(reqDiags).not.toContain('SA-STR-002');
    expect(reqDiags).toContain('SA-STR-010');
    const index = buildWorkspaceIndex([
      parseDocument('req.md', source, { prefixes: cfg.ids.prefixes }),
      parseDocument('story.md', story, { prefixes: cfg.ids.prefixes }),
    ]);
    expect([...index.keys()]).toEqual(expect.arrayContaining(['REQ-101', 'STORY-001']));
    const parsed = parseDocument('req.md', source, { prefixes: cfg.ids.prefixes });
    expect(collectDeclaredIds(parsed)).toContain('REQ-101');
    expect(extractReferences(parsed).map((r) => r.id)).toContain('STORY-001');
    const graph = buildRequirementGraph([
      parsed,
      parseDocument('story.md', story, { prefixes: cfg.ids.prefixes }),
    ]);
    expect(graph.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['REQ-101', 'STORY-001']));
    expect(tokenAtLine('см. REQ-101', 6, cfg.ids.prefixes)?.token).toBe('REQ-101');
  });

  it('коллекции с кастомным префиксом режутся по заголовкам REQ', () => {
    const coll = `# Коллекция\n\n### REQ-201\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n\n### REQ-202\n\nТекст.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const collectionCfg = structuredClone(cfg);
    collectionCfg.collections.enabled = true;
    const report = runStructural([{ path: 'coll.md', source: coll }], collectionCfg);
    expect(report.files.map((f) => f.id)).toEqual(['REQ-201', 'REQ-202']);
  });

  it('P2-94: изоляция воркспейсов — без объявления в ids.prefixes REQ не распознаётся', () => {
    const source = doc('REQ-101', 'prd', 'Текст.');
    const withPrefix = runStructural([{ path: 'a.md', source }], cfg);
    expect(withPrefix.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-002');
    const withoutPrefix = runStructural(
      [{ path: 'a.md', source }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(withoutPrefix.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-002');
  });

  it('P2-94: MCP и LSP-индекс видят кастомные префиксы из конфига воркспейса', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-prefix-'));
    try {
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'], ids: { prefixes: { REQ: 'prd' } } }),
        'utf8',
      );
      const source = doc('REQ-101', 'prd', 'Текст требования.');
      writeFileSync(join(root, 'req.md'), source, 'utf8');
      const mcpReport = (await callTool('sa_lint_structural', { path: 'req.md' }, root)) as {
        files: { diagnostics: { ruleId: string }[] }[];
      };
      expect(mcpReport.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-002');
      const index = buildRequirementIndex([{ path: 'req.md', source }], {
        ...structuredClone(DEFAULT_CONFIG),
        ids: { ...cfg.ids },
      });
      expect([...index.keys()]).toContain('REQ-101');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
