import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  applyBaseline,
  applyDomainProfile,
  applyLifecycleGate,
  applyRoleProfile,
  applySaKitPreset,
  applySemanticReplacements,
  applySuggestionRangeFixes,
  assessDocument,
  atomicWriteTextFileSync,
  baseId,
  buildFixPrompt,
  buildRequirementGraph,
  buildSemanticContext,
  buildWorkspaceIndex,
  CORE_VERSION,
  createBaseline,
  diagnosticsFromFindings,
  expandCollection,
  FileCache,
  findQuoteOccurrences,
  formatReport,
  type IncrementalState,
  loadBaseline,
  MAX_DOC_BYTES,
  mergeDiagnostics,
  normalizeWorkspacePath,
  parseDocument,
  parseIsoDate,
  planFixes,
  type ReportFormat,
  runIncremental,
  runStructural,
  type SemanticFinding,
  type SemanticProvider,
  type SuggestionRangeFix,
  saveBaseline,
  traceRequirements,
  validityExclusion,
  validityWindowOf,
  workspaceFor,
} from '../../core/index.js';
import { changedFilesSinceMergeBase } from '../changed-files.js';
import type { DocCollector } from '../collect.js';
import { type CliIo, invalidArgument } from '../io.js';
import { resolveSemanticProvider } from '../semantic-provider.js';
import { runWatchLoop } from '../watch.js';

