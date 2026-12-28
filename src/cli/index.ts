import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { parse as parseYaml } from 'yaml';
import {
  ARTIFACT_TEMPLATE_DOCS,
  ARTIFACT_TEMPLATE_FILES,
  ARTIFACT_TEMPLATES,
  type ArtifactTemplate,
  acSectionRanges,
  appendDraftProposals,
  applyBaseline,
  applyDomainProfile,
  applyFrontmatterRelations,
  applyLifecycleGate,
  applyRoleProfile,
  applySaKitPreset,
  applySemanticReplacements,
  applySuggestionRangeFixes,
  assessDocument,
  atomicWriteTextFileSync,
  baseId,
  buildAcMatrix,
  buildDocumentInterviewQuestions,
  buildFixPrompt,
  buildNfrGapReport,
  buildRegistryOwners,
  buildRequirementGraph,
  buildRuleProvenance,
  buildWorkspaceIndex,
  CORE_VERSION,
  collectDeclaredIds,
  collectReportBlockers,
  computeTraceGaps,
  createAgentProvider,
  createAnthropicProvider,
  createBaseline,
  createOpenAiCompatibleProvider,
  detectImportFormat,
  diagnosticsFromFindings,
  diffBaseline,
  diffRequirementGraphs,
  docsOfInputs,
  domainTemplateDoc,
  evaluateGatePolicy,
  expandCollection,
  FileCache,
  findConfigFile,
  findQuoteOccurrences,
  formatDomainMetrics,
  formatGraph,
  formatJira,
  formatNfrReport,
  formatReport,
  formatReqif,
  formatRuleProvenance,
  formatTraceCsv,
  formatTraceHtml,
  formatTraceXlsx,
  type GraphFormat,
  generateTests,
  graphImpact,
  type ImportFile,
  type IncrementalState,
  importDocx,
  importDoorstop,
  importOpenApi,
  importPdf,
  importReqif,
  importSphinxNeeds,
  importStrictDoc,
  importTraceCoverageReqif,
  importTraceCoverageXlsx,
  importXlsx,
  isArtifactTemplate,
  isTargetTemplateType,
  isTemplateType,
  listRuleDefinitions,
  loadBaseline,
  loadDomainMetrics,
  MAX_DOC_BYTES,
  mergeDiagnostics,
  normalizeWorkspacePath,
  parseDocument,
  parseHistory,
  parseReqif,
  parseRequirementGraph,
  planFixes,
  type ReportFormat,
  renderDashboardHtml,
  runIncremental,
  runStructural,
  type SaKitConfig,
  SEMANTIC_RULES,
  type SemanticFinding,
  type SemanticProvider,
  type SuggestionRangeFix,
  saveBaseline,
  suggestFrontmatterRelations,
  summarizeHistoryBy,
  summarizeHistoryTrend,
  TARGET_TEMPLATES,
  TEMPLATES,
  type TestFramework,
  traceRequirements,
  translateRuleTitle,
  validateDraftProposal,
  validateGatePolicy,
  workspaceFor,
} from '../core/index.js';
import { type CliLocale, cliTranslate } from './i18n.js';

/** Локаль CLI определяется до парсинга (нужна для справки/ошибок/doctor) — F-19.2. */
const cliLocale: CliLocale = (() => {
  try {
    const argv = process.argv.slice(2);
    const idx = argv.indexOf('--config');
    let cfgPath: string | undefined;
    if (idx >= 0) cfgPath = argv[idx + 1];
    else {
      const eq = argv.find((a) => a.startsWith('--config='));
      if (eq) cfgPath = eq.slice('--config='.length);
    }
    return workspaceFor(process.cwd(), cfgPath).getConfig().locale === 'en' ? 'en' : 'ru';
  } catch {
    return 'ru';
  }
})();

function cliLog(...args: unknown[]): void {
  const text = args.map((a) => String(a)).join(' ');
  process.stdout.write(`${cliTranslate(text, cliLocale)}\n`);
}

function cliErr(...args: unknown[]): void {
  const text = args.map((a) => String(a)).join(' ');
  process.stderr.write(`${cliTranslate(text, cliLocale)}\n`);
}

function fail(message: string): void {
  cliErr(`sa-kit: ${message}`);
  process.exitCode = 2;
}

function readYamlTree(dir: string, base = dir): ImportFile[] {
  const out: ImportFile[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      out.push(...readYamlTree(abs, base));
    } else if (/\.ya?ml$/i.test(entry.name)) {
      if (entry.name === 'doorstop.yml' || entry.name === '.doorstop.yml') continue;
      out.push({
        path: abs.slice(base.length + 1).replaceAll('\\', '/'),
        content: readFileSync(abs, 'utf8'),
      });
    }
  }
  return out;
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
            cliErr(`sa-kit: предупреждение: по пути "${arg}" ничего не найдено`),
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
  const inputs = readInputs(files, cwd);
  // P1-52: все файлы пропущены по капу размера — пустой корпус это ошибка, а не успех.
  if (files.length > 0 && inputs.length === 0) {
    throw new Error(
      `Все файлы (${files.length}) превышают лимит ${MAX_DOC_BYTES} байт и пропущены — нечего проверять`,
    );
  }
  return docsOfInputs(inputs, config);
}

function readInputs(paths: string[], cwd: string): { path: string; source: string }[] {
  const out: { path: string; source: string }[] = [];
  // P1-50: единый POSIX-ключ пути (как WorkspaceContext в MCP/LSP) — иначе на Windows
  // путь с `\` расходится с MCP (`spec/a.md` ≠ `spec\a.md`) и ломает baseline-fingerprint.
  const seen = new Set<string>();
  for (const p of paths) {
    const relPath = normalizeWorkspacePath(relative(cwd, p) || p);
    if (seen.has(relPath)) continue;
    seen.add(relPath);
    // Единый для всех каналов кап размера (P2-18.5): большие файлы пропускаем с озвучиванием.
    try {
      const st = statSync(p);
      if (st.size > MAX_DOC_BYTES) {
        cliErr(
          `sa-kit: предупреждение: файл превышает лимит ${MAX_DOC_BYTES} байт и пропущен: ${relative(cwd, p) || p}`,
        );
        continue;
      }
    } catch {
      // stat не удался — readFileSync ниже даст понятную ошибку
    }
    out.push({
      path: relPath,
      source: readFileSync(p, 'utf8'),
    });
  }
  return out;
}

