import { spawnSync } from 'node:child_process';
import { relative } from 'node:path';
import type { Command } from 'commander';
import {
  buildReleaseNotes,
  createSemanticSnapshot,
  detectBreakingChanges,
  docsOfInputs,
  formatBreakingMd,
  formatReleaseNotesMd,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-74.1: release-notes --since <ref> — добавленные/удалённые/заменённые
 * требования и изменённые AC по снапшотам semantic-diff между ревизией git
 * и текущим состоянием воркспейса. Без сети, детерминированно.
 */

interface GitResult {
  status: number;
  stdout: string;
  stderr: string;
}

function git(args: string[], cwd: string): GitResult {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** Пути, удалённые (или переименованные прочь) в Working Tree относительно <ref>. */
function deletedPathsSince(ref: string, pathspecs: string[], cwd: string): string[] {
  const diff = git(
    ['diff', '--name-status', ref, '--', ...pathspecs.map((p) => `:(glob)${p}`)],
    cwd,
  );
  if (diff.status !== 0) return [];
  const out: string[] = [];
  for (const line of diff.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const status = parts[0] ?? '';
    if (status.startsWith('D')) out.push(parts[1] ?? '');
    else if (status.startsWith('R')) out.push(parts[2] ?? ''); // старый путь при переименовании
  }
  return [...new Set(out.filter(Boolean))];
}

export function registerReleaseNotesCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('release-notes')
    .description(
      'Release notes по семантическим снапшотам: added/removed/superseded/AC-changed (F-74.1)',
    )
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--since <ref>', 'git-реф или коммит, с которого строится сравнение')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'md|json', 'md')
    .action((paths: string[], opts) => {
      try {
        const format = String(opts.format ?? 'md');
        if (format !== 'md' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается md|json`);
          return;
        }
        const since = typeof opts.since === 'string' ? opts.since.trim() : '';
        if (!since) {
          io.fail('--since обязателен: укажите git-реф или коммит, например --since HEAD~1');
          return;
        }
        const cwd = process.cwd();
        const check = git(['rev-parse', '--verify', `${since}^{commit}`], cwd);
        if (check.status !== 0) {
          io.fail(
            `Не удалось разрешить git-реф "${since}": ${check.stderr.trim() || 'не git-репозиторий'}`,
          );
          return;
        }
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const files = collector.collectFiles(paths, config, cwd);
        // collectFiles возвращает абсолютные пути, а git show/diff — репозиторно-относительные.
        const relFiles = files.map((f) => relative(cwd, f).replaceAll('\\', '/'));
        const pathspecs = paths.length > 0 ? paths : config.include;
        const candidates = [
          ...new Set([...relFiles, ...deletedPathsSince(since, pathspecs, cwd)]),
        ].sort();

        const beforeInputs: { path: string; source: string }[] = [];
        for (const rel of candidates) {
          const shown = git(['show', `${since}:${rel}`], cwd);
          if (shown.status === 0) beforeInputs.push({ path: rel, source: shown.stdout });
        }
        const afterInputs = collector.readInputs(files, cwd);
        const beforeDocs = docsOfInputs(beforeInputs, config);
        const afterDocs = docsOfInputs(afterInputs, config);
        const notes = buildReleaseNotes(
          createSemanticSnapshot(beforeDocs),
          createSemanticSnapshot(afterDocs),
          { since, afterDocs },
        );
        // F-74.2: эвристики breaking + draft-предложения (без автоправки файлов).
        const breaking = detectBreakingChanges(notes, beforeDocs, afterDocs);
        const md = `${formatReleaseNotesMd(notes)}\n${formatBreakingMd(breaking)}`.trimEnd();
        io.log(format === 'json' ? JSON.stringify({ ...notes, breaking }, null, 2) : `${md}\n`);
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
