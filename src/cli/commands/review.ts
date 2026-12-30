import type { Command } from 'commander';
import {
  applySaKitPreset,
  baseId,
  buildDocumentInterviewQuestions,
  docsOfInputs,
  MAX_DOC_BYTES,
  planFixes,
  runStructural,
  traceRequirements,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/** F-39: единый review-прогон аналитика (диагностики + вопросы + кандидаты правок + пробелы). */
export function registerReviewCommand(program: Command, io: CliIo, collector: DocCollector): void {
  const { collectFiles, readInputs } = collector;

  program
    .command('review')
    .description(
      'Единый review аналитика: диагностики, вопросы, кандидаты правок и пробелы покрытия',
    )
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--preset <name>', 'пресет конвенций (zooticket|speckit|openspec|gost)')
    .option('--format <format>', 'text|json', 'text')
    .option('--fail-on-questions', 'exit 1, если есть вопросы или непокрытые требования')
    .action(async (paths: string[], opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const cwd = process.cwd();
        let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        if (opts.preset) config = applySaKitPreset(config, opts.preset as string);
        const files = collectFiles(paths, config, cwd, { warnUnmatched: true });
        if (files.length === 0) {
          io.fail(
            'Не найдено файлов требований: укажите пути или настройте "include" в sa-kit.config.json',
          );
          return;
        }
        const inputs = readInputs(files, cwd);
        if (inputs.length === 0) {
          io.fail(
            `Все файлы (${files.length}) превышают лимит ${MAX_DOC_BYTES} байт и пропущены — нечего проверять`,
          );
          return;
        }
        const report = runStructural(inputs, config);
        const docs = docsOfInputs(inputs, config);
        const fixes = planFixes(inputs, config);
        const traceReport = await traceRequirements({
          rootDir: cwd,
          requirementIds: [
            ...new Set(docs.map((d) => d.frontmatter?.id).filter((x): x is string => Boolean(x))),
          ],
          exclude: config.exclude,
          prefixes: config.ids.prefixes,
          strict: config.trace.strict,
        });
        const coveredIds = new Set(
          traceReport.requirements.filter((r) => r.refs.length > 0).map((r) => baseId(r.id)),
        );
        const uncoveredIds = docs
          .map((d) => d.frontmatter?.id)
          .filter((x): x is string => Boolean(x))
          .map((x) => baseId(x))
          .filter((id) => !coveredIds.has(id));
        const questions = docs.map((doc) => {
          const fileReport = report.files.find((f) => f.path === doc.path);
          return {
            path: doc.path,
            questions: buildDocumentInterviewQuestions(doc, fileReport?.diagnostics ?? []),
          };
        });
        const totalQuestions = questions.reduce((n, q) => n + q.questions.length, 0);
        const fixCandidates = fixes
          .filter((f) => f.changed)
          .map((f) => ({ path: f.path, appliedRules: f.appliedRules }));

        if (format === 'json') {
          io.log(
            JSON.stringify(
              {
                summary: report.summary,
                questions,
                totalQuestions,
                fixCandidates,
                uncoveredIds,
              },
              null,
              2,
            ),
          );
        } else {
          const lines: string[] = [
            `Score: ${report.summary.score} (errors=${report.summary.errors}, warnings=${report.summary.warnings})`,
            '',
            'Вопросы аналитика:',
          ];
          for (const q of questions) {
            lines.push(`${q.path}:`);
            for (const item of q.questions) lines.push(`  - ${item.text}`);
          }
          lines.push('', `Кандидаты правок (dry-run): ${fixCandidates.length}`);
          for (const f of fixCandidates) lines.push(`  - ${f.path}: ${f.appliedRules.join(', ')}`);
          lines.push('', `Непокрытые требования: ${uncoveredIds.length}`);
          for (const id of uncoveredIds) lines.push(`  - ${id}`);
          io.log(lines.join('\n'));
        }
        if (opts.failOnQuestions === true && (totalQuestions > 0 || uncoveredIds.length > 0)) {
          process.exitCode = 1;
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
