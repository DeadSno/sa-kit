import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  formatGitHubPrComment,
  formatSarifReviewComment,
  formatTelegramReview,
  type Report,
  runStructural,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-58.2: сформировать тело уведомления о ревью (Telegram MarkdownV2 /
 * GitHub PR-comment / SARIF-сводка) без сети; отправку выполняет конвейер.
 */
export function registerReviewNotifyCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('review-notify')
    .description(
      'Тело уведомления о ревью для Telegram/GitHub PR по отчёту lint или SARIF (F-58.2)',
    )
    .argument('[paths...]', 'пути требований (если не задан --report/--sarif)')
    .option('--target <target>', 'telegram|github-pr|sarif', 'github-pr')
    .option('--report <path>', 'готовый JSON-отчёт lint')
    .option('--sarif <path>', 'готовый SARIF-отчёт (для --target sarif)')
    .option('--title <title>', 'заголовок уведомления Telegram')
    .option('--repo-url <url>', 'URL репозитория для Telegram')
    .option('--max-items <n>', 'максимум диагностик в уведомлении', '10')
    .option('--out <path>', 'записать результат в файл')
    .action((paths: string[], opts) => {
      try {
        const target = String(opts.target ?? 'github-pr');
        if (!['telegram', 'github-pr', 'sarif'].includes(target)) {
          io.fail(`Неизвестный target "${target}": ожидается telegram|github-pr|sarif`);
          return;
        }
        const maxItems = Number(opts.maxItems);
        if (!Number.isInteger(maxItems) || maxItems < 1) {
          io.fail('--max-items должен быть целым числом ≥ 1');
          return;
        }
        const cwd = process.cwd();
        let text: string;
        if (target === 'sarif') {
          if (typeof opts.sarif !== 'string' || !opts.sarif) {
            io.fail('--target sarif требует --sarif <path>');
            return;
          }
          const p = resolve(cwd, opts.sarif);
          if (!existsSync(p)) {
            io.fail(`SARIF-отчёт не найден: ${opts.sarif}`);
            return;
          }
          text = formatSarifReviewComment(JSON.parse(readFileSync(p, 'utf8')) as unknown, maxItems);
        } else {
          let report: Report;
          if (typeof opts.report === 'string' && opts.report) {
            const p = resolve(cwd, opts.report);
            if (!existsSync(p)) {
              io.fail(`Отчёт не найден: ${opts.report}`);
              return;
            }
            report = JSON.parse(readFileSync(p, 'utf8')) as Report;
          } else {
            const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
            report = runStructural(collector.collectDocs(paths, config, cwd), config);
          }
          text =
            target === 'telegram'
              ? formatTelegramReview(report, {
                  maxItems,
                  ...(typeof opts.title === 'string' ? { title: opts.title } : {}),
                  ...(typeof opts.repoUrl === 'string' ? { repoUrl: opts.repoUrl } : {}),
                })
              : formatGitHubPrComment(report, { maxItems });
        }
        if (typeof opts.out === 'string' && opts.out) {
          const out = resolve(cwd, opts.out);
          mkdirSync(dirname(out), { recursive: true });
          writeFileSync(out, `${text}\n`, 'utf8');
          io.log(`Уведомление записано: ${opts.out} (target=${target})`);
        } else {
          io.log(text);
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
