import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_CONFIG, parseDocument, WorkspaceContext } from '../../src/core/index.js';
import {
  buildAcCoverageLenses,
  buildRequirementIndex,
  computeDiagnosticsByPath,
  computeDiagnosticsByPathIncremental,
  computeFoldingRanges,
  createLspDiagnosticsState,
  findDeclarationLocations,
  SEMANTIC_REVIEW_COMMAND,
  safeCodeActions,
  semanticProviderFromConfig,
  uriToRelPath,
} from '../../src/lsp/server.js';
import { callTool } from '../../src/mcp/tools.js';

// F-40.2: graceful degradation фабрики провайдера по конфигу (off/host — причина,
// agent/direct без параметров — причина, с параметрами — провайдер).
describe('F-40: semanticProviderFromConfig', () => {
  const reasonOf = (cfg: typeof DEFAULT_CONFIG): string => {
    const resolved = semanticProviderFromConfig(cfg);
    return 'unavailableReason' in resolved ? resolved.unavailableReason : '';
  };

  it('off и host недоступны generic LSP-клиенту с объяснением', () => {
    const off = structuredClone(DEFAULT_CONFIG);
    off.semantic.mode = 'off';
    expect(reasonOf(off)).toContain('отключено');
    const host = structuredClone(DEFAULT_CONFIG);
    host.semantic.mode = 'host';
    expect(reasonOf(host)).toContain('sa_semantic_start');
  });

  it('agent без команды — причина; с командой — провайдер', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.semantic.mode = 'agent';
    cfg.semantic.command = undefined;
    expect(reasonOf(cfg)).toContain('semantic.command');
    cfg.semantic.command = process.execPath;
    const resolved = semanticProviderFromConfig(cfg);
    expect('provider' in resolved).toBe(true);
  });

  it('direct без модели — причина; команда зарегистрирована корректно', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.semantic.mode = 'direct';
    cfg.semantic.model = undefined;
    const prev = process.env.SA_KIT_LLM_MODEL;
    delete process.env.SA_KIT_LLM_MODEL;
    try {
      expect(reasonOf(cfg)).toContain('SA_KIT_LLM_MODEL');
    } finally {
      if (prev !== undefined) process.env.SA_KIT_LLM_MODEL = prev;
    }
    expect(SEMANTIC_REVIEW_COMMAND).toBe('sa-kit.semanticReview');
  });
});

describe('computeFoldingRanges', () => {
  it('диапазоны по заголовкам не выходят за секции', () => {
    const ranges = computeFoldingRanges('# T\n\nтекст\n\n## A\n\nстрока\n\n## B\n\nстрока\n');
    expect(ranges).toEqual([
      { startLine: 0, endLine: 11 },
      { startLine: 4, endLine: 7 },
      { startLine: 8, endLine: 11 },
    ]);
  });
});

const COLLECTION = `# Требования

### FR-01

Система должна показывать слоты.

### FR-02

Система должна рассчитывать сумму.
`;

