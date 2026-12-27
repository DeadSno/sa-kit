import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { parse as parseYaml } from 'yaml';
import {
  applyBaseline,
  applySaKitPreset,
  applySemanticReplacements,
  assessDocument,
  buildFixPrompt,
  buildRequirementGraph,
  buildWorkspaceIndex,
  CORE_VERSION,
  createAgentProvider,
  createAnthropicProvider,
  createBaseline,
  createOpenAiCompatibleProvider,
  diagnosticsFromFindings,
  FileCache,
  findConfigFile,
  formatGraph,
  formatJira,
  formatReport,
  formatReqif,
  type GraphFormat,
  generateTests,
  type IncrementalState,
  importOpenApi,
  isTargetTemplateType,
  isTemplateType,
  listRuleDefinitions,
  loadBaseline,
  mergeDiagnostics,
  parseDocument,
  planFixes,
  planQuickFixForDiagnostic,
  type ReportFormat,
  runIncremental,
  runStructural,
  type SaKitConfig,
  SEMANTIC_RULES,
  type SemanticProvider,
  saveBaseline,
  splitCollection,
  TARGET_TEMPLATES,
  TEMPLATES,
  type TestFramework,
  traceRequirements,
  workspaceFor,
} from '../core/index.js';

function fail(message: string): void {
  console.error(`sa-kit: ${message}`);
  process.exitCode = 2;
}

function collectFiles(
  args: string[],
  config: SaKitConfig,
  cwd: string,
  opts?: { warnUnmatched?: boolean },
): string[] {
  return workspaceFor(cwd).collectInputs(
    args,
    config,
    opts?.warnUnmatched
      ? {
          onUnmatched: (arg) =>
            console.error(`sa-kit: предупреждение: по пути "${arg}" ничего не найдено`),
        }
      : undefined,
  );
}

/**
 * Общий сбор документов команд (P2-15.3): файлы → parse → splitCollection.
 * При warnUnmatched явно указанные пути без совпадений перечисляются в stderr,
 * а пустой результат по непустым путям — ошибка (P2-24.1).
 */
function collectDocs(
  args: string[],
  config: SaKitConfig,
  cwd: string,
  opts?: { warnUnmatched?: boolean },
) {
  const files = collectFiles(args, config, cwd, opts);
  if (opts?.warnUnmatched && args.length > 0 && files.length === 0) {
    throw new Error(`Не найдено файлов по указанным путям: ${args.join(', ')}`);
  }
  return readInputs(files, cwd).flatMap((f) => {
    const doc = parseDocument(f.path, f.source);
    if (config.collections.enabled && !doc.frontmatter?.id) {
      const parts = splitCollection(doc);
      if (parts.length > 0) return parts;
    }
    return [doc];
  });
}

function readInputs(paths: string[], cwd: string): { path: string; source: string }[] {
  return paths.map((p) => ({
    path: relative(cwd, p) || p,
    source: readFileSync(p, 'utf8'),
  }));
}

function parseFailUnder(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100)
    throw new Error('--fail-under должен быть целым числом 0..100');
  return n;
}

function parseFormat(v: string): ReportFormat {
  if (v === 'text' || v === 'json' || v === 'sarif' || v === 'html' || v === 'badge' || v === 'csv')
    return v;
  throw new Error(`Неизвестный формат "${v}": ожидается text|json|sarif|html|badge|csv`);
}

async function resolveSemanticProvider(
  mode: string,
  config: SaKitConfig,
  opts: { model?: string; baseUrl?: string; command?: string; agentArgs?: string[] },
): Promise<SemanticProvider | null> {
  if (mode === 'off') return null;
  if (mode === 'host') {
    throw new Error(
      'Семантика хоста (host) в CLI недоступна: используйте MCP-инструменты sa_semantic_start/submit в Cursor/OpenCode/вашем клиенте',
    );
  }
  if (mode === 'agent') {
    const command = opts.command ?? config.semantic.command;
    if (!command)
      throw new Error('Для --semantic agent укажите --agent-command <команда>, например opencode');
    return createAgentProvider({
      command,
      args: opts.agentArgs ?? config.semantic.args,
      timeoutMs: config.semantic.timeoutMs,
    });
  }
  if (mode === 'direct') {
    const model = opts.model ?? config.semantic.model ?? process.env.SA_KIT_LLM_MODEL;
    if (!model)
      throw new Error('Для --semantic direct укажите --model <модель> или env SA_KIT_LLM_MODEL');
    const apiKey = process.env[config.semantic.apiKeyEnv];
    const direct = {
      provider: config.semantic.provider,
      baseUrl: opts.baseUrl ?? config.semantic.baseUrl ?? process.env.SA_KIT_LLM_BASE_URL,
      model,
      apiKey,
      timeoutMs: config.semantic.timeoutMs,
      privacy: config.privacy,
    };
    return config.semantic.provider === 'anthropic'
      ? createAnthropicProvider(direct)
      : createOpenAiCompatibleProvider(direct);
  }
  throw new Error(
    `Неизвестный режим семантики "${mode}": ожидается off|direct|agent (host — только через MCP)`,
  );
}

