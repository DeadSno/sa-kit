import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import {
  applySaKitPreset,
  baseId,
  buildRequirementIndex,
  DEFAULT_CONFIG,
  findCodeReferencesDetailed,
  findDeclarationLocations,
  HEADING_ID_RE,
  hoverForPosition,
  ID_TOKEN_REGEX,
  MAX_DOC_BYTES,
  minimalTextEdit,
  parseDocument,
  planFixes,
  planQuickFixForDiagnostic,
  planRename,
  reviewWithHostModel,
  runStructural,
  tokenAtLine,
  traceRequirements,
  workspaceFor,
  type Diagnostic,
  type SaKitConfig,
} from '../../src/core/index.js';

// P2-107: AsciiDoc поддерживается ядром (P2-99), поэтому расширение обслуживает
// оба language id — те же диагностики/CodeLens/hover/quick-fix, что и для Markdown.
const LANGUAGE_IDS = ['markdown', 'asciidoc'] as const;

let collection: vscode.DiagnosticCollection;
let output: vscode.OutputChannel;
let statusBar: vscode.StatusBarItem;
const codeLensEmitter = new vscode.EventEmitter<void>();
let coverageCache:
  | {
      key: string;
      report: Awaited<ReturnType<typeof traceRequirements>>;
    }
  | undefined;
const lastScores = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const shownConfigErrors = new Set<string>();

