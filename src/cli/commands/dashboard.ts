import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  atomicWriteTextFileSync,
  buildRegistryOwners,
  collectReportBlockers,
  diffBaseline,
  evaluateGatePolicy,
  loadBaseline,
  parseHistory,
  type RiskReport,
  renderDashboardHtml,
  type runStructural,
  summarizeHistoryBy,
  summarizeHistoryTrend,
  validateGatePolicy,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/** P2-70.3: команды `dashboard` и `gate` вынесены из cli/index.ts. */
export function registerDashboardCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('dashboard')
    .description('HTML/JSON-дашборд качества из истории lint --history (F-37.2)')
    .argument('[history]', 'JSONL-история прогонов', '.sa-kit-history.jsonl')
    .option('--out <path>', 'куда писать HTML (по умолчанию dashboard.html)')
    .option('--report <path>', 'JSON-отчёт lint --format json для блока худших файлов')
    .option('--baseline <path>', 'baseline для отчёта baseline↔current (с --report)')
    .option('--risk <path>', 'JSON-отчёт sa-kit risk --format json для секции Risk Radar (F-73.2)')
    .option('--config <path>', 'путь к sa-kit.config.json (для сводки реестров)')
    .option('--format <format>', 'html|json', 'html')
    .action((history: string, opts) => {
      try {
        const cwd = process.cwd();
        const format = opts.format as string;
        if (format !== 'html' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается html|json`);
          return;
        }
        if (typeof opts.out === 'string' && opts.out && format !== 'html') {
          io.fail(`--out используется только с --format html, получено "${format}"`);
          return;
        }
        const historyPath = resolve(cwd, history);
        if (!existsSync(historyPath)) {
          io.fail(`Не найдена история: ${historyPath} (создайте через lint --history <path>)`);
          return;
        }
        const { entries, skipped } = parseHistory(readFileSync(historyPath, 'utf8'));
        if (skipped > 0) {
          io.err(`sa-kit: предупреждение: пропущено битых строк истории: ${skipped}`);
        }
        let currentReport: ReturnType<typeof runStructural> | undefined;
        if (typeof opts.report === 'string' && opts.report) {
          currentReport = JSON.parse(
            readFileSync(resolve(cwd, opts.report as string), 'utf8'),
          ) as ReturnType<typeof runStructural>;
        }
        let baselineDiff: ReturnType<typeof diffBaseline> | undefined;
        if (typeof opts.baseline === 'string' && opts.baseline) {
          if (!currentReport) {
            io.fail('dashboard --baseline требует --report <json-отчёт>');
            return;
          }
          baselineDiff = diffBaseline(currentReport, loadBaseline(resolve(cwd, opts.baseline)));
        }
        // F-32.3/F-37.2: владельцы и сроки реестров из документов воркспейса (config.include).
        let registryRows: ReturnType<typeof buildRegistryOwners> = [];
        try {
          const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
          registryRows = buildRegistryOwners(collector.collectDocs([], config, cwd));
        } catch (err) {
          io.err(
            `sa-kit: предупреждение: сводка реестров недоступна: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        const blockers = currentReport ? collectReportBlockers(currentReport) : undefined;
        const byVersion = summarizeHistoryBy(entries, 'version');
        const byTeam = summarizeHistoryBy(entries, 'team');
        if (format === 'json') {
          const first = entries[0];
          const last = entries[entries.length - 1];
          io.log(
            JSON.stringify(
              {
                entries,
                skipped,
                ...(first && last && entries.length > 1 ? { delta: last.score - first.score } : {}),
                trend: summarizeHistoryTrend(entries),
                ...(byVersion.length > 0 ? { byVersion } : {}),
                ...(byTeam.length > 0 ? { byTeam } : {}),
                ...(blockers ? { blockers } : {}),
                registry: registryRows,
                ...(currentReport
                  ? {
                      worstFiles: [...currentReport.files]
                        .sort((a, b) => a.score - b.score)
                        .slice(0, 10)
                        .map((f) => ({ path: f.path, id: f.id, score: f.score })),
                    }
                  : {}),
                ...(baselineDiff ? { baselineDiff } : {}),
              },
              null,
              2,
            ),
          );
          return;
        }
        const outPath = resolve(cwd, (opts.out as string | undefined) ?? 'dashboard.html');
        atomicWriteTextFileSync(
          outPath,
          renderDashboardHtml(entries, {
            report: currentReport,
            baselineDiff,
            registry: registryRows,
            ...(typeof opts.risk === 'string' && opts.risk
              ? {
                  risk: JSON.parse(readFileSync(resolve(cwd, opts.risk), 'utf8')) as RiskReport,
                }
              : {}),
          }),
        );
        io.log(`Дашборд записан: ${outPath} (прогонов: ${entries.length})`);
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });

  program
    .command('gate')
    .description('Проверить JSON-отчёт по декларативной политике гейта (F-37.2)')
    .option('--report <path>', 'JSON-отчёт lint --format json')
    .option(
      '--policy <path>',
      'JSON-политика гейта (minScore, maxErrors, maxWarnings, minMetrics, maxMetrics, maxNewDiagnostics, maxOverdueRegistries, maxScoreDrop, maxScoreDropFromBest)',
      '.sa-kit-gate.json',
    )
    .option('--baseline <path>', 'baseline для maxNewDiagnostics')
    .option(
      '--history <path>',
      'JSONL-история lint --history для maxScoreDrop / maxScoreDropFromBest (F-32.2)',
    )
    .option('--config <path>', 'путь к sa-kit.config.json (для maxOverdueRegistries)')
    .option('--format <format>', 'text|json', 'text')
    .action((opts) => {
      try {
        const cwd = process.cwd();
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        if (typeof opts.report !== 'string' || !opts.report) {
          io.fail('gate: укажите --report <path> (JSON-отчёт lint --format json)');
          return;
        }
        const reportPath = resolve(cwd, opts.report);
        if (!existsSync(reportPath)) {
          io.fail(`Не найдены данные гейта: ${reportPath}`);
          return;
        }
        let report: ReturnType<typeof runStructural>;
        try {
          report = JSON.parse(readFileSync(reportPath, 'utf8')) as ReturnType<typeof runStructural>;
        } catch (err) {
          io.fail(
            `gate: не читается JSON-отчёт ${opts.report}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        if (!report || typeof report !== 'object' || !report.summary) {
          io.fail(`gate: отчёт ${opts.report} не содержит summary`);
          return;
        }
        const policyLabel = (opts.policy as string | undefined) ?? '.sa-kit-gate.json';
        const policyPath = resolve(cwd, policyLabel);
        if (!existsSync(policyPath)) {
          io.fail(`Не найдена политика гейта: ${policyPath} (создайте ${policyLabel})`);
          return;
        }
        let policy: ReturnType<typeof validateGatePolicy>;
        try {
          policy = validateGatePolicy(JSON.parse(readFileSync(policyPath, 'utf8')));
        } catch (err) {
          io.fail(err instanceof Error ? err.message : String(err));
          return;
        }
        let baselineDiff: ReturnType<typeof diffBaseline> | undefined;
        if (policy.maxNewDiagnostics !== undefined) {
          if (typeof opts.baseline !== 'string' || !opts.baseline) {
            io.fail('gate: политика maxNewDiagnostics требует --baseline <path>');
            return;
          }
          baselineDiff = diffBaseline(report, loadBaseline(resolve(cwd, opts.baseline)));
        }
        let overdueRegistries: number | undefined;
        if (policy.maxOverdueRegistries !== undefined) {
          const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
          overdueRegistries = buildRegistryOwners(collector.collectDocs([], config, cwd)).filter(
            (r) => r.overdue,
          ).length;
        }
        let history: ReturnType<typeof parseHistory>['entries'] | undefined;
        if (policy.maxScoreDrop !== undefined || policy.maxScoreDropFromBest !== undefined) {
          if (typeof opts.history !== 'string' || !opts.history) {
            io.fail('gate: политика maxScoreDrop/maxScoreDropFromBest требует --history <path>');
            return;
          }
          const historyPath = resolve(cwd, opts.history);
          if (!existsSync(historyPath)) {
            io.fail(`Не найдена история гейта: ${historyPath}`);
            return;
          }
          history = parseHistory(readFileSync(historyPath, 'utf8')).entries;
        }
        const evaluation = evaluateGatePolicy(report, policy, {
          ...(baselineDiff ? { baselineDiff } : {}),
          ...(overdueRegistries !== undefined ? { overdueRegistries } : {}),
          ...(history ? { history } : {}),
        });
        if (format === 'json') {
          io.log(JSON.stringify(evaluation, null, 2));
        } else {
          for (const c of evaluation.checks) io.log(`${c.passed ? 'PASS' : 'FAIL'}  ${c.message}`);
          io.log(
            evaluation.passed
              ? 'Гейт пройден'
              : `Гейт НЕ пройден: нарушений ${evaluation.violations.length}`,
          );
        }
        if (!evaluation.passed) process.exitCode = 1;
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
