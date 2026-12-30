import { execFileSync } from 'node:child_process';
import type { Command } from 'commander';
import {
  buildRequirementGraph,
  buildVolatilityReport,
  type GitCommitRef,
  parseGitLogLines,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-48: volatility требований из git-истории файлов + defect-метрики по графу.
 * История приписывается текущим ID документа по его файлу (ограничение — в docs).
 */
export function registerVolatilityCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('volatility')
    .description('Volatility/churn требований из git и дефекты на требование (F-48)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--since <date>', 'показывать коммиты не старше даты YYYY-MM-DD')
    .option('--top <n>', 'сколько самых нестабильных требований показать', '10')
    .option('--format <format>', 'text|json', 'text')
    .action((paths: string[], opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const top = Number(opts.top);
        if (!Number.isInteger(top) || top < 1) {
          io.fail('--top должен быть целым числом ≥1');
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = collector.collectDocs(paths, config, cwd, { warnUnmatched: true });
        const files = [...new Set(docs.map((d) => d.path.split('#')[0] as string))];
        const commitsByPath = new Map<string, GitCommitRef[]>();
        for (const file of files) {
          let out: string;
          try {
            out = execFileSync(
              'git',
              [
                '-C',
                cwd,
                'log',
                '--follow',
                '--pretty=format:%h%x09%ad%x09%s',
                '--date=short',
                ...(typeof opts.since === 'string' && opts.since ? [`--since=${opts.since}`] : []),
                '--',
                file,
              ],
              { encoding: 'utf8' },
            );
          } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            io.fail(
              `git log не выполнен для ${file} (нужен git-репозиторий): ${detail.split('\n')[0]}`,
            );
            return;
          }
          commitsByPath.set(file, parseGitLogLines(out));
        }
        const report = buildVolatilityReport(docs, commitsByPath, buildRequirementGraph(docs));
        if (format === 'json') {
          io.log(
            JSON.stringify(
              {
                totalCommits: report.totalCommits,
                mostVolatile: report.mostVolatile.slice(0, top),
                defectHotspots: report.defectHotspots,
                requirements: report.requirements,
              },
              null,
              2,
            ),
          );
          return;
        }
        const lines: string[] = [
          `Коммитов по файлам корпуса: ${report.totalCommits}`,
          'Самые нестабильные требования:',
        ];
        for (const r of report.mostVolatile.slice(0, top)) {
          lines.push(
            `- ${r.id} (${r.path}): коммитов ${r.commits}, ${r.commitsPer30Days}/30дн, последний ${r.lastChanged ?? '(нет)'}`,
          );
        }
        lines.push('Дефекты на требование (по убыванию):');
        if (report.defectHotspots.length === 0) lines.push('- (нет дефектных связей в графе)');
        for (const d of report.defectHotspots) {
          lines.push(`- ${d.id}: ${d.defects} (${d.defectIds.join(', ')})`);
        }
        io.log(lines.join('\n'));
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