function buildConfig(folderPath: string, settingsUri: vscode.Uri): SaKitConfig {
  let cfg: SaKitConfig = structuredClone(DEFAULT_CONFIG);
  try {
    cfg = workspaceFor(folderPath).getConfig();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    output.appendLine(`sa-kit: не загрузился конфиг, использованы дефолты (${message})`);
    // P2-30.3: ошибка конфига видна пользователю (однократно на текст ошибки).
    if (!shownConfigErrors.has(message)) {
      shownConfigErrors.add(message);
      void vscode.window.showWarningMessage(
        `SA-Kit: конфиг не загрузился, использованы дефолты: ${message}`,
      );
    }
  }
  const vs = vscode.workspace.getConfiguration('saKit', settingsUri);
  const preset = vs.get<string>('preset', '');
  if (preset) {
    try {
      cfg = applySaKitPreset(cfg, preset);
    } catch (err) {
      output.appendLine(`sa-kit: пресет "${preset}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (vs.get<boolean>('collections', false)) cfg.collections.enabled = true;
  const failUnder = vs.get<number>('failUnder', 70);
  if (typeof failUnder === 'number') cfg.thresholds.failUnder = failUnder;
  return cfg;
}

function toVsDiagnostic(d: Diagnostic): vscode.Diagnostic {
  const range = new vscode.Range(
    Math.max(0, d.range.start.line - 1),
    Math.max(0, d.range.start.column - 1),
    Math.max(0, d.range.end.line - 1),
    Math.max(0, d.range.end.column - 1),
  );
  const severity =
    d.severity === 'error'
      ? vscode.DiagnosticSeverity.Error
      : d.severity === 'warn'
        ? vscode.DiagnosticSeverity.Warning
        : vscode.DiagnosticSeverity.Information;
  const vd = new vscode.Diagnostic(range, d.message, severity);
  vd.source = 'sa-kit';
  vd.code = d.ruleId;
  // P2-30.1: suggestion пробрасывается, чтобы quick-fix «применить замену» работал как в LSP.
  if (d.suggestion) (vd as vscode.Diagnostic & { data?: { suggestion?: string } }).data = { suggestion: d.suggestion };
  return vd;
}

/** Расширение активно только в проектах с sa-kit.config.json или при явном saKit.enabled=true. */
function isLintable(doc: vscode.TextDocument): boolean {
  if (!(LANGUAGE_IDS as readonly string[]).includes(doc.languageId) || doc.uri.scheme !== 'file')
    return false;
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  const folderPath = folder?.uri.fsPath ?? '';
  // Живая проверка (P2-45): объявленный boolean без default VS Code отдаёт из get()
  // как false, поэтому tri-state читаем через inspect() — только реально заданные значения.
  const inspected = vscode.workspace
    .getConfiguration('saKit', doc.uri)
    .inspect<boolean>('enabled');
  const explicit =
    inspected?.workspaceFolderLanguageValue ??
    inspected?.workspaceLanguageValue ??
    inspected?.globalLanguageValue ??
    inspected?.workspaceFolderValue ??
    inspected?.workspaceValue ??
    inspected?.globalValue;
  if (explicit === true) return true;
  if (explicit === false) return false;
  return folderPath !== '' && existsSync(join(folderPath, 'sa-kit.config.json'));
}

function updateStatusBar(doc: vscode.TextDocument | undefined, errors: number | undefined): void {
  if (!doc || !isLintable(doc)) {
    statusBar.hide();
    return;
  }
  const score = lastScores.get(doc.uri.toString());
  if (score === undefined) {
    statusBar.text = '$(check) SA-Kit';
  } else if (errors !== undefined && errors > 0) {
    statusBar.text = `$(error) SA-Kit: ${score}`;
  } else {
    statusBar.text = `$(check) SA-Kit: ${score}`;
  }
  statusBar.show();
}

async function workspaceInputsForLint(
  doc: vscode.TextDocument,
  folderPath: string,
): Promise<{ path: string; source: string }[]> {
  const collected = await collectWorkspaceInputs(doc, folderPath);
  return collected.map((i) => ({ path: i.path, source: i.source }));
}

async function lintDocument(doc: vscode.TextDocument, notify = false): Promise<void> {
  if (!isLintable(doc)) return;
  // P1-52.2: файл за капом не линтуется молча — видимая диагностика в Problems.
  if (Buffer.byteLength(doc.getText(), 'utf8') > MAX_DOC_BYTES) {
    const large = new vscode.Diagnostic(
      new vscode.Range(0, 0, 0, 0),
      `Файл пропущен по лимиту размера ${MAX_DOC_BYTES} байт — проверки по нему не выполнялись`,
      vscode.DiagnosticSeverity.Warning,
    );
    large.code = 'SA-KIT-LARGE';
    large.source = 'sa-kit';
    collection.set(doc.uri, [large]);
    output.appendLine(
      `SA-Kit: файл ${doc.uri.fsPath} превышает лимит ${MAX_DOC_BYTES} байт и пропущен`,
    );
    return;
  }
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  const folderPath = folder?.uri.fsPath ?? '';
  const cfg = buildConfig(folderPath, doc.uri);
  const relPath = normRelPath(vscode.workspace.asRelativePath(doc.uri, false));
  const inputs = await workspaceInputsForLint(doc, folderPath);
  // P1-49: rootDir папки воркспейса для разрешения локальных ссылок (SA-STR-011).
  const report = runStructural(inputs, cfg, folderPath ? { rootDir: folderPath } : undefined);
  const ownFiles = report.files.filter((file) => {
    const base = file.path.split('#')[0] ?? file.path;
    return base === relPath;
  });

  const diagnostics: vscode.Diagnostic[] = [];
  for (const file of ownFiles) {
    for (const d of file.diagnostics) diagnostics.push(toVsDiagnostic(d));
  }
  collection.set(doc.uri, diagnostics);
  const errors = diagnostics.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length;
  const warnings = diagnostics.filter((d) => d.severity === vscode.DiagnosticSeverity.Warning).length;
  const score = ownFiles.length === 0 ? 100 : Math.round(ownFiles.reduce((s, f) => s + f.score, 0) / ownFiles.length);
  lastScores.set(doc.uri.toString(), score);
  codeLensEmitter.fire();
  diagnosticsExplorer.refresh();
  updateStatusBar(doc, errors);

  output.appendLine(`${relPath}: score=${score} errors=${errors} warnings=${warnings}`);
  if (notify) {
    void vscode.window.showInformationMessage(
      `SA-Kit: score ${score}, ошибок ${errors}, предупреждений ${warnings}`,
    );
  }
}

async function lintWorkspace(): Promise<void> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    void vscode.window.showErrorMessage('SA-Kit: рабочая папка не открыта');
    return;
  }

  collection.clear();
  lastScores.clear();
  let filesCount = 0;
  let errors = 0;
  let warnings = 0;

  for (const folder of folders) {
    const folderPath = folder.uri.fsPath;
    const cfg = buildConfig(folderPath, folder.uri);
    const inputs: { path: string; source: string }[] = [];
    const uriByPath = new Map<string, vscode.Uri>();
    // F-01.2 / P2-18.4: входы по config.include через WorkspaceContext, с капом и озвучиванием.
    try {
      const ctx = workspaceFor(folderPath);
      const list = ctx.listInputs();
      for (const item of list) {
        inputs.push({ path: item.path, source: item.source });
        uriByPath.set(item.path, vscode.Uri.file(join(folderPath, item.path)));
      }
      if (ctx.lastSkippedLarge.length > 0) {
        const msg = `SA-Kit: пропущено файлов >512 КБ (${ctx.lastSkippedLarge.length}): ${ctx.lastSkippedLarge.map((f) => f.path).join(', ')}`;
        if (!announcedSkips.has(msg)) {
          announcedSkips.add(msg);
          output.appendLine(msg);
        }
      }
    } catch (err) {
      output.appendLine(
        `sa-kit: не удалось собрать входы ${folderPath} (${err instanceof Error ? err.message : String(err)})`,
      );
      continue;
    }
    const report = runStructural(inputs, cfg, { rootDir: folderPath });
    filesCount += report.files.length;
    errors += report.summary.errors;
    warnings += report.summary.warnings;

    const diagsByPath = new Map<string, vscode.Diagnostic[]>();
    for (const file of report.files) {
      const base = file.path.split('#')[0] ?? file.path;
      const uri = uriByPath.get(base);
      if (!uri) continue;
      const list = diagsByPath.get(base) ?? [];
      for (const d of file.diagnostics) list.push(toVsDiagnostic(d));
      diagsByPath.set(base, list);
      const prev = lastScores.get(uri.toString());
      lastScores.set(uri.toString(), prev === undefined ? file.score : Math.min(prev, file.score));
    }
    for (const [base, diagnostics] of diagsByPath) {
      const uri = uriByPath.get(base);
      if (uri) collection.set(uri, diagnostics);
    }
  }
  codeLensEmitter.fire();
  diagnosticsExplorer.refresh();
  const active = vscode.window.activeTextEditor?.document;
  if (active) updateStatusBar(active, undefined);
  void vscode.window.showInformationMessage(
    `SA-Kit workspace: файлов ${filesCount}, ошибок ${errors}, предупреждений ${warnings}`,
  );
}

async function provideQuickFixes(
  doc: vscode.TextDocument,
  _range: vscode.Range,
  context: vscode.CodeActionContext,
): Promise<vscode.CodeAction[]> {
  if (!isLintable(doc)) return [];
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  const cfg = buildConfig(folder?.uri.fsPath ?? '', doc.uri);
  const source = doc.getText();
  const relPath = normRelPath(vscode.workspace.asRelativePath(doc.uri, false));
  const workspaceInputs = (await collectWorkspaceInputs(doc)).map((i) => ({
    path: i.path,
    source: i.source,
  }));
  const actions: vscode.CodeAction[] = [];
  for (const vd of context.diagnostics) {
    if (vd.source !== 'sa-kit') continue;
    const rawCode = vd.code;
    const ruleId =
      typeof rawCode === 'string'
        ? rawCode
        : rawCode && typeof rawCode === 'object'
          ? String(rawCode.value)
          : undefined;
    if (!ruleId) continue;
    const severity: Diagnostic['severity'] =
      vd.severity === vscode.DiagnosticSeverity.Error
        ? 'error'
        : vd.severity === vscode.DiagnosticSeverity.Warning
          ? 'warn'
          : 'info';
    // P2-30.1: возвращаем suggestion из data диагностики (семантические замены).
    const suggestion = (vd as vscode.Diagnostic & { data?: { suggestion?: unknown } }).data
      ?.suggestion;
    const coreDiag: Diagnostic = {
      ruleId,
      severity,
      message: vd.message,
      range: {
        start: { line: vd.range.start.line + 1, column: vd.range.start.character + 1 },
        end: { line: vd.range.end.line + 1, column: vd.range.end.character + 1 },
      },
      source: 'structural',
      ...(typeof suggestion === 'string' ? { suggestion } : {}),
    };
    const plan = planQuickFixForDiagnostic({ path: relPath, source }, cfg, coreDiag, {
      workspaceInputs,
    });
    if (!plan) continue;
    const action = new vscode.CodeAction(plan.title, vscode.CodeActionKind.QuickFix);
    action.diagnostics = [vd];
    const edit = new vscode.WorkspaceEdit();
    const minimal = minimalTextEdit(source, plan.newSource);
    edit.replace(
      doc.uri,
      new vscode.Range(minimal.startLine, minimal.startCharacter, minimal.endLine, minimal.endCharacter),
      minimal.newText,
    );
    action.edit = edit;
    actions.push(action);
  }
  return actions;
}

type CollectedInput = { path: string; uri: vscode.Uri; source: string };

let workspaceCache:
  | { at: number; folderPath: string; inputs: CollectedInput[] }
  | undefined;
const announcedSkips = new Set<string>();

function normRelPath(p: string): string {
  return p.replaceAll('\\', '/');
}

/** F-01.2 / P2-18.1: входы из WorkspaceContext по config.include (кэш 3с на папку). */
async function collectWorkspaceInputs(
  current: vscode.TextDocument,
  folderPathArg?: string,
): Promise<CollectedInput[]> {
  const folder = vscode.workspace.getWorkspaceFolder(current.uri);
  const folderPath = folderPathArg ?? folder?.uri.fsPath ?? '';
  let inputs: CollectedInput[];
  if (
    workspaceCache &&
    Date.now() - workspaceCache.at < 3000 &&
    workspaceCache.folderPath === folderPath
  ) {
    inputs = [...workspaceCache.inputs];
  } else {
    inputs = [];
    try {
      const ctx = workspaceFor(folderPath || process.cwd());
      const list = ctx.listInputs();
      for (const item of list) {
        inputs.push({
          path: item.path,
          uri: vscode.Uri.file(join(folderPath, item.path)),
          source: item.source,
        });
      }
      if (ctx.lastSkippedLarge.length > 0) {
        const msg = `SA-Kit: пропущено файлов >512 КБ (${ctx.lastSkippedLarge.length}): ${ctx.lastSkippedLarge.map((f) => f.path).join(', ')}`;
        if (!announcedSkips.has(msg)) {
          announcedSkips.add(msg);
          output.appendLine(msg);
        }
      }
    } catch (err) {
      output.appendLine(
        `sa-kit: не удалось собрать входы воркспейса (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    workspaceCache = { at: Date.now(), folderPath, inputs: [...inputs] };
  }
  const rel = normRelPath(vscode.workspace.asRelativePath(current.uri, false));
  const text = current.getText();
  const idx = inputs.findIndex((i) => i.path === rel);
  // P2-44: тот же кап 512 КБ для открытого документа, что и для файлов корпуса.
  if (Buffer.byteLength(text, 'utf8') > MAX_DOC_BYTES) {
    if (idx >= 0) inputs.splice(idx, 1);
    const msg = `SA-Kit: файл ${rel} превышает лимит ${MAX_DOC_BYTES} байт и пропущен`;
    if (!announcedSkips.has(msg)) {
      announcedSkips.add(msg);
      output.appendLine(msg);
    }
    return inputs;
  }
  const cur = { path: rel, uri: current.uri, source: text };
  if (idx >= 0) inputs[idx] = cur;
  else inputs.push(cur);
  return inputs;
}

async function provideDefinition(
  doc: vscode.TextDocument,
  position: vscode.Position,
): Promise<vscode.Location[] | null> {
  if (!isLintable(doc)) return null;
  const found = tokenAtLine(doc.lineAt(position.line).text, position.character);
  if (!found) return null;
  const inputs = await collectWorkspaceInputs(doc);
  const decls = findDeclarationLocations(inputs, found.token);
  if (decls.length === 0) return null;
  const uriByPath = new Map(inputs.map((i) => [i.path, i.uri]));
  return decls.map(
    (d) =>
      new vscode.Location(
        uriByPath.get(d.path) ?? doc.uri,
        new vscode.Range(d.line, d.character, d.line, d.endCharacter),
      ),
  );
}

async function provideReferences(
  doc: vscode.TextDocument,
  position: vscode.Position,
  context: vscode.ReferenceContext,
): Promise<vscode.Location[] | null> {
  if (!isLintable(doc)) return null;
  const found = tokenAtLine(doc.lineAt(position.line).text, position.character);
  if (!found) return null;
  const inputs = await collectWorkspaceInputs(doc);
  const targetBase = baseId(found.token);
  const declKeys =
    context.includeDeclaration === false
      ? new Set(
          findDeclarationLocations(inputs, found.token).map(
            (d) => `${d.path}:${d.line}:${d.character}`,
          ),
        )
      : undefined;
  const locations: vscode.Location[] = [];
  for (const input of inputs) {
    const lines = input.source.split('\n');
    lines.forEach((line, lineIdx) => {
      const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
      for (const m of line.matchAll(re)) {
        if (baseId(m[0]) !== targetBase || m.index === undefined) continue;
        if (declKeys?.has(`${input.path}:${lineIdx}:${m.index}`)) continue;
        locations.push(
          new vscode.Location(
            input.uri,
            new vscode.Range(lineIdx, m.index, lineIdx, m.index + m[0].length),
          ),
        );
      }
    });
  }
  return locations.length > 0 ? locations : null;
}

/** Хэш содержимого входов для ключей кэша покрытия (P2-18.2). */
function inputsContentHash(inputs: { path: string; source: string }[]): string {
  let h = 5381;
  for (const input of inputs) {
    const s = `${input.path}\0${input.source}`;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ (s.charCodeAt(i) ?? 0)) >>> 0;
  }
  return `${inputs.length}:${h.toString(36)}`;
}

async function provideHover(
  doc: vscode.TextDocument,
  position: vscode.Position,
): Promise<vscode.Hover | null> {
  if (!isLintable(doc)) return null;
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  const cfg = buildConfig(folder?.uri.fsPath ?? '', doc.uri);
  const inputs = await collectWorkspaceInputs(doc);
  const rel = normRelPath(vscode.workspace.asRelativePath(doc.uri, false));
  const found = hoverForPosition(inputs, cfg, rel, {
    line: position.line,
    character: position.character,
  });
  if (!found) return null;
  const range = new vscode.Range(
    found.range.line,
    found.range.character,
    found.range.line,
    found.range.endCharacter,
  );
  if (found.kind === 'requirement') {
    const info = found.info;
    const md = new vscode.MarkdownString(
      [
        `**${info.id}**${info.title ? ` — ${info.title}` : ''}`,
        '',
        `Тип: ${info.type ?? '?'} · Статус: ${info.status ?? '?'}`,
        '',
        `Файл: \`${info.path}\` · Упоминаний: ${info.refs}`,
      ].join('\n'),
    );
    return new vscode.Hover(md, range);
  }
  return new vscode.Hover(
    new vscode.MarkdownString(
      '**Слово-туман (SA-STR-006)**: замените измеримым критерием, например «p95 < 300 мс» вместо «быстро».',
    ),
    range,
  );
}

function prepareRename(
  doc: vscode.TextDocument,
  position: vscode.Position,
): { range: vscode.Range; placeholder: string } {
  const found = tokenAtLine(doc.lineAt(position.line).text, position.character);
  if (!found) throw new Error('SA-Kit: позиция не на ID требования');
  return {
    range: new vscode.Range(
      position.line,
      found.index,
      position.line,
      found.index + found.token.length,
    ),
    placeholder: found.token,
  };
}

async function provideRenameEdits(
  doc: vscode.TextDocument,
  position: vscode.Position,
  newName: string,
): Promise<vscode.WorkspaceEdit> {
  const found = tokenAtLine(doc.lineAt(position.line).text, position.character);
  if (!found) throw new Error('SA-Kit: позиция не на ID требования');
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  const cfg = buildConfig(folder?.uri.fsPath ?? '', doc.uri);
  const inputs = await collectWorkspaceInputs(doc);
  const plan = planRename(inputs, found.token, newName, cfg);
  const uriByPath = new Map(inputs.map((i) => [i.path, i.uri]));
  const edit = new vscode.WorkspaceEdit();
  for (const file of plan.files) {
    const uri = uriByPath.get(file.path) ?? doc.uri;
    for (const e of file.edits) {
      edit.replace(uri, new vscode.Range(e.line, e.character, e.line, e.endCharacter), e.newText);
    }
  }
  // P2-45.2: как в LSP (P1-10), обновляем упоминания ID в коде/тестах, чтобы rename не рвал трассировку.
  const folderPath = folder?.uri.fsPath ?? '';
  if (folderPath) {
    const { refs: codeRefs, skippedLarge } = await findCodeReferencesDetailed(
      folderPath,
      baseId(found.token),
      cfg.exclude,
    );
    // P2-58: rename мог не увидеть упоминания в файлах за лимитом — озвучиваем в Output.
    if (skippedLarge.length > 0) {
      output.appendLine(
        `sa-kit: rename пропущен по лимиту размера: ${skippedLarge.map((f) => f.path).join(', ')}`,
      );
    }
    for (const ref of codeRefs) {
      const uri = vscode.Uri.joinPath(vscode.Uri.file(folderPath), ref.file);
      edit.replace(
        uri,
        new vscode.Range(ref.line, ref.character, ref.line, ref.endCharacter),
        newName + ref.token.slice(baseId(found.token).length),
      );
    }
    if (codeRefs.length > 0) {
      output.appendLine(
        `sa-kit: rename ${found.token} → ${newName} обновляет ${codeRefs.length} упоминаний в коде`,
      );
    }
  }
  return edit;
}

/** Дерево диагностик по правилам (F-07.4): группы по ruleId, листья — переход к месту. */
class DiagnosticsExplorerProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly emitter = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  refresh(): void {
    this.emitter.fire(undefined);
  }

  private groups(): Map<string, { uri: vscode.Uri; diag: vscode.Diagnostic }[]> {
    const groups = new Map<string, { uri: vscode.Uri; diag: vscode.Diagnostic }[]>();
    collection.forEach((uri, diags) => {
      for (const d of diags) {
        const rawCode = d.code;
        const code =
          typeof rawCode === 'string'
            ? rawCode
            : typeof rawCode === 'number'
              ? String(rawCode)
              : String(rawCode?.value ?? 'SA-STR-???');
        const list = groups.get(code) ?? [];
        list.push({ uri, diag: d });
        groups.set(code, list);
      }
    });
    return groups;
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: vscode.TreeItem): vscode.TreeItem[] {
    const groups = this.groups();
    if (!element) {
      return [...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([code, items]) => {
          const item = new vscode.TreeItem(code, vscode.TreeItemCollapsibleState.Expanded);
          item.description = `${items.length}`;
          item.id = `group:${code}`;
          item.contextValue = 'saKitGroup';
          return item;
        });
    }
    const code = String(element.id ?? '').replace(/^group:/, '');
    return (groups.get(code) ?? []).map(({ uri, diag }) => {
      const fileName = uri.path.split('/').pop() ?? uri.toString();
      const item = new vscode.TreeItem(
        `${fileName}:${diag.range.start.line + 1} ${diag.message}`,
        vscode.TreeItemCollapsibleState.None,
      );
      item.resourceUri = uri;
      item.command = {
        command: 'vscode.open',
        arguments: [uri, { selection: diag.range }],
        title: 'Открыть',
      };
      return item;
    });
  }
}

const diagnosticsExplorer = new DiagnosticsExplorerProvider();

async function extractSelectedToRequirement(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isLintable(editor.document)) {
    void vscode.window.showWarningMessage('SA-Kit: активный файл не является Markdown/AsciiDoc');
    return;
  }
  const doc = editor.document;
  const selection = editor.selection;
  const selected = doc.getText(selection).trim();
  if (!selected) {
    void vscode.window.showWarningMessage('SA-Kit: выделите текст формулировки для извлечения');
    return;
  }
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  const cfg = buildConfig(folder?.uri.fsPath ?? '', doc.uri);
  const inputs = await collectWorkspaceInputs(doc);
  const probePath = normRelPath(vscode.workspace.asRelativePath(doc.uri, false));
  const [generated] = planFixes([{ path: probePath, source: '' }], cfg, {
    onlyRule: 'SA-STR-001',
    workspaceInputs: inputs,
  });
  const newId = generated?.source.match(/^id:\s*(\S+)/m)?.[1] ?? 'US-001';
  const titleGuess = selected.split('\n')[0]?.slice(0, 60) ?? newId;
  const title = await vscode.window.showInputBox({
    prompt: 'Название нового требования',
    value: titleGuess,
  });
  if (!title) return;
  const newUri = vscode.Uri.joinPath(doc.uri, '..', `${newId}.md`);
  const content = [
    '---',
    `id: ${newId}`,
    'type: user-story',
    `title: ${JSON.stringify(title)}`,
    'status: draft',
    '---',
    '',
    `# ${title}`,
    '',
    selected,
    '',
    '## Критерии приёмки',
    '',
    '- AC1:',
    '',
    '## Негативный сценарий',
    '',
    'Ошибка ввода.',
    '',
  ].join('\n');
  const edit = new vscode.WorkspaceEdit();
  edit.createFile(newUri, { overwrite: false, contents: new TextEncoder().encode(content) });
  edit.replace(doc.uri, selection, `См. ${newId}.`);
  const ok = await vscode.workspace.applyEdit(edit);
  if (!ok) {
    void vscode.window.showErrorMessage('SA-Kit: не удалось извлечь требование');
    return;
  }
  void vscode.window.showInformationMessage(`SA-Kit: создано требование ${newId}`);
}

