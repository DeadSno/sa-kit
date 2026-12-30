import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  computeApprovalState,
  evaluateGatePolicy,
  evaluateWorkflowGates,
  hasBusinessGoal,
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
        const approval = computeApprovalState(comments, requiredApprovals);
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = collector.collectDocs(paths, config, cwd);
        const report = runStructural(docs, config);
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
              { comments, approval, gates, ...(gateEval ? { gate: gateEval } : {}), passed },
              null,
              2,
            ),
          );
        } else {
          io.log(
            [
              `Ревью: ${approval.status}; approvals: ${approval.approvals.join(', ') || '(нет)'}; changes: ${approval.changeRequests.join(', ') || '(нет)'}; blocks: ${approval.blockers.join(', ') || '(нет)'}`,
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