/** P2-70.3: команда `lint` вынесена из cli/index.ts. */
export function registerLintCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
  parseFailUnder: (v: string) => number,
): void {
  const { collectFiles, readInputs, getLastSkippedLarge } = collector;

  function parsePositiveInt(flag: string): (v: string) => number {
    return (v: string): number => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) {
        return invalidArgument(`${flag} должен быть целым числом >= 1`);
      }
      return n;
    };
  }

  /** Общий бюджет семантического контура (P2-14.1): время и/или число вызовов провайдера. */
  interface SemanticBudget {
    deadline?: number;
    maxCalls?: number;
    calls: number;
    exhausted?: string;
  }

  class SemanticBudgetExceeded extends Error {}

  function budgetedProvider(provider: SemanticProvider, budget: SemanticBudget): SemanticProvider {
    const check = (): void => {
      if (budget.exhausted) throw new SemanticBudgetExceeded(budget.exhausted);
      if (budget.deadline !== undefined && Date.now() >= budget.deadline) {
        budget.exhausted = 'исчерпан бюджет времени';
        throw new SemanticBudgetExceeded(budget.exhausted);
      }
      if (budget.maxCalls !== undefined && budget.calls >= budget.maxCalls) {
        budget.exhausted = 'исчерпан бюджет вызовов';
        throw new SemanticBudgetExceeded(budget.exhausted);
      }
    };
    return {
      name: provider.name,
      model: provider.model,
      async assessRaw(prompt: string): Promise<unknown> {
        check();
        budget.calls++;
        return provider.assessRaw(prompt);
      },
    };
  }

  /** Ограниченный параллелизм с сохранением порядка результатов (P2-14.1). */
  async function mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>,
  ): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        results[index] = await worker(items[index] as T, index);
      }
    });
    await Promise.all(workers);
    return results;
  }

  function parseFormat(v: string): ReportFormat {
    if (
      v === 'text' ||
      v === 'json' ||
      v === 'sarif' ||
      v === 'html' ||
      v === 'badge' ||
      v === 'csv' ||
      v === 'gitlab-codequality' ||
      v === 'codeclimate' ||
      v === 'sonar'
    )
      return v;
    throw new Error(
      `Неизвестный формат "${v}": ожидается text|json|sarif|html|badge|csv|gitlab-codequality|codeclimate|sonar`,
    );
  }

  program
    .name('sa-kit')
    .description('SA-Kit: System Analysis as Code — линтер требований')
    .version(CORE_VERSION);

  program
    .command('lint')
    .description('Проверить требования структурно (+ опционально семантически)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option(
      '--format <format>',
      'text|json|sarif|html|badge|csv|gitlab-codequality|codeclimate|sonar',
      'text',
    )
    .option(
      '--semantic <mode>',
      'off|direct|agent (host доступен через MCP; без флага — semantic.mode из конфига)',
    )
    .option('--model <model>', 'модель для --semantic direct')
    .option('--base-url <url>', 'base URL OpenAI-совместимого провайдера')
    .option('--agent-command <cmd>', 'команда CLI-агента для --semantic agent')
    .option(
      '--semantic-concurrency <n>',
      'параллельных семантических запросов (без флага — semantic.concurrency из конфига)',
      parsePositiveInt('--semantic-concurrency'),
    )
    .option(
      '--semantic-budget <ms>',
      'суммарный бюджет времени семантики, мс',
      parsePositiveInt('--semantic-budget'),
    )
    .option(
      '--semantic-max-calls <n>',
      'суммарный бюджет вызовов провайдера семантики',
      parsePositiveInt('--semantic-max-calls'),
    )
    .option(
      '--agent-arg <arg>',
      'аргумент CLI-агента (повторяемая; без флага — semantic.args из конфига)',
      (v: string, prev: string[] | undefined) => [...(prev ?? []), v],
    )
    .option('--fail-under <n>', 'порог score для exit 1', parseFailUnder)
    .option('--role <role>', 'ролевой профиль (ba|sa|architect|qa|pm), F-32.1')
    .option(
      '--domain <name>',
      'доменный профиль (bank|insurance|telecom|aspice|iec62304|gost|ecommerce), F-31.1',
    )
    .option(
      '--gate <stage>',
      'lifecycle-гейт (discovery|review|design|test|acceptance|maintenance), F-32.2',
    )
    .option('--no-cache', 'не использовать кэш семантики')
    .option('--collections', 'режим коллекций: несколько требований в одном файле (### FR-01 …)')
    .option(
      '--as-of <date>',
      'срез корпуса на дату ГГГГ-ММ-ДД: исключить документы вне окна validFrom/validTo (F-76.3)',
    )
    .option(
      '--since <ref>',
      'семантика только по изменённым относительно <ref> документам; остальные — из кэша без вызовов провайдера (F-70.2)',
    )
    .option('--with-trace', 'учитывать покрытие тестами (SA-STR-024 «AC без TC»)')
    .option(
      '--preset <name>',
      'пресет конвенций (zooticket|speckit|openspec|gost), повторяемая',
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .option(
      '--baseline [path]',
      'подавить нарушения из baseline (без пути — .sa-kit-baseline.json)',
    )
    .option('--incremental-state <path>', 'файл состояния для инкрементального прогона (F-02.2)')
    .option(
      '--changed [ref]',
      'проверить только изменённые относительно merge-base файлы (по умолчанию main; F-84.1)',
    )
    .option(
      '--watch [ms]',
      'следить за изменениями файлов и перепроверять инкрементально (debounce, мс; по умолчанию 300; F-84.2)',
    )
    .option('--history <path>', 'JSONL-история score/metrics для тренда (F-14)')
    .option('--history-version <version>', 'метка версии для записи истории (тренды по версиям)')
    .option('--history-team <team>', 'метка команды для записи истории (тренды по командам)')
    .option(
      '--history-approved',
      'пометить запись истории как утверждение (тренд time-to-approve, F-37.1)',
    )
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
    .action(async function lintAction(
      paths: string[],
      // biome-ignore lint/suspicious/noExplicitAny: commander-опции используются как мешок полей
      opts: any,
    ) {
      try {
        const cwd = process.cwd();
        // F-84.2: в watch-режиме без явного --incremental-state используем временный
        // state-файл (общий для watch-сессий одного каталога).
        if (opts.watch && !opts.incrementalState) {
          opts.incrementalState = resolve(
            tmpdir(),
            `sa-kit-watch-${createHash('sha1').update(cwd).digest('hex').slice(0, 12)}.json`,
          );
        }
        let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        for (const preset of (opts.preset as string[]) ?? [])
          config = applySaKitPreset(config, preset);
        // F-32.1: ролевой профиль поверх пресетов; явный --fail-under сильнее профиля.
        if (typeof opts.role === 'string' && opts.role) {
          config = applyRoleProfile(config, opts.role);
        }
        // F-31.1: доменный профиль поверх ролевого; поле domain конфига уже применено при загрузке.
        if (typeof opts.domain === 'string' && opts.domain) {
          config = applyDomainProfile(config, opts.domain);
        }
        // F-32.2: lifecycle-гейт поверх домена; явный --fail-under ниже сильнее.
        if (typeof opts.gate === 'string' && opts.gate) {
          config = applyLifecycleGate(config, opts.gate);
        }
        if (opts.collections) config.collections.enabled = true;
        if (typeof opts.failUnder === 'number') config.thresholds.failUnder = opts.failUnder;
        let selectedPaths = paths;
        if (opts.changed !== undefined && opts.changed !== false) {
          if (paths.length > 0) {
            io.fail('--changed несовместим с явными путями файлов');
            return;
          }
          let changed: ReturnType<typeof changedFilesSinceMergeBase>;
          try {
            changed = changedFilesSinceMergeBase(
              cwd,
              typeof opts.changed === 'string' ? opts.changed : undefined,
            );
          } catch (err) {
            io.fail(err instanceof Error ? err.message : String(err));
            return;
          }
          const allowed = new Set(collectFiles([], config, cwd));
          const selected = changed.paths.filter((p) => allowed.has(p));
          io.err(
            `sa-kit: --changed (ref ${changed.ref}, base ${changed.base.slice(0, 8)}): ${selected.length}/${changed.paths.length}`,
          );
          if (selected.length === 0) {
            io.log('sa-kit: изменений в файлах требований нет');
            return;
          }
          selectedPaths = selected;
        }
        const files = collectFiles(selectedPaths, config, cwd, { warnUnmatched: true });
        if (files.length === 0) {
          io.fail(
            paths.length > 0 && paths.some((p) => p !== '')
              ? `Не найдено файлов по указанным путям: ${paths.join(', ')}`
              : 'Не найдено файлов требований: укажите пути или настройте "include" в sa-kit.config.json',
          );
          return;
        }
        let inputs = readInputs(files, cwd);
        const skippedLarge = getLastSkippedLarge();
        // P1-52: корпус только из файлов >512 КБ не должен давать score 100/exit 0.
        if (inputs.length === 0) {
          io.fail(
            `Все файлы (${files.length}) превышают лимит ${MAX_DOC_BYTES} байт и пропущены — нечего проверять`,
          );
          return;
        }
        // F-76.3: срез корпуса на дату — документы вне окна validFrom/validTo
        // исключаются из всех контуров прогона (структурный, trace, semantic, fix).
        let asOfDate: string | undefined;
        const asOfExcluded: {
          path: string;
          reason: 'not-yet-valid' | 'expired';
          validFrom?: string;
          validTo?: string;
        }[] = [];
        if (typeof opts.asOf === 'string' && opts.asOf.trim()) {
          asOfDate = parseIsoDate(opts.asOf) ?? undefined;
          if (!asOfDate) {
            io.fail(`--as-of должен быть датой ГГГГ-ММ-ДД, получено "${opts.asOf}"`);
            return;
          }
          const keptInputs: { path: string; source: string }[] = [];
          for (const item of inputs) {
            const parsed = parseDocument(item.path, item.source, {
              fieldMap: config.frontmatterFieldMap,
              prefixes: config.ids.prefixes,
            });
            const reason = validityExclusion(parsed.frontmatter, asOfDate);
            if (reason) {
              const window = validityWindowOf(parsed.frontmatter);
              asOfExcluded.push({ path: item.path, reason, ...window });
            } else {
              keptInputs.push(item);
            }
          }
          inputs = keptInputs;
          io.err(
            `sa-kit: --as-of ${asOfDate}: в срезе ${inputs.length} документов, вне окна validFrom/validTo — ${asOfExcluded.length}`,
          );
        }
        if (opts.fix) {
          const fixes = planFixes(inputs, config);
          for (const f of fixes) {
            if (f.skippedReason) io.err(`sa-kit: --fix пропущен ${f.path}: ${f.skippedReason}`);
          }
          let changed = 0;
          inputs = fixes.map((f) => {
            if (f.changed) {
              atomicWriteTextFileSync(resolve(cwd, f.path), f.source);
              changed++;
            }
            return { path: f.path, source: f.source };
          });
          io.err(`sa-kit: --fix изменил файлов: ${changed}`);
        }
        let traceRequirementIds: string[] | undefined;
        let traceCoveredAcIds: string[] | undefined;
        if (opts.withTrace) {
          const parsedInputs = inputs.map((i) =>
            parseDocument(i.path, i.source, {
              fieldMap: config.frontmatterFieldMap,
              prefixes: config.ids.prefixes,
            }),
          );
          const traceIds = [...buildWorkspaceIndex(parsedInputs).keys()];
          const traceReport = await traceRequirements({
            rootDir: cwd,
            requirementIds: traceIds,
            exclude: config.exclude,
            prefixes: config.ids.prefixes,
            strict: config.trace.strict,
          });
          traceRequirementIds = traceReport.requirements
            .filter((r) => r.refs.length > 0)
            .map((r) => r.id);
          // F-30.5: AC-покрытие по refs с .ACn-тегами для SA-STR-036.
          traceCoveredAcIds = traceReport.requirements.flatMap((r) =>
            r.refs.filter((x) => x.ac).map((x) => `${r.id}.${x.ac}`),
          );
        }
        const statePath = opts.incrementalState as string | undefined;
        const configFingerprint = createHash('sha256').update(JSON.stringify(config)).digest('hex');
        const stateFile = statePath ? resolve(cwd, statePath) : undefined;
        let state: IncrementalState = { hashes: new Map() };
        let previousReport: ReturnType<typeof runStructural> | undefined;
        if (stateFile) {
          // Вспомогательный IO не должен терять отчёт (P2-24.2): битый state —
          // пустой с предупреждением, незаписываемый каталог — warn в stderr.
          try {
            if (existsSync(stateFile)) {
              const saved = JSON.parse(readFileSync(stateFile, 'utf8')) as {
                hashes?: [string, string][];
                configHash?: string;
                report?: ReturnType<typeof runStructural>;
                traceIds?: string[] | null;
                traceAcIds?: string[] | null;
                dedupWords?: [string, string[]][];
              };
              if (saved.configHash && saved.configHash !== configFingerprint) {
                // P2-20.2: смена конфига делает прошлые диагностики stale — сбрасываем.
                io.err(
                  'sa-kit: incremental-state: конфиг изменился — состояние сброшено, полный пересчёт',
                );
              } else {
                state = {
                  hashes: new Map(saved.hashes ?? []),
                  traceIds: saved.traceIds === undefined ? undefined : saved.traceIds,
                  traceAcIds: saved.traceAcIds === undefined ? undefined : saved.traceAcIds,
                  dedupWords: saved.dedupWords,
                };
                if (saved.report && Array.isArray(saved.report.files)) {
                  previousReport = saved.report;
                }
              }
            }
          } catch (err) {
            io.err(
              `sa-kit: предупреждение: не удалось прочитать incremental-state ${statePath}: ${err instanceof Error ? err.message : String(err)} — состояние считается пустым`,
            );
            state = { hashes: new Map() };
            previousReport = undefined;
          }
        }
        let report: ReturnType<typeof runStructural>;
        if (stateFile && previousReport) {
          // P2-20.3: инкрементальный путь без предварительного полного прогона —
          // пересчитываются только изменённые/затронутые файлы с полным индексом.
          const inc = runIncremental(inputs, config, state, previousReport, {
            traceRequirementIds,
            traceCoveredAcIds,
          });
          report = inc.report;
          io.err(
            `sa-kit: incremental changed=${inc.changedFiles.length} affected=${inc.affectedFiles.length} unchanged=${inc.unchangedFiles.length}`,
          );
        } else {
          report = runStructural(inputs, config, { traceRequirementIds, traceCoveredAcIds });
          if (stateFile) {
            // Первый прогон: заполняем hashes без повторного полного пересчёта.
            state.hashes = new Map(
              inputs.map((f) => [f.path, createHash('sha256').update(f.source).digest('hex')]),
            );
            // P1-48.1: первый прогон фиксирует trace-контекст в state (runIncremental не вызывался).
            state.traceIds = traceRequirementIds
              ? [...new Set(traceRequirementIds.map((id) => baseId(id)))].sort()
              : null;
            state.traceAcIds = traceCoveredAcIds
              ? [...new Set(traceCoveredAcIds.map((id) => id.toUpperCase()))].sort()
              : null;
            io.err(`sa-kit: incremental changed=${inputs.length} affected=0 unchanged=0`);
          }
        }
        if (report.notice) io.err(`sa-kit: предупреждение: ${report.notice}`);
        // P1-40.3: state пишется после семантики/baseline (ниже) и атомарно; в файл
        // кладём структурный снимок этого прогона (report позже пересоздаётся
        // merge/baseline в новые объекты, снимок не мутируется).
        const stateReportSnapshot = report;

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
        let pendingNotice: string | undefined;
        if (provider) {
          if (opts.dryRun && !opts.fixSemantic) {
            io.err('sa-kit: --dry-run без --fix-semantic игнорируется');
          }
          // F-70.2: diff-aware семантика — изменённые относительно <ref> документы
          // получают свежий обзор, остальные берутся из кэша без вызовов провайдера.
          let sinceChanged: Set<string> | null = null;
          const sinceArg = typeof opts.since === 'string' ? opts.since.trim() : '';
          if (sinceArg) {
            try {
              const changed = changedFilesSinceMergeBase(cwd, sinceArg);
              sinceChanged = new Set(
                changed.paths.map((p) => normalizeWorkspacePath(relative(cwd, p))),
              );
            } catch (err) {
              io.fail(err instanceof Error ? err.message : String(err));
              return;
            }
          }
          const concurrency =
            (opts.semanticConcurrency as number | undefined) ?? config.semantic.concurrency;
          const budgetMs = (opts.semanticBudget as number | undefined) ?? config.semantic.budgetMs;
          const maxCalls =
            (opts.semanticMaxCalls as number | undefined) ?? config.semantic.maxCalls;
          const budget: SemanticBudget = {
            ...(budgetMs !== undefined ? { deadline: Date.now() + budgetMs } : {}),
            ...(maxCalls !== undefined ? { maxCalls } : {}),
            calls: 0,
          };
          const effectiveProvider = budgetedProvider(provider, budget);
          const reportBudgetExhausted = (skipped: number): void => {
            const reason = budget.exhausted ?? 'бюджет исчерпан';
            const message = `бюджет семантики: ${reason} (вызовов: ${budget.calls}); пропущено без семантики: ${skipped}`;
            pendingNotice = pendingNotice ? `${pendingNotice}; ${message}` : message;
          };
          const cache = new FileCache({
            enabled: config.cache.enabled && opts.cache !== false,
            dir: resolve(cwd, config.cache.dir),
          });
          const byPath = new Map(inputs.map((i) => [i.path, i]));
          // F-70.1: граф и контекст (глоссарий/соседи/NFR) строятся один раз на прогон.
          const parsedAll = inputs.map((i) =>
            parseDocument(i.path, i.source, {
              fieldMap: config.frontmatterFieldMap,
              prefixes: config.ids.prefixes,
            }),
          );
          const semanticGraph = buildRequirementGraph(parsedAll);
          const parsedByRealPath = new Map(
            parsedAll.map((d) => [d.path.split('#')[0] ?? d.path, d] as const),
          );
          const contextFor = (realPath: string): string => {
            const pdoc = parsedByRealPath.get(realPath);
            if (!pdoc) return '';
            return buildSemanticContext(pdoc, {
              glossaryTerms: config.glossary.terms,
              docs: parsedAll,
              graph: semanticGraph,
              ...(config.semantic.contextMaxChars !== undefined
                ? { maxContextChars: config.semantic.contextMaxChars }
                : {}),
            });
          };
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
          const semanticFindingsByPath = new Map<string, SemanticFinding[]>();
          const groupEntries = [...groups.entries()].filter(([realPath, fileReports]) => {
            if (byPath.has(realPath)) return true;
            io.err(
              `sa-kit: --semantic: входной файл не найден для отчёта ${realPath} (${fileReports.length} документ(ов) пропущено)`,
            );
            return false;
          });
          if (sinceChanged) {
            const changedSet = sinceChanged;
            const changedCount = groupEntries.filter(([rp]) =>
              changedSet.has(normalizeWorkspacePath(rp)),
            ).length;
            const unchangedCount = groupEntries.length - changedCount;
            const msg = `--since ${sinceArg}: семантика по изменённым документам (${changedCount}), остальные из кэша без вызовов провайдера (${unchangedCount})`;
            io.err(`sa-kit: ${msg}`);
            pendingNotice = pendingNotice ? `${pendingNotice}; ${msg}` : msg;
          }
          // P2-14.1: ограниченный параллелизм; результаты раскладываются в исходном
          // порядке групп, чтобы порядок слияния диагностик не зависел от гонки.
          const groupOutcomes = await mapWithConcurrency(
            groupEntries,
            concurrency,
            async ([realPath, fileReports]) => {
              const input = byPath.get(realPath) as { path: string; source: string };
              try {
                const context = contextFor(realPath);
                const isUnchanged =
                  sinceChanged !== null && !sinceChanged.has(normalizeWorkspacePath(realPath));
                const result = await assessDocument(
                  effectiveProvider,
                  { id: fileReports[0]?.id ?? null, path: realPath, source: input.source },
                  {
                    cache,
                    samples: config.semantic.samples,
                    ...(context ? { context } : {}),
                    ...(isUnchanged ? { cacheOnly: true } : {}),
                  },
                );
                return { realPath, fileReports, input, result, budgetSkipped: false as const };
              } catch (err) {
                if (err instanceof SemanticBudgetExceeded) {
                  return {
                    realPath,
                    fileReports,
                    input,
                    reason: err.message,
                    budgetSkipped: true as const,
                  };
                }
                throw err;
              }
            },
          );
          let budgetSkippedGroups = 0;
          for (const outcome of groupOutcomes) {
            if (outcome.budgetSkipped) {
              budgetSkippedGroups++;
              continue;
            }
            const { realPath, fileReports, input, result } = outcome;
            if (opts.fixSemantic && result.findings.some((f) => f.replacement)) {
              const newSource = applySemanticReplacements(input.source, result.findings);
              if (newSource !== input.source) {
                if (opts.dryRun) {
                  for (const f of result.findings) {
                    if (f.replacement) {
                      io.err(`[dry-run] ${realPath}: "${f.evidenceQuote}" -> "${f.replacement}"`);
                    }
                  }
                } else {
                  atomicWriteTextFileSync(resolve(cwd, realPath), newSource);
                  changedPaths.add(realPath);
                  io.err(`sa-kit: --fix-semantic обновил ${realPath}`);
                }
              }
            }
            if (result.findings.length === 0) continue;
            const allDiags = diagnosticsFromFindings(result.findings, input.source);
            semanticFindingsByPath.set(realPath, result.findings);
            const isCollection = fileReports.some((f) => f.path !== realPath);
            if (!isCollection) {
              report = mergeDiagnostics(report, realPath, allDiags, config);
              continue;
            }
            const parts = expandCollection(
              parseDocument(input.path, input.source, {
                fieldMap: config.frontmatterFieldMap,
                prefixes: config.ids.prefixes,
              }),
              config,
            );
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
          if (budgetSkippedGroups > 0) reportBudgetExhausted(budgetSkippedGroups);
          // P2-13.3: после --fix-semantic перечитываем изменённые файлы и пересчитываем
          // структурный отчёт, чтобы не показывать stale-диагностики.
          if (changedPaths.size > 0) {
            const changedSet = new Set(changedPaths);
            inputs = inputs.map((i) =>
              changedSet.has(i.path)
                ? { path: i.path, source: readFileSync(resolve(cwd, i.path), 'utf8') }
                : i,
            );
            report = runStructural(inputs, config, { traceRequirementIds, traceCoveredAcIds });
            for (const [realPath, findings] of semanticFindingsByPath) {
              // P2-44: пересчитываем семантические диагностики по актуальному тексту;
              // если после --fix-semantic цитата исчезла — помечаем диагностику
              // устаревшей (по прежнему тексту), а не молча теряем или оставляем как свежую.
              const currentSource = inputs.find((i) => i.path === realPath)?.source ?? '';
              const originalSource = byPath.get(realPath)?.source ?? currentSource;
              // diagnosticsFromFindings не отбрасывает находку с отсутствующей цитатой
              // (ставит line 1), поэтому сначала оставляем только реально применимые.
              const stillPresent = findings.filter(
                (f) => findQuoteOccurrences(currentSource, f.evidenceQuote).length > 0,
              );
              let diags = diagnosticsFromFindings(stillPresent, currentSource);
              if (diags.length === 0 && changedPaths.has(realPath)) {
                diags = diagnosticsFromFindings(findings, originalSource).map((d) => ({
                  ...d,
                  message: `${d.message} [устарело: текст изменён — перепроверьте]`,
                }));
              }
              if (diags.length === 0) continue;
              const isCollection = report.files.some((f) => f.path.startsWith(`${realPath}#`));
              if (!isCollection) {
                report = mergeDiagnostics(report, realPath, diags, config);
                continue;
              }
              const parts = currentSource
                ? expandCollection(
                    parseDocument(realPath, currentSource, {
                      fieldMap: config.frontmatterFieldMap,
                      prefixes: config.ids.prefixes,
                    }),
                    config,
                  )
                : [];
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
            // P2-14.2: кандидаты на файл собираются и опрашиваются ограниченным
            // пулом (concurrency) под тем же бюджетом; diff печатается в исходном
            // порядке, применение — пофайлово в обратном порядке позиций (P1-39).
            interface AiCandidate {
              fileReport: (typeof report.files)[number];
              realPath: string;
              diag: (typeof report.files)[number]['diagnostics'][number];
              fragment: string;
              lineText: string;
            }
            const candidates: AiCandidate[] = [];
            for (const fileReport of report.files) {
              const realPath = fileReport.path.split('#')[0] ?? fileReport.path;
              for (const diag of fileReport.diagnostics) {
                if (diag.source !== 'structural' || diag.suggestion) continue;
                const src = workSource.get(realPath);
                if (src === undefined) continue;
                const lines = src.split('\n');
                if (diag.range.start.line !== diag.range.end.line) continue;
                const lineText = lines[diag.range.start.line - 1] ?? '';
                const fragment = lineText.slice(
                  diag.range.start.column - 1,
                  diag.range.end.column - 1,
                );
                if (!fragment.trim()) continue;
                candidates.push({ fileReport, realPath, diag, fragment, lineText });
              }
            }
            let fixAiBudgetSkipped = 0;
            const aiOutcomes = await mapWithConcurrency(candidates, concurrency, async (c) => {
              try {
                const raw = await effectiveProvider.assessRaw(
                  buildFixPrompt({
                    ruleId: c.diag.ruleId,
                    message: c.diag.message,
                    fragment: c.fragment,
                    line: c.lineText,
                    documentTitle: c.fileReport.id ?? undefined,
                  }),
                );
                const replacement =
                  raw &&
                  typeof raw === 'object' &&
                  typeof (raw as { replacement?: unknown }).replacement === 'string'
                    ? ((raw as { replacement: string }).replacement as string).trim()
                    : '';
                return { candidate: c, replacement, budgetSkipped: false as const };
              } catch (err) {
                if (err instanceof SemanticBudgetExceeded) {
                  return { candidate: c, replacement: '', budgetSkipped: true as const };
                }
                io.err(
                  `sa-kit: --fix-ai: провайдер не ответил для ${c.fileReport.path}:${c.diag.range.start.line} ${c.diag.ruleId} (${err instanceof Error ? err.message : String(err)})`,
                );
                return { candidate: c, replacement: '', budgetSkipped: false as const };
              }
            });
            const applicableByFile = new Map<string, SuggestionRangeFix[]>();
            for (const outcome of aiOutcomes) {
              if (outcome.budgetSkipped) {
                fixAiBudgetSkipped++;
                continue;
              }
              const { fileReport, realPath, diag, fragment } = outcome.candidate;
              const replacement = outcome.replacement;
              if (!replacement || replacement === fragment || replacement.includes('\n')) continue;
              io.err(`--- ${fileReport.path}:${diag.range.start.line} ${diag.ruleId}`);
              io.err(`- ${fragment}`);
              io.err(`+ ${replacement}`);
              if (opts.fixAiApply) {
                const list = applicableByFile.get(realPath) ?? [];
                list.push({ range: diag.range, fragment, replacement });
                applicableByFile.set(realPath, list);
              }
            }
            // P1-39: применяем по файлу целиком и в обратном порядке позиций
            // (applySuggestionRangeFixes проверяет фрагменты): при расхождении или
            // пересечении диапазонов файл остаётся без изменений, а не повреждается
            // применёнными со старыми координатами правками.
            if (opts.fixAiApply) {
              for (const [realPath, fixes] of applicableByFile) {
                const src = workSource.get(realPath) ?? '';
                const next = applySuggestionRangeFixes(src, fixes);
                if (next === null) {
                  io.err(
                    `sa-kit: --fix-ai: правки для ${realPath} не применены — диапазоны расходятся или пересекаются, файл оставлен без изменений`,
                  );
                  continue;
                }
                if (next !== src) {
                  workSource.set(realPath, next);
                  aiChanged.add(realPath);
                }
              }
            }
            if (fixAiBudgetSkipped > 0) reportBudgetExhausted(fixAiBudgetSkipped);
            if (aiChanged.size > 0) {
              for (const p of aiChanged) {
                atomicWriteTextFileSync(resolve(cwd, p), workSource.get(p) ?? '');
                io.err(`sa-kit: --fix-ai применил правки в ${p}`);
              }
              inputs = inputs.map((i) => ({
                path: i.path,
                source: workSource.get(i.path) ?? i.source,
              }));
              report = runStructural(inputs, config, { traceRequirementIds, traceCoveredAcIds });
              for (const [path, diags] of semanticByPath) {
                report = mergeDiagnostics(report, path, diags, config);
              }
            }
          }
        }
        if (pendingNotice) {
          io.err(`sa-kit: предупреждение: ${pendingNotice}`);
          report = {
            ...report,
            notice: report.notice ? `${report.notice}; ${pendingNotice}` : pendingNotice,
          };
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
              io.err(`sa-kit: baseline записан (${bl.entries.length} записей): ${bp}`);
            } else if (existsSync(bp)) {
              const applied = applyBaseline(report, loadBaseline(bp), config);
              report = applied.report;
              io.err(`sa-kit: baseline подавил нарушений: ${applied.suppressed}`);
            } else {
              io.err(`sa-kit: baseline не найден: ${bp} (создайте через --baseline-update)`);
            }
          } catch (err) {
            io.err(
              `sa-kit: предупреждение: baseline ${bpPath}: ${err instanceof Error ? err.message : String(err)} — отчёт продолжается без baseline`,
            );
          }
        }
        // P1-40.3: запись incremental-state после семантики и baseline, атомарно
        // (tmp+rename): обрыв/ошибка на последующих шагах не оставит битый state.
        if (stateFile) {
          try {
            atomicWriteTextFileSync(
              stateFile,
              `${JSON.stringify(
                {
                  hashes: [...state.hashes],
                  configHash: configFingerprint,
                  report: stateReportSnapshot,
                  traceIds: state.traceIds ?? null,
                  traceAcIds: state.traceAcIds ?? null,
                  dedupWords: state.dedupWords ?? [],
                },
                null,
                2,
              )}\n`,
            );
          } catch (err) {
            io.err(
              `sa-kit: предупреждение: не удалось записать incremental-state ${statePath}: ${err instanceof Error ? err.message : String(err)}`,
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
            ...(typeof opts.historyVersion === 'string' && opts.historyVersion
              ? { version: opts.historyVersion }
              : {}),
            ...(typeof opts.historyTeam === 'string' && opts.historyTeam
              ? { team: opts.historyTeam }
              : {}),
            ...(opts.historyApproved === true ? { approved: true } : {}),
            exitCode: report.exitCode,
            ...(typeof opts.gate === 'string' && opts.gate ? { gate: opts.gate } : {}),
            ...(typeof opts.role === 'string' && opts.role ? { role: opts.role } : {}),
            ...(config.domain ? { domain: config.domain } : {}),
          };
          try {
            writeFileSync(historyPath, `${JSON.stringify(entry)}\n`, {
              flag: 'a',
              encoding: 'utf8',
            });
            if (previousScore !== undefined) {
              const delta = report.summary.score - previousScore;
              io.err(
                `sa-kit: trend score ${previousScore} → ${report.summary.score} (${delta >= 0 ? '+' : ''}${delta})`,
              );
            }
          } catch (err) {
            io.err(
              `sa-kit: предупреждение: не удалось записать историю ${opts.history}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        // P2-92: пропущенные по размеру файлы — в отчёт (JSON/текст/SARIF), а не только stderr.
        if (skippedLarge.length > 0) {
          const skippedMsg = `Пропущено файлов по лимиту размера ${MAX_DOC_BYTES} байт: ${skippedLarge.map((f) => f.path).join(', ')}`;
          report = {
            ...report,
            skippedLarge,
            notice: report.notice ? `${report.notice}; ${skippedMsg}` : skippedMsg,
            notices: [...(report.notices ?? []), { code: 'notice', message: skippedMsg }],
          };
        }
        if (asOfDate && asOfExcluded.length > 0) {
          const details = asOfExcluded
            .map((e) => {
              const bound =
                e.reason === 'expired'
                  ? `validTo=${e.validTo ?? '?'}`
                  : `validFrom=${e.validFrom ?? '?'}`;
              return `${e.path} (${e.reason === 'expired' ? 'истёк' : 'ещё не действителен'}, ${bound})`;
            })
            .join(', ');
          const asOfMsg = `--as-of ${asOfDate}: исключено документов вне окна действия validFrom/validTo: ${asOfExcluded.length} (${details})`;
          report = {
            ...report,
            notice: report.notice ? `${report.notice}; ${asOfMsg}` : asOfMsg,
            notices: [...(report.notices ?? []), { code: 'notice', message: asOfMsg }],
          };
        }
        io.log(formatReport(report, parseFormat(opts.format as string), config));
        process.exitCode = report.exitCode;
        // F-84.2: после первого прогона (и только первого) запускаем наблюдение;
        // повторные прогоны вызывают lintAction с isWatchRerun=true и не плодят watcher'ы.
        // Флаг повторного прогона кладём на opts (третий аргумент action commander
        // занимает экземпляр Command — позиционный параметр для этого не подходит).
        if (opts.watch && opts.__watchRerun !== true) {
          const debounceMs =
            typeof opts.watch === 'string' && /^\d+$/.test(opts.watch) ? Number(opts.watch) : 300;
          io.err(
            `sa-kit: watch включён (debounce ${debounceMs} мс, файлов: ${files.length}); Ctrl+C — выход`,
          );
          await runWatchLoop({
            cwd,
            files,
            debounceMs,
            rerun: async () => {
              opts.__watchRerun = true;
              await lintAction(paths, opts);
            },
            onShutdown: () => {
              process.exitCode = 0;
            },
          });
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
