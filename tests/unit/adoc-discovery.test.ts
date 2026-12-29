import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceContext } from '../../src/core/index.js';

const adoc = (id: string) =>
  `= ${id} Название\n\nКак пользователь, я хочу вход, чтобы работать.\n\n== Критерии\n\n* При ошибке входа система показывает сообщение за 1 секунду.\n`;
const md = (id: string) =>
  `---\nid: ${id}\ntitle: T\nstatus: approved\ntype: user-story\n---\n\n# ${id} Название\n\nКак пользователь, я хочу вход, чтобы работать.\n\n## Критерии\n\n- При ошибке входа система показывает сообщение за 1 секунду.\n`;

describe('P2-99: сбор входов находит AsciiDoc наряду с Markdown', () => {
  it('дефолтный include и развёртывание каталога собирают .adoc и .md', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-adoc-'));
    try {
      mkdirSync(join(root, 'spec'), { recursive: true });
      writeFileSync(join(root, 'spec', 'US-001.adoc'), adoc('US-001'), 'utf8');
      writeFileSync(join(root, 'spec', 'US-002.md'), md('US-002'), 'utf8');

      const ctx = new WorkspaceContext(root);
      const config = ctx.getConfig();
      expect(config.include).toEqual([
        'spec/**/*.{md,adoc}',
        'requirements/**/*.{md,adoc}',
        'docs/requirements/**/*.{md,adoc}',
      ]);
      expect(
        ctx
          .listInputs()
          .map((i) => i.path)
          .sort(),
      ).toEqual(['spec/US-001.adoc', 'spec/US-002.md']);

      const collected = ctx.collectInputs(['spec'], config);
      expect(collected.map((p) => p.replaceAll('\\', '/')).sort()).toEqual([
        `${root.replaceAll('\\', '/')}/spec/US-001.adoc`,
        `${root.replaceAll('\\', '/')}/spec/US-002.md`,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
