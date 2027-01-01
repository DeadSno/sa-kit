import { statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  type CodeAction,
  CodeActionKind,
  type CodeActionParams,
  type CodeLens,
  type CompletionItem,
  CompletionItemKind,
  createConnection,
  DiagnosticSeverity,
  type DocumentLink,
  type DocumentSymbol,
  type FoldingRange,
  type Hover,
  type InitializeParams,
  type Location,
  type Diagnostic as LspDiagnostic,
  MessageType,
  type SymbolInformation,
  SymbolKind,
  TextDocumentSyncKind,
  TextDocuments,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  acSectionRanges,
  applySaKitPreset,
  assessDocument,
  baseId,
  CORE_VERSION,
  computeDocumentLinks,
  createAgentProvider,
  createAnthropicProvider,
  createOpenAiCompatibleProvider,
  DEFAULT_CONFIG,
  type Diagnostic,
  diagnosticsFromFindings,
  findCodeReferences,
  findConfigFile,
  findDeclarationLocations as findDeclarationLocationsCore,
  headingIdRegex,
  hoverForPosition,
  type IncrementalState,
  idTokenRegex,
  isSplittableDocPath,
  MAX_DOC_BYTES,
  minimalTextEdit,
  parseDocument,
  planQuickFixForDiagnostic,
  planRename,
  type Report,
  runIncremental,
  runStructural,
  type SaKitConfig,
  type SemanticProvider,
  semanticContextForDoc,
  splitLargeDocument,
  tokenAtLine,
  traceRequirements,
  workspaceFor,
} from '../core/index.js';

export interface LspInput {
  uri: string;
  path: string;
  source: string;
}

/** F-40: команда семантического ревью для generic LSP-клиентов (parity с MCP/CLI/VS Code). */
export const SEMANTIC_REVIEW_COMMAND = 'sa-kit.semanticReview';
export const SEMANTIC_REVIEW_KIND = 'sa-kit.semanticReview';

/**
 * F-40.2: провайдер семантики из конфига воркспейса (как CLI `lint --semantic`);
 * недоступные режимы возвращаются причиной для graceful degradation клиенту.
 */
export function semanticProviderFromConfig(
  cfg: SaKitConfig,
): { provider: SemanticProvider } | { unavailableReason: string } {
  const mode = cfg.semantic.mode;
  if (mode === 'off') {
    return {
      unavailableReason:
        'Семантическое ревью отключено (semantic.mode="off"): включите direct/agent в конфигурации, чтобы запускать его из LSP-клиента',
    };
  }
  if (mode === 'host') {
    return {
      unavailableReason:
        'Generic LSP-клиент не предоставляет хост-модель: для host-режима используйте MCP sa_semantic_start/submit или VS Code saKit.reviewWithHostModel',
    };
  }
  if (mode === 'agent') {
    const command = cfg.semantic.command;
    if (!command) {
      return {
        unavailableReason:
          'Для semantic.mode="agent" укажите semantic.command (например, opencode)',
      };
    }
    return {
      provider: createAgentProvider({
        command,
        args: cfg.semantic.args,
        timeoutMs: cfg.semantic.timeoutMs,
      }),
    };
  }
  const model = cfg.semantic.model ?? process.env.SA_KIT_LLM_MODEL;
  if (!model) {
    return {
      unavailableReason:
        'Для semantic.mode="direct" укажите semantic.model или env SA_KIT_LLM_MODEL',
    };
  }
  const direct = {
    provider: cfg.semantic.provider,
    baseUrl: cfg.semantic.baseUrl ?? process.env.SA_KIT_LLM_BASE_URL,
    model,
    apiKey: process.env[cfg.semantic.apiKeyEnv],
    timeoutMs: cfg.semantic.timeoutMs,
    privacy: cfg.privacy,
  };
  return {
    provider:
      cfg.semantic.provider === 'anthropic'
        ? createAnthropicProvider(direct)
        : createOpenAiCompatibleProvider(direct),
  };
}

/** Группирует диагностики по исходным путям файлов (виртуальные секции коллекций делятся с файлом). */
/**
 * Относительный POSIX-путь документа от корня воркспейса (P1-36): единый формат
 * с ключами `WorkspaceContext.listInputs`, иначе на Windows открытый `spec\a.md`
 * дублирует отсканированный `spec/a.md` и даёт ложный SA-STR-003.
 */
export function uriToRelPath(rootPath: string, uri: string): string {
  try {
    const p = fileURLToPath(uri);
    const rel = relative(rootPath, p).replaceAll('\\', '/');
    return rel && !rel.startsWith('..') ? rel : p.replaceAll('\\', '/');
  } catch {
    return uri;
  }
}

export function computeDiagnosticsByPath(
  inputs: LspInput[],
  config: SaKitConfig,
  rootDir?: string,
): Map<string, Diagnostic[]> {
  // P1-49: rootDir воркспейса — SA-STR-011 разрешает ссылки от него, а не от cwd сервера.
  const report = runStructural(
    inputs.map((i) => ({ path: i.path, source: i.source })),
    config,
    rootDir ? { rootDir } : undefined,
  );
  const byPath = new Map<string, Diagnostic[]>();
  for (const file of report.files) {
    const base = file.path.split('#')[0] ?? file.path;
    const list = byPath.get(base) ?? [];
    list.push(...file.diagnostics);
    byPath.set(base, list);
  }
  return byPath;
}