const program = new Command();
program
  .name('sa-kit')
  .description('SA-Kit: System Analysis as Code — линтер требований')
  .version(CORE_VERSION);

program
  .command('lint')
  .description('Проверить требования структурно (+ опционально семантически)')
  .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--format <format>', 'text|json|sarif|html|badge|csv', 'text')
  .option(
    '--semantic <mode>',
    'off|direct|agent (host доступен через MCP; без флага — semantic.mode из конфига)',
  )
  .option('--model <model>', 'модель для --semantic direct')
  .option('--base-url <url>', 'base URL OpenAI-совместимого провайдера')
  .option('--agent-command <cmd>', 'команда CLI-агента для --semantic agent')
  .option(
    '--agent-arg <arg>',
    'аргумент CLI-агента (повторяемая; без флага — semantic.args из конфига)',
    (v: string, prev: string[] | undefined) => [...(prev ?? []), v],
  )
  .option('--fail-under <n>', 'порог score для exit 1', parseFailUnder)
  .option('--no-cache', 'не использовать кэш семантики')
  .option('--collections', 'режим коллекций: несколько требований в одном файле (### FR-01 …)')
  .option('--with-trace', 'учитывать покрытие тестами (SA-STR-024 «AC без TC»)')
  .option(
    '--preset <name>',
    'пресет конвенций (zooticket|speckit|openspec|gost), повторяемая',
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option('--baseline [path]', 'подавить нарушения из baseline (без пути — .sa-kit-baseline.json)')
  .option('--incremental-state <path>', 'файл состояния для инкрементального прогона (F-02.2)')
  .option('--history <path>', 'JSONL-история score/metrics для тренда (F-14)')
  .option('--baseline-update [path]', 'записать baseline текущих нарушений и подавить их')
  .option('--fix', 'автоматически добавить скелеты frontmatter/критериев/негативного сценария')
  .option(
    '--fix-semantic',
    'применять replacement из семантических findings в файлы (нужен --semantic direct|agent)',
  )
  .option('--dry-run', 'для --fix-semantic: только показать план замен, не писать файлы')
  .option(
    '--fix-ai',
    'показать AI-кандидатов правок диагностик (diff в stderr, без записи; нужен --semantic direct|agent)',
  )
  .option(
    '--fix-ai-apply',
    'применить AI-правки после показа diff (--fix-ai подразумевает --semantic)',
  )
  .action(async (paths: string[], opts) => {
    try {
      const cwd = process.cwd();
      let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
      for (const preset of (opts.preset as string[]) ?? [])
        config = applySaKitPreset(config, preset);
      if (opts.collections) config.collections.enabled = true;
      if (typeof opts.failUnder === 'number') config.thresholds.failUnder = opts.failUnder;
      const files = collectFiles(paths, config, cwd, { warnUnmatched: true });
      if (files.length === 0) {
        fail(
          paths.length > 0 && paths.some((p) => p !== '')
            ? `Не найдено файлов по указанным путям: ${paths.join(', ')}`
            : 'Не найдено файлов требований: укажите пути или настройте "include" в sa-kit.config.json',
        );
        return;
      }
      let inputs = readInputs(files, cwd);
      if (opts.fix) {
        const fixes = planFixes(inputs, config);
        for (const f of fixes) {
          if (f.skippedReason)
            console.error(`sa-kit: --fix пропущен ${f.path}: ${f.skippedReason}`);
        }
        let changed = 0;
        inputs = fixes.map((f) => {
          if (f.changed) {
            writeFileSync(resolve(cwd, f.path), f.source, 'utf8');
            changed++;
          }
          return { path: f.path, source: f.source };
        });
        console.error(`sa-kit: --fix изменил файлов: ${changed}`);
      }
      let traceRequirementIds: string[] | undefined;
      if (opts.withTrace) {
        const parsedInputs = inputs.map((i) => parseDocument(i.path, i.source));
        const traceIds = [...buildWorkspaceIndex(parsedInputs).keys()];
        const traceReport = await traceRequirements({
          rootDir: cwd,
          requirementIds: traceIds,
          exclude: config.exclude,
        });
        traceRequirementIds = traceReport.requirements
          .filter((r) => r.refs.length > 0)
          .map((r) => r.id);
      }
      let report = runStructural(inputs, config, { traceRequirementIds });
      if (report.notice) console.error(`sa-kit: предупреждение: ${report.notice}`);
      const statePath = opts.incrementalState as string | undefined;
      if (statePath) {
        const stateFile = resolve(cwd, statePath);
        // Вспомогательный IO не должен терять отчёт (P2-24.2): битый state —
        // пустой с предупреждением, незаписываемый каталог — warn в stderr.
        let state: IncrementalState = { hashes: new Map() };
        try {
          if (existsSync(stateFile)) {
            const saved = JSON.parse(readFileSync(stateFile, 'utf8')) as {
              hashes?: [string, string][];
            };
            state = { hashes: new Map(saved.hashes ?? []) };
          }
        } catch (err) {
          console.error(
            `sa-kit: предупреждение: не удалось прочитать incremental-state ${statePath}: ${err instanceof Error ? err.message : String(err)} — состояние считается пустым`,
          );
          state = { hashes: new Map() };
        }
        const inc = runIncremental(inputs, config, state, report);
        try {
          writeFileSync(stateFile, JSON.stringify({ hashes: [...state.hashes] }, null, 2), 'utf8');
        } catch (err) {
          console.error(
            `sa-kit: предупреждение: не удалось записать incremental-state ${statePath}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        console.error(
          `sa-kit: incremental changed=${inc.changedFiles.length} affected=${inc.affectedFiles.length} unchanged=${inc.unchangedFiles.length}`,
        );
        report = inc.report;
      }

      // Без явного флага режим берётся из конфига (P1-34, включая env
      // SA_KIT_SEMANTIC_MODE, который applyEnvOverrides пишет в ту же настройку);
      // явный флаг всегда приоритетнее конфига.
      const semanticMode = (opts.semantic as string | undefined) ?? config.semantic.mode;
      const provider = await resolveSemanticProvider(semanticMode, config, {
        model: opts.model as string | undefined,
        baseUrl: opts.baseUrl as string | undefined,
        command: opts.agentCommand as string | undefined,
        agentArgs: opts.agentArg as string[] | undefined,
      });
      if (opts.fixSemantic && !provider) {
        throw new Error(
          '--fix-semantic требует --semantic direct|agent или semantic.mode direct|agent в конфиге: без семантического провайдера замены применять не к чему',
        );
      }
      if ((opts.fixAi || opts.fixAiApply) && !provider) {
        throw new Error(
          '--fix-ai требует --semantic direct|agent или semantic.mode direct|agent в конфиге: без семантического провайдера кандидатов правок не получить',
        );
      }
      if (provider) {
        if (opts.dryRun && !opts.fixSemantic) {
          console.error('sa-kit: --dry-run без --fix-semantic игнорируется');
        }
        const cache = new FileCache({
          enabled: config.cache.enabled && opts.cache !== false,
          dir: resolve(cwd, config.cache.dir),
        });
        const byPath = new Map(inputs.map((i) => [i.path, i]));
        // Виртуальные документы коллекций (fr.md#FR-01) группируем по реальному
        // файлу: семантика гоняется один раз на файл, находки раскладываются
        // по виртуальным документам по строкам цитат.
        const groups = new Map<string, typeof report.files>();
        for (const fileReport of report.files) {
          const realPath = fileReport.path.split('#')[0] ?? fileReport.path;
          const list = groups.get(realPath) ?? [];
          list.push(fileReport);
          groups.set(realPath, list);
        }
        const changedPaths = new Set<string>();
        const semanticDiagsByPath = new Map<string, ReturnType<typeof diagnosticsFromFindings>>();
        for (const [realPath, fileReports] of groups) {
          const input = byPath.get(realPath);
          if (!input) {
            console.error(
              `sa-kit: --semantic: входной файл не найден для отчёта ${realPath} (${fileReports.length} документ(ов) пропущено)`,
            );
            continue;
          }
          const result = await assessDocument(
            provider,
            { id: fileReports[0]?.id ?? null, path: realPath, source: input.source },
            { cache },
          );
          if (opts.fixSemantic && result.findings.some((f) => f.replacement)) {
            const newSource = applySemanticReplacements(input.source, result.findings);
            if (newSource !== input.source) {
              if (opts.dryRun) {
                for (const f of result.findings) {
                  if (f.replacement) {
                    console.error(
                      `[dry-run] ${realPath}: "${f.evidenceQuote}" -> "${f.replacement}"`,
                    );
                  }
                }
              } else {
                writeFileSync(resolve(cwd, realPath), newSource, 'utf8');
                changedPaths.add(realPath);
                console.error(`sa-kit: --fix-semantic обновил ${realPath}`);
              }
            }
          }
          if (result.findings.length === 0) continue;
          const allDiags = diagnosticsFromFindings(result.findings, input.source);
          semanticDiagsByPath.set(realPath, allDiags);
          const isCollection = fileReports.some((f) => f.path !== realPath);
          if (!isCollection) {
            report = mergeDiagnostics(report, realPath, allDiags, config);
            continue;
          }
          const parts = splitCollection(parseDocument(input.path, input.source));
          for (const fileReport of fileReports) {
            const part = parts.find((p) => p.path === fileReport.path);
            const from = part?.headings[0]?.line ?? 1;
            const to = part?.collectionEndLine ?? Number.MAX_SAFE_INTEGER;
            const scoped = allDiags.filter(
              (d) => d.range.start.line >= from && d.range.start.line <= to,
            );
            if (scoped.length > 0) {
              report = mergeDiagnostics(report, fileReport.path, scoped, config);
            }
          }
        }
        // P2-13.3: после --fix-semantic перечитываем изменённые файлы и пересчитываем
        // структурный отчёт, чтобы не показывать stale-диагностики.
        if (changedPaths.size > 0) {
          const changedSet = new Set(changedPaths);
          inputs = inputs.map((i) =>
            changedSet.has(i.path)
              ? { path: i.path, source: readFileSync(resolve(cwd, i.path), 'utf8') }
              : i,
          );
          report = runStructural(inputs, config, { traceRequirementIds });
          for (const [realPath, diags] of semanticDiagsByPath) {
            const isCollection = report.files.some((f) => f.path.startsWith(`${realPath}#`));
            if (!isCollection) {
              report = mergeDiagnostics(report, realPath, diags, config);
              continue;
            }
            const input = byPath.get(realPath);
            const parts = input ? splitCollection(parseDocument(input.path, input.source)) : [];
            for (const fileReport of report.files.filter(
              (f) => (f.path.split('#')[0] ?? f.path) === realPath,
            )) {
              const part = parts.find((p) => p.path === fileReport.path);
              const from = part?.headings[0]?.line ?? 1;
              const to = part?.collectionEndLine ?? Number.MAX_SAFE_INTEGER;
              const scoped = diags.filter(
                (d) => d.range.start.line >= from && d.range.start.line <= to,
              );
              if (scoped.length > 0) {
                report = mergeDiagnostics(report, fileReport.path, scoped, config);
              }
            }
          }
        }
        // F-15: AI-кандидаты правок по структурным диагностикам.
        if (opts.fixAi || opts.fixAiApply) {
          const semanticByPath = new Map<string, (typeof report.files)[number]['diagnostics']>();
          for (const f of report.files) {
            const sem = f.diagnostics.filter((d) => d.source === 'semantic');
            if (sem.length > 0) semanticByPath.set(f.path, sem);
          }
          const workSource = new Map(inputs.map((i) => [i.path, i.source]));
          const aiChanged = new Set<string>();
          for (const fileReport of report.files) {
            const realPath = fileReport.path.split('#')[0] ?? fileReport.path;
            for (const diag of fileReport.diagnostics) {
              if (diag.source !== 'structural' || diag.suggestion) continue;
              const src = workSource.get(realPath);
              if (src === undefined) continue;
              const lines = src.split('\n');
              const lineText = lines[diag.range.start.line - 1] ?? '';
              if (diag.range.start.line !== diag.range.end.line) continue;
              const fragment = lineText.slice(
                diag.range.start.column - 1,
                diag.range.end.column - 1,
              );
              if (!fragment.trim()) continue;
              let raw: unknown;
              try {
                raw = await provider.assessRaw(
                  buildFixPrompt({
                    ruleId: diag.ruleId,
                    message: diag.message,
                    fragment,
                    line: lineText,
                    documentTitle: fileReport.id ?? undefined,
                  }),
                );
              } catch (err) {
                console.error(
                  `sa-kit: --fix-ai: провайдер не ответил для ${fileReport.path}:${diag.range.start.line} ${diag.ruleId} (${err instanceof Error ? err.message : String(err)})`,
                );
                continue;
              }
              const replacement =
                raw &&
                typeof raw === 'object' &&
                typeof (raw as { replacement?: unknown }).replacement === 'string'
                  ? ((raw as { replacement: string }).replacement as string).trim()
                  : '';
              if (!replacement || replacement === fragment || replacement.includes('\n')) continue;
              const plan = planQuickFixForDiagnostic({ path: realPath, source: src }, config, {
                ...diag,
                suggestion: replacement,
              });
              if (!plan) continue;
              console.error(`--- ${fileReport.path}:${diag.range.start.line} ${diag.ruleId}`);
              console.error(`- ${fragment}`);
              console.error(`+ ${replacement}`);
              if (opts.fixAiApply) {
                workSource.set(realPath, plan.newSource);
                aiChanged.add(realPath);
              }
            }
          }
          if (aiChanged.size > 0) {
            for (const p of aiChanged) {
              writeFileSync(resolve(cwd, p), workSource.get(p) ?? '', 'utf8');
              console.error(`sa-kit: --fix-ai применил правки в ${p}`);
            }
            inputs = inputs.map((i) => ({
              path: i.path,
              source: workSource.get(i.path) ?? i.source,
            }));
            report = runStructural(inputs, config, { traceRequirementIds });
            for (const [path, diags] of semanticByPath) {
              report = mergeDiagnostics(report, path, diags, config);
            }
          }
        }
      }
      const baselineArg = (opts.baselineUpdate ?? opts.baseline) as boolean | string | undefined;
      if (baselineArg !== undefined) {
        const bpPath = baselineArg === true ? '.sa-kit-baseline.json' : (baselineArg as string);
        const bp = resolve(cwd, bpPath);
        // Битый/незаписываемый baseline не должен терять отчёт линта (P2-24.2).
        try {
          if (opts.baselineUpdate !== undefined) {
            const bl = createBaseline(report);
            saveBaseline(bp, bl);
            report = applyBaseline(report, bl, config).report;
            console.error(`sa-kit: baseline записан (${bl.entries.length} записей): ${bp}`);
          } else if (existsSync(bp)) {
            const applied = applyBaseline(report, loadBaseline(bp), config);
            report = applied.report;
            console.error(`sa-kit: baseline подавил нарушений: ${applied.suppressed}`);
          } else {
            console.error(`sa-kit: baseline не найден: ${bp} (создайте через --baseline-update)`);
          }
        } catch (err) {
          console.error(
            `sa-kit: предупреждение: baseline ${bpPath}: ${err instanceof Error ? err.message : String(err)} — отчёт продолжается без baseline`,
          );
        }
      }
      if (opts.history) {
        const historyPath = resolve(cwd, opts.history as string);
        let previousScore: number | undefined;
        try {
          if (existsSync(historyPath)) {
            const lines = readFileSync(historyPath, 'utf8').trim().split('\n').filter(Boolean);
            const last =
              lines.length > 0
                ? (JSON.parse(lines[lines.length - 1] ?? '{}') as { score?: unknown })
                : undefined;
            if (typeof last?.score === 'number') previousScore = last.score;
          }
        } catch {
          previousScore = undefined;
        }
        const entry = {
          ts: new Date().toISOString(),
          score: report.summary.score,
          errors: report.summary.errors,
          warnings: report.summary.warnings,
          metrics: report.summary.metrics ?? null,
        };
        try {
          writeFileSync(historyPath, `${JSON.stringify(entry)}\n`, { flag: 'a', encoding: 'utf8' });
          if (previousScore !== undefined) {
            const delta = report.summary.score - previousScore;
            console.error(
              `sa-kit: trend score ${previousScore} → ${report.summary.score} (${delta >= 0 ? '+' : ''}${delta})`,
            );
          }
        } catch (err) {
          console.error(
            `sa-kit: предупреждение: не удалось записать историю ${opts.history}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      console.log(formatReport(report, parseFormat(opts.format as string), config));
      process.exitCode = report.exitCode;
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('trace')
  .description('Матрица трассировки требование → тесты (поиск ID в коде)')
  .argument('[root]', 'корень кодовой базы', '.')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--format <format>', 'text|json', 'text')
  .option(
    '--fail-under-coverage <n>',
    'минимальный процент покрытых требований (0..100)',
    parseFailUnder,
  )
  .option('--include-docs', 'учитывать markdown тест-кейсы (TC-разделы) как источники трасс')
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
      const cwd = process.cwd();
      let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
      for (const preset of (opts.preset as string[]) ?? [])
        config = applySaKitPreset(config, preset);
      const reqFiles = collectFiles([], config, cwd);
      const parsedDocs = readInputs(reqFiles, cwd).map((f) => parseDocument(f.path, f.source));
      const ids = [...buildWorkspaceIndex(parsedDocs).keys()];
      const includeDocs = opts.includeDocs === true;
      const report = await traceRequirements({
        rootDir: resolve(cwd, root),
        requirementIds: ids,
        includeDocs,
        excludeDocs: includeDocs ? config.include : undefined,
        junitFiles: ((opts.junit as string[]) ?? []).map((p) => resolve(cwd, p)),
      });
      const coverageThreshold = opts.failUnderCoverage as number | undefined;
      if (opts.format === 'json') {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(
          `Покрытие: ${report.coverage.percent}% (${report.coverage.covered}/${report.coverage.total})`,
        );
        for (const r of report.requirements) {
          const refs = r.refs.map((x) => `${x.file}:${x.line}`).join(', ');
          console.log(`${r.id}: ${refs || '— НЕ ПОКРЫТО —'}`);
        }
        for (const o of report.orphans) {
          console.log(`ORPHAN ${o.id}: ${o.refs.map((x) => `${x.file}:${x.line}`).join(', ')}`);
        }
        if (report.tests.length > 0) {
          console.log('Тесты:');
          for (const t of report.tests) {
            console.log(`  ${t.name}: ${t.requirements.join(', ')}`);
          }
        }
      }
      if (coverageThreshold !== undefined) {
        if (report.coverage.percent < coverageThreshold) process.exitCode = 1;
      } else if (report.requirements.some((r) => r.refs.length === 0)) {
        process.exitCode = 1;
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('graph')
  .description('Граф зависимостей требований (mermaid|dot|json)')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--format <format>', 'mermaid|dot|json', 'mermaid')
  .option('--collections', 'режим коллекций: виртуальные документы по секциям с ID')
  .option(
    '--preset <name>',
    'пресет конвенций (zooticket|speckit|openspec|gost), повторяемая',
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .action((opts) => {
    try {
      const format = opts.format as string;
      if (format !== 'mermaid' && format !== 'dot' && format !== 'json') {
        fail(`Неизвестный формат "${format}": ожидается mermaid|dot|json`);
        return;
      }
      const cwd = process.cwd();
      let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
      for (const preset of (opts.preset as string[]) ?? [])
        config = applySaKitPreset(config, preset);
      if (opts.collections) config.collections.enabled = true;
      const docs = collectDocs([], config, cwd);
      console.log(formatGraph(buildRequirementGraph(docs), format as GraphFormat));
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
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
        fail(`Неизвестный framework "${framework}": ожидается pytest|jest`);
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
        console.log(`Создан ${target}`);
        written++;
      }
      for (const target of skipped) {
        console.log(`Пропущен (уже существует; перезапись — с --force): ${target}`);
      }
      console.log(
        `generate-tests: сгенерировано файлов: ${written}${skipped.length > 0 ? `, пропущено: ${skipped.length}` : ''}`,
      );
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('import')
  .description('Импортировать OpenAPI в документы прецедентов (use-case)')
  .argument('<file>', 'path к openapi.yaml|openapi.json')
  .option('--output <dir>', 'каталог вывода', 'spec')
  .option('--force', 'перезаписывать существующие импортированные документы')
  .action((file: string, opts) => {
    try {
      const abs = resolve(process.cwd(), file);
      let spec: unknown;
      try {
        spec = parseYaml(readFileSync(abs, 'utf8')) as unknown;
      } catch (err) {
        fail(`Не читается OpenAPI ${file}: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      const docs = importOpenApi(spec);
      const outDir = resolve(process.cwd(), opts.output as string);
      mkdirSync(outDir, { recursive: true });
      let written = 0;
      const skipped: string[] = [];
      for (const doc of docs) {
        const target = join(outDir, doc.file);
        // Без --force не затираем отредактированные пользователем документы (P2-15.2).
        if (existsSync(target) && !opts.force) {
          skipped.push(target);
          continue;
        }
        writeFileSync(target, doc.content, 'utf8');
        console.log(`Создан ${target}`);
        written++;
      }
      for (const target of skipped) {
        console.log(`Пропущен (уже существует; перезапись — с --force): ${target}`);
      }
      console.log(
        `import: сгенерировано документов: ${written}${skipped.length > 0 ? `, пропущено: ${skipped.length}` : ''}`,
      );
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('export')
  .description('Экспорт требований: reqif|jira (csv — через lint --format csv)')
  .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--format <format>', 'reqif|jira', 'reqif')
  .option('--output <file>', 'записать в файл вместо stdout')
  .option('--collections', 'режим коллекций: виртуальные документы по секциям с ID')
  .action((paths: string[], opts) => {
    try {
      const format = opts.format as string;
      if (format !== 'reqif' && format !== 'jira') {
        fail(`Неизвестный формат "${format}": ожидается reqif|jira`);
        return;
      }
      const cwd = process.cwd();
      const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
      if (opts.collections) config.collections.enabled = true;
      const docs = collectDocs(paths, config, cwd, { warnUnmatched: true });
      const text = format === 'reqif' ? formatReqif(docs) : formatJira(docs);
      if (opts.output) {
        const outputPath = resolve(cwd, opts.output as string);
        // Каталог вывода создаём как у saveBaseline (P2-24.3), а не падаем ENOENT.
        mkdirSync(dirname(outputPath), { recursive: true });
        writeFileSync(outputPath, text, 'utf8');
        console.error(`export: записан ${opts.output}`);
      } else {
        console.log(text);
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('init')
  .description('Создать шаблон требования')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--type <type>', 'user-story|use-case|prd', 'user-story')
  .option('--dir <dir>', 'каталог назначения (по умолчанию spec, для --target — по фреймворку)')
  .option('--name <file>', 'имя файла (по умолчанию <type>.md или spec.md для --target)')
  .option('--force', 'перезаписать существующий файл')
  .option('--target <target>', 'speckit|openspec|gost: шаблон под фреймворк/стиль')
  .action((opts) => {
    try {
      const targetKind = opts.target as string | undefined;
      if (targetKind !== undefined && !isTargetTemplateType(targetKind)) {
        fail(`Неизвестный target "${targetKind}": ожидается speckit|openspec|gost`);
        return;
      }
      const type = opts.type as string;
      if (!targetKind && !isTemplateType(type)) {
        fail(`Неизвестный тип "${type}": ожидается user-story|use-case|prd`);
        return;
      }
      const defaultDir = targetKind
        ? targetKind === 'speckit'
          ? 'specs/example-feature'
          : targetKind === 'openspec'
            ? 'openspec/specs/example-capability'
            : 'spec/gost'
        : 'spec';
      const dir = resolve(process.cwd(), (opts.dir as string | undefined) ?? defaultDir);
      mkdirSync(dir, { recursive: true });
      const fileName =
        (opts.name as string | undefined) ??
        (targetKind ? (targetKind === 'gost' ? 'requirement.md' : 'spec.md') : `${type}.md`);
      const target = join(dir, fileName);
      if (existsSync(target) && !opts.force) {
        fail(`Файл уже существует: ${target} (используйте --force)`);
        return;
      }
      let content = targetKind
        ? TARGET_TEMPLATES[targetKind]
        : TEMPLATES[type as 'user-story' | 'use-case' | 'prd'];
      // P1-17.1: следующий свободный ID по корпусу и паттернам конфига,
      // чтобы повторный init в другой каталог не создавал дубликат US-001.
      const config = workspaceFor(process.cwd(), opts.config as string | undefined).getConfig();
      const corpusPaths = new Set([
        ...collectFiles([], config, process.cwd()),
        // Уже созданные init-шаблоны вне config.include тоже не должны дублировать ID.
        ...collectFiles(['**/*.md'], config, process.cwd()),
      ]);
      const corpus = readInputs([...corpusPaths], process.cwd());
      const [generated] = planFixes([{ path: target, source: '' }], config, {
        onlyRule: 'SA-STR-001',
        workspaceInputs: corpus,
      });
      const nextId = generated?.source.match(/^id:\s*(\S+)/m)?.[1];
      if (nextId && !targetKind) {
        content = content.replaceAll(/\b(?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\b/g, nextId);
      }
      writeFileSync(target, content, 'utf8');
      // Печатаем id, который реально в содержимом (P2-26.2): для --target подстановка
      // nextId в шаблон не выполняется, поэтому сгенерированный для лога id не показываем.
      const contentId = content.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
      console.log(`Создан ${target}${contentId ? ` (id: ${contentId})` : ''}`);
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('doctor')
  .description('Проверка окружения: Node, конфиг, паки, файлы, MCP-handshake')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .action(async (opts) => {
    const results: { name: string; ok: boolean; detail: string }[] = [];
    const check = (name: string, ok: boolean, detail: string): void => {
      results.push({ name, ok, detail });
    };

    const [majRaw, minRaw] = process.versions.node.split('.');
    const maj = Number(majRaw ?? 0);
    const min = Number(minRaw ?? 0);
    check('Node >= 22.12', maj > 22 || (maj === 22 && min >= 12), `node ${process.versions.node}`);

    const cwd = process.cwd();
    let config: SaKitConfig;
    try {
      // Конфиг — через WorkspaceContext (P2-15.1), как у остальных команд.
      const explicit = opts.config as string | undefined;
      config = workspaceFor(cwd, explicit).getConfig();
      const foundPath = explicit ?? findConfigFile(cwd);
      check(
        'Конфиг',
        true,
        `${foundPath ?? 'defaults (файл не найден)'}${config.presets.length > 0 ? ` · пресеты: ${config.presets.join(', ')}` : ''}`,
      );
      check(
        'Rule-паки и кастомные правила',
        true,
        `packs=${config.packs.length} customRules=${config.customRules.length}`,
      );
      check(
        'Правила',
        true,
        `structural=${listRuleDefinitions().length} semantic=${SEMANTIC_RULES.length} custom=${config.customRules.length}`,
      );
      check('Файлы требований', true, `найдено=${collectFiles([], config, cwd).length}`);
    } catch (err) {
      check('Конфиг', false, err instanceof Error ? err.message : String(err));
      for (const r of results) console.log(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.name} — ${r.detail}`);
      fail('doctor: конфиг невалиден');
      return;
    }

    const mcp = await new Promise<{ ok: boolean; detail: string }>((resolvePromise) => {
      const serverPath = fileURLToPath(new URL('../mcp/server.js', import.meta.url));
      const child = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolvePromise({ ok: false, detail: 'timeout 5s' });
      }, 5000);
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
        try {
          const lines = out
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l) as { id?: number; result?: { tools?: unknown[] } });
          const toolsMsg = lines.find((m) => m.id === 2);
          if (toolsMsg) {
            clearTimeout(timer);
            child.kill();
            resolvePromise({ ok: true, detail: `tools=${toolsMsg.result?.tools?.length ?? 0}` });
          }
        } catch {
          // частичный вывод — ждём дальше
        }
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolvePromise({ ok: false, detail: String(err) });
      });
      child.stdin.on('error', (err) => {
        clearTimeout(timer);
        resolvePromise({ ok: false, detail: `stdin: ${String(err)}` });
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'sa-kit-doctor', version: CORE_VERSION } } })}\n`,
      );
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    });
    check('MCP handshake', mcp.ok, mcp.detail);

    let failed = false;
    for (const r of results) {
      console.log(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.name} — ${r.detail}`);
      if (!r.ok) failed = true;
    }
    if (failed) process.exitCode = 1;
  });

program
  .command('rules')
  .description('Список правил')
  .option('--format <format>', 'text|json', 'text')
  .action((opts) => {
    const all = [
      ...listRuleDefinitions().map((r) => ({ ...r, layer: 'structural' })),
      ...SEMANTIC_RULES.map((r) => ({
        id: r.id,
        title: r.title,
        defaultSeverity: 'warn',
        layer: 'semantic',
      })),
    ];
    if (opts.format === 'json') {
      console.log(JSON.stringify(all, null, 2));
    } else {
      for (const r of all) console.log(`${r.id} [${r.layer}] (${r.defaultSeverity}) ${r.title}`);
    }
  });

await program.parseAsync(process.argv);
