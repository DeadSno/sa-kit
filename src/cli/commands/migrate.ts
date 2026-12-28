import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  applyFrontmatterRelations,
  atomicWriteTextFileSync,
  buildRequirementGraph,
  docsOfInputs,
  suggestFrontmatterRelations,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-30.4: миграция inline-связей в frontmatter `relations`
 * (dry-run по умолчанию — ничего не пишет). P2-70.3: вынесена из cli/index.ts.
 */
export function registerMigrateCommand(
  traceCommand: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  const { collectFiles, readInputs } = collector;
  traceCommand
    .command('migrate')
    .description('Перенести inline-связи во frontmatter relations (F-30.4; по умолчанию dry-run)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--dry-run', 'только показать предложения, файлы не менять (по умолчанию)')
    .option('--apply', 'записать предложенные связи во frontmatter relations (атомарно)')
    .option('--json', 'вывести предложения в JSON')
    .action((opts) => {
      try {
        // P2-76: dry-run и apply взаимоисключающие — dry-run не должен молча писать.
        if (opts.dryRun === true && opts.apply === true) {
          io.fail('--dry-run и --apply взаимоисключающие: выберите один режим');
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = docsOfInputs(readInputs(collectFiles([], config, cwd), cwd), config);
        const graph = buildRequirementGraph(docs);
        const proposals = suggestFrontmatterRelations(docs, graph);
        const apply = opts.apply === true;
        if (apply && proposals.length > 0) {
          const byPath = new Map<string, typeof proposals>();
          for (const p of proposals) {
            const list = byPath.get(p.path) ?? [];
            list.push(p);
            byPath.set(p.path, list);
          }
          let updated = 0;
          const skipped: string[] = [];
          for (const [path, list] of byPath) {
            const abs = resolve(cwd, path);
            if (!existsSync(abs)) continue;
            const source = readFileSync(abs, 'utf8');
            const next = applyFrontmatterRelations(source, list);
            if (next === null || next === source) {
              skipped.push(path);
              continue;
            }
            atomicWriteTextFileSync(abs, next);
            updated++;
          }
          for (const path of skipped) {
            io.err(`sa-kit: migrate пропущен ${path}: нет frontmatter или нечего добавлять`);
          }
          if (opts.json === true) {
            io.log(
              JSON.stringify(
                { dryRun: false, graphSchemaVersion: graph.schemaVersion, updated, proposals },
                null,
                2,
              ),
            );
            return;
          }
          io.log(`Обновлено файлов: ${updated}, предложений: ${proposals.length}`);
          return;
        }
        if (opts.json === true) {
          io.log(
            JSON.stringify(
              { dryRun: !apply, graphSchemaVersion: graph.schemaVersion, proposals },
              null,
              2,
            ),
          );
          return;
        }
        if (proposals.length === 0) {
          io.log('Связи уже во frontmatter relations — миграция не требуется.');
          return;
        }
        io.log(
          `Предложения frontmatter relations (dry-run, файлы не изменены): ${proposals.length}`,
        );
        for (const p of proposals) {
          io.log(`  ${p.path}: ${p.from} -> ${p.to} (${p.relation}, ${p.source})`);
        }
        io.log('Для записи добавьте --apply.');
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
