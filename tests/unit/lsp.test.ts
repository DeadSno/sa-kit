import { DEFAULT_CONFIG } from '../../src/core/index.js';
import { computeDiagnosticsByPath } from '../../src/lsp/server.js';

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

  it('обычный документ без ID даёт SA-STR-001 под своим путём', () => {
    const byPath = computeDiagnosticsByPath(
      [{ uri: 'file:///a.md', path: 'a.md', source: '# T\n\nТекст.\n' }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect((byPath.get('a.md') ?? []).map((d) => d.ruleId)).toContain('SA-STR-001');
  });
});