describe('uriToRelPath (P1-36)', () => {
  it('вложенный файл даёт POSIX-относительный путь, совпадающий с ключом listInputs', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-lsp-path-'));
    try {
      expect(uriToRelPath(root, pathToFileURL(join(root, 'spec', 'a.md')).href)).toBe('spec/a.md');
      expect(uriToRelPath(root, pathToFileURL(join(root, 'a.md')).href)).toBe('a.md');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('computeDiagnosticsByPath (LSP grouping)', () => {
  it('секции коллекции группируются под исходный файл без #FR', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.collections.enabled = true;
    const byPath = computeDiagnosticsByPath(
      [{ uri: 'file:///fr.md', path: 'fr.md', source: COLLECTION }],
      config,
    );
    expect([...byPath.keys()]).toEqual(['fr.md']);
    const ruleIds = (byPath.get('fr.md') ?? []).map((d) => d.ruleId);
    expect(ruleIds).toContain('SA-STR-007');
  });

  it('P1-49: SA-STR-011 разрешает ссылки от rootDir воркспейса, а не от cwd процесса', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-lsp-root-'));
    try {
      mkdirSync(join(root, 'spec'));
      writeFileSync(join(root, 'spec', 'other.md'), '# O\n\nТекст.\n', 'utf8');
      const source =
        '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\n[other](other.md) и [missing](missing.md)\n';
      const config = structuredClone(DEFAULT_CONFIG);
      const byPath = computeDiagnosticsByPath(
        [{ uri: 'file:///spec/a.md', path: 'spec/a.md', source }],
        config,
        root,
      );
      const msgs011 = (byPath.get('spec/a.md') ?? [])
        .filter((d) => d.ruleId === 'SA-STR-011')
        .map((d) => d.message);
      // Существующий other.md не флагается; отсутствующий missing.md — флагается.
      expect(msgs011).toHaveLength(1);
      expect(msgs011[0]).toContain('missing.md');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-30.3: buildAcCoverageLenses показывает покрытые и непокрытые AC-пункты', () => {
    const source =
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n- AC2: за 3 с.\n';
    const parsed = parseDocument('a.md', source);
    const report = {
      requirements: [
        {
          id: 'US-001',
          refs: [
            { file: 'tests/a.test.ts', line: 1, testName: 'covers ac1', ac: 'AC1', kind: 'covers' },
          ],
          mentions: [],
        },
      ],
      orphans: [],
      coverage: { covered: 1, passed: 1, total: 1, percent: 100 },
      tests: [],
    } as unknown as Parameters<typeof buildAcCoverageLenses>[3];
    const lenses = buildAcCoverageLenses(parsed, source.split('\n'), 'US-001', report);
    expect(lenses).toEqual([
      { line: 11, title: 'AC1: покрыт (covers ac1)' },
      { line: 12, title: 'AC2: не покрыт' },
    ]);
  });

  it('P2-68: инкрементальная валидация эквивалентна полной после правки и удаления файла', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-lsp-incr-'));
    try {
      const a = {
        uri: 'file:///a.md',
        path: 'a.md',
        source:
          '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка.\n',
      };
      const b = {
        uri: 'file:///b.md',
        path: 'b.md',
        source:
          '---\nid: US-002\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nРеализует US-001. Как пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка.\n',
      };
      const state = createLspDiagnosticsState();
      const sortIds = (m: Map<string, { ruleId: string }[]>): string[] =>
        [...m.entries()].flatMap(([p, ds]) => ds.map((d) => `${p}:${d.ruleId}`)).sort();
      const first = computeDiagnosticsByPathIncremental([a, b], config, root, state);
      expect(sortIds(first)).toEqual(sortIds(computeDiagnosticsByPath([a, b], config, root)));
      // Правка a.md: b.md ссылается на US-001 → affected, диагностики согласованы с полным прогоном.
      const a2 = { ...a, source: a.source.replace('действие', 'быстрое действие') };
      const second = computeDiagnosticsByPathIncremental([a2, b], config, root, state);
      expect(sortIds(second)).toEqual(sortIds(computeDiagnosticsByPath([a2, b], config, root)));
      // Удаление a.md: ссылка b.md становится битой (010) — как в полном прогоне.
      const third = computeDiagnosticsByPathIncremental([b], config, root, state);
      expect(sortIds(third)).toEqual(sortIds(computeDiagnosticsByPath([b], config, root)));
      expect((third.get('b.md') ?? []).map((d) => d.ruleId)).toContain('SA-STR-010');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('buildRequirementIndex + findDeclarationLocations: fm и heading объявления', () => {
    const inputs = [
      {
        uri: 'file:///us.md',
        path: 'us.md',
        source:
          '---\nid: US-001\ntype: user-story\ntitle: Выбор слота\nstatus: draft\n---\n\n# US-001 — Выбор слота\n',
      },
      {
        uri: 'file:///ref.md',
        path: 'ref.md',
        source: '# T\n\nРеализует US-001 полностью.\n',
      },
      {
        uri: 'file:///fr.md',
        path: 'fr.md',
        source: '# FR-07 — Слоты\n\nТекст.\n',
      },
    ];
    const index = buildRequirementIndex(inputs, structuredClone(DEFAULT_CONFIG));
    expect(index.get('US-001')?.title).toBe('Выбор слота');
    expect(index.get('US-001')?.status).toBe('draft');
    expect(index.get('US-001')?.refs).toBe(3);
    expect(index.get('FR-07')?.id).toBe('FR-07');

    const usDecls = findDeclarationLocations(inputs, 'US-001');
    expect(usDecls.map((l) => l.range.start.line)).toEqual([1, 7]);
    const frDecls = findDeclarationLocations(inputs, 'FR-07');
    expect(frDecls).toHaveLength(1);
    expect(frDecls[0]?.range.start.line).toBe(0);
  });

  it('P1-21: safeCodeActions перехватывает падение quick-fix, логирует и возвращает null', () => {
    const logs: string[] = [];
    expect(
      safeCodeActions(
        () => {
          throw new Error('boom');
        },
        (m) => logs.push(m),
      ),
    ).toBeNull();
    expect(logs.join('\n')).toContain('boom');
    expect(
      safeCodeActions(
        () => [],
        (m) => logs.push(m),
      ),
    ).toEqual([]);
  });

  it('обычный документ без ID даёт SA-STR-001 под своим путём', () => {
    const byPath = computeDiagnosticsByPath(
      [{ uri: 'file:///a.md', path: 'a.md', source: '# T\n\nТекст.\n' }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect((byPath.get('a.md') ?? []).map((d) => d.ruleId)).toContain('SA-STR-001');
  });
});

describe('F-01.2/P2-18.5: единый WorkspaceContext и кап размера для каналов', () => {
  const doc = (id: string): string =>
    `---\nid: ${id}\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;

  it('P1-69: .md >512 КБ режется на #chunk-N в WorkspaceContext/MCP, прочие форматы пропускаются; include и дубликат вне include', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-ctx-'));
    try {
      mkdirSync(join(root, 'spec'), { recursive: true });
      mkdirSync(join(root, 'docs'), { recursive: true });
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['spec/**/*.md', 'spec/**/*.txt'] }),
        'utf8',
      );
      writeFileSync(join(root, 'spec', 'a.md'), doc('US-001'), 'utf8');
      writeFileSync(join(root, 'spec', 'b.md'), doc('US-002'), 'utf8');
      // P1-69: .md сверх капа режется на части, frontmatter/id сохраняются в каждой.
      writeFileSync(
        join(root, 'spec', 'big.md'),
        `${doc('US-003')}\n${'x'.repeat(520_000)}`,
        'utf8',
      );
      // Не-.md формат сверх капа по-прежнему пропускается и озвучивается.
      writeFileSync(join(root, 'spec', 'big.txt'), `${'x'.repeat(520_000)}`, 'utf8');
      // Файл вне include с дублирующимся ID
      writeFileSync(join(root, 'docs', 'dup.md'), doc('US-001'), 'utf8');

      const ctx = new WorkspaceContext(root);
      const inputs = ctx
        .listInputs()
        .map((i) => ({ uri: `file:///${i.path}`, path: i.path, source: i.source }));
      const basePaths = inputs.map((i) => i.path.split('#')[0]).sort();
      expect(new Set(basePaths)).toEqual(new Set(['spec/a.md', 'spec/b.md', 'spec/big.md']));
      const bigChunks = inputs.filter((i) => i.path.startsWith('spec/big.md#chunk-'));
      expect(bigChunks.length).toBeGreaterThan(1);
      expect(ctx.lastSkippedLarge.map((f) => f.path)).toEqual(['spec/big.txt']);
      const byPath = computeDiagnosticsByPath(inputs, ctx.getConfig());
      expect((byPath.get('spec/b.md') ?? []).map((d) => d.ruleId)).not.toContain('SA-STR-003');

      // MCP по path-режиму: тот же набор входов (include + нарезка/пропуск).
      const mcpReport = (await callTool('sa_lint_structural', { path: 'spec/b.md' }, root)) as {
        files: { path: string; diagnostics: { ruleId: string }[] }[];
        skippedLarge?: { path: string }[];
      };
      expect(mcpReport.files.map((f) => f.path).sort()).toEqual(['spec/b.md']);
      // P2-92: пропуск по размеру виден MCP-потребителю в lint-отчёте, а не только в trace.
      expect(mcpReport.skippedLarge?.map((f) => f.path)).toEqual(['spec/big.txt']);
      expect(mcpReport.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId))).not.toContain(
        'SA-STR-003',
      );
      // P1-69: MCP-цель >512 КБ (.md) проверяется частями #chunk-N, а не отклоняется лимитом.
      const bigReport = (await callTool('sa_lint_structural', { path: 'spec/big.md' }, root)) as {
        files: { path: string }[];
      };
      expect(bigReport.files.length).toBeGreaterThan(1);
      expect(bigReport.files.every((f) => f.path.startsWith('spec/big.md#chunk-'))).toBe(true);
      // P1-37 (ядро): replacement с `./` не дублирует уже отсканированный файл.
      const replaced = ctx.listInputs([{ path: './spec/a.md', source: doc('US-001') }]);
      expect(
        replaced
          .map((i) => i.path)
          .filter((p) => !p.includes('#'))
          .sort(),
      ).toEqual(['spec/a.md', 'spec/b.md']);
      // Открытый документ вне include (как открытый в LSP/редакторе) линтуется против корпуса
      // и видит дубликат с US-001 из include.
      const outsideReport = (await callTool(
        'sa_lint_structural',
        { path: 'docs/dup.md' },
        root,
      )) as { files: { path: string; diagnostics: { ruleId: string }[] }[] };
      expect(
        outsideReport.files.find((f) => f.path === 'docs/dup.md')?.diagnostics.map((d) => d.ruleId),
      ).toContain('SA-STR-003');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-65: getIndex инвалидируется заменой содержимого той же длины (другой ID)', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-ctx-index-'));
    try {
      mkdirSync(join(root, 'spec'), { recursive: true });
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['spec/**/*.md'] }),
        'utf8',
      );
      writeFileSync(join(root, 'spec', 'a.md'), doc('US-001'), 'utf8');
      const ctx = new WorkspaceContext(root);
      const first = ctx.getIndex();
      expect([...first.keys()]).toContain('US-001');
      // Несохранённый буфер той же длины с другим ID — индекс обязан обновиться.
      const replaced = ctx.getIndex(ctx.listInputs([{ path: 'spec/a.md', source: doc('US-009') }]));
      expect([...replaced.keys()]).toContain('US-009');
      expect([...replaced.keys()]).not.toContain('US-001');
      // Тот же inputs повторно — тот же объект индекса (кэш по содержимому).
      const again = ctx.getIndex(ctx.listInputs([{ path: 'spec/a.md', source: doc('US-009') }]));
      expect(again).toBe(replaced);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
