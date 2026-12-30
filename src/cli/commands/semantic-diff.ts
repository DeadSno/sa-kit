import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  createSemanticSnapshot,
  diffSemanticSnapshots,
  loadSemanticSnapshot,
  saveSemanticSnapshot,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-52: семантический diff поверх снимков воркспейса
 * (AC добавлены/удалены, пороги и NFR-цели изменены, переписанные формулировки).
 */
export function registerSemanticDiffCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('semantic-diff')
    .description('Семантический diff: снимок (--save) или сравнение с ним (--against)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--save <path>', 'записать снимок текущего воркспейса (атомарно) и выйти')
    .option('--against <path>', 'снимок для сравнения с текущим воркспейсом')
    .option('--format <format>', 'text|json', 'text')
    .option('--fail-on-changes', 'exit 1, если семантический diff непуст')
    .action((paths: string[], opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        if (opts.save !== undefined && opts.against !== undefined) {
          io.fail('--save и --against взаимоисключающие: выберите один режим');
          return;
        }
        if (opts.save === undefined && opts.against === undefined) {
          io.fail('Укажите --save <snapshot.json> или --against <snapshot.json>');
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = collector.collectDocs(paths, config, cwd);
        if (opts.save !== undefined) {
          const snapshot = createSemanticSnapshot(docs);
          saveSemanticSnapshot(resolve(cwd, opts.save as string), snapshot);
          io.err(
            `sa-kit: семантический снимок записан (${snapshot.docs.length} документов): ${opts.save}`,
          );
          return;
        }
        const againstPath = resolve(cwd, opts.against as string);
        if (!existsSync(againstPath)) {
          io.fail(`Семантический снимок не найден: ${opts.against} (создайте через --save)`);
          return;
        }
        const diff = diffSemanticSnapshots(
          loadSemanticSnapshot(againstPath),
          createSemanticSnapshot(docs),
        );
        if (format === 'json') {
          io.log(JSON.stringify(diff, null, 2));
        } else {
          const lines: string[] = [];
          const section = (title: string, rows: string[]): void => {
            if (rows.length === 0) return;
            lines.push(`${title}:`);
            for (const row of rows) lines.push(`- ${row}`);
          };
          section('Документы добавлены', diff.addedDocs);
          section('Документы удалены', diff.removedDocs);
          section(
            'AC добавлены',
            diff.acAdded.map((d) => `${d.id}: ${d.ac}`),
          );
          section(
            'AC удалены',
            diff.acRemoved.map((d) => `${d.id}: ${d.ac}`),
          );
          section(
            'Пороги добавлены',
            diff.thresholdsAdded.map((d) => `${d.id}: ${d.threshold}`),
          );
          section(
            'Пороги удалены',
            diff.thresholdsRemoved.map((d) => `${d.id}: ${d.threshold}`),
          );
          section(
            'NFR-цели изменены',
            diff.nfrTargetsChanged.map(
              (d) => `${d.id}.${d.field}: ${d.before ?? '(нет)'} → ${d.after ?? '(нет)'}`,
            ),
          );
          section(
            'Переписанные формулировки (сходство)',
            diff.rewritten.map((d) => `${d.id}: ${d.similarity}`),
          );
          section(
            'Scope creep: новые документы без бизнес-цели',
            diff.scopeCreep.map((d) => `${d.id} (${d.path})`),
          );
          io.log(lines.length > 0 ? lines.join('\n') : 'Семантических изменений нет');
        }
        const hasChanges =
          diff.addedDocs.length +
            diff.removedDocs.length +
            diff.acAdded.length +
            diff.acRemoved.length +
            diff.thresholdsAdded.length +
            diff.thresholdsRemoved.length +
            diff.nfrTargetsChanged.length +
            diff.rewritten.length +
            diff.scopeCreep.length >
          0;
        if (opts.failOnChanges === true && hasChanges) process.exitCode = 1;
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
