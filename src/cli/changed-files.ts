import { spawnSync } from 'node:child_process';
import { relative, resolve, sep } from 'node:path';
import { normalizeWorkspacePath } from '../core/index.js';

/** F-84.1: базовые ref'ы, которые пробуются при `--changed` без аргумента. */
const DEFAULT_REFS = ['main', 'origin/main', 'master', 'origin/master'];

function git(args: string[], cwd: string): { status: number; stdout: string; stderr: string } {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

/**
 * F-84.1: список добавленных/изменённых файлов относительно merge-base HEAD и `<ref>`
 * (включая неотслеживаемые файлы, исключая удалённые). Возвращает абсолютные пути
 * в пределах `cwd`. При отсутствии git / ref / общей истории — понятная ошибка.
 */
export function changedFilesSinceMergeBase(
  cwd: string,
  ref?: string,
): { paths: string[]; ref: string; base: string } {
  const top = git(['rev-parse', '--show-toplevel'], cwd);
  if (top.status !== 0) {
    throw new Error(
      '--changed требует git-репозиторий: текущий каталог не входит в git-работшее дерево',
    );
  }
  const root = top.stdout.trim();
  const candidates = ref ? [ref] : DEFAULT_REFS;
  let chosen: string | undefined;
  for (const candidate of candidates) {
    if (git(['rev-parse', '--verify', `${candidate}^{commit}`], root).status === 0) {
      chosen = candidate;
      break;
    }
  }
  if (!chosen) {
    throw new Error(
      `--changed: не найден базовый ref (${candidates.join(', ')}); укажите --changed <ref>`,
    );
  }
  const mergeBase = git(['merge-base', 'HEAD', chosen], root);
  if (mergeBase.status !== 0) {
    throw new Error(
      `--changed: не удалось найти merge-base HEAD и "${chosen}": ${mergeBase.stderr.trim() || 'нет общей истории'}`,
    );
  }
  const base = mergeBase.stdout.trim();
  const tracked = git(['diff', '--name-only', '--diff-filter=ACMR', '-z', base], root);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'], root);
  if (tracked.status !== 0 || untracked.status !== 0) {
    throw new Error(
      `--changed: ошибка git diff/ls-files: ${(tracked.stderr || untracked.stderr).trim()}`,
    );
  }
  // На Windows CI tmpdir() может быть коротким 8.3-путём (RUNNER~1), а git
  // --show-toplevel — длинным: relative(root, cwd) тогда начинается с `..`.
  // В таком случае cwd и есть корень репозитория, и префикс отсекать не нужно.
  const relCwd = relative(root, cwd).split(sep).join('/');
  const prefix = relCwd !== '' && !relCwd.startsWith('..') ? `${relCwd}/` : '';
  const paths = [...tracked.stdout.split('\0'), ...untracked.stdout.split('\0')]
    .map((p) => p.trim())
    .filter((p) => p !== '' && (!prefix || p.startsWith(prefix)))
    // Пути собираем от cwd (в той же форме, что collectInputs/fast-glob),
    // а не от root — иначе короткий/длинный путь на Windows не совпадёт.
    .map((p) =>
      normalizeWorkspacePath(
        resolve(cwd, prefix ? (p.startsWith(prefix) ? p.slice(prefix.length) : p) : p),
      ),
    );
  return { paths: [...new Set(paths)].sort(), ref: chosen, base };
}
