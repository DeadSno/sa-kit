import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  atomicWriteTextFileSync,
  buildEarsDecisionTable,
  compileEarsStatement,
  generateEarsTestCases,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/** F-43.1: EARS-компилятор — таблица решений/автомат и генерация TC из EARS. */
export function registerEarsCompileCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('ears-compile')
    .description('Скомпилировать EARS-формулировки в таблицу решений и тест-кейсы (F-43.1)')
    .argument('[paths...]', 'пути требований (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'text|json', 'text')
    .option('--write-tests <dir>', 'записать сгенерированные TC в каталог (атомарно)')
    .option('--fail-on-gaps', 'exit 1, если есть незаполненные комбинации условий')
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
        const statements = [];
        for (const doc of docs) {
          const id = typeof doc.frontmatter?.id === 'string' ? doc.frontmatter.id : undefined;
          for (const segment of doc.segments) {
            for (const raw of segment.text.split(/(?<=[.!?…])\s+|\n+/)) {
              const st = compileEarsStatement(raw, id);
              if (st) statements.push(st);
            }
          }
        }
        const table = buildEarsDecisionTable(statements);
        const tests = generateEarsTestCases(statements);
        if (typeof opts.writeTests === 'string' && opts.writeTests) {
          const outDir = resolve(cwd, opts.writeTests);
          mkdirSync(outDir, { recursive: true });
          for (const tc of tests) {
            const content = [
              '---',
              `id: ${tc.id}`,
              'type: test-case',
              `title: ${JSON.stringify(tc.title)}`,
              'status: draft',
              ...(tc.statementId ? ['relations:', `  - verifies: ${tc.statementId}`] : []),
              '---',
              '',
              `# ${tc.title}`,
              '',
              '## Критерии приёмки',
              '',
              `- AC1: Дано: ${tc.given}; Когда: ${tc.when}; Тогда: ${tc.outcome}.`,
              '',
              '## Негативный сценарий',
              '',
              'При недоступности сервиса тест завершается с ошибкой.',
              '',
            ].join('\n');
            atomicWriteTextFileSync(resolve(outDir, `${tc.id}.md`), content);
          }
          io.err(`sa-kit: сгенерировано TC: ${tests.length} → ${opts.writeTests}`);
        }
        if (format === 'json') {
          io.log(JSON.stringify({ statements, table, tests }, null, 2));
        } else {
          const lines = [`EARS-формулировок: ${statements.length}`];
          lines.push('Таблица решений:');
          for (const row of table.rows) {
            lines.push(
              `- ${Object.entries(row.conditions)
                .map(([k, v]) => `${v ? '✓' : '✗'} ${k}`)
                .join('; ')} → ${row.outcome}${row.statementId ? ` [${row.statementId}]` : ''}`,
            );
          }
          lines.push(`Незаполненных комбинаций: ${table.missingCombinations.length}`);
          lines.push('Тест-кейсы:');
          for (const tc of tests) {
            lines.push(
              `- ${tc.id}: ${tc.title} | Given: ${tc.given} | When: ${tc.when} | Then: ${tc.outcome}`,
            );
          }
          io.log(lines.join('\n'));
        }
        if (opts.failOnGaps === true && table.missingCombinations.length > 0) {
          process.exitCode = 1;
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
