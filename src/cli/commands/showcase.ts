import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  buildShowcase,
  type Report,
  runStructural,
  type ShowcaseTarget,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-54.3: витрина публикации — отчёт lint → Confluence storage XHTML / Notion
 * blocks JSON / SVG-бейдж (без сети; публикацию выполняет вызывающий конвейер).
 */
export function registerShowcaseCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('showcase')
    .description('Сформировать страницу Confluence/Notion или SVG-бейдж с score (F-54.3)')
    .argument('[paths...]', 'файлы/каталоги для линта (или --report <report.json>)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--report <path>', 'готовый JSON-отчёт lint вместо повторного прогона')
    .option('--target <target>', 'confluence|notion|badge', 'confluence')
    .option('--title <title>', 'заголовок страницы')
    .option('--badge-url <url>', 'внешний URL SVG-бейджа для Notion')
    .option('--out <path>', 'записать результат в файл')
    .action((paths: string[], opts) => {
      try {
        const target = opts.target as ShowcaseTarget;
        if (!['confluence', 'notion', 'badge'].includes(target)) {
          io.fail(`Неизвестный target "${target}": ожидается confluence|notion|badge`);
          return;
        }
        const cwd = process.cwd();
        let report: Report;
        if (typeof opts.report === 'string' && opts.report) {
          const p = resolve(cwd, opts.report);
          if (!existsSync(p)) {
            io.fail(`Отчёт не найден: ${opts.report}`);
            return;
          }
          report = JSON.parse(readFileSync(p, 'utf8')) as Report;
          if (!report?.summary || !Array.isArray(report.files)) {
            io.fail(`Некорректный JSON-отчёт: ${opts.report}`);
            return;
          }
        } else {
          const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
          const docs = collector.collectDocs(paths, config, cwd, { warnUnmatched: true });
          report = runStructural(docs, config);
        }
        const text = buildShowcase(report, {
          target,
          ...(typeof opts.title === 'string' && opts.title ? { title: opts.title } : {}),
          ...(typeof opts.badgeUrl === 'string' && opts.badgeUrl
            ? { badgeUrl: opts.badgeUrl }
            : {}),
        });
        if (typeof opts.out === 'string' && opts.out) {
          const outPath = resolve(cwd, opts.out);
          mkdirSync(dirname(outPath), { recursive: true });
          writeFileSync(outPath, `${text}\n`, 'utf8');
          io.log(`Витрина записана: ${opts.out} (target=${target})`);
        } else {
          io.log(text);
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