/**
 * P2-68: состояние инкрементальной валидации LSP — хэши входов, предыдущий отчёт
 * и отпечаток конфига (смена конфига сбрасывает состояние).
 */
export interface LspDiagnosticsState {
  inc: IncrementalState;
  prev?: Report;
  configSig: string;
}

export function createLspDiagnosticsState(): LspDiagnosticsState {
  return { inc: { hashes: new Map() }, configSig: '' };
}

/**
 * P2-68.1: диагностики через runIncremental — пересчитываются только изменённые
 * и затронутые документы (полный индекс воркспейса сохраняется ядром).
 */
export function computeDiagnosticsByPathIncremental(
  inputs: LspInput[],
  config: SaKitConfig,
  rootDir: string | undefined,
  state: LspDiagnosticsState,
): Map<string, Diagnostic[]> {
  const sig = JSON.stringify(config);
  if (state.configSig !== sig) {
    state.inc = { hashes: new Map() };
    state.prev = undefined;
    state.configSig = sig;
  }
  const inc = runIncremental(
    inputs.map((i) => ({ path: i.path, source: i.source })),
    config,
    state.inc,
    state.prev,
    { rootDir },
  );
  state.prev = inc.report;
  const byPath = new Map<string, Diagnostic[]>();
  for (const file of inc.report.files) {
    const base = file.path.split('#')[0] ?? file.path;
    const list = byPath.get(base) ?? [];
    list.push(...file.diagnostics);
    byPath.set(base, list);
  }
  return byPath;
}

/** F-30.3: CodeLens по AC-пунктам — покрыт ли пункт тестом (по .ACn-тегам refs). */
export function buildAcCoverageLenses(
  parsed: ReturnType<typeof parseDocument>,
  lines: string[],
  docId: string | undefined,
  report: Awaited<ReturnType<typeof traceRequirements>>,
): { line: number; title: string }[] {
  if (!docId) return [];
  const acByAc = new Map<string, Set<string>>();
  for (const r of report.requirements) {
    if (r.id !== docId) continue;
    for (const ref of r.refs) {
      if (!ref.ac || ref.status === 'skipped') continue;
      const set = acByAc.get(ref.ac) ?? new Set<string>();
      set.add(ref.testName ?? ref.file);
      acByAc.set(ref.ac, set);
    }
  }
  const out: { line: number; title: string }[] = [];
  let acIndex = 0;
  for (const range of acSectionRanges(parsed)) {
    for (let idx = range.fromLine - 1; idx < range.toLine; idx++) {
      const line = lines[idx] ?? '';
      if (!/^\s*([-*]|(\d+)\.)\s+/.test(line)) continue;
      acIndex++;
      const ac = `AC${acIndex}`;
      const tests = acByAc.get(ac);
      out.push({
        line: idx,
        title: tests ? `${ac}: покрыт (${[...tests].sort().join(', ')})` : `${ac}: не покрыт`,
      });
    }
  }
  return out;
}

import { buildRequirementIndex } from '../core/index.js';

export { buildRequirementIndex, type RequirementInfo } from '../core/index.js';

export function findDeclarationLocations(
  inputs: LspInput[],
  token: string,
  prefixes?: Record<string, string>,
): Location[] {
  const uriByPath = new Map(inputs.map((i) => [i.path, i.uri]));
  return findDeclarationLocationsCore(inputs, token, prefixes).map((d) => ({
    uri: uriByPath.get(d.path) ?? d.path,
    range: {
      start: { line: d.line, character: d.character },
      end: { line: d.line, character: d.endCharacter },
    },
  }));
}

export function computeFoldingRanges(source: string): FoldingRange[] {
  const doc = parseDocument('<folding>', source);
  const lines = source.split('\n');
  const ranges: FoldingRange[] = [];
  doc.headings.forEach((h, i) => {
    const next = doc.headings.slice(i + 1).find((x) => x.depth <= h.depth);
    const startLine = h.line - 1;
    const endLine = next ? next.line - 2 : lines.length - 1;
    if (endLine > startLine) ranges.push({ startLine, endLine });
  });
  return ranges;
}

function toLspDiagnostic(d: Diagnostic): LspDiagnostic {
  return {
    range: {
      start: {
        line: Math.max(0, d.range.start.line - 1),
        character: Math.max(0, d.range.start.column - 1),
      },
      end: {
        line: Math.max(0, d.range.end.line - 1),
        character: Math.max(0, d.range.end.column - 1),
      },
    },
    severity:
      d.severity === 'error'
        ? DiagnosticSeverity.Error
        : d.severity === 'warn'
          ? DiagnosticSeverity.Warning
          : DiagnosticSeverity.Information,
    code: d.ruleId,
    source: 'sa-kit',
    message: d.message,
    ...(d.suggestion ? { data: { suggestion: d.suggestion } } : {}),
  };
}

