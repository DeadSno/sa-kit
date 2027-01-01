import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import type { Command } from 'commander';
import { normalizeReviewPath } from '../../core/index.js';
import type { CliIo } from '../io.js';

/**
 * F-76.1: запись решения ревью, привязанного к docHash конкретной версии
 * файла требования. Комментарий в том же markdown-формате, что читает
 * `review-status`, плюс служебный маркер `sa-kit:review path=… hash=…`.
 * Последующая правка требования меняет хэш → review-status переводит approval в pending.
 */
export function registerReviewApproveCommand(program: Command, io: CliIo): void {
  program
    .command('review-approve')
    .description(
      'Записать approval/changes/block ревью с привязкой к docHash версии требования (F-76.1)',
    )
    .argument('<review-file>', 'Markdown-файл ревью с комментариями ревьюеров')
    .argument('<requirement-file>', 'Файл требования, версия которого одобряется')
    .option('--reviewer <name>', 'имя ревьюера (как в @login)')
    .option('--decision <decision>', 'approve|changes|block', 'approve')
    .option('--note <text>', 'текст комментария (в одну строку)', '')
    .action((reviewFileArg: string, requirementFileArg: string, opts) => {
      try {
        const reviewer = typeof opts.reviewer === 'string' ? opts.reviewer.trim() : '';
        if (!reviewer) {
          io.fail('--reviewer обязателен: укажите имя ревьюера, например --reviewer alice');
          return;
        }
        if (!/^[A-Za-z0-9_.-]+$/.test(reviewer)) {
          io.fail(
            `Неверный --reviewer "${reviewer}": допустимы латинские буквы, цифры и символы . _ -`,
          );
          return;
        }
        const decision = String(opts.decision ?? 'approve').toLowerCase();
        if (decision !== 'approve' && decision !== 'changes' && decision !== 'block') {
          io.fail(`Неизвестное решение "${decision}": ожидается approve|changes|block`);
          return;
        }
        const cwd = process.cwd();
        const requirementPath = resolve(cwd, requirementFileArg);
        if (!existsSync(requirementPath) || !statSync(requirementPath).isFile()) {
          io.fail(`Файл требования не найден или это не файл: ${requirementFileArg}`);
          return;
        }
        const source = readFileSync(requirementPath, 'utf8');
        const hash = createHash('sha256').update(source, 'utf8').digest('hex');
        const relPath = normalizeReviewPath(relative(cwd, requirementPath));

        // Текст комментария — однострочный; убираем последовательности, ломающие HTML-маркер.
        const note = String(opts.note ?? '')
          .replace(/\r?\n/g, ' ')
          .replace(/<!--|-->/g, ' ')
          .trim();
        const token =
          decision === 'approve' ? 'APPROVE' : decision === 'changes' ? 'CHANGES' : 'BLOCK';
        const marker = `<!-- sa-kit:review path="${relPath}" hash="${hash}" -->`;
        const line = note
          ? `- [${token}] @${reviewer}: ${note} ${marker}`
          : `- [${token}] @${reviewer}: ${marker}`;

        const reviewPath = resolve(cwd, reviewFileArg);
        mkdirSync(dirname(reviewPath), { recursive: true });
        let prefix = '';
        if (existsSync(reviewPath)) {
          const existing = readFileSync(reviewPath, 'utf8');
          if (existing.length > 0 && !existing.endsWith('\n')) prefix = '\n';
        }
        appendFileSync(reviewPath, `${prefix}${line}\n`, 'utf8');
        io.log(
          `review-approve: добавлено ${token} @${reviewer} для ${relPath} (docHash ${hash.slice(0, 12)}…) в ${reviewFileArg}`,
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
