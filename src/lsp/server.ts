import { readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fg from 'fast-glob';
import {
  type CodeAction,
  CodeActionKind,
  createConnection,
  DiagnosticSeverity,
  type Hover,
  type InitializeParams,
  type Location,
  type Diagnostic as LspDiagnostic,
  TextDocumentSyncKind,
  TextDocuments,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  applySaKitPreset,
  baseId,
  CORE_VERSION,
  DEFAULT_CONFIG,
  type Diagnostic,
  EN_VAGUE_WORDS,
  ID_TOKEN_REGEX,
  loadConfig,
  parseDocument,
  planQuickFixForDiagnostic,
  RU_STEM_BY_WORD,
  RU_VAGUE_WORDS,
  runStructural,
  type SaKitConfig,
  splitCollection,
} from '../core/index.js';

export interface LspInput {
  uri: string;
  path: string;
  source: string;
}

/** Группирует диагностики по исходным путям файлов (виртуальные секции коллекций делятся с файлом). */
export function computeDiagnosticsByPath(
  inputs: LspInput[],
  config: SaKitConfig,
): Map<string, Diagnostic[]> {
  const report = runStructural(
    inputs.map((i) => ({ path: i.path, source: i.source })),
    config,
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

export interface RequirementInfo {
  id: string;
  title?: string;
  type?: string;
  status?: string;
  path: string;
  refs: number;
}

export function buildRequirementIndex(
  inputs: LspInput[],
  config: SaKitConfig,
): Map<string, RequirementInfo> {
  const index = new Map<string, RequirementInfo>();
  for (const input of inputs) {
    const doc = parseDocument(input.path, input.source);
    const docs = config.collections.enabled && !doc.frontmatter?.id ? splitCollection(doc) : [doc];
    for (const d of docs) {
      const id = d.frontmatter?.id;
      if (!id) continue;
      const base = baseId(id);
      if (!index.has(base)) {
        index.set(base, {
          id,
          path: d.path.split('#')[0] ?? d.path,
          refs: 0,
          ...(d.frontmatter?.title ? { title: d.frontmatter.title } : {}),
          ...(d.frontmatter?.type ? { type: d.frontmatter.type } : {}),
          ...(d.frontmatter?.status ? { status: d.frontmatter.status } : {}),
        });
      }
    }
  }
  for (const input of inputs) {
    for (const line of input.source.split('\n')) {
      const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
      for (const m of line.matchAll(re)) {
        const info = index.get(baseId(m[0]));
        if (info) info.refs++;
      }
    }
  }
  return index;
}

export function findDeclarationLocations(inputs: LspInput[], token: string): Location[] {
  const targetBase = baseId(token);
  const locations: Location[] = [];
  for (const input of inputs) {
    input.source.split('\n').forEach((line, lineIdx) => {
      const fm = line.match(/^\s*id:\s*(\S+)/);
      const heading = line.match(/^#{1,6}\s+(\S+)/);
      const candidate = fm?.[1] ?? heading?.[1];
      if (!candidate || baseId(candidate) !== targetBase) return;
      const ch = line.indexOf(candidate);
      if (ch < 0) return;
      locations.push({
        uri: input.uri,
        range: {
          start: { line: lineIdx, character: ch },
          end: { line: lineIdx, character: ch + candidate.length },
        },
      });
    });
  }
  return locations;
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
  preset?: string;
  collections?: boolean;
  failUnder?: number;
}

export function createLspServer() {
  const connection = createConnection(process.stdin, process.stdout);
  const documents = new TextDocuments(TextDocument);
  let rootPath = process.cwd();
  let initOptions: InitOptions = {};
  let shutdownRequested = false;
  const scanned = new Map<string, string>();

  function buildConfig(): SaKitConfig {
    let cfg: SaKitConfig = structuredClone(DEFAULT_CONFIG);
    try {
      cfg = loadConfig(rootPath).config;
    } catch (err) {
      connection.console.log(
        `SA-Kit LSP: конфиг не загрузился, дефолты (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    if (initOptions.preset) {
      try {
        cfg = applySaKitPreset(cfg, initOptions.preset);
      } catch (err) {
        connection.console.log(`SA-Kit LSP: пресет "${initOptions.preset}": ${String(err)}`);
      }
    }
    if (initOptions.collections) cfg.collections.enabled = true;
    if (typeof initOptions.failUnder === 'number') cfg.thresholds.failUnder = initOptions.failUnder;
    return cfg;
  }

  function relPathForUri(uri: string): string {
    try {
      const p = fileURLToPath(uri);
      const rel = relative(rootPath, p);
      return rel && !rel.startsWith('..') ? rel : p;
    } catch {
      return uri;
    }
  }

  async function scanWorkspace(): Promise<void> {
    try {
      const cfg = buildConfig();
      const files = fg.sync('**/*.md', {
        cwd: rootPath,
        ignore: ['node_modules/**', '.git/**', 'dist/**', 'coverage/**', ...cfg.exclude],
        onlyFiles: true,
      });
      scanned.clear();
      for (const rel of files.slice(0, 500)) {
        try {
          const abs = join(rootPath, rel);
          if (statSync(abs).size > 512_000) continue;
          scanned.set(rel, readFileSync(abs, 'utf8'));
        } catch {
          // недоступный файл пропускаем
        }
      }
    } catch (err) {
      connection.console.log(`SA-Kit LSP: скан воркспейса не удался (${String(err)})`);
    }
  }

  function allInputs(): LspInput[] {
    const merged = new Map<string, string>(scanned);
    for (const doc of documents.all()) merged.set(relPathForUri(doc.uri), doc.getText());
    return [...merged.entries()].map(([path, source]) => ({
      uri: pathToFileURL(join(rootPath, path)).href,
      path,
      source,
    }));
  }

  function validateAll(): void {
    const inputs = allInputs();
    const byPath = computeDiagnosticsByPath(inputs, buildConfig());
    for (const doc of documents.all()) {
      const rel = relPathForUri(doc.uri);
      const diagnostics = (byPath.get(rel) ?? []).map(toLspDiagnostic);
      connection.sendDiagnostics({ uri: doc.uri, diagnostics });
    }
  }

  connection.onInitialize((params: InitializeParams) => {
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
        textDocumentSync: TextDocumentSyncKind.Full,
        codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix] },
        referencesProvider: true,
        definitionProvider: true,
        hoverProvider: true,
      },
      serverInfo: { name: 'sa-kit-lsp', version: CORE_VERSION },
    };
  });

  connection.onInitialized(async () => {
    await scanWorkspace();
    validateAll();
  });

  documents.onDidOpen(() => validateAll());
  documents.onDidChangeContent(() => validateAll());
  documents.onDidSave(() => validateAll());
  documents.onDidClose((e) => {
    connection.sendDiagnostics({ uri: e.document.uri, diagnostics: [] });
    validateAll();
  });

  connection.onCodeAction((params): CodeAction[] | null => {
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
      const plan = planQuickFixForDiagnostic({ path: rel, source }, cfg, coreDiag);
      if (!plan) continue;
      actions.push({
        title: plan.title,
        kind: CodeActionKind.QuickFix,
        diagnostics: [vd],
        edit: {
          changes: {
            [doc.uri]: [
              {
                range: { start: { line: 0, character: 0 }, end: doc.positionAt(source.length) },
                newText: plan.newSource,
              },
            ],
          },
        },
      });
    }
    return actions.length > 0 ? actions : null;
  });

  function tokenAtPosition(
    doc: TextDocument,
    position: { line: number; character: number },
  ): { token: string; index: number } | undefined {
    const lineText = doc.getText().split('\n')[position.line] ?? '';
    const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
    for (const m of lineText.matchAll(re)) {
      if (
        m.index !== undefined &&
        position.character >= m.index &&
        position.character < m.index + m[0].length
      ) {
        return { token: m[0], index: m.index };
      }
    }
    return undefined;
  }

  connection.onDefinition((params): Location[] | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const found = tokenAtPosition(doc, params.position);
    if (!found) return null;
    const locations = findDeclarationLocations(allInputs(), found.token);
    return locations.length > 0 ? locations : null;
  });

  connection.onHover((params): Hover | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const found = tokenAtPosition(doc, params.position);
    if (found) {
      const inputs = allInputs();
      const rel = relPathForUri(doc.uri);
      const ordered = [
        ...inputs.filter((i) => i.path === rel),
        ...inputs.filter((i) => i.path !== rel),
      ];
      const info = buildRequirementIndex(ordered, buildConfig()).get(baseId(found.token));
      if (info) {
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
          range: {
            start: { line: params.position.line, character: found.index },
            end: { line: params.position.line, character: found.index + found.token.length },
          },
        };
      }
    }
    const lineText = doc.getText().split('\n')[params.position.line] ?? '';
    let start = params.position.character;
    let end = params.position.character;
    while (start > 0 && /[\p{L}-]/u.test(lineText[start - 1] ?? '')) start--;
    while (end < lineText.length && /[\p{L}-]/u.test(lineText[end] ?? '')) end++;
    const word = lineText.slice(start, end).toLowerCase();
    const stems = Object.values(RU_STEM_BY_WORD);
    const isVague =
      RU_VAGUE_WORDS.includes(word) ||
      EN_VAGUE_WORDS.includes(word) ||
      stems.some((s) => word.startsWith(s));
    if (!word || !isVague) return null;
    return {
      contents: {
        kind: 'markdown',
        value:
          '**Слово-туман (SA-STR-006)**: замените измеримым критерием, например «p95 < 300 мс» вместо «быстро».',
      },
      range: {
        start: { line: params.position.line, character: start },
        end: { line: params.position.line, character: end },
      },
    };
  });

  connection.onReferences((params): Location[] | null => {
    const doc = documents.get(params.textDocument.uri);
    if (!doc) return null;
    const found = tokenAtPosition(doc, params.position);
    if (!found) return null;
    const targetBase = baseId(found.token);
    const locations: Location[] = [];
    for (const input of allInputs()) {
      const lines = input.source.split('\n');
      lines.forEach((line, lineIdx) => {
        const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
        for (const m of line.matchAll(re)) {
          if (baseId(m[0]) !== targetBase || m.index === undefined) continue;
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
