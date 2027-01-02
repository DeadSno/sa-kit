import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  buildRequirementGraph,
  buildSiteBundle,
  runStructural,
  traceRequirements,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-88.1: `sa-kit site` — статичный портал корпуса в один каталог (без сети):
 * навигация по ID, страницы требований, trace-матрица, граф и поиск по JSON-индексу.
 */
export function registerSiteCommand(program: Command, io: CliIo, collector: DocCollector): void {
  program
    .command('site')
    .description('Статичный портал корпуса: страницы требований, trace-матрица, граф, поиск (F-88)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--out <dir>', 'каталог выхода портала', 'site')
    .action(async (paths: string[], opts) => {
      try {
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = collector.collectDocs(paths, config, cwd, { warnUnmatched: true });
        const report = runStructural(docs, config);
        const requirementIds = [
          ...new Set(
            docs
              .map((d) => (d.frontmatter?.id ? String(d.frontmatter.id) : undefined))
              .filter((x): x is string => Boolean(x)),
          ),
        ];
        const trace = await traceRequirements({
          rootDir: cwd,
          requirementIds,
          exclude: config.exclude,
          prefixes: config.ids.prefixes,
          strict: config.trace.strict,
          includeDocs: true,
        });
        const bundle = buildSiteBundle({
          docs,
          graph: buildRequirementGraph(docs),
          trace,
          report,
        });
        const outDir = resolve(cwd, String(opts.out ?? 'site'));
        mkdirSync(outDir, { recursive: true });
        for (const [rel, content] of bundle.files) {
          const target = resolve(outDir, rel);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, content, 'utf8');
        }
        io.log(
          `site: записан портал в ${opts.out} (требований: ${bundle.requirements.length}, файлов: ${bundle.files.size})`,
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
