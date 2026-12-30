import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  acSectionRanges,
  applySaKitPreset,
  baseId,
  buildDocumentInterviewQuestions,
  docsOfInputs,
  generateTests,
  MAX_DOC_BYTES,
  runStructural,
  type TestFramework,
  traceRequirements,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/** P2-70.3: команды `interview` и `generate-tests` вынесены из cli/index.ts. */
export function registerInterviewCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  const { collectFiles, collectDocs, readInputs } = collector;

  program
    .command('interview')
    .description(
      'Вопросы интервьюера аналитика по диагностикам, покрытию AC и реестрам (text|json)',
    )
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'text|json', 'text')
    .option('--fail-on-questions', 'exit 1, если есть вопросы (гейт готовности к интервью)')
    .action(async (paths: string[], opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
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
            `Все файлы (${files.length}) превышают лимит ${MAX_DOC_BYTES} байт и пропущены — нечего интервьюировать`,
          );
          return;
        }
        const docs = docsOfInputs(inputs, config);
        const report = runStructural(inputs, config);
        // Trace-контур: непокрытые AC по покрытым тестами ссылкам с .ACn-тегами.
        const coveredAcByReq = new Map<string, Set<string>>();
        const acDocs = docs.filter((d) => d.frontmatter?.id && acSectionRanges(d).length > 0);
        if (acDocs.length > 0) {
          const reqIds = [...new Set(acDocs.map((d) => baseId(String(d.frontmatter?.id))))];
          const traceReport = await traceRequirements({
            rootDir: cwd,
            requirementIds: reqIds,
            exclude: config.exclude,
            prefixes: config.ids.prefixes,
            strict: config.trace.strict,
          });
          for (const r of traceReport.requirements) {
            coveredAcByReq.set(
              baseId(r.id).toUpperCase(),
              new Set(
                r.refs.filter((x) => x.ac && x.status !== 'skipped').map((x) => x.ac as string),
              ),
            );
          }
        }
        const documents = docs.map((doc) => {
          const fileReport = report.files.find((f) => f.path === doc.path);
          const reqId = doc.frontmatter?.id
            ? baseId(String(doc.frontmatter.id)).toUpperCase()
            : undefined;
          const hasAc = acSectionRanges(doc).length > 0;
          const questions = buildDocumentInterviewQuestions(doc, fileReport?.diagnostics ?? [], {
            ...(hasAc && reqId
              ? { coveredAc: coveredAcByReq.get(reqId) ?? new Set<string>() }
              : {}),
          });
          return {
            ...(doc.frontmatter?.id ? { id: String(doc.frontmatter.id) } : {}),
            path: doc.path,
            questions,
          };
        });
        const total = documents.reduce((n, d) => n + d.questions.length, 0);
        if (format === 'json') {
          io.log(JSON.stringify({ total, documents }, null, 2));
        } else {
          const lines: string[] = [];
          for (const d of documents) {
            lines.push(`${d.id ?? '—'} (${d.path}):`);
            if (d.questions.length === 0) {
              lines.push('  вопросов нет: структурных пробелов не обнаружено');
            } else {
              for (const [i, q] of d.questions.entries()) lines.push(`  ${i + 1}. ${q.text}`);
            }
          }
          lines.push('', `Всего вопросов: ${total}`);
          io.log(lines.join('\n'));
        }
        if (opts.failOnQuestions === true && total > 0) process.exitCode = 1;
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });

  program
    .command('generate-tests')
    .description('Сгенерировать шаблоны тест-кейсов из критериев приёмки')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--framework <name>', 'pytest|jest', 'pytest')
    .option('--out <dir>', 'каталог вывода сгенерированных файлов', 'generated-tests')
    .option('--collections', 'режим коллекций: несколько требований в одном файле (### FR-01 …)')
    .option('--force', 'перезаписывать существующие сгенерированные файлы')
    .option(
      '--preset <name>',
      'пресет конвенций (zooticket|speckit|openspec|gost), повторяемая',
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .action((paths: string[], opts) => {
      try {
        const framework = opts.framework as string;
        if (framework !== 'pytest' && framework !== 'jest') {
          io.fail(`Неизвестный framework "${framework}": ожидается pytest|jest`);
          return;
        }
        const cwd = process.cwd();
        let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        for (const preset of (opts.preset as string[]) ?? [])
          config = applySaKitPreset(config, preset);
        if (opts.collections) config.collections.enabled = true;
        const docs = collectDocs(paths, config, cwd, { warnUnmatched: true });
        const generated = generateTests(docs, framework as TestFramework);
        const outDir = resolve(cwd, opts.out as string);
        mkdirSync(outDir, { recursive: true });
        let written = 0;
        const skipped: string[] = [];
        for (const file of generated) {
          const target = join(outDir, file.file);
          // Без --force не затираем отредактированные пользователем файлы (P2-15.2).
          if (existsSync(target) && !opts.force) {
            skipped.push(target);
            continue;
          }
          writeFileSync(target, file.content, 'utf8');
          io.log(`Создан ${target}`);
          written++;
        }
        for (const target of skipped) {
          io.log(`Пропущен (уже существует; перезапись — с --force): ${target}`);
        }
        io.log(
          `generate-tests: сгенерировано файлов: ${written}${skipped.length > 0 ? `, пропущено: ${skipped.length}` : ''}`,
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
