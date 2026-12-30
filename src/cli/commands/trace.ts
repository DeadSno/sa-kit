import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  applySaKitPreset,
  atomicWriteTextFileSync,
  baseId,
  buildAcMatrix,
  buildRequirementGraph,
  buildWorkspaceIndex,
  collectDeclaredIds,
  computeTraceGaps,
  diffRequirementGraphs,
  docsOfInputs,
  formatGraph,
  formatReqif,
  formatTraceCsv,
  formatTraceHtml,
  formatTraceXlsx,
  graphImpact,
  importTraceCoverageReqif,
  importTraceCoverageXlsx,
  MAX_DOC_BYTES,
  parseDocument,
  parseRequirementGraph,
  traceRequirements,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';
import { parseFailUnder } from '../io.js';

/** P2-70.3: команда `trace` вынесена из cli/index.ts. */
export function registerTraceCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): Command {
  const { collectFiles, readInputs } = collector;
  const traceCommand = program
    .command('trace')
    .description('Матрица трассировки требование → тесты (поиск ID в коде)')
    .argument('[root]', 'корень кодовой базы', '.')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'text|json|csv|html|xlsx|reqif', 'text')
    .option(
      '--output <file>',
      'файл вывода для --format xlsx|reqif (для xlsx по умолчанию trace.xlsx)',
    )
    .option(
      '--coverage-feedback <file>',
      'обратная связь покрытия: сверить XLSX/ReqIF трассировки с текущим отчётом (F-35.2)',
    )
    .option(
      '--fail-under-coverage <n>',
      'минимальный процент покрытых требований (0..100)',
      parseFailUnder,
    )
    .option('--include-docs', 'учитывать markdown тест-кейсы (TC-разделы) как источники трасс')
    .option('--strict-trace', 'P1-68: покрытие только по явным связям (@covers, verifies:, JUnit)')
    .option(
      '--gaps',
      'пробелы покрытия: без тестов, AC без TC, orphan-тесты, циклы связей (F-30.3)',
    )
    .option(
      '--baseline <graph.json>',
      'baseline-граф (graph --format json) для diff узлов/рёбер/циклов (F-30.2)',
    )
    .option(
      '--baseline-update <graph.json>',
      'записать текущий граф как baseline для будущих diff (F-30.2)',
    )
    .option('--impact <ID>', 'транзитивный impact изменения узла графа (F-30.3)')
    .option('--since <ref>', 'impact для требований, изменённых с git-рефа (F-30.3)')
    .option('--matrix', 'матрица требование×тест (F-30.3)')
    .option(
      '--junit <path>',
      'JUnit XML отчёт реального прогона тестов (повторяемая)',
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .option(
      '--preset <name>',
      'пресет конвенций (zooticket|speckit|openspec|gost), повторяемая',
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .action(async (root: string, opts) => {
      try {
        const format = opts.format as string;
        if (!['text', 'json', 'csv', 'html', 'xlsx', 'reqif'].includes(format)) {
          io.fail(`Неизвестный формат "${format}": ожидается text|json|csv|html|xlsx|reqif`);
          return;
        }
        if (
          typeof opts.coverageFeedback === 'string' &&
          opts.coverageFeedback &&
          format !== 'text' &&
          format !== 'json'
        ) {
          io.fail(
            `С --coverage-feedback поддерживается только --format text|json, получено "${format}"`,
          );
          return;
        }
        if (
          typeof opts.output === 'string' &&
          opts.output &&
          format !== 'xlsx' &&
          format !== 'reqif'
        ) {
          io.fail(`--output используется только с --format xlsx|reqif, получено "${format}"`);
          return;
        }
        const cwd = process.cwd();
        let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        for (const preset of (opts.preset as string[]) ?? [])
          config = applySaKitPreset(config, preset);
        const reqFiles = collectFiles([], config, cwd);
        const parsedDocs = readInputs(reqFiles, cwd).map((f) =>
          parseDocument(f.path, f.source, {
            fieldMap: config.frontmatterFieldMap,
            prefixes: config.ids.prefixes,
          }),
        );
        // P1-52: аналогично lint — пустой корпус из-за капа это ошибка, а не покрытие 0/0.
        if (reqFiles.length > 0 && parsedDocs.length === 0) {
          io.fail(
            `Все файлы требований (${reqFiles.length}) превышают лимит ${MAX_DOC_BYTES} байт и пропущены — нечего трассировать`,
          );
          return;
        }
        const ids = [...buildWorkspaceIndex(parsedDocs).keys()];
        const includeDocs = opts.includeDocs === true;
        const report = await traceRequirements({
          rootDir: resolve(cwd, root),
          requirementIds: ids,
          // P2-67.1: как остальные каналы, уважаем config.exclude (vendor/** и т.п.).
          exclude: config.exclude,
          includeDocs,
          excludeDocs: includeDocs ? config.include : undefined,
          junitFiles: ((opts.junit as string[]) ?? []).map((p) => resolve(cwd, p)),
          prefixes: config.ids.prefixes,
          strict: opts.strictTrace === true || config.trace.strict,
        });
        const coverageThreshold = opts.failUnderCoverage as number | undefined;
        // F-30.3: gaps/impact/matrix поверх типизированного графа и trace-отчёта.
        const wantGaps = opts.gaps === true;
        const wantMatrix = opts.matrix === true;
        const impactId =
          typeof opts.impact === 'string' && opts.impact ? (opts.impact as string) : undefined;
        let gaps:
          | {
              uncovered: string[];
              acWithoutTc: string[];
              orphanTests: string[];
              cycles: string[][];
            }
          | undefined;
        let impact: { id: string; distance: number }[] | undefined;
        const sinceRef =
          typeof opts.since === 'string' && opts.since ? (opts.since as string) : undefined;
        let since:
          | {
              ref: string;
              changedFiles: string[];
              changedIds: string[];
              impact: { id: string; distance: number }[];
            }
          | undefined;
        let matrix:
          | {
              tests: string[];
              rows: { id: string; coveredBy: string[] }[];
              ac: { id: string; ac: string; coveredBy: string[]; covered: boolean }[];
            }
          | undefined;
        const baselineGraphPath =
          typeof opts.baseline === 'string' && opts.baseline
            ? (opts.baseline as string)
            : undefined;
        const baselineUpdatePath =
          typeof opts.baselineUpdate === 'string' && opts.baselineUpdate
            ? (opts.baselineUpdate as string)
            : undefined;
        let graphDiff: ReturnType<typeof diffRequirementGraphs> | undefined;
        if (
          wantGaps ||
          wantMatrix ||
          impactId !== undefined ||
          sinceRef !== undefined ||
          baselineGraphPath !== undefined ||
          baselineUpdatePath !== undefined
        ) {
          const graphDocs = docsOfInputs(readInputs(reqFiles, cwd), config);
          const graph = buildRequirementGraph(graphDocs);
          // F-30.2 (остаток): diff графа с baseline и запись нового baseline (атомарно).
          if (baselineGraphPath !== undefined) {
            let baselineRaw: unknown;
            try {
              baselineRaw = JSON.parse(
                readFileSync(resolve(cwd, baselineGraphPath), 'utf8'),
              ) as unknown;
            } catch (err) {
              io.fail(
                `Не читается baseline-граф ${baselineGraphPath}: ${err instanceof Error ? err.message : String(err)}`,
              );
              return;
            }
            try {
              graphDiff = diffRequirementGraphs(
                parseRequirementGraph(baselineRaw, `baseline-граф ${baselineGraphPath}`),
                graph,
              );
            } catch (err) {
              io.fail(err instanceof Error ? err.message : String(err));
              return;
            }
          }
          if (baselineUpdatePath !== undefined) {
            const outPath = resolve(cwd, baselineUpdatePath);
            mkdirSync(dirname(outPath), { recursive: true });
            atomicWriteTextFileSync(outPath, `${formatGraph(graph, 'json')}\n`);
            io.err(`sa-kit: baseline-граф записан (${baselineUpdatePath})`);
          }
          if (sinceRef !== undefined) {
            // F-30.3: `--since <ref>` — git diff изменённых файлов с рефа → ID требований → impact.
            const diff = spawnSync('git', ['diff', '--name-only', sinceRef, '--', '.'], {
              cwd,
              encoding: 'utf8',
            });
            if (diff.status !== 0) {
              io.fail(
                `git diff --name-only ${sinceRef} не выполнился: ${(diff.stderr || diff.stdout || '').trim() || 'git недоступен'}`,
              );
              return;
            }
            const changedFiles = diff.stdout
              .split(/\r?\n/)
              .map((l) => l.trim().replaceAll('\\', '/'))
              .filter(Boolean);
            const changedSet = new Set(changedFiles);
            const changedIds = [
              ...new Set(
                graphDocs
                  .filter((d) =>
                    changedSet.has((d.path.split('#')[0] ?? d.path).replaceAll('\\', '/')),
                  )
                  .flatMap((d) => collectDeclaredIds(d).map((id) => baseId(id))),
              ),
            ].sort();
            const merged = new Map<string, number>();
            for (const id of changedIds) {
              if (!merged.has(id)) merged.set(id, 0);
              for (const hit of graphImpact(graph, id)) {
                const prev = merged.get(hit.id);
                const dist = hit.distance;
                if (prev === undefined || dist < prev) merged.set(hit.id, dist);
              }
            }
            since = {
              ref: sinceRef,
              changedFiles,
              changedIds,
              impact: [...merged.entries()]
                .map(([id, distance]) => ({ id, distance }))
                .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id)),
            };
          }
          if (impactId !== undefined) {
            if (!graph.nodes.some((n) => n.id === baseId(impactId))) {
              io.fail(`Неизвестный узел графа для --impact: ${impactId}`);
              return;
            }
            impact = graphImpact(graph, impactId);
          }
          if (wantGaps) {
            gaps = computeTraceGaps(report, graphDocs, graph);
          }
          if (wantMatrix) {
            matrix = {
              tests: report.tests.map((t) => t.name),
              rows: report.requirements.map((r) => ({
                id: r.id,
                coveredBy: report.tests
                  .filter((t) => t.requirements.includes(r.id))
                  .map((t) => t.name),
              })),
              // F-30.3: матрица AC×TC по .ACn-тегам покрытия.
              ac: buildAcMatrix(report, graphDocs),
            };
          }
        }
        // F-35.2: обратная связь покрытия — внешний XLSX/ReqIF сверяется с текущим trace-отчётом.
        const feedbackFile =
          typeof opts.coverageFeedback === 'string' && opts.coverageFeedback
            ? (opts.coverageFeedback as string)
            : undefined;
        let feedbackMode = false;
        if (feedbackFile !== undefined) {
          feedbackMode = true;
          const feedbackAbs = resolve(cwd, feedbackFile);
          let feedbackBuf: Buffer;
          try {
            feedbackBuf = readFileSync(feedbackAbs);
          } catch (err) {
            io.fail(
              `Не читается файл обратной связи покрытия ${feedbackFile}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
          const lowerFeedback = feedbackFile.toLowerCase();
          const feedback = lowerFeedback.endsWith('.xlsx')
            ? importTraceCoverageXlsx(feedbackBuf, report)
            : lowerFeedback.endsWith('.reqif') || lowerFeedback.endsWith('.xml')
              ? importTraceCoverageReqif(feedbackBuf.toString('utf8'), report)
              : null;
          if (!feedback) {
            io.fail(
              `Неизвестное расширение файла обратной связи "${feedbackFile}": ожидается .xlsx или .reqif`,
            );
            return;
          }
          if (opts.format === 'json') {
            io.log(JSON.stringify(feedback, null, 2));
          } else {
            const verdictLabel = (row: (typeof feedback.rows)[number]): string =>
              row.verdict === 'confirmed'
                ? 'подтверждено'
                : row.verdict === 'status-changed'
                  ? `статус изменился (в отчёте: ${row.expectedStatus ?? '?'})`
                  : row.verdict === 'missing'
                    ? 'нет такой связи в отчёте'
                    : 'неизвестное требование';
            io.log(
              `Обратная связь покрытия: подтверждено требований ${feedback.summary.confirmedRequirements}/${feedback.summary.totalRequirements} (${feedback.summary.percent}%)`,
            );
            for (const row of feedback.rows) {
              io.log(
                `  ${row.id}${row.ac ? `.${row.ac}` : ''} тест=${row.test || '—'} статус=${row.status || '—'} — ${verdictLabel(row)}`,
              );
            }
            io.log(
              `Итого: подтверждено=${feedback.summary.confirmed} статус-изменился=${feedback.summary.statusChanged} нет-связи=${feedback.summary.missing} неизвестных-требований=${feedback.summary.unknownRequirement} неподтверждено=${feedback.summary.notConfirmed}`,
            );
          }
          process.exitCode =
            feedback.rows.every((r) => r.verdict === 'confirmed') &&
            feedback.summary.notConfirmed === 0
              ? 0
              : 1;
        } else if (opts.format === 'csv') {
          io.log(formatTraceCsv(report).trimEnd());
        } else if (opts.format === 'html') {
          // F-30.3: HTML-экспорт трассировки; AC×TC считается по документам требований.
          const htmlDocs = docsOfInputs(readInputs(reqFiles, cwd), config);
          io.log(formatTraceHtml(report, buildAcMatrix(report, htmlDocs)).trimEnd());
        } else if (opts.format === 'xlsx') {
          // F-35.2: XLSX-экспорт трассировки (бинарный; --output или trace.xlsx по умолчанию).
          const xlsxDocs = docsOfInputs(readInputs(reqFiles, cwd), config);
          const outName = (opts.output as string | undefined) ?? 'trace.xlsx';
          const outPath = resolve(cwd, outName);
          mkdirSync(dirname(outPath), { recursive: true });
          writeFileSync(outPath, formatTraceXlsx(report, buildAcMatrix(report, xlsxDocs)));
          io.log(`Трассировка записана: ${outName}`);
        } else if (opts.format === 'reqif') {
          // F-35.2: ReqIF-экспорт трассировки (требования + тесты + SPEC-RELATION).
          const reqifDocs = docsOfInputs(readInputs(reqFiles, cwd), config);
          const reqifText = formatReqif(reqifDocs, report);
          if (typeof opts.output === 'string' && opts.output) {
            const outPath = resolve(cwd, opts.output);
            mkdirSync(dirname(outPath), { recursive: true });
            writeFileSync(outPath, reqifText, 'utf8');
            io.log(`Трассировка записана: ${opts.output}`);
          } else {
            io.log(reqifText.trimEnd());
          }
        } else if (opts.format === 'json') {
          io.log(
            JSON.stringify(
              {
                ...report,
                ...(gaps ? { gaps } : {}),
                ...(graphDiff ? { graphDiff } : {}),
                ...(impact ? { impact } : {}),
                ...(since ? { since } : {}),
                ...(matrix ? { matrix } : {}),
              },
              null,
              2,
            ),
          );
        } else {
          io.log(
            `Покрытие: ${report.coverage.percent}% (${report.coverage.covered}/${report.coverage.total}), пройдено: ${report.coverage.passed}/${report.coverage.total}`,
          );
          // P2-54: статус junit-ссылки виден в строке требования ([skipped]/[failed]/...).
          const refLabel = (x: (typeof report.requirements)[number]['refs'][number]): string =>
            `${x.file}:${x.line}${x.status ? ` [${x.status}]` : ''}`;
          for (const r of report.requirements) {
            const refs = r.refs.map(refLabel).join(', ');
            // F-30.5: упоминания вне тест-контекста показываем отдельно от покрытия.
            const mentions =
              r.mentions.length > 0 ? ` (упоминания: ${r.mentions.map(refLabel).join(', ')})` : '';
            io.log(`${r.id}: ${refs || '— НЕ ПОКРЫТО —'}${mentions}`);
          }
          for (const o of report.orphans) {
            const refs = o.refs.map(refLabel).join(', ');
            const mentions =
              o.mentions.length > 0 ? ` (упоминания: ${o.mentions.map(refLabel).join(', ')})` : '';
            io.log(`ORPHAN ${o.id}: ${refs || '— только упоминания —'}${mentions}`);
          }
          if (report.tests.length > 0) {
            io.log('Тесты:');
            for (const t of report.tests) {
              io.log(`  ${t.name}: ${t.requirements.join(', ')}`);
            }
          }
          if (gaps) {
            io.log('Пробелы покрытия:');
            io.log(`  Без покрытия: ${gaps.uncovered.join(', ') || '—'}`);
            io.log(`  AC без TC: ${gaps.acWithoutTc.join(', ') || '—'}`);
            io.log(`  Orphan-тесты: ${gaps.orphanTests.join(', ') || '—'}`);
            io.log(
              `  Циклы связей: ${gaps.cycles.length > 0 ? gaps.cycles.map((c) => c.join(' → ')).join('; ') : '—'}`,
            );
          }
          if (graphDiff) {
            const edgeLabel = (e: (typeof graphDiff.addedEdges)[number]): string =>
              `${e.from} -> ${e.to} (${e.relation})`;
            io.log('Diff baseline графа:');
            io.log(`  Добавлено узлов: ${graphDiff.addedNodes.map((n) => n.id).join(', ') || '—'}`);
            io.log(`  Удалено узлов: ${graphDiff.removedNodes.map((n) => n.id).join(', ') || '—'}`);
            io.log(`  Добавлено рёбер: ${graphDiff.addedEdges.map(edgeLabel).join('; ') || '—'}`);
            io.log(`  Удалено рёбер: ${graphDiff.removedEdges.map(edgeLabel).join('; ') || '—'}`);
            io.log(
              `  Изменено рёбер: ${graphDiff.changedEdges.map((c) => `${c.from} -> ${c.to} (${c.relation})`).join('; ') || '—'}`,
            );
            io.log(
              `  Новые циклы: ${graphDiff.newCycles.length > 0 ? graphDiff.newCycles.map((c) => c.join(' → ')).join('; ') : '—'}`,
            );
            io.log(
              `  Устранённые циклы: ${graphDiff.resolvedCycles.length > 0 ? graphDiff.resolvedCycles.map((c) => c.join(' → ')).join('; ') : '—'}`,
            );
          }
          if (impact) {
            io.log(`Impact ${impactId}:`);
            for (const hit of impact) io.log(`  ${hit.id} (расстояние ${hit.distance})`);
            if (impact.length === 0) io.log('  —');
          }
          if (since) {
            io.log(
              `Изменено с ${since.ref}: файлов ${since.changedFiles.length}, требований ${since.changedIds.join(', ') || '—'}`,
            );
            io.log('Impact изменённых требований:');
            for (const hit of since.impact) {
              io.log(`  ${hit.id} (расстояние ${hit.distance})`);
            }
            if (since.impact.length === 0) io.log('  —');
          }
          if (matrix) {
            io.log('Матрица требование×тест:');
            matrix.tests.forEach((name, idx) => {
              io.log(`  T${idx + 1}: ${name}`);
            });
            for (const row of matrix.rows) {
              const cells = matrix.tests
                .map((name) => (row.coveredBy.includes(name) ? '●' : '·'))
                .join(' ');
              io.log(`  ${row.id}: ${cells}`);
            }
            if (matrix.ac.length > 0) {
              io.log('Матрица AC×TC:');
              for (const row of matrix.ac) {
                io.log(
                  `  ${row.id}.${row.ac}: ${row.covered ? row.coveredBy.join(', ') : '— НЕ ПОКРЫТ —'}`,
                );
              }
            }
          }
          // P2-58: файлы за лимитом размера не участвовали в покрытии — озвучиваем.
          if (report.skippedLarge && report.skippedLarge.length > 0) {
            io.log(
              `Пропущено по лимиту размера: ${report.skippedLarge.map((f) => `${f.path} (${f.size} байт)`).join(', ')}`,
            );
          }
        }
        if (feedbackMode) {
          // Exit-код обратной связи уже выставлен выше и не зависит от покрытия кода.
        } else if (coverageThreshold !== undefined) {
          if (report.coverage.percent < coverageThreshold) process.exitCode = 1;
        } else if (report.coverage.covered < report.coverage.total) {
          // P2-54: требование только со skipped-junit ссылкой покрытым не считается.
          process.exitCode = 1;
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });

  return traceCommand;
}
