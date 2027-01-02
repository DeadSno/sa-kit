import type { Command } from 'commander';
import {
  computeMutationScore,
  docsOfInputs,
  formatMutationScore,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-66.2: `sa-kit mutation-score` — детерминированные мутации требований
 * и доля «убитых» связанными TC/AC-ассертами; файлы требования не меняются.
 */
export function registerMutationScoreCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('mutation-score')
    .description('Mutation score требований: killed/survived/equivalent по TC/AC-ассертам (F-66.2)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--seed <n>', 'сид детерминированного мутатора', '1')
    .option('--format <format>', 'text|json', 'text')
    .action((paths: string[], opts) => {
      try {
        const format = String(opts.format ?? 'text');
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const seed = Number(opts.seed);
        if (!Number.isInteger(seed) || seed < 0) {
          io.fail('--seed должен быть целым числом ≥ 0');
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const inputs = collector.readInputs(collector.collectFiles(paths, config, cwd), cwd);
        const docs = docsOfInputs(inputs, config);
        // TC-документы из полного воркспейса (могут лежать вне явных путей требований).
        const wsInputs = workspaceFor(cwd).listInputs();
        const byPath = new Map(inputs.map((i) => [i.path, i.source] as const));
        for (const item of wsInputs) {
          if (!byPath.has(item.path)) byPath.set(item.path, item.source);
        }
        const allDocs = docsOfInputs(
          [...byPath].map(([path, source]) => ({ path, source })),
          config,
        );
        const result = computeMutationScore(docs, allDocs, { seed });
        io.log(
          format === 'json'
            ? JSON.stringify(result, null, 2)
            : formatMutationScore(result).trimEnd(),
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
