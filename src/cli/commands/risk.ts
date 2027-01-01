import { execFileSync } from 'node:child_process';
import type { Command } from 'commander';
import {
  buildRequirementGraph,
  buildVolatilityReport,
  computeRiskRadar,
  createSemanticSnapshot,
  diffSemanticSnapshots,
  docsOfInputs,
  type GitCommitRef,
  parseGitLogLines,
  type SemanticDiff,
  traceRequirements,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-73.2: `sa-kit risk [--since <ref>] [--top <n>] [--format text|json|html]` —
 * индекс риска по churn, центральности графа, пробелам покрытия и семантическим
 * изменениям; детерминирован при равных входах.
 */

function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function gitText(args: string[], cwd: string): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
}

export function registerRiskCommand(program: Command, io: CliIo, collector: DocCollector): void {
  program
    .command('risk')
    .description('Risk Radar: churn × центральность × пробелы покрытия × семантика (F-73.2)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--since <ref>', 'git-реф для семантического флага изменений и метки среза')
    .option('--top <n>', 'сколько требований показать в тексте/HTML', '10')
    .option('--format <format>', 'text|json|html', 'text')
    .action(async (paths: string[], opts) => {
      try {
        const format = String(opts.format ?? 'text');
        if (format !== 'text' && format !== 'json' && format !== 'html') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json|html`);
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
        const graph = buildRequirementGraph(docs);

        const commitsByPath = new Map<string, GitCommitRef[]>();
        const relFiles = [
          ...new Set(docs.map((d) => (d.path.split('#')[0] ?? d.path).replaceAll('\\', '/'))),
        ].sort();
        for (const file of relFiles) {
          try {
            commitsByPath.set(
              file,
              parseGitLogLines(
                gitText(
                  [
                    'log',
                    '--follow',
                    '--pretty=format:%h%x09%ad%x09%s',
                    '--date=short',
                    '--',
                    file,
                  ],
                  cwd,
                ),
              ),
            );
          } catch {
            // Без git-истории churn = 0 (индекс строится по остальным факторам).
            commitsByPath.set(file, []);
          }
        }
        const volatility = buildVolatilityReport(docs, commitsByPath, graph);

        const requirementIds = [
          ...new Set(
            docs
              .map((d) => (d.frontmatter?.id ? String(d.frontmatter.id) : undefined))
              .filter((x): x is string => Boolean(x)),
          ),
        ];
        const trace = await traceRequirements({
          rootDir: cwd,
          requirementIds,
          exclude: config.exclude,
          prefixes: config.ids.prefixes,
          strict: config.trace.strict,
          includeDocs: true,
        });

        const since =
          typeof opts.since === 'string' && opts.since.trim() ? opts.since.trim() : undefined;
        let semanticDiff: SemanticDiff | undefined;
        if (since) {
          try {
            gitText(['rev-parse', '--verify', `${since}^{commit}`], cwd);
            const beforeInputs: { path: string; source: string }[] = [];
            for (const rel of relFiles) {
              try {
                beforeInputs.push({ path: rel, source: gitText(['show', `${since}:${rel}`], cwd) });
              } catch {
                // Файл появился после <ref> — в базовом снимке его нет.
              }
            }
            const beforeDocs = docsOfInputs(beforeInputs, config);
            semanticDiff = diffSemanticSnapshots(
              createSemanticSnapshot(beforeDocs),
              createSemanticSnapshot(docs),
            );
          } catch (err) {
            io.fail(
              `Не удалось разрешить --since "${since}": ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
        }

        const report = computeRiskRadar({
          graph,
          volatility,
          trace,
          ...(semanticDiff ? { semanticDiff } : {}),
          ...(since ? { since } : {}),
        });
        const shown = report.items.slice(0, top);
        if (format === 'json') {
          io.log(JSON.stringify({ ...report, top: shown }, null, 2));
          return;
        }
        if (format === 'html') {
          const rows = shown
            .map(
              (r) =>
                `<tr><td>${escapeHtml(r.id)}</td><td>${r.score}</td><td>${r.volatility}</td><td>${r.centrality}</td><td>${r.uncovered}</td><td>${r.semanticChange}</td><td>${escapeHtml(r.reasons.join('; '))}</td></tr>`,
            )
            .join('\n');
          io.log(
            [
              '<!doctype html>',
              '<html lang="ru"><head><meta charset="utf-8"><title>SA-Kit Risk Radar</title></head><body>',
              `<h1>Risk Radar${since ? ` (с ${escapeHtml(since)})` : ''}</h1>`,
              '<table><thead><tr><th>ID</th><th>Риск</th><th>Volatility</th><th>Центральность</th><th>Без покрытия</th><th>Семантика</th><th>Факторы</th></tr></thead><tbody>',
              rows,
              '</tbody></table></body></html>',
              '',
            ].join('\n'),
          );
          return;
        }
        const lines = [
          `Risk Radar${since ? ` (с ${since})` : ''}: требований ${report.items.length}`,
          ...(shown.length > 0
            ? shown.map(
                (r) =>
                  `- ${r.id}: риск ${r.score} (churn ${r.volatility}, центр ${r.centrality}, без покрытия ${r.uncovered}, семантика ${r.semanticChange})${r.reasons.length ? ` — ${r.reasons.join('; ')}` : ''}`,
              )
            : ['- (нет требований)']),
        ];
        io.log(lines.join('\n'));
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
