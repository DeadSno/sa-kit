import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changedFilesSinceMergeBase } from '../../src/cli/changed-files.js';

/** F-84.1: отбор файлов от merge-base без запуска CLI. */
describe('F-84.1: changedFilesSinceMergeBase', () => {
  const git = (cwd: string, args: string[]): void => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.stdout}`);
  };
  const doc = (id: string, body: string): string =>
    `---\nid: ${id}\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;

  let dir: string;
  let noGit: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sa-kit-changed-'));
    noGit = mkdtempSync(join(tmpdir(), 'sa-kit-nogit-'));
    mkdirSync(join(dir, 'spec'), { recursive: true });
    git(dir, ['init', '-q', '-b', 'main']);
    git(dir, ['config', 'user.name', 'test']);
    git(dir, ['config', 'user.email', 'test@example.com']);
    writeFileSync(join(dir, 'spec', 'a.md'), doc('FR-001', 'Sys shall work.'), 'utf8');
    writeFileSync(join(dir, 'spec', 'b.md'), doc('FR-002', 'Sys shall store.'), 'utf8');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-q', '-m', 'base']);
    git(dir, ['checkout', '-q', '-b', 'feature']);
    writeFileSync(join(dir, 'spec', 'a.md'), doc('FR-001', 'Sys shall respond.'), 'utf8');
    writeFileSync(join(dir, 'spec', 'c.md'), doc('FR-003', 'Sys shall log.'), 'utf8');
    rmSync(join(dir, 'spec', 'b.md'));
    writeFileSync(join(dir, 'spec', 'd.md'), doc('FR-004', 'Sys shall save.'), 'utf8');
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(noGit, { recursive: true, force: true });
  });

  it('возвращает добавленные/изменённые и untracked файлы под cwd, без удалённых', () => {
    const res = changedFilesSinceMergeBase(join(dir, 'spec'));
    const names = res.paths.map((p) => p.split(/[\\/]/).pop());
    expect(res.ref).toBe('main');
    expect(names).toEqual(['a.md', 'c.md', 'd.md']);
    expect(names).not.toContain('b.md');
    // Пути нормализованы в POSIX-вид, как в workspace.collectInputs / collectFiles.
    expect(res.paths.every((p) => !p.includes('\\') && p.includes('/spec/'))).toBe(true);
    expect(changedFilesSinceMergeBase(join(dir, 'spec'), 'main').paths).toEqual(res.paths);

    // Корень репозитория: git-пути («spec/a.md») собираются от cwd без дублирования сегмента.
    const fromRoot = changedFilesSinceMergeBase(dir);
    expect(
      fromRoot.paths.map((p) => p.replaceAll('\\', '/').replace(/^.*?\/spec\//, 'spec/')),
    ).toEqual(['spec/a.md', 'spec/c.md', 'spec/d.md']);
  });

  it('даёт понятную ошибку вне git-репозитория и при неизвестном ref', () => {
    expect(() => changedFilesSinceMergeBase(noGit)).toThrow(/требует git-репозиторий/);
    expect(() => changedFilesSinceMergeBase(dir, 'no-such-ref')).toThrow(/не найден базовый ref/);
  });
});