function scheduleLint(doc: vscode.TextDocument): void {
  const key = doc.uri.toString();
  const existing = timers.get(key);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    timers.delete(key);
    lintDocument(doc);
  }, 500);
  timers.set(key, timer);
}

export function activate(context: vscode.ExtensionContext): void {
  collection = vscode.languages.createDiagnosticCollection('sa-kit');
  output = vscode.window.createOutputChannel('SA-Kit');
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = 'saKit.lintFile';
  statusBar.text = '$(check) SA-Kit';

  const lensProvider: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: codeLensEmitter.event,
    async provideCodeLenses(doc: vscode.TextDocument): Promise<vscode.CodeLens[]> {
      if (!isLintable(doc)) return [];
      const lenses: vscode.CodeLens[] = [];
      const score = lastScores.get(doc.uri.toString());
      if (score !== undefined) {
        lenses.push(
          new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), {
            command: 'saKit.lintFile',
            title: `SA-Kit: score ${score}`,
          }),
        );
      }
      try {
        const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
        const folderPath = folder?.uri.fsPath ?? '';
        const cfg = buildConfig(folderPath, doc.uri);
        const inputs = await collectWorkspaceInputs(doc);
        const index = buildRequirementIndex(inputs, cfg);
        const coverageKey = `${folderPath}|${inputsContentHash(inputs)}`;
        if (coverageCache?.key !== coverageKey) {
          const report = await traceRequirements({
            rootDir: folderPath,
            requirementIds: [...index.keys()],
            exclude: cfg.exclude,
          });
          coverageCache = { key: coverageKey, report };
        }
        const byId = new Map(
          coverageCache.report.requirements.map(
            (r) => [r.id, new Set(r.refs.map((x) => x.testName ?? x.file)).size] as const,
          ),
        );
        const parsed = parseDocument(vscode.workspace.asRelativePath(doc.uri, false), doc.getText());
        for (const heading of parsed.headings) {
          const m = heading.text.match(HEADING_ID_RE);
          if (!m?.[0]) continue;
          const id = m[0].split('.')[0] ?? m[0];
          if (!index.has(id)) continue;
          lenses.push(
            new vscode.CodeLens(new vscode.Range(heading.line - 1, 0, heading.line - 1, 0), {
              command: 'saKit.lintFile',
              title: `Покрыто тестами: ${byId.get(id) ?? 0}`,
            }),
          );
        }
      } catch {
        // CodeLens покрытия — best-effort, не падаем в редакторе
      }
      return lenses;
    },
  };

  context.subscriptions.push(
    collection,
    output,
    statusBar,
    codeLensEmitter,
    ...LANGUAGE_IDS.flatMap((language) => {
      const selector: vscode.DocumentSelector = { language, scheme: 'file' };
      return [
        vscode.languages.registerCodeLensProvider(selector, lensProvider),
        vscode.languages.registerCodeActionsProvider(selector, { provideCodeActions: provideQuickFixes }, {
          providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
        }),
        vscode.languages.registerDefinitionProvider(selector, { provideDefinition }),
        vscode.languages.registerReferenceProvider(selector, { provideReferences }),
        vscode.languages.registerHoverProvider(selector, { provideHover }),
        vscode.languages.registerRenameProvider(selector, { provideRenameEdits, prepareRename }),
      ];
    }),
    vscode.commands.registerCommand('saKit.lintFile', () => {
      const doc = vscode.window.activeTextEditor?.document;
      if (!doc || !isLintable(doc)) {
        void vscode.window.showWarningMessage('SA-Kit: активный файл не является Markdown/AsciiDoc');
        return;
      }
      lintDocument(doc, true);
    }),
    vscode.commands.registerCommand('saKit.lintWorkspace', () => lintWorkspace()),
    vscode.window.registerTreeDataProvider('saKit.diagnosticsExplorer', diagnosticsExplorer),
    vscode.commands.registerCommand('saKit.extractRequirement', () => extractSelectedToRequirement()),
    vscode.commands.registerCommand('saKit.reviewWithHostModel', async () => {
      const doc = vscode.window.activeTextEditor?.document;
      if (!doc || !isLintable(doc)) {
        void vscode.window.showWarningMessage('SA-Kit: активный файл не является Markdown/AsciiDoc');
        return;
      }
      let models: readonly vscode.LanguageModelChat[] = [];
      try {
        models = await vscode.lm.selectChatModels({ vendor: 'copilot' });
        if (models.length === 0) models = await vscode.lm.selectChatModels();
      } catch {
        models = [];
      }
      const model = models[0];
      if (!model) {
        void vscode.window.showWarningMessage(
          'SA-Kit: языковая модель хоста недоступна (нужна регистрация провайдера, например Copilot)',
        );
        return;
      }
      const source = doc.getText();
      const relPath = vscode.workspace.asRelativePath(doc.uri, false);
      const parsed = parseDocument(relPath, source);
      let review: Awaited<ReturnType<typeof reviewWithHostModel>>;
      try {
        review = await reviewWithHostModel(
          { id: parsed.frontmatter?.id ?? null, path: relPath, source },
          async (prompt) => {
            const response = await model.sendRequest(
              [vscode.LanguageModelChatMessage.User(prompt)],
              {},
              new vscode.CancellationTokenSource().token,
            );
            let text = '';
            for await (const chunk of response.text) {
              text += chunk;
            }
            return text;
          },
        );
      } catch (err) {
        void vscode.window.showErrorMessage(
          `SA-Kit: не удалось разобрать ответ модели (${err instanceof Error ? err.message : String(err)})`,
        );
        return;
      }
      const semanticDiags = review.diagnostics.map(toVsDiagnostic);
      const structural = (collection.get(doc.uri) ?? []).filter(
        (d) => !String(d.code ?? '').startsWith('SA-SEM-'),
      );
      collection.set(doc.uri, [...structural, ...semanticDiags]);
      output.appendLine(
        `${relPath}: host-model принял ${review.accepted}, отброшено ${review.dropped}`,
      );
      void vscode.window.showInformationMessage(
        `SA-Kit: семантика хоста — принято ${review.accepted}, отброшено цитат ${review.dropped}`,
      );
    }),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (isLintable(doc)) lintDocument(doc);
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      workspaceCache = undefined;
      coverageCache = undefined;
      if (isLintable(doc)) void lintDocument(doc);
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (isLintable(e.document)) scheduleLint(e.document);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      workspaceCache = undefined;
      collection.delete(doc.uri);
      lastScores.delete(doc.uri.toString());
      const key = doc.uri.toString();
      const timer = timers.get(key);
      if (timer) {
        clearTimeout(timer);
        timers.delete(key);
      }
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      updateStatusBar(editor?.document, undefined);
    }),
  );

  // P2-18.2: правки кода/тестов (watched files) сбрасывают кэши покрытия и входов.
  const watcher = vscode.workspace.createFileSystemWatcher(
    '**/*.{md,ts,tsx,js,jsx,mjs,cjs,py,feature,rs,kt,kts,php,java,cs,go}',
  );
  const resetCaches = (): void => {
    coverageCache = undefined;
    workspaceCache = undefined;
    // P2-45.2: покрытие могло измениться — перерендерить CodeLens сразу, а не ждать следующего lint.
    codeLensEmitter.fire();
  };
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(resetCaches),
    watcher.onDidCreate(resetCaches),
    watcher.onDidDelete(resetCaches),
  );

  for (const doc of vscode.workspace.textDocuments) {
    if (isLintable(doc)) lintDocument(doc);
  }
  statusBar.show();
}

export function deactivate(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
}
