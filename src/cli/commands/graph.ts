import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  applySaKitPreset,
  buildNfrGapReport,
  buildRequirementGraph,
  formatGraph,
  formatNfrReport,
  type GraphFormat,
  graphHotspots,
  graphTestSelection,
  graphWhatIfRemove,
  mergeDiagramIntoGraph,
  parseDiagram,
  queryGraph,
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
      '--query <q>',
      'GQL-lite запрос: impact <ID>|deps <ID>|without <PATTERN> <RELATION|any> <PATTERN>|cycles [RELATION]|orphans|hotspots [N] (F-47.1)',
    )
    .option('--what-if <id>', 'what-if: последствия удаления узла (F-47.2)')
    .option('--hotspots [n]', 'risk hotspots: топ-N узлов по степени (F-47.2)')
    .option('--select-tests <id>', 'выбор тестов по impact узла: pytest/jest команды (F-47.3)')
    .option(
      '--diagram <path>',
      'импорт диаграммы (BPMN/draw.io/Structurizr/IDEF) как узлов графа, повторяемая (F-55.2)',
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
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
        let graph = buildRequirementGraph(docs, { includeAc: opts.ac === true });
        // F-55.2: импорт диаграмм (BPMN/draw.io/Structurizr/IDEF) как узлов графа.
        for (const diagramPath of (opts.diagram as string[]) ?? []) {
          const text = readFileSync(resolve(cwd, diagramPath), 'utf8');
          graph = mergeDiagramIntoGraph(graph, parseDiagram(text));
        }
        const queryMode =
          typeof opts.query === 'string' ||
          typeof opts.whatIf === 'string' ||
          opts.hotspots !== undefined ||
          typeof opts.selectTests === 'string';
        if (queryMode) {
          if (format !== 'mermaid' && format !== 'dot' && format !== 'json') {
            io.fail(`Неизвестный формат "${format}": ожидается mermaid|dot|json`);
            return;
          }
          const asJson = format === 'json';
          if (typeof opts.query === 'string') {
            const result = queryGraph(graph, opts.query);
            io.log(
              asJson
                ? JSON.stringify(result, null, 2)
                : `${result.mode}: ${result.nodes.join(', ') || '(пусто)'}`,
            );
          } else if (typeof opts.whatIf === 'string') {
            const result = graphWhatIfRemove(graph, opts.whatIf);
            io.log(
              asJson
                ? JSON.stringify(result, null, 2)
                : [
                    `what-if remove ${result.removed}:`,
                    `осиротевшие: ${result.orphaned.join(', ') || '(нет)'}`,
                    `зависимые (${result.affectedDependents.length}): ${result.affectedDependents.join(', ') || '(нет)'}`,
                    `зависимости (${result.affectedDependencies.length}): ${result.affectedDependencies.join(', ') || '(нет)'}`,
                  ].join('\n'),
            );
          } else if (typeof opts.selectTests === 'string') {
            const result = graphTestSelection(graph, opts.selectTests);
            io.log(
              asJson
                ? JSON.stringify(result, null, 2)
                : [
                    `Тесты для ${result.forId}: ${result.tests.join(', ') || '(нет)'}`,
                    ...(result.pytest ? [result.pytest] : []),
                    ...(result.jest ? [result.jest] : []),
                  ].join('\n'),
            );
          } else {
            const limit = opts.hotspots === true ? 10 : Number(opts.hotspots as string);
            if (!Number.isInteger(limit) || limit < 1) {
              io.fail(`Некорректное значение --hotspots «${opts.hotspots}»: ожидается целое ≥1`);
              return;
            }
            const result = graphHotspots(graph, limit);
            io.log(
              asJson
                ? JSON.stringify(result, null, 2)
                : result
                    .map(
                      (h) => `${h.id}: степень ${h.degree} (in ${h.inDegree}, out ${h.outDegree})`,
                    )
                    .join('\n'),
            );
          }
          return;
        }
        io.log(formatGraph(graph, format as GraphFormat));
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
