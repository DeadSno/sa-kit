import { DEFAULT_CONFIG } from '../../src/core/index.js';
import {
  buildRequirementIndex,
  computeDiagnosticsByPath,
  computeFoldingRanges,
  findDeclarationLocations,
  safeCodeActions,
} from '../../src/lsp/server.js';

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
