import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';

// P2-85: SA-STR-011 — на Windows префикс корня сравнивается без учёта регистра,
// иначе LSP-путь с другим регистром сегмента молча пропускал битую ссылку.

function flipCase(path: string): string {
  return path.replace(/[A-Za-z]/g, (c) =>
    c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase(),
  );
}

describe('SA-STR-011 регистр пути на Windows (P2-85)', () => {
  it.skipIf(process.platform !== 'win32')(
    'case-перевёрнутые root/docPath: битая ссылка флагается, ссылка наружу не проверяется',
    () => {
      const root = mkdtempSync(join(tmpdir(), 'sa-kit-link-case-'));
      writeFileSync(join(root, 'exists.md'), '# Ok\n', 'utf8');
      const source = `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n- [ok](exists.md)\n- [bad](missing.md)\n- [out](../outside.md)\n`;
      const report = runStructural(
        [{ path: flipCase(join(root, 'doc.md')), source }],
        structuredClone(DEFAULT_CONFIG),
        { rootDir: root.toUpperCase() },
      );
      const messages = (report.files[0]?.diagnostics ?? [])
        .filter((d) => d.ruleId === 'SA-STR-011')
        .map((d) => d.message);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain('missing.md');
    },
  );
});