function parseFailUnder(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100)
    throw new Error('--fail-under должен быть целым числом 0..100');
  return n;
}

function parsePositiveInt(flag: string): (v: string) => number {
  return (v: string): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${flag} должен быть целым числом >= 1`);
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
program.configureOutput({
  writeOut: (str) => process.stdout.write(cliTranslate(str, cliLocale)),
  writeErr: (str) => process.stderr.write(cliTranslate(str, cliLocale)),
});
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
  .action(async (paths: string[], opts) => {
    try {
      const cwd = process.cwd();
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
      // P1-52: корпус только из файлов >512 КБ не должен давать score 100/exit 0.
      if (inputs.length === 0) {
        fail(
          `Все файлы (${files.length}) превышают лимит ${MAX_DOC_BYTES} байт и пропущены — нечего проверять`,
        );
        return;
      }
      if (opts.fix) {
        const fixes = planFixes(inputs, config);
        for (const f of fixes) {
          if (f.skippedReason) cliErr(`sa-kit: --fix пропущен ${f.path}: ${f.skippedReason}`);
        }
        let changed = 0;
        inputs = fixes.map((f) => {
          if (f.changed) {
            atomicWriteTextFileSync(resolve(cwd, f.path), f.source);
            changed++;
          }
          return { path: f.path, source: f.source };
        });
        cliErr(`sa-kit: --fix изменил файлов: ${changed}`);
      }
      let traceRequirementIds: string[] | undefined;
      let traceCoveredAcIds: string[] | undefined;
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
              cliErr(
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
          cliErr(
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
        cliErr(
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
          cliErr(`sa-kit: incremental changed=${inputs.length} affected=0 unchanged=0`);
        }
      }
      if (report.notice) cliErr(`sa-kit: предупреждение: ${report.notice}`);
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
          cliErr('sa-kit: --dry-run без --fix-semantic игнорируется');
        }
        const concurrency =
          (opts.semanticConcurrency as number | undefined) ?? config.semantic.concurrency;
        const budgetMs = (opts.semanticBudget as number | undefined) ?? config.semantic.budgetMs;
        const maxCalls = (opts.semanticMaxCalls as number | undefined) ?? config.semantic.maxCalls;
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
          cliErr(
            `sa-kit: --semantic: входной файл не найден для отчёта ${realPath} (${fileReports.length} документ(ов) пропущено)`,
          );
          return false;
        });
        // P2-14.1: ограниченный параллелизм; результаты раскладываются в исходном
        // порядке групп, чтобы порядок слияния диагностик не зависел от гонки.
        const groupOutcomes = await mapWithConcurrency(
          groupEntries,
          concurrency,
          async ([realPath, fileReports]) => {
            const input = byPath.get(realPath) as { path: string; source: string };
            try {
              const result = await assessDocument(
                effectiveProvider,
                { id: fileReports[0]?.id ?? null, path: realPath, source: input.source },
                { cache },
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
                    cliErr(`[dry-run] ${realPath}: "${f.evidenceQuote}" -> "${f.replacement}"`);
                  }
                }
              } else {
                atomicWriteTextFileSync(resolve(cwd, realPath), newSource);
                changedPaths.add(realPath);
                cliErr(`sa-kit: --fix-semantic обновил ${realPath}`);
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
          const parts = expandCollection(parseDocument(input.path, input.source), config);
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
              ? expandCollection(parseDocument(realPath, currentSource), config)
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
              cliErr(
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
            cliErr(`--- ${fileReport.path}:${diag.range.start.line} ${diag.ruleId}`);
            cliErr(`- ${fragment}`);
            cliErr(`+ ${replacement}`);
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
                cliErr(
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
              cliErr(`sa-kit: --fix-ai применил правки в ${p}`);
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
        cliErr(`sa-kit: предупреждение: ${pendingNotice}`);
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
            cliErr(`sa-kit: baseline записан (${bl.entries.length} записей): ${bp}`);
          } else if (existsSync(bp)) {
            const applied = applyBaseline(report, loadBaseline(bp), config);
            report = applied.report;
            cliErr(`sa-kit: baseline подавил нарушений: ${applied.suppressed}`);
          } else {
            cliErr(`sa-kit: baseline не найден: ${bp} (создайте через --baseline-update)`);
          }
        } catch (err) {
          cliErr(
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
          cliErr(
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
          writeFileSync(historyPath, `${JSON.stringify(entry)}\n`, { flag: 'a', encoding: 'utf8' });
          if (previousScore !== undefined) {
            const delta = report.summary.score - previousScore;
            cliErr(
              `sa-kit: trend score ${previousScore} → ${report.summary.score} (${delta >= 0 ? '+' : ''}${delta})`,
            );
          }
        } catch (err) {
          cliErr(
            `sa-kit: предупреждение: не удалось записать историю ${opts.history}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      cliLog(formatReport(report, parseFormat(opts.format as string), config));
      process.exitCode = report.exitCode;
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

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
  .option('--gaps', 'пробелы покрытия: без тестов, AC без TC, orphan-тесты, циклы связей (F-30.3)')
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
      const cwd = process.cwd();
      let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
      for (const preset of (opts.preset as string[]) ?? [])
        config = applySaKitPreset(config, preset);
      const reqFiles = collectFiles([], config, cwd);
      const parsedDocs = readInputs(reqFiles, cwd).map((f) => parseDocument(f.path, f.source));
      // P1-52: аналогично lint — пустой корпус из-за капа это ошибка, а не покрытие 0/0.
      if (reqFiles.length > 0 && parsedDocs.length === 0) {
        fail(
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
        typeof opts.baseline === 'string' && opts.baseline ? (opts.baseline as string) : undefined;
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
            fail(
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
            fail(err instanceof Error ? err.message : String(err));
            return;
          }
        }
        if (baselineUpdatePath !== undefined) {
          const outPath = resolve(cwd, baselineUpdatePath);
          mkdirSync(dirname(outPath), { recursive: true });
          atomicWriteTextFileSync(outPath, `${formatGraph(graph, 'json')}\n`);
          cliErr(`sa-kit: baseline-граф записан (${baselineUpdatePath})`);
        }
        if (sinceRef !== undefined) {
          // F-30.3: `--since <ref>` — git diff изменённых файлов с рефа → ID требований → impact.
          const diff = spawnSync('git', ['diff', '--name-only', sinceRef, '--', '.'], {
            cwd,
            encoding: 'utf8',
          });
          if (diff.status !== 0) {
            fail(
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
            fail(`Неизвестный узел графа для --impact: ${impactId}`);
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
          fail(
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
          fail(
            `Неизвестное расширение файла обратной связи "${feedbackFile}": ожидается .xlsx или .reqif`,
          );
          return;
        }
        if (opts.format === 'json') {
          cliLog(JSON.stringify(feedback, null, 2));
        } else {
          const verdictLabel = (row: (typeof feedback.rows)[number]): string =>
            row.verdict === 'confirmed'
              ? 'подтверждено'
              : row.verdict === 'status-changed'
                ? `статус изменился (в отчёте: ${row.expectedStatus ?? '?'})`
                : row.verdict === 'missing'
                  ? 'нет такой связи в отчёте'
                  : 'неизвестное требование';
          cliLog(
            `Обратная связь покрытия: подтверждено требований ${feedback.summary.confirmedRequirements}/${feedback.summary.totalRequirements} (${feedback.summary.percent}%)`,
          );
          for (const row of feedback.rows) {
            cliLog(
              `  ${row.id}${row.ac ? `.${row.ac}` : ''} тест=${row.test || '—'} статус=${row.status || '—'} — ${verdictLabel(row)}`,
            );
          }
          cliLog(
            `Итого: подтверждено=${feedback.summary.confirmed} статус-изменился=${feedback.summary.statusChanged} нет-связи=${feedback.summary.missing} неизвестных-требований=${feedback.summary.unknownRequirement} неподтверждено=${feedback.summary.notConfirmed}`,
          );
        }
        process.exitCode =
          feedback.rows.every((r) => r.verdict === 'confirmed') &&
          feedback.summary.notConfirmed === 0
            ? 0
            : 1;
      } else if (opts.format === 'csv') {
        cliLog(formatTraceCsv(report).trimEnd());
      } else if (opts.format === 'html') {
        // F-30.3: HTML-экспорт трассировки; AC×TC считается по документам требований.
        const htmlDocs = docsOfInputs(readInputs(reqFiles, cwd), config);
        cliLog(formatTraceHtml(report, buildAcMatrix(report, htmlDocs)).trimEnd());
      } else if (opts.format === 'xlsx') {
        // F-35.2: XLSX-экспорт трассировки (бинарный; --output или trace.xlsx по умолчанию).
        const xlsxDocs = docsOfInputs(readInputs(reqFiles, cwd), config);
        const outName = (opts.output as string | undefined) ?? 'trace.xlsx';
        const outPath = resolve(cwd, outName);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, formatTraceXlsx(report, buildAcMatrix(report, xlsxDocs)));
        cliLog(`Трассировка записана: ${outName}`);
      } else if (opts.format === 'reqif') {
        // F-35.2: ReqIF-экспорт трассировки (требования + тесты + SPEC-RELATION).
        const reqifDocs = docsOfInputs(readInputs(reqFiles, cwd), config);
        const reqifText = formatReqif(reqifDocs, report);
        if (typeof opts.output === 'string' && opts.output) {
          const outPath = resolve(cwd, opts.output);
          mkdirSync(dirname(outPath), { recursive: true });
          writeFileSync(outPath, reqifText, 'utf8');
          cliLog(`Трассировка записана: ${opts.output}`);
        } else {
          cliLog(reqifText.trimEnd());
        }
      } else if (opts.format === 'json') {
        cliLog(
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
        cliLog(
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
          cliLog(`${r.id}: ${refs || '— НЕ ПОКРЫТО —'}${mentions}`);
        }
        for (const o of report.orphans) {
          const refs = o.refs.map(refLabel).join(', ');
          const mentions =
            o.mentions.length > 0 ? ` (упоминания: ${o.mentions.map(refLabel).join(', ')})` : '';
          cliLog(`ORPHAN ${o.id}: ${refs || '— только упоминания —'}${mentions}`);
        }
        if (report.tests.length > 0) {
          cliLog('Тесты:');
          for (const t of report.tests) {
            cliLog(`  ${t.name}: ${t.requirements.join(', ')}`);
          }
        }
        if (gaps) {
          cliLog('Пробелы покрытия:');
          cliLog(`  Без покрытия: ${gaps.uncovered.join(', ') || '—'}`);
          cliLog(`  AC без TC: ${gaps.acWithoutTc.join(', ') || '—'}`);
          cliLog(`  Orphan-тесты: ${gaps.orphanTests.join(', ') || '—'}`);
          cliLog(
            `  Циклы связей: ${gaps.cycles.length > 0 ? gaps.cycles.map((c) => c.join(' → ')).join('; ') : '—'}`,
          );
        }
        if (graphDiff) {
          const edgeLabel = (e: (typeof graphDiff.addedEdges)[number]): string =>
            `${e.from} -> ${e.to} (${e.relation})`;
          cliLog('Diff baseline графа:');
          cliLog(`  Добавлено узлов: ${graphDiff.addedNodes.map((n) => n.id).join(', ') || '—'}`);
          cliLog(`  Удалено узлов: ${graphDiff.removedNodes.map((n) => n.id).join(', ') || '—'}`);
          cliLog(`  Добавлено рёбер: ${graphDiff.addedEdges.map(edgeLabel).join('; ') || '—'}`);
          cliLog(`  Удалено рёбер: ${graphDiff.removedEdges.map(edgeLabel).join('; ') || '—'}`);
          cliLog(
            `  Изменено рёбер: ${graphDiff.changedEdges.map((c) => `${c.from} -> ${c.to} (${c.relation})`).join('; ') || '—'}`,
          );
          cliLog(
            `  Новые циклы: ${graphDiff.newCycles.length > 0 ? graphDiff.newCycles.map((c) => c.join(' → ')).join('; ') : '—'}`,
          );
          cliLog(
            `  Устранённые циклы: ${graphDiff.resolvedCycles.length > 0 ? graphDiff.resolvedCycles.map((c) => c.join(' → ')).join('; ') : '—'}`,
          );
        }
        if (impact) {
          cliLog(`Impact ${impactId}:`);
          for (const hit of impact) cliLog(`  ${hit.id} (расстояние ${hit.distance})`);
          if (impact.length === 0) cliLog('  —');
        }
        if (since) {
          cliLog(
            `Изменено с ${since.ref}: файлов ${since.changedFiles.length}, требований ${since.changedIds.join(', ') || '—'}`,
          );
          cliLog('Impact изменённых требований:');
          for (const hit of since.impact) {
            cliLog(`  ${hit.id} (расстояние ${hit.distance})`);
          }
          if (since.impact.length === 0) cliLog('  —');
        }
        if (matrix) {
          cliLog('Матрица требование×тест:');
          matrix.tests.forEach((name, idx) => {
            cliLog(`  T${idx + 1}: ${name}`);
          });
          for (const row of matrix.rows) {
            const cells = matrix.tests
              .map((name) => (row.coveredBy.includes(name) ? '●' : '·'))
              .join(' ');
            cliLog(`  ${row.id}: ${cells}`);
          }
          if (matrix.ac.length > 0) {
            cliLog('Матрица AC×TC:');
            for (const row of matrix.ac) {
              cliLog(
                `  ${row.id}.${row.ac}: ${row.covered ? row.coveredBy.join(', ') : '— НЕ ПОКРЫТ —'}`,
              );
            }
          }
        }
        // P2-58: файлы за лимитом размера не участвовали в покрытии — озвучиваем.
        if (report.skippedLarge && report.skippedLarge.length > 0) {
          cliLog(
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
      fail(err instanceof Error ? err.message : String(err));
    }
  });

// F-30.4: миграция inline-связей в frontmatter `relations` (dry-run по умолчанию — ничего не пишет).
traceCommand
  .command('migrate')
  .description('Перенести inline-связи во frontmatter relations (F-30.4; по умолчанию dry-run)')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--dry-run', 'только показать предложения, файлы не менять (по умолчанию)')
  .option('--apply', 'записать предложенные связи во frontmatter relations (атомарно)')
  .option('--json', 'вывести предложения в JSON')
  .action((opts) => {
    try {
      const cwd = process.cwd();
      const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
      const docs = docsOfInputs(readInputs(collectFiles([], config, cwd), cwd), config);
      const graph = buildRequirementGraph(docs);
      const proposals = suggestFrontmatterRelations(docs, graph);
      const apply = opts.apply === true;
      if (apply && proposals.length > 0) {
        const byPath = new Map<string, typeof proposals>();
        for (const p of proposals) {
          const list = byPath.get(p.path) ?? [];
          list.push(p);
          byPath.set(p.path, list);
        }
        let updated = 0;
        const skipped: string[] = [];
        for (const [path, list] of byPath) {
          const abs = resolve(cwd, path);
          if (!existsSync(abs)) continue;
          const source = readFileSync(abs, 'utf8');
          const next = applyFrontmatterRelations(source, list);
          if (next === null || next === source) {
            skipped.push(path);
            continue;
          }
          atomicWriteTextFileSync(abs, next);
          updated++;
        }
        for (const path of skipped) {
          cliErr(`sa-kit: migrate пропущен ${path}: нет frontmatter или нечего добавлять`);
        }
        if (opts.json === true) {
          cliLog(
            JSON.stringify(
              { dryRun: false, graphSchemaVersion: graph.schemaVersion, updated, proposals },
              null,
              2,
            ),
          );
          return;
        }
        cliLog(`Обновлено файлов: ${updated}, предложений: ${proposals.length}`);
        return;
      }
      if (opts.json === true) {
        cliLog(
          JSON.stringify(
            { dryRun: !apply, graphSchemaVersion: graph.schemaVersion, proposals },
            null,
            2,
          ),
        );
        return;
      }
      if (proposals.length === 0) {
        cliLog('Связи уже во frontmatter relations — миграция не требуется.');
        return;
      }
      cliLog(`Предложения frontmatter relations (dry-run, файлы не изменены): ${proposals.length}`);
      for (const p of proposals) {
        cliLog(`  ${p.path}: ${p.from} -> ${p.to} (${p.relation}, ${p.source})`);
      }
      cliLog('Для записи добавьте --apply.');
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('dashboard')
  .description('HTML/JSON-дашборд качества из истории lint --history (F-37.2)')
  .argument('[history]', 'JSONL-история прогонов', '.sa-kit-history.jsonl')
  .option('--out <path>', 'куда писать HTML (по умолчанию dashboard.html)')
  .option('--report <path>', 'JSON-отчёт lint --format json для блока худших файлов')
  .option('--baseline <path>', 'baseline для отчёта baseline↔current (с --report)')
  .option('--config <path>', 'путь к sa-kit.config.json (для сводки реестров)')
  .option('--format <format>', 'html|json', 'html')
  .action((history: string, opts) => {
    try {
      const cwd = process.cwd();
      const format = opts.format as string;
      if (format !== 'html' && format !== 'json') {
        fail(`Неизвестный формат "${format}": ожидается html|json`);
        return;
      }
      const historyPath = resolve(cwd, history);
      if (!existsSync(historyPath)) {
        fail(`Не найдена история: ${historyPath} (создайте через lint --history <path>)`);
        return;
      }
      const { entries, skipped } = parseHistory(readFileSync(historyPath, 'utf8'));
      if (skipped > 0) {
        cliErr(`sa-kit: предупреждение: пропущено битых строк истории: ${skipped}`);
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
          fail('dashboard --baseline требует --report <json-отчёт>');
          return;
        }
        baselineDiff = diffBaseline(currentReport, loadBaseline(resolve(cwd, opts.baseline)));
      }
      // F-32.3/F-37.2: владельцы и сроки реестров из документов воркспейса (config.include).
      let registryRows: ReturnType<typeof buildRegistryOwners> = [];
      try {
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        registryRows = buildRegistryOwners(collectDocs([], config, cwd));
      } catch (err) {
        cliErr(
          `sa-kit: предупреждение: сводка реестров недоступна: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const blockers = currentReport ? collectReportBlockers(currentReport) : undefined;
      const byVersion = summarizeHistoryBy(entries, 'version');
      const byTeam = summarizeHistoryBy(entries, 'team');
      if (format === 'json') {
        const first = entries[0];
        const last = entries[entries.length - 1];
        cliLog(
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
        }),
      );
      cliLog(`Дашборд записан: ${outPath} (прогонов: ${entries.length})`);
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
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
        fail(`Неизвестный формат "${format}": ожидается text|json`);
        return;
      }
      if (typeof opts.report !== 'string' || !opts.report) {
        fail('gate: укажите --report <path> (JSON-отчёт lint --format json)');
        return;
      }
      const reportPath = resolve(cwd, opts.report);
      if (!existsSync(reportPath)) {
        fail(`Не найдены данные гейта: ${reportPath}`);
        return;
      }
      let report: ReturnType<typeof runStructural>;
      try {
        report = JSON.parse(readFileSync(reportPath, 'utf8')) as ReturnType<typeof runStructural>;
      } catch (err) {
        fail(
          `gate: не читается JSON-отчёт ${opts.report}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      if (!report || typeof report !== 'object' || !report.summary) {
        fail(`gate: отчёт ${opts.report} не содержит summary`);
        return;
      }
      const policyLabel = (opts.policy as string | undefined) ?? '.sa-kit-gate.json';
      const policyPath = resolve(cwd, policyLabel);
      if (!existsSync(policyPath)) {
        fail(`Не найдена политика гейта: ${policyPath} (создайте ${policyLabel})`);
        return;
      }
      let policy: ReturnType<typeof validateGatePolicy>;
      try {
        policy = validateGatePolicy(JSON.parse(readFileSync(policyPath, 'utf8')));
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err));
        return;
      }
      let baselineDiff: ReturnType<typeof diffBaseline> | undefined;
      if (policy.maxNewDiagnostics !== undefined) {
        if (typeof opts.baseline !== 'string' || !opts.baseline) {
          fail('gate: политика maxNewDiagnostics требует --baseline <path>');
          return;
        }
        baselineDiff = diffBaseline(report, loadBaseline(resolve(cwd, opts.baseline)));
      }
      let overdueRegistries: number | undefined;
      if (policy.maxOverdueRegistries !== undefined) {
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        overdueRegistries = buildRegistryOwners(collectDocs([], config, cwd)).filter(
          (r) => r.overdue,
        ).length;
      }
      let history: ReturnType<typeof parseHistory>['entries'] | undefined;
      if (policy.maxScoreDrop !== undefined || policy.maxScoreDropFromBest !== undefined) {
        if (typeof opts.history !== 'string' || !opts.history) {
          fail('gate: политика maxScoreDrop/maxScoreDropFromBest требует --history <path>');
          return;
        }
        const historyPath = resolve(cwd, opts.history);
        if (!existsSync(historyPath)) {
          fail(`Не найдена история гейта: ${historyPath}`);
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
        cliLog(JSON.stringify(evaluation, null, 2));
      } else {
        for (const c of evaluation.checks) cliLog(`${c.passed ? 'PASS' : 'FAIL'}  ${c.message}`);
        cliLog(
          evaluation.passed
            ? 'Гейт пройден'
            : `Гейт НЕ пройден: нарушений ${evaluation.violations.length}`,
        );
      }
      if (!evaluation.passed) process.exitCode = 1;
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('draft-apply')
  .description(
    'Применить подтверждённые черновики в документ (diff, запись только с --yes; F-36.2)',
  )
  .argument('<path>', 'документ .md внутри проекта')
  .requiredOption(
    '--proposal <file>',
    'JSON-файл черновиков: {"items":[{text, evidenceQuote}]} или массив',
  )
  .option('--doc-hash <hash>', 'sha256 исходного текста документа (защита TOCTOU)')
  .option('--yes', 'записать изменения атомарно (без флага — только показать diff)')
  .option('--json', 'вывести результат в JSON')
  .action((docPath: string, opts) => {
    try {
      const cwd = process.cwd();
      const abs = resolve(cwd, docPath);
      if (!existsSync(abs)) {
        fail(`Файл не найден: ${abs}`);
        return;
      }
      const source = readFileSync(abs, 'utf8');
      if (typeof opts.docHash === 'string' && opts.docHash) {
        const actual = createHash('sha256').update(source).digest('hex');
        if (actual !== opts.docHash) {
          fail('docHash не совпадает: документ изменился после подготовки черновика');
          return;
        }
      }
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(resolve(cwd, opts.proposal as string), 'utf8')) as unknown;
      } catch (err) {
        fail(
          `Не читается proposal ${opts.proposal}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      const proposal = Array.isArray(raw) ? { items: raw } : raw;
      const validated = validateDraftProposal(proposal, source);
      if (validated.proposals.length === 0) {
        fail(
          `Нет валидных пунктов для применения${validated.dropped.length > 0 ? ` (отброшено: ${validated.dropped.join('; ')})` : ''}`,
        );
        return;
      }
      const applied = appendDraftProposals(source, validated.proposals);
      const changed = applied.source !== source;
      if (opts.json === true) {
        cliLog(
          JSON.stringify(
            {
              applied: opts.yes === true,
              changed,
              added: applied.added,
              dropped: validated.dropped,
            },
            null,
            2,
          ),
        );
        return;
      }
      for (const p of validated.proposals) cliLog(`+ ${p.text.split('\n')[0]}`);
      if (validated.dropped.length > 0) {
        cliErr(`sa-kit: отброшено пунктов: ${validated.dropped.length}`);
      }
      if (opts.yes !== true) {
        cliLog(
          `Diff выше не применён (dry-run): добавьте --yes для атомарной записи (${applied.added} пунктов).`,
        );
        return;
      }
      atomicWriteTextFileSync(abs, applied.source);
      cliLog(`Применено пунктов: ${applied.added} → ${abs}`);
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
  .option('--ac', 'включить AC-узлы ID.ACn (рёбра derives) в граф (F-30.1)')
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
      cliLog(
        formatGraph(
          buildRequirementGraph(docs, { includeAc: opts.ac === true }),
          format as GraphFormat,
        ),
      );
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('nfr-report')
  .description('Отчёт пробелов NFR по атрибутам качества и структурированной схеме (text|json)')
  .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--format <format>', 'text|json', 'text')
  .action((paths: string[], opts) => {
    try {
      const format = opts.format as string;
      if (format !== 'text' && format !== 'json') {
        fail(`Неизвестный формат "${format}": ожидается text|json`);
        return;
      }
      const cwd = process.cwd();
      const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
      const docs = collectDocs(paths, config, cwd, { warnUnmatched: true });
      const report = buildNfrGapReport(docs);
      cliLog(format === 'json' ? JSON.stringify(report, null, 2) : formatNfrReport(report));
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('interview')
  .description('Вопросы интервьюера аналитика по диагностикам, покрытию AC и реестрам (text|json)')
  .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--format <format>', 'text|json', 'text')
  .option('--fail-on-questions', 'exit 1, если есть вопросы (гейт готовности к интервью)')
  .action(async (paths: string[], opts) => {
    try {
      const format = opts.format as string;
      if (format !== 'text' && format !== 'json') {
        fail(`Неизвестный формат "${format}": ожидается text|json`);
        return;
      }
      const cwd = process.cwd();
      const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
      const files = collectFiles(paths, config, cwd, { warnUnmatched: true });
      if (files.length === 0) {
        fail(
          'Не найдено файлов требований: укажите пути или настройте "include" в sa-kit.config.json',
        );
        return;
      }
      const inputs = readInputs(files, cwd);
      if (inputs.length === 0) {
        fail(
          `Все файлы (${files.length}) превышают лимит ${MAX_DOC_BYTES} байт и пропущены — нечего интервьюировать`,
        );
        return;
      }
      const docs = docsOfInputs(inputs, config);
      const report = runStructural(inputs, config);
      // Trace-контур: непокрытые AC по покрытым тестами ссылкам с .ACn-тегами.
      const coveredAcByReq = new Map<string, Set<string>>();
      const acDocs = docs.filter((d) => d.frontmatter?.id && acSectionRanges(d).length > 0);
      if (acDocs.length > 0) {
        const reqIds = [...new Set(acDocs.map((d) => baseId(String(d.frontmatter?.id))))];
        const traceReport = await traceRequirements({
          rootDir: cwd,
          requirementIds: reqIds,
          exclude: config.exclude,
        });
        for (const r of traceReport.requirements) {
          coveredAcByReq.set(
            baseId(r.id).toUpperCase(),
            new Set(
              r.refs.filter((x) => x.ac && x.status !== 'skipped').map((x) => x.ac as string),
            ),
          );
        }
      }
      const documents = docs.map((doc) => {
        const fileReport = report.files.find((f) => f.path === doc.path);
        const reqId = doc.frontmatter?.id
          ? baseId(String(doc.frontmatter.id)).toUpperCase()
          : undefined;
        const hasAc = acSectionRanges(doc).length > 0;
        const questions = buildDocumentInterviewQuestions(doc, fileReport?.diagnostics ?? [], {
          ...(hasAc && reqId ? { coveredAc: coveredAcByReq.get(reqId) ?? new Set<string>() } : {}),
        });
        return {
          ...(doc.frontmatter?.id ? { id: String(doc.frontmatter.id) } : {}),
          path: doc.path,
          questions,
        };
      });
      const total = documents.reduce((n, d) => n + d.questions.length, 0);
      if (format === 'json') {
        cliLog(JSON.stringify({ total, documents }, null, 2));
      } else {
        const lines: string[] = [];
        for (const d of documents) {
          lines.push(`${d.id ?? '—'} (${d.path}):`);
          if (d.questions.length === 0) {
            lines.push('  вопросов нет: структурных пробелов не обнаружено');
          } else {
            for (const [i, q] of d.questions.entries()) lines.push(`  ${i + 1}. ${q.text}`);
          }
        }
        lines.push('', `Всего вопросов: ${total}`);
        cliLog(lines.join('\n'));
      }
      if (opts.failOnQuestions === true && total > 0) process.exitCode = 1;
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
        cliLog(`Создан ${target}`);
        written++;
      }
      for (const target of skipped) {
        cliLog(`Пропущен (уже существует; перезапись — с --force): ${target}`);
      }
      cliLog(
        `generate-tests: сгенерировано файлов: ${written}${skipped.length > 0 ? `, пропущено: ${skipped.length}` : ''}`,
      );
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('import')
  .description(
    'Импортировать требования: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf (формат определяется по --format или расширению)',
  )
  .argument('<file>', 'path к файлу/каталогу источника')
  .option(
    '--format <format>',
    'openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf (по умолчанию — автоопределение)',
  )
  .option('--output <dir>', 'каталог вывода', 'spec')
  .option('--force', 'перезаписывать существующие импортированные документы')
  .action((file: string, opts) => {
    try {
      const abs = resolve(process.cwd(), file);
      let format = (opts.format as string | undefined)?.toLowerCase();
      if (
        format !== undefined &&
        ![
          'openapi',
          'doorstop',
          'strictdoc',
          'sphinx-needs',
          'reqif',
          'docx',
          'xlsx',
          'pdf',
        ].includes(format)
      ) {
        fail(
          `Неизвестный формат "${format}": ожидается openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf`,
        );
        return;
      }
      if (format === undefined) {
        const isDir = existsSync(abs) && statSync(abs).isDirectory();
        format = detectImportFormat(file, isDir);
      }
      let docs: ReturnType<typeof importOpenApi>;
      if (format === 'doorstop') {
        const dir = existsSync(abs) && statSync(abs).isDirectory() ? abs : dirname(abs);
        docs = importDoorstop(readYamlTree(dir));
      } else if (format === 'strictdoc') {
        let source: string;
        try {
          source = readFileSync(abs, 'utf8');
        } catch (err) {
          fail(
            `Не читается StrictDoc ${file}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        docs = importStrictDoc(source);
      } else if (format === 'sphinx-needs') {
        let parsed: unknown;
        try {
          parsed = JSON.parse(readFileSync(abs, 'utf8')) as unknown;
        } catch (err) {
          fail(
            `Не читается needs.json ${file}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        docs = importSphinxNeeds(parsed);
      } else if (format === 'reqif') {
        let source: string;
        try {
          source = readFileSync(abs, 'utf8');
        } catch (err) {
          fail(`Не читается ReqIF ${file}: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
        docs = importReqif(parseReqif(source));
      } else if (format === 'docx' || format === 'xlsx' || format === 'pdf') {
        let buf: Buffer;
        try {
          buf = readFileSync(abs);
        } catch (err) {
          fail(
            `Не читается ${format.toUpperCase()} ${file}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        docs =
          format === 'docx'
            ? importDocx(buf, basename(abs))
            : format === 'xlsx'
              ? importXlsx(buf, basename(abs))
              : importPdf(buf, basename(abs));
      } else {
        let spec: unknown;
        try {
          spec = parseYaml(readFileSync(abs, 'utf8')) as unknown;
        } catch (err) {
          fail(`Не читается OpenAPI ${file}: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
        docs = importOpenApi(spec);
      }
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
        cliLog(`Создан ${target}`);
        written++;
      }
      for (const target of skipped) {
        cliLog(`Пропущен (уже существует; перезапись — с --force): ${target}`);
      }
      cliLog(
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
        cliErr(`export: записан ${opts.output}`);
      } else {
        cliLog(text);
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
  .option('--target <target>', 'speckit|openspec|gost|ears: шаблон под фреймворк/стиль')
  .option(
    '--artifact <name>',
    'артефакт этапа: adr|test-plan|acceptance-checklist|elicitation-brief|brd|frd|nfr (F-32.1)',
  )
  .option(
    '--domain-template <name>',
    'доменный шаблон документа по профилю domain/domainProfiles (F-31.1)',
  )
  .action((opts) => {
    try {
      const artifact = opts.artifact as string | undefined;
      const domainTemplate =
        typeof opts.domainTemplate === 'string' && opts.domainTemplate
          ? (opts.domainTemplate as string)
          : undefined;
      if (artifact !== undefined || domainTemplate !== undefined) {
        if (artifact !== undefined && domainTemplate !== undefined) {
          fail('--domain-template несовместим с --artifact');
          return;
        }
        if (artifact !== undefined && !isArtifactTemplate(artifact)) {
          fail(`Неизвестный артефакт "${artifact}": ожидается ${ARTIFACT_TEMPLATES.join('|')}`);
          return;
        }
        const dir = resolve(
          process.cwd(),
          (opts.dir as string | undefined) ?? (domainTemplate ? 'spec' : 'spec/artifacts'),
        );
        mkdirSync(dir, { recursive: true });
        const target = join(
          dir,
          (opts.name as string | undefined) ??
            (domainTemplate
              ? `${domainTemplate}.md`
              : ARTIFACT_TEMPLATE_FILES[artifact as ArtifactTemplate]),
        );
        if (existsSync(target) && !opts.force) {
          fail(`Файл уже существует: ${target} (используйте --force)`);
          return;
        }
        const config = workspaceFor(process.cwd(), opts.config as string | undefined).getConfig();
        const content = domainTemplate
          ? domainTemplateDoc(domainTemplate)
          : ARTIFACT_TEMPLATE_DOCS[artifact as ArtifactTemplate];
        // Свободный ID для артефакта (как init): не дублировать занятый US-001.
        const templateId = content.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
        let finalContent = content;
        if (templateId) {
          const corpus = readInputs(
            collectFiles(['**/*.md'], config, process.cwd()),
            process.cwd(),
          );
          const [gen] = planFixes(
            [{ path: target, source: content.replace(/^id:.*\n/m, '') }],
            config,
            { onlyRule: 'SA-STR-001', workspaceInputs: corpus },
          );
          const genId = gen?.source.match(/^id:\s*(\S+)/m)?.[1];
          if (genId) {
            const m = /^(.*?)(\d+)$/.exec(genId);
            const tm = /(\d+)$/.exec(templateId);
            const nextId =
              m?.[1] !== undefined && m?.[2] !== undefined && tm?.[1] !== undefined
                ? `${m[1]}${String(Number(m[2])).padStart(tm[1].length, '0')}`
                : genId;
            if (nextId !== templateId) finalContent = content.split(templateId).join(nextId);
          }
        }
        writeFileSync(target, finalContent, 'utf8');
        const contentId = finalContent.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
        cliLog(`Создан ${target}${contentId ? ` (id: ${contentId})` : ''}`);
        return;
      }
      const targetKind = opts.target as string | undefined;
      if (targetKind !== undefined && !isTargetTemplateType(targetKind)) {
        fail(`Неизвестный target "${targetKind}": ожидается speckit|openspec|gost|ears`);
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
            : targetKind === 'ears'
              ? 'spec/ears'
              : 'spec/gost'
        : 'spec';
      const dir = resolve(process.cwd(), (opts.dir as string | undefined) ?? defaultDir);
      mkdirSync(dir, { recursive: true });
      const fileName =
        (opts.name as string | undefined) ??
        (targetKind
          ? targetKind === 'gost' || targetKind === 'ears'
            ? 'requirement.md'
            : 'spec.md'
          : `${type}.md`);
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
      // P1-53: шаблон со своим id (ears/gost — FR-01, обычные шаблоны) получает следующий
      // свободный ID корпуса по типу шаблона, а не жёстко зашитый (иначе дубликат FR-01).
      const templateId = content.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
      if (templateId) {
        const stripped = content.replace(/^id:.*\n/m, '');
        const [generatedFromTemplate] = planFixes([{ path: target, source: stripped }], config, {
          onlyRule: 'SA-STR-001',
          workspaceInputs: corpus,
        });
        const genId = generatedFromTemplate?.source.match(/^id:\s*(\S+)/m)?.[1];
        if (genId) {
          // Ширину номера сохраняем как в шаблоне (FR-01 → FR-02, а не FR-002).
          const numMatch = /^(.*?)(\d+)$/.exec(genId);
          const tmplNum = /(\d+)$/.exec(templateId);
          const genPrefix = numMatch?.[1];
          const genNum = numMatch?.[2];
          const tmplWidth = tmplNum?.[1]?.length;
          const nextId =
            genPrefix !== undefined && genNum !== undefined && tmplWidth !== undefined
              ? `${genPrefix}${String(Number(genNum)).padStart(tmplWidth, '0')}`
              : genId;
          if (nextId !== templateId) {
            content = content.split(templateId).join(nextId);
          }
        }
      } else {
        const [generated] = planFixes([{ path: target, source: '' }], config, {
          onlyRule: 'SA-STR-001',
          workspaceInputs: corpus,
        });
        const nextId = generated?.source.match(/^id:\s*(\S+)/m)?.[1];
        if (nextId && !targetKind) {
          content = content.replaceAll(/\b(?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\b/g, nextId);
        }
      }
      writeFileSync(target, content, 'utf8');
      // Печатаем id, который реально в содержимом (P2-26.2).
      const contentId = content.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
      cliLog(`Создан ${target}${contentId ? ` (id: ${contentId})` : ''}`);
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
      for (const r of results) cliLog(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.name} — ${r.detail}`);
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
      cliLog(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.name} — ${r.detail}`);
      if (!r.ok) failed = true;
    }
    if (failed) process.exitCode = 1;
  });

program
  .command('rules')
  .description('Список правил')
  .option('--config <path>', 'путь к sa-kit.config.json (для locale)')
  .option('--format <format>', 'text|json', 'text')
  .option(
    '--provenance [path]',
    'показать происхождение валидации по корпусу (по умолчанию spec/corpus/labeled.jsonl; P2-36.3)',
  )
  .option(
    '--domain-metrics [path]',
    'показать метрики точности доменных профилей (по умолчанию spec/corpus/domain-labeled.jsonl; F-31.4)',
  )
  .action((opts) => {
    const locale = workspaceFor(process.cwd(), opts.config as string | undefined).getConfig()
      .locale;
    const all = [
      ...listRuleDefinitions().map((r) => ({
        ...r,
        title: translateRuleTitle(r.id, r.title, locale),
        layer: 'structural',
      })),
      ...SEMANTIC_RULES.map((r) => ({
        id: r.id,
        title: translateRuleTitle(r.id, r.title, locale),
        defaultSeverity: 'warn',
        layer: 'semantic',
      })),
    ];
    if (opts.domainMetrics !== undefined && opts.domainMetrics !== false) {
      const corpusPath = resolve(
        process.cwd(),
        typeof opts.domainMetrics === 'string' && opts.domainMetrics
          ? opts.domainMetrics
          : 'spec/corpus/domain-labeled.jsonl',
      );
      if (!existsSync(corpusPath)) {
        fail(`Доменный корпус метрик не найден: ${corpusPath}`);
        return;
      }
      const report = loadDomainMetrics(corpusPath);
      if (opts.format === 'json') cliLog(JSON.stringify(report, null, 2));
      else cliLog(formatDomainMetrics(report));
      return;
    }
    if (opts.provenance !== undefined && opts.provenance !== false) {
      const corpusPath = resolve(
        process.cwd(),
        typeof opts.provenance === 'string' && opts.provenance
          ? opts.provenance
          : 'spec/corpus/labeled.jsonl',
      );
      if (!existsSync(corpusPath)) {
        fail(`Корпус provenance не найден: ${corpusPath}`);
        return;
      }
      const provenance = buildRuleProvenance(readFileSync(corpusPath, 'utf8'));
      if (opts.format === 'json') {
        cliLog(
          JSON.stringify(
            {
              ...provenance,
              rules: all.map((r) => ({ ...r, provenance: provenance.byRule[r.id] ?? null })),
            },
            null,
            2,
          ),
        );
      } else {
        cliLog(
          formatRuleProvenance(
            provenance,
            all.map((r) => r.id),
          ),
        );
      }
      return;
    }
    if (opts.format === 'json') {
      cliLog(JSON.stringify(all, null, 2));
    } else {
      for (const r of all) cliLog(`${r.id} [${r.layer}] (${r.defaultSeverity}) ${r.title}`);
    }
  });

await program.parseAsync(process.argv);