interface InitOptions {
  /** Пресет как в CLI: строка или массив строк (`preset: "zooticket" | ["zooticket"]`). */
  preset?: string | string[];
  collections?: boolean;
  /**
   * Порог score в конфиге: влияет только на summary.exitCode, который LSP не использует
   * (диагностики от порога не зависят). Оставлен для паритета с CLI, задокументирован в README.
   */
  failUnder?: number;
}

/** Защита обработчика codeAction от исключений внутри planQuickFixForDiagnostic (P1-21). */
export function safeCodeActions(
  run: () => CodeAction[] | null,
  log: (message: string) => void,
): CodeAction[] | null {
  try {
    return run();
  } catch (err) {
    log(`SA-Kit LSP: codeAction не удался (${err instanceof Error ? err.message : String(err)})`);
    return null;
  }
}

export function createLspServer() {
  const connection = createConnection(process.stdin, process.stdout);
  const documents = new TextDocuments(TextDocument);
  let rootPath = process.cwd();
  let initOptions: InitOptions = {};
  let shutdownRequested = false;
  const scanned = new Map<string, string>();
  const reportedLargeOpen = new Set<string>();

  let configCache: { key: string; cfg: SaKitConfig } | undefined;
  let lastConfigError = '';

  /** Отпечаток всех зависимостей конфига (главный + extends/packs) — P2-19.4. */
  function configDepsSignature(): string {
    try {
      const loaded = workspaceFor(rootPath);
      const deps = loaded.getConfigDependencies();
      return deps
        .map((p) => {
          try {
            const st = statSync(p);
            return `${p}:${st.mtimeMs}:${st.size}`;
          } catch {
            return `${p}:missing`;
          }
        })
        .join('|');
    } catch (err) {
      // Ошибку конфига покажет buildConfig; отпечаток всё равно должен меняться при правке.
      return `error:${err instanceof Error ? err.message : String(err)}`;
    }
  }

  function reportConfigError(message: string): void {
    if (message === lastConfigError) return;
    lastConfigError = message;
    // P2-30.3: ошибка конфига видна пользователю, а не только в логе.
    connection.console.error(`SA-Kit LSP: конфиг не загрузился, дефолты (${message})`);
    void connection.window.showErrorMessage(
      `SA-Kit LSP: конфиг не загрузился, использованы дефолты: ${message}`,
    );
  }

  function buildConfig(): SaKitConfig {
    // P2-3.2 + P2-19.4: кэш по отпечатку всех файлов конфига (extends/packs)
    // и initializationOptions — правки родительских конфигов инвалидируют кэш.
    const found = findConfigFile(rootPath);
    const cacheKey = `${found ?? 'default'}|${configDepsSignature()}|${JSON.stringify(initOptions)}`;
    if (configCache?.key === cacheKey) return structuredClone(configCache.cfg);
    let cfg: SaKitConfig = structuredClone(DEFAULT_CONFIG);
    try {
      cfg = workspaceFor(rootPath).getConfig();
    } catch (err) {
      reportConfigError(err instanceof Error ? err.message : String(err));
    }
    const presets =
      initOptions.preset === undefined
        ? []
        : Array.isArray(initOptions.preset)
          ? initOptions.preset
          : [initOptions.preset];
    for (const preset of presets) {
      try {
        cfg = applySaKitPreset(cfg, preset);
      } catch (err) {
        connection.console.log(`SA-Kit LSP: пресет "${preset}": ${String(err)}`);
      }
    }
    if (initOptions.collections) cfg.collections.enabled = true;
    if (typeof initOptions.failUnder === 'number') cfg.thresholds.failUnder = initOptions.failUnder;
    configCache = { key: cacheKey, cfg: structuredClone(cfg) };
    return cfg;
  }

  function relPathForUri(uri: string): string {
    return uriToRelPath(rootPath, uri);
  }

  async function scanWorkspace(): Promise<void> {
    try {
      buildConfig();
      // F-01.2 / P2-18.1: входы — через единый WorkspaceContext по config.include,
      // а не сканом всех **/*.md; пропущенные по размеру файлы озвучиваются.
      const ctx = workspaceFor(rootPath);
      const inputs = ctx.listInputs();
      scanned.clear();
      for (const input of inputs) scanned.set(input.path, input.source);
      if (ctx.lastSkippedLarge.length > 0) {
        connection.console.log(
          `SA-Kit LSP: пропущено файлов >512 КБ (${ctx.lastSkippedLarge.length}): ${ctx.lastSkippedLarge.map((f) => f.path).join(', ')}`,
        );
      }
    } catch (err) {
      connection.console.log(`SA-Kit LSP: скан воркспейса не удался (${String(err)})`);
    }
  }

  function allInputs(): LspInput[] {
    const merged = new Map<string, string>(scanned);
    const maxBytes = buildConfig().thresholds.maxDocBytes ?? MAX_DOC_BYTES;
    const baseOf = (p: string): string => p.split('#')[0] ?? p;
    const deleteBase = (base: string): void => {
      for (const key of [...merged.keys()]) {
        if (baseOf(key) === base) merged.delete(key);
      }
    };
    for (const doc of documents.all()) {
      const path = relPathForUri(doc.uri);
      const text = doc.getText();
      deleteBase(path);
      // P2-44: кап 512 КБ применяется и к открытому документу (раньше он обходил кап).
      // P1-69: .md/.adoc сверх лимита режутся на #chunk-N, как в CLI; прочие — пропуск.
      if (Buffer.byteLength(text, 'utf8') > maxBytes) {
        if (isSplittableDocPath(path)) {
          for (const chunk of splitLargeDocument(path, text, maxBytes)) {
            merged.set(chunk.path, chunk.source);
          }
          continue;
        }
        if (!reportedLargeOpen.has(doc.uri)) {
          reportedLargeOpen.add(doc.uri);
          connection.console.log(
            `SA-Kit LSP: файл ${path} превышает лимит ${maxBytes} байт и пропущен`,
          );
        }
        continue;
      }
      merged.set(path, text);
    }
    return [...merged.entries()].map(([path, source]) => {
      // Части #chunk-N относятся к исходному файлу — ссылки/переходы ведут на него.
      const base = baseOf(path);
      return {
        uri: isAbsolute(base) ? pathToFileURL(base).href : pathToFileURL(join(rootPath, base)).href,
        path,
        source,
      };
    });
  }

  function inputsSignature(inputs: { path: string; source: string }[]): string {
    let h = 5381;
    for (const input of inputs) {
      const s = `${input.path}\0${input.source.length}\0`;
      for (let i = 0; i < s.length; i++) h = ((h * 33) ^ (s.charCodeAt(i) ?? 0)) >>> 0;
      for (let i = 0; i < input.source.length; i++) {
        h = ((h * 33) ^ (input.source.charCodeAt(i) ?? 0)) >>> 0;
      }
    }
    return `${inputs.length}:${h.toString(36)}`;
  }

  let lastValidateSig: string | undefined;
  const diagState = createLspDiagnosticsState();
  // F-40: семантические диагностики по URI, публикуются вместе со структурными
  // при последующих validateAll; сбрасываются при правке документа.
  const semanticDiagsByUri = new Map<string, Diagnostic[]>();
  let hoverIndexCache: { key: string; index: ReturnType<typeof buildRequirementIndex> } | undefined;
  let codeLensCache:
    | { key: string; report: Awaited<ReturnType<typeof traceRequirements>> }
    | undefined;
  /** Кэш индекса/деклараций для symbol/completion по сигнатуре входов (P2-18.3). */
  let navCache:
    | {
        key: string;
        inputs: LspInput[];
        index: ReturnType<typeof buildRequirementIndex>;
        decls: Map<string, Location | undefined>;
      }
    | undefined;

  function getNavCache(): NonNullable<typeof navCache> {
    const inputs = allInputs();
    const cfg = buildConfig();
    const key = `${inputsSignature(inputs)}|${configSignature()}`;
    if (navCache?.key !== key) {
      navCache = {
        key,
        inputs,
        index: buildRequirementIndex(inputs, cfg),
        decls: new Map(),
      };
    }
    return navCache;
  }

  function declarationOf(cache: NonNullable<typeof navCache>, id: string): Location | undefined {
    if (!cache.decls.has(id)) {
      cache.decls.set(
        id,
        findDeclarationLocations(cache.inputs, id, buildConfig().ids.prefixes)[0],
      );
    }
    return cache.decls.get(id);
  }

  function configSignature(): string {
    const found = findConfigFile(rootPath);
    return `${found ?? 'default'}|${configDepsSignature()}|${JSON.stringify(initOptions)}`;
  }

  function validateAll(): void {
    const inputs = allInputs();
    const config = buildConfig();
    const maxBytes = config.thresholds.maxDocBytes ?? MAX_DOC_BYTES;
    const openUris = documents
      .all()
      .map((d) => d.uri)
      .join(',');
    const skippedLarge = workspaceFor(rootPath).lastSkippedLarge;
    const sig = `${inputsSignature(inputs)}|${configSignature()}|${openUris}|${skippedLarge.map((f) => f.path).join(',')}`;
    if (sig === lastValidateSig) return;
    lastValidateSig = sig;
    // P2-68.1: инкрементальный пересчёт вместо полного прогона на каждое изменение.
    const byPath = computeDiagnosticsByPathIncremental(inputs, config, rootPath, diagState);
    for (const doc of documents.all()) {
      const rel = relPathForUri(doc.uri);
      const diagnostics = [
        ...(byPath.get(rel) ?? []),
        ...(semanticDiagsByUri.get(doc.uri) ?? []),
      ].map(toLspDiagnostic);
      // P1-52.2: открытый файл за капом размера не линтуется молча — видимая диагностика.
      // P1-69: .md/.adoc теперь проверяются частями (#chunk-N), остальные — пропускаются.
      if (Buffer.byteLength(doc.getText(), 'utf8') > maxBytes) {
        const splittable = isSplittableDocPath(rel);
        diagnostics.push({
          range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 0 },
          },
          severity: DiagnosticSeverity.Warning,
          code: 'SA-KIT-LARGE',
          source: 'sa-kit',
          message: splittable
            ? `Файл превышает лимит размера ${maxBytes} байт — проверен по частям (#chunk-N)`
            : `Файл пропущен по лимиту размера ${maxBytes} байт — проверки по нему не выполнялись`,
        });
      }
      connection.sendDiagnostics({ uri: doc.uri, diagnostics });
    }
    // P2-92: неоткрытые пропущенные по размеру файлы тоже получают видимую диагностику.
    const openPaths = new Set(documents.all().map((d) => relPathForUri(d.uri)));
    for (const f of skippedLarge) {
      if (openPaths.has(f.path)) continue;
      connection.sendDiagnostics({
        uri: isAbsolute(f.path)
          ? pathToFileURL(f.path).href
          : pathToFileURL(join(rootPath, f.path)).href,
        diagnostics: [
          {
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 0 },
            },
            severity: DiagnosticSeverity.Warning,
            code: 'SA-KIT-LARGE',
            source: 'sa-kit',
            message: `Файл пропущен по лимиту размера ${maxBytes} байт — проверки по нему не выполнялись`,
          },
        ],
      });
    }
  }

  connection.onInitialize((params: InitializeParams) => {
    // P2-68: новый корень — инкрементальное состояние диагностики сбрасывается.
    diagState.inc = { hashes: new Map() };
    diagState.prev = undefined;
    diagState.configSig = '';
    lastValidateSig = undefined;
    const rootUri = params.rootUri ?? params.workspaceFolders?.[0]?.uri;
    if (rootUri) {
      try {
        rootPath = fileURLToPath(rootUri);
      } catch {
        rootPath = process.cwd();
      }
    }
    initOptions = (params.initializationOptions as InitOptions | undefined) ?? {};
    return {
      capabilities: {
        textDocumentSync: TextDocumentSyncKind.Incremental,
        codeActionProvider: {
          codeActionKinds: [CodeActionKind.QuickFix, SEMANTIC_REVIEW_KIND],
        },
        executeCommandProvider: { commands: [SEMANTIC_REVIEW_COMMAND] },
        referencesProvider: true,
        definitionProvider: true,
        hoverProvider: true,
        documentSymbolProvider: true,
        foldingRangeProvider: true,
        documentLinkProvider: {},
        renameProvider: { prepareProvider: true },
        workspaceSymbolProvider: true,
        completionProvider: { triggerCharacters: ['-'] },
        codeLensProvider: { resolveProvider: false },
      },
      serverInfo: { name: 'sa-kit-lsp', version: CORE_VERSION },
    };
  });

  connection.onInitialized(async () => {
    await scanWorkspace();
    validateAll();
  });

  connection.onDidChangeWatchedFiles(async () => {
    lastValidateSig = undefined;
    hoverIndexCache = undefined;
    // P2-18.2: правки кода/тестов (watched files) сбрасывают и кэш покрытия.
    codeLensCache = undefined;
    navCache = undefined;
    await scanWorkspace();
    validateAll();
  });

  let validateTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleValidate = (): void => {
    if (validateTimer) clearTimeout(validateTimer);
    validateTimer = setTimeout(() => {
      validateTimer = undefined;
      validateAll();
    }, 250);
  };

  documents.onDidOpen(() => scheduleValidate());
  documents.onDidChangeContent((e) => {
    semanticDiagsByUri.delete(e.document.uri);
    scheduleValidate();
  });
  documents.onDidSave(() => scheduleValidate());
  documents.onDidClose((e) => {
    if (validateTimer) {
      clearTimeout(validateTimer);
      validateTimer = undefined;
    }
    connection.sendDiagnostics({ uri: e.document.uri, diagnostics: [] });
    validateAll();
  });

  connection.onCodeAction((params): CodeAction[] | null =>
    safeCodeActions(
      () => codeActionsFor(params),
      (msg) => connection.console.log(msg),
    ),
  );

  const notify = (type: MessageType, message: string): void => {
    connection.sendNotification('window/showMessage', { type, message });
  };

  // F-40.1: workspace/executeCommand — семантическое ревью для клиентов без
  // VS Code-расширения (Neovim/Helix/Zed): direct/agent провайдер из конфига,
  // host недоступен generic-клиенту (graceful degradation уведомлением).
  connection.onExecuteCommand(async (params) => {
    if (params.command !== SEMANTIC_REVIEW_COMMAND) return null;
    const arg = params.arguments?.[0] as { uri?: string } | string | undefined;
    const uri = typeof arg === 'string' ? arg : arg?.uri;
    const doc = uri ? documents.get(uri) : undefined;
    if (!doc) {
      notify(MessageType.Warning, 'sa-kit: semantic review: документ не открыт в редакторе');
      return null;
    }
    const cfg = buildConfig();
    const resolved = semanticProviderFromConfig(cfg);
    if ('unavailableReason' in resolved) {
      notify(
        MessageType.Warning,
        `sa-kit: semantic review недоступно: ${resolved.unavailableReason}`,
      );
      return null;
    }
    try {
      const rel = relPathForUri(doc.uri);
      const source = doc.getText();
      const parsed = parseDocument(rel, source, {
        fieldMap: cfg.frontmatterFieldMap,
        prefixes: cfg.ids.prefixes,
      });
      // F-70.1: справочный контекст по всем открытым/воркспейс-документам.
      const allParsed = allInputs().map((i) =>
        parseDocument(i.path, i.source, {
          fieldMap: cfg.frontmatterFieldMap,
          prefixes: cfg.ids.prefixes,
        }),
      );
      const context = semanticContextForDoc(parsed, allParsed, cfg.glossary.terms, {
        ...(cfg.semantic.contextMaxChars !== undefined
          ? { maxContextChars: cfg.semantic.contextMaxChars }
          : {}),
      });
      const result = await assessDocument(
        resolved.provider,
        {
          id: parsed.frontmatter?.id ? String(parsed.frontmatter.id) : undefined,
          path: rel,
          source,
        },
        { samples: cfg.semantic.samples, ...(context ? { context } : {}) },
      );
      const semanticDiags = diagnosticsFromFindings(result.findings, source);
      semanticDiagsByUri.set(doc.uri, semanticDiags);
      const byPath = computeDiagnosticsByPath(allInputs(), cfg, rootPath);
      const merged = [...(byPath.get(rel) ?? []), ...semanticDiags].map(toLspDiagnostic);
      connection.sendDiagnostics({ uri: doc.uri, diagnostics: merged });
      notify(
        MessageType.Info,
        `sa-kit: semantic review завершено: находок ${result.findings.length}, отброшено ${result.dropped ?? 0}`,
      );
    } catch (err) {
      notify(
        MessageType.Error,
        `sa-kit: semantic review не выполнено: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return null;
  });

  function codeActionsFor(params: CodeActionParams): CodeAction[] | null {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const cfg = buildConfig();
    const rel = relPathForUri(doc.uri);
    const source = doc.getText();
    const actions: CodeAction[] = [];
    for (const vd of params.context.diagnostics ?? []) {
      if (vd.source && vd.source !== 'sa-kit') continue;
      const ruleId = typeof vd.code === 'string' ? vd.code : undefined;
      if (!ruleId) continue;
      const suggestion = (vd.data as { suggestion?: unknown } | undefined)?.suggestion;
      const severity: Diagnostic['severity'] =
        vd.severity === DiagnosticSeverity.Error
          ? 'error'
          : vd.severity === DiagnosticSeverity.Warning
            ? 'warn'
            : 'info';
      const coreDiag: Diagnostic = {
        ruleId,
        severity,
        message: typeof vd.message === 'string' ? vd.message : vd.message.value,
        range: {
          start: { line: vd.range.start.line + 1, column: vd.range.start.character + 1 },
          end: { line: vd.range.end.line + 1, column: vd.range.end.character + 1 },
        },
        source: 'structural',
        ...(typeof suggestion === 'string' ? { suggestion } : {}),
      };
      const plan = planQuickFixForDiagnostic({ path: rel, source }, cfg, coreDiag, {
        workspaceInputs: allInputs().map((i) => ({ path: i.path, source: i.source })),
      });
      if (!plan) continue;
      const edit = minimalTextEdit(source, plan.newSource);
      actions.push({
        title: plan.title,
        kind: CodeActionKind.QuickFix,
        diagnostics: [vd],
        edit: {
          changes: {
            [doc.uri]: [
              {
                range: {
                  start: { line: edit.startLine, character: edit.startCharacter },
                  end: { line: edit.endLine, character: edit.endCharacter },
                },
                newText: edit.newText,
              },
            ],
          },
        },
      });
    }
    // F-40.1: минимум паритета — code action запуска семантического ревью
    // (команда обрабатывается onExecuteCommand; при off/host клиент получит объяснение).
    actions.push({
      title: 'sa-kit: semantic review',
      kind: SEMANTIC_REVIEW_KIND,
      command: {
        title: 'sa-kit: semantic review',
        command: SEMANTIC_REVIEW_COMMAND,
        arguments: [{ uri: doc.uri }],
      },
    });
    return actions;
  }

  function tokenAtPosition(
    doc: TextDocument,
    position: { line: number; character: number },
  ): { token: string; index: number } | undefined {
    const lineText = doc.getText().split('\n')[position.line] ?? '';
    return tokenAtLine(lineText, position.character, buildConfig().ids.prefixes);
  }

  connection.onDefinition((params): Location[] | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const found = tokenAtPosition(doc, params.position);
    if (!found) return null;
    const locations = findDeclarationLocations(
      allInputs(),
      found.token,
      buildConfig().ids.prefixes,
    );
    return locations.length > 0 ? locations : null;
  });

  connection.onHover((params): Hover | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const inputs = allInputs();
    const cfg = buildConfig();
    const currentPath = relPathForUri(doc.uri);
    const hoverKey = `${inputsSignature(inputs)}|${configSignature()}|${currentPath}`;
    if (hoverIndexCache?.key !== hoverKey) {
      const ordered = [
        ...inputs.filter((i) => i.path === currentPath),
        ...inputs.filter((i) => i.path !== currentPath),
      ];
      hoverIndexCache = { key: hoverKey, index: buildRequirementIndex(ordered, cfg) };
    }
    const found = hoverForPosition(
      inputs,
      cfg,
      currentPath,
      params.position,
      hoverIndexCache.index,
    );
    if (!found) return null;
    const range = {
      start: { line: found.range.line, character: found.range.character },
      end: { line: found.range.line, character: found.range.endCharacter },
    };
    if (found.kind === 'requirement') {
      const info = found.info;
      return {
        contents: {
          kind: 'markdown',
          value: [
            `**${info.id}**${info.title ? ` — ${info.title}` : ''}`,
            '',
            `Тип: ${info.type ?? '?'} · Статус: ${info.status ?? '?'}`,
            '',
            `Файл: \`${info.path}\` · Упоминаний: ${info.refs}`,
          ].join('\n'),
        },
        range,
      };
    }
    return {
      contents: {
        kind: 'markdown',
        value:
          '**Слово-туман (SA-STR-006)**: замените измеримым критерием, например «p95 < 300 мс» вместо «быстро».',
      },
      range,
    };
  });

  connection.onDocumentSymbol((params): DocumentSymbol[] | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const cfg = buildConfig();
    const parsed = parseDocument(relPathForUri(doc.uri), doc.getText(), {
      fieldMap: cfg.frontmatterFieldMap,
      prefixes: cfg.ids.prefixes,
    });
    const lines = doc.getText().split('\n');
    const roots: DocumentSymbol[] = [];
    const stack: { depth: number; symbol: DocumentSymbol }[] = [];
    for (const h of parsed.headings) {
      const lineText = lines[h.line - 1] ?? h.text;
      const tm = idTokenRegex(cfg.ids.prefixes).exec(lineText);
      const selStart = tm?.index ?? 0;
      const symbol: DocumentSymbol = {
        name: h.text,
        kind: tm ? SymbolKind.Function : SymbolKind.String,
        range: {
          start: { line: h.line - 1, character: 0 },
          end: { line: h.line - 1, character: lineText.length },
        },
        selectionRange: {
          start: { line: h.line - 1, character: selStart },
          end: { line: h.line - 1, character: selStart + (tm?.[0].length ?? h.text.length) },
        },
      };
      while (stack.length > 0 && (stack[stack.length - 1]?.depth ?? 0) >= h.depth) stack.pop();
      const parent = stack[stack.length - 1]?.symbol;
      if (parent) {
        parent.children = [...(parent.children ?? []), symbol];
      } else {
        roots.push(symbol);
      }
      stack.push({ depth: h.depth, symbol });
    }
    return roots.length > 0 ? roots : null;
  });

  connection.onReferences((params): Location[] | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const found = tokenAtPosition(doc, params.position);
    if (!found) return null;
    const cfg = buildConfig();
    const targetBase = baseId(found.token);
    const locations: Location[] = [];
    for (const input of allInputs()) {
      const declKeys =
        params.context.includeDeclaration === false
          ? new Set(
              findDeclarationLocations([input], found.token, cfg.ids.prefixes).map(
                (d) => `${d.range.start.line}:${d.range.start.character}`,
              ),
            )
          : undefined;
      const lines = input.source.split('\n');
      lines.forEach((line, lineIdx) => {
        const re = idTokenRegex(cfg.ids.prefixes);
        for (const m of line.matchAll(re)) {
          if (baseId(m[0]) !== targetBase || m.index === undefined) continue;
          if (declKeys?.has(`${lineIdx}:${m.index}`)) continue;
          locations.push({
            uri: input.uri,
            range: {
              start: { line: lineIdx, character: m.index },
              end: { line: lineIdx, character: m.index + m[0].length },
            },
          });
        }
      });
    }
    return locations.length > 0 ? locations : null;
  });

  connection.onPrepareRename((params) => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const found = tokenAtPosition(doc, params.position);
    if (!found) return null;
    return {
      range: {
        start: { line: params.position.line, character: found.index },
        end: { line: params.position.line, character: found.index + found.token.length },
      },
      placeholder: found.token,
    };
  });

  connection.onRenameRequest(async (params) => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) throw new Error('SA-Kit LSP: документ не открыт');
    const found = tokenAtPosition(doc, params.position);
    if (!found) throw new Error('SA-Kit LSP: позиция не на ID требования');
    const inputs = allInputs();
    const cfg = buildConfig();
    const plan = planRename(inputs, found.token, params.newName, cfg);
    const uriByPath = new Map(inputs.map((i) => [i.path, i.uri]));
    const changes: Record<
      string,
      {
        range: {
          start: { line: number; character: number };
          end: { line: number; character: number };
        };
        newText: string;
      }[]
    > = {};
    for (const file of plan.files) {
      const uri = uriByPath.get(file.path) ?? file.path;
      changes[uri] = file.edits.map((e) => ({
        range: {
          start: { line: e.line, character: e.character },
          end: { line: e.line, character: e.endCharacter },
        },
        newText: e.newText,
      }));
    }
    // P1-10: обновляем и упоминания в коде/тестах, чтобы rename не рвал трассировку.
    const codeRefs = await findCodeReferences(
      rootPath,
      baseId(found.token),
      cfg.exclude,
      cfg.ids.prefixes,
    );
    if (codeRefs.length > 0) {
      connection.console.log(
        `SA-Kit LSP: rename ${found.token} → ${params.newName} обновляет ${codeRefs.length} упоминаний в коде`,
      );
    }
    for (const ref of codeRefs) {
      const uri = pathToFileURL(join(rootPath, ref.file)).href;
      const list = changes[uri] ?? [];
      list.push({
        range: {
          start: { line: ref.line, character: ref.character },
          end: { line: ref.line, character: ref.endCharacter },
        },
        newText: params.newName + ref.token.slice(baseId(found.token).length),
      });
      changes[uri] = list;
    }
    return { changes };
  });

  connection.onWorkspaceSymbol((params): SymbolInformation[] | null => {
    const query = (params.query ?? '').toLowerCase();
    const cache = getNavCache();
    const out: SymbolInformation[] = [];
    for (const info of cache.index.values()) {
      if (
        query &&
        !info.id.toLowerCase().includes(query) &&
        !(info.title ?? '').toLowerCase().includes(query)
      )
        continue;
      // Декларации берутся из предвычисленного индекса/кэша, без полного скана на запрос.
      const decl = declarationOf(cache, info.id);
      if (!decl) continue;
      out.push({
        name: info.id,
        kind: SymbolKind.Object,
        location: decl,
        containerName: info.title,
      });
      if (out.length >= 200) break;
    }
    return out.length > 0 ? out : null;
  });

  connection.onCompletion((): CompletionItem[] | null => {
    const cache = getNavCache();
    const items: CompletionItem[] = [...cache.index.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((info) => ({
        label: info.id,
        kind: CompletionItemKind.Reference,
        detail: [info.type, info.title].filter(Boolean).join(' — ') || undefined,
      }));
    return items.length > 0 ? items : null;
  });

  connection.onCodeLens(async (params): Promise<CodeLens[] | null> => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const cfg = buildConfig();
    const inputs = allInputs();
    const index = buildRequirementIndex(inputs, cfg);
    const key = `${inputsSignature(inputs)}|${configSignature()}`;
    if (codeLensCache?.key !== key) {
      const report = await traceRequirements({
        rootDir: rootPath,
        requirementIds: [...index.keys()],
        exclude: cfg.exclude,
        prefixes: cfg.ids.prefixes,
        strict: cfg.trace.strict,
      });
      // P2-58: покрытие в CodeLens не учитывает пропущенные по размеру файлы — озвучиваем.
      if (report.skippedLarge && report.skippedLarge.length > 0) {
        connection.console.log(
          `SA-Kit LSP: при трассировке пропущено по лимиту размера: ${report.skippedLarge.map((f) => f.path).join(', ')}`,
        );
      }
      codeLensCache = { key, report };
    }
    const refsById = new Map(
      codeLensCache.report.requirements.map(
        (r) => [r.id, new Set(r.refs.map((x) => x.testName ?? x.file)).size] as const,
      ),
    );
    const parsed = parseDocument(relPathForUri(doc.uri), doc.getText(), {
      fieldMap: cfg.frontmatterFieldMap,
      prefixes: cfg.ids.prefixes,
    });
    const lenses: CodeLens[] = [];
    const docId = parsed.frontmatter?.id ? baseId(parsed.frontmatter.id).toUpperCase() : undefined;
    const lines = doc.getText().split('\n');
    const hre = headingIdRegex(cfg.ids.prefixes);
    for (const heading of parsed.headings) {
      const m = heading.text.match(hre);
      if (!m?.[0]) continue;
      const id = baseId(m[0]);
      if (!index.has(id)) continue;
      lenses.push({
        range: {
          start: { line: heading.line - 1, character: 0 },
          end: { line: heading.line - 1, character: 0 },
        },
        command: { title: `Покрыто тестами: ${refsById.get(id) ?? 0}`, command: 'sa-kit.coverage' },
      });
    }
    // F-30.3: AC-покрытие по .ACn-тегам refs (covers, не mentions).
    for (const lens of buildAcCoverageLenses(parsed, lines, docId, codeLensCache.report)) {
      lenses.push({
        range: { start: { line: lens.line, character: 0 }, end: { line: lens.line, character: 0 } },
        command: { title: lens.title, command: 'sa-kit.coverage' },
      });
    }
    return lenses.length > 0 ? lenses : null;
  });

  connection.onFoldingRanges((params): FoldingRange[] | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const ranges = computeFoldingRanges(doc.getText());
    return ranges.length > 0 ? ranges : null;
  });

  connection.onDocumentLinks((params): DocumentLink[] | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const inputs = allInputs();
    const uriByPath = new Map(inputs.map((i) => [i.path, i.uri]));
    const links = computeDocumentLinks(
      inputs,
      relPathForUri(doc.uri),
      buildConfig().ids.prefixes,
    ).map((l) => ({
      range: {
        start: { line: l.line, character: l.character },
        end: { line: l.line, character: l.endCharacter },
      },
      target: uriByPath.get(l.targetPath) ?? l.targetPath,
    }));
    return links.length > 0 ? links : null;
  });

  connection.onShutdown(() => {
    shutdownRequested = true;
  });
  connection.onExit(() => {
    process.exit(shutdownRequested ? 0 : 1);
  });

  documents.listen(connection);
  connection.listen();
  return connection;
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  createLspServer();
}
