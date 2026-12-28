import type { Command } from 'commander';
import {
  applySaKitPreset,
  buildNfrGapReport,
  buildRequirementGraph,
  formatGraph,
  formatNfrReport,
  type GraphFormat,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/** P2-70.3: команды `graph` и `nfr-report` вынесены из cli/index.ts. */
export function registerGraphCommand(program: Command, io: CliIo, collector: DocCollector): void {
  program
    .command('graph')
    .description('Граф зависимостей требований (mermaid|dot|json)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'mermaid|dot|json', 'mermaid')
    .option('--collections', 'режим коллекций: виртуальные документы по секциям с ID')
    .option('--ac', 'включить AC-узлы ID.ACn (рёбра derives) в граф (F-30.1)')
    .option(
      '--preset <name>',
      'пресет конвенций (zooticket|speckit|openspec|gost), повторяемая',
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .action((opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'mermaid' && format !== 'dot' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается mermaid|dot|json`);
          return;
        }
        const cwd = process.cwd();
        let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        for (const preset of (opts.preset as string[]) ?? [])
          config = applySaKitPreset(config, preset);
        if (opts.collections) config.collections.enabled = true;
        const docs = collector.collectDocs([], config, cwd);
        io.log(
          formatGraph(
            buildRequirementGraph(docs, { includeAc: opts.ac === true }),
            format as GraphFormat,
          ),
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });

  program
    .command('nfr-report')
    .description('Отчёт пробелов NFR по атрибутам качества и структурированной схеме (text|json)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'text|json', 'text')
    .action((paths: string[], opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = collector.collectDocs(paths, config, cwd, { warnUnmatched: true });
        const report = buildNfrGapReport(docs);
        io.log(format === 'json' ? JSON.stringify(report, null, 2) : formatNfrReport(report));
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
