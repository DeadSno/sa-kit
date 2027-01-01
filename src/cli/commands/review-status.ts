import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  evaluateApprovalFreshness,
  evaluateGatePolicy,
  evaluateWorkflowGates,
  hasBusinessGoal,
  normalizeReviewPath,
  parseReviewComments,
  runStructural,
  validateGatePolicy,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-51.2: статус ревью по markdown-комментариям (multi-reviewer approval)
 * и проверки DoR/DoD поверх отчёта lint и gate-политики.
 */
export function registerReviewStatusCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('review-status')
    .description('Статус approval по комментариям ревьюеров и гейты DoR/DoD (F-51.2)')
    .argument('<file>', 'Markdown-файл с комментариями ревью (- [APPROVE] @name: …)')
    .argument('[paths...]', 'пути требований для lint (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--reviewers <n>', 'сколько уникальных approval нужно', '1')
    .option('--policy <path>', 'JSON-файл gate-политики (minApprovals/requireReady/requireDone)')
    .option('--format <format>', 'text|json', 'text')
    .option('--fail-on-pending', 'exit 1, если approval не подтверждён или DoR/DoD не пройдены')
    .action((file: string, paths: string[], opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const requiredApprovals = Number(opts.reviewers);
        if (!Number.isInteger(requiredApprovals) || requiredApprovals < 0) {
          io.fail('--reviewers должен быть целым числом ≥ 0');
          return;
        }
        const cwd = process.cwd();
        const reviewPath = resolve(cwd, file);
        if (!existsSync(reviewPath)) {
          io.fail(`Файл ревью не найден: ${file}`);
          return;
        }
        const comments = parseReviewComments(readFileSync(reviewPath, 'utf8'));
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = collector.collectDocs(paths, config, cwd);
        const report = runStructural(docs, config);
        // F-76.1: хэши текущих версий документов (по собранным docs — тот же source, что линтится).
        const currentHashes = new Map<string, string>();
        for (const doc of docs) {
          currentHashes.set(
            normalizeReviewPath(doc.path),
            createHash('sha256').update(doc.source, 'utf8').digest('hex'),
          );
        }
        // Маркер может ссылаться на файл вне lint-путей — дочитываем его с диска.
        for (const comment of comments) {
          if (!comment.targetPath || currentHashes.has(normalizeReviewPath(comment.targetPath))) {
            continue;
          }
          const abs = resolve(cwd, comment.targetPath);
          if (existsSync(abs)) {
            currentHashes.set(
              normalizeReviewPath(comment.targetPath),
              createHash('sha256').update(readFileSync(abs, 'utf8'), 'utf8').digest('hex'),
            );
          }
        }
        const freshness = evaluateApprovalFreshness(comments, currentHashes, requiredApprovals);
        const approval = freshness.approval;
        const gates = evaluateWorkflowGates(report, approval, {
          requiredApprovals,
          hasBusinessGoal: docs.every((d) => hasBusinessGoal(d)),
        });
        let gateEval: ReturnType<typeof evaluateGatePolicy> | undefined;
        if (typeof opts.policy === 'string' && opts.policy) {
          const policyPath = resolve(cwd, opts.policy);
          if (!existsSync(policyPath)) {
            io.fail(`Политика гейта не найдена: ${opts.policy}`);
            return;
          }
          const policy = validateGatePolicy(
            JSON.parse(readFileSync(policyPath, 'utf8')) as unknown,
          );
          gateEval = evaluateGatePolicy(report, policy, {
            approval,
            workflowGates: gates,
          });
        }
        const passed =
          approval.status === 'approved' &&
          gates.definitionOfReady &&
          gates.definitionOfDone &&
          (gateEval ? gateEval.passed : true);
        if (format === 'json') {
          io.log(
            JSON.stringify(
              {
                comments,
                approval,
                // F-76.1: решения, привязанные к другой версии документа, и пометки.
                staleComments: freshness.stale.map((c) => ({
                  reviewer: c.reviewer,
                  decision: c.decision,
                  targetPath: c.targetPath ?? null,
                  reason: c.reason,
                })),
                notes: freshness.notes,
                gates,
                ...(gateEval ? { gate: gateEval } : {}),
                passed,
              },
              null,
              2,
            ),
          );
        } else {
          io.log(
            [
              `Ревью: ${approval.status}; approvals: ${approval.approvals.join(', ') || '(нет)'}; changes: ${approval.changeRequests.join(', ') || '(нет)'}; blocks: ${approval.blockers.join(', ') || '(нет)'}`,
              ...freshness.notes.map((note) => `Внимание: ${note}`),
              `DoR: ${gates.definitionOfReady ? 'готово' : `не готово (${gates.reasons.dor.join('; ')})`}`,
              `DoD: ${gates.definitionOfDone ? 'готово' : `не готово (${gates.reasons.dod.join('; ')})`}`,
              ...(gateEval
                ? [
                    `Политика гейта: ${gateEval.passed ? 'пройдена' : `нарушений ${gateEval.violations.length}`}`,
                  ]
                : []),
            ].join('\n'),
          );
        }
        if (opts.failOnPending === true && !passed) process.exitCode = 1;
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
