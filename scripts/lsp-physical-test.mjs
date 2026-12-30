#!/usr/bin/env node
/**
 * Физический тест LSP: НАСТОЯЩИЙ процесс dist/lsp/server.js по stdio,
 * настоящий JSON-RPC с Content-Length framing (initialize → didOpen →
 * publishDiagnostics → codeAction → references → shutdown/exit).
 * Использование: pnpm build && node scripts/lsp-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const serverPath = join(repoRoot, 'dist', 'lsp', 'server.js');
if (!existsSync(serverPath)) {
  console.error('lsp-physical-test: нет dist/lsp/server.js — сначала pnpm build');
  process.exit(2);
}

const child = spawn('node', [serverPath], { cwd: repoRoot, stdio: ['pipe', 'pipe', 'pipe'] });
let buffer = Buffer.alloc(0);
const messages = [];
child.stdout.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd < 0) break;
    const header = buffer.subarray(0, headerEnd).toString('utf8');
    const len = Number(/Content-Length: (\d+)/i.exec(header)?.[1] ?? NaN);
    if (!Number.isFinite(len) || buffer.length < headerEnd + 4 + len) break;
    const body = buffer.subarray(headerEnd + 4, headerEnd + 4 + len).toString('utf8');
    messages.push(JSON.parse(body));
    buffer = buffer.subarray(headerEnd + 4 + len);
  }
});
child.stderr.on('data', (chunk) => process.stderr.write(`[lsp stderr] ${chunk}`));

function send(obj) {
  const data = JSON.stringify(obj);
  child.stdin.write(`Content-Length: ${Buffer.byteLength(data)}\r\n\r\n${data}`);
}
let nextId = 1;
function request(method, params) {
  const id = nextId++;
  send({ jsonrpc: '2.0', id, method, params });
  return id;
}
function notify(method, params) {
  send({ jsonrpc: '2.0', method, params });
}
async function waitFor(predicate, label, fromIndex = 0, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = messages.slice(fromIndex).find(predicate);
    if (found) return found;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`timeout: ${label}`);
}
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

try {
  const initId = request('initialize', {
    processId: null,
    rootUri: pathToFileURL(repoRoot).href,
    capabilities: {},
    workspaceFolders: [{ uri: pathToFileURL(repoRoot).href, name: 'sa-kit' }],
  });
  notify('initialized', {});
  const init = await waitFor((m) => m.id === initId, 'initialize result');
  check(
    'initialize: capabilities + serverInfo',
    !!init.result?.capabilities?.codeActionProvider && init.result?.serverInfo?.name === 'sa-kit-lsp',
    `sync=${init.result?.capabilities?.textDocumentSync}`,
  );

  const badPath = join(repoRoot, 'spec', 'examples', 'bad', 'auth-login.md');
  const badUri = pathToFileURL(badPath).href;
  const badText = readFileSync(badPath, 'utf8');
  const mark1 = messages.length;
  notify('textDocument/didOpen', {
    textDocument: { uri: badUri, languageId: 'markdown', version: 1, text: badText },
  });
  const diagNotif = await waitFor(
    (m) => m.method === 'textDocument/publishDiagnostics' && m.params?.uri === badUri,
    'publishDiagnostics (bad)',
    mark1,
  );
  const codes = (diagNotif.params.diagnostics ?? []).map((d) => d.code);
  check(
    'didOpen → publishDiagnostics содержит SA-STR-004/007',
    codes.includes('SA-STR-004') && codes.includes('SA-STR-007'),
    codes.join(', '),
  );

  const diag007 = diagNotif.params.diagnostics.find((d) => d.code === 'SA-STR-007');
  const actionId = request('textDocument/codeAction', {
    textDocument: { uri: badUri },
    range: diag007.range,
    context: { diagnostics: [diag007] },
  });
  const actionResp = await waitFor((m) => m.id === actionId, 'codeAction result');
  const newText = actionResp.result?.[0]?.edit?.changes?.[badUri]?.[0]?.newText ?? '';
  const actionRange = actionResp.result?.[0]?.edit?.changes?.[badUri]?.[0]?.range;
  check(
    'codeAction: QuickFix добавляет критерии приёмки минимальной правкой (не весь документ)',
    newText.includes('## Критерии приёмки') &&
      actionRange !== undefined &&
      actionRange.start.line > 0,
    `title=${actionResp.result?.[0]?.title ?? '(нет)'} range=${JSON.stringify(actionRange)}`,
  );

  // F-40: executeCommandProvider зарегистрирован, code action запускает semantic review,
  // а при выключенной семантике клиент получает graceful уведомление (без падения).
  const execCaps = init.result?.capabilities?.executeCommandProvider?.commands ?? [];
  const semanticAction = (actionResp.result ?? []).find(
    (a) => a.command?.command === 'sa-kit.semanticReview',
  );
  const execId = request('workspace/executeCommand', {
    command: 'sa-kit.semanticReview',
    arguments: [{ uri: badUri }],
  });
  await waitFor((m) => m.id === execId, 'executeCommand result', 0, 20000);
  // Уведомление сервер шлёт до ответа на executeCommand — ищем с начала потока.
  const showMessage = await waitFor(
    (m) => m.method === 'window/showMessage',
    'window/showMessage после semantic review',
    0,
  );
  check(
    'F-40: capabilities.executeCommandProvider + code action + graceful degradation (off)',
    execCaps.includes('sa-kit.semanticReview') &&
      semanticAction !== undefined &&
      semanticAction.title.includes('semantic review') &&
      typeof showMessage.params?.message === 'string',
    `commands=${execCaps.join(',')} message=${String(showMessage.params?.message ?? '').slice(0, 100)}`,
  );

  // F-07.1: workspace/symbol по ID требований
  const wsSymId = request('workspace/symbol', { query: 'US-001' });
  const wsSymResp = await waitFor((m) => m.id === wsSymId, 'workspace/symbol result');
  check(
    'F-07.1: workspace/symbol находит US-001',
    (wsSymResp.result ?? []).some((s) => s.name === 'US-001'),
    `symbols=${(wsSymResp.result ?? []).length}`,
  );

  // F-07.3: completion ID требований
  const compId = request('textDocument/completion', {
    textDocument: { uri: badUri },
    position: { line: 0, character: 0 },
  });
  const compResp = await waitFor((m) => m.id === compId, 'completion result');
  const compItems = Array.isArray(compResp.result) ? compResp.result : compResp.result?.items ?? [];
  check(
    'F-07.3: completion предлагает ID US-001',
    compItems.some((i) => i.label === 'US-001'),
    `items=${compItems.length}`,
  );

  const portfolioPath = join(repoRoot, 'spec', 'examples', 'portfolio', 'US-001-timeslot.md');
  const portfolioUri = pathToFileURL(portfolioPath).href;
  notify('textDocument/didOpen', {
    textDocument: {
      uri: portfolioUri,
      languageId: 'markdown',
      version: 1,
      text: readFileSync(portfolioPath, 'utf8'),
    },
  });
  const refId = request('textDocument/references', {
    textDocument: { uri: portfolioUri },
    position: { line: 10, character: 4 },
    context: { includeDeclaration: true },
  });
  const refResp = await waitFor((m) => m.id === refId, 'references result');
  const locations = refResp.result ?? [];
  check('references: US-001 находится в ≥2 местах', locations.length >= 2, `locations=${locations.length}`);

  const defId = request('textDocument/definition', {
    textDocument: { uri: portfolioUri },
    position: { line: 10, character: 4 },
  });
  const defResp = await waitFor((m) => m.id === defId, 'definition result');
  const defLocations = defResp.result ?? [];
  check(
    'definition: US-001 разрешается в объявление',
    defLocations.some((l) => String(l.uri).includes('US-001-timeslot')),
    `locations=${defLocations.length}`,
  );

  const hoverId = request('textDocument/hover', {
    textDocument: { uri: portfolioUri },
    position: { line: 10, character: 4 },
  });
  const hoverResp = await waitFor((m) => m.id === hoverId, 'hover result');
  const hoverValue = hoverResp.result?.contents?.value ?? '';
  check(
    'hover: карточка требования с названием и статусом',
    hoverValue.includes('US-001') && hoverValue.includes('Выбор временного слота'),
    hoverValue.split('\n')[0] ?? '',
  );

  // F-07.2: CodeLens «Покрыто тестами: N» на заголовке требования
  const lensId = request('textDocument/codeLens', {
    textDocument: { uri: portfolioUri },
  });
  const lensResp = await waitFor((m) => m.id === lensId, 'codeLens result');
  check(
    'F-07.2: codeLens показывает покрытие тестами на заголовке US-001',
    (lensResp.result ?? []).some((l) => String(l.command?.title ?? '').includes('Покрыто тестами')),
    `lenses=${(lensResp.result ?? []).length} titles=${(lensResp.result ?? []).map((l) => l.command?.title).join('|')}`,
  );

  const symId = request('textDocument/documentSymbol', {
    textDocument: { uri: portfolioUri },
  });
  const symResp = await waitFor((m) => m.id === symId, 'documentSymbol result');
  const symbols = symResp.result ?? [];
  check(
    'documentSymbol: H1 US-001 виден в outline',
    symbols.some((s) => String(s.name).includes('US-001')),
    `symbols=${symbols.length}`,
  );

  const prepId = request('textDocument/prepareRename', {
    textDocument: { uri: portfolioUri },
    position: { line: 10, character: 4 },
  });
  const prepResp = await waitFor((m) => m.id === prepId, 'prepareRename result');
  check(
    'prepareRename: placeholder US-001 с диапазоном',
    prepResp.result?.placeholder === 'US-001' && !!prepResp.result?.range,
    `placeholder=${prepResp.result?.placeholder ?? '(нет)'}`,
  );

  const renameId = request('textDocument/rename', {
    textDocument: { uri: portfolioUri },
    position: { line: 10, character: 4 },
    newName: 'US-009',
  });
  const renameResp = await waitFor((m) => m.id === renameId, 'rename result');
  const renameEdits = renameResp.result?.changes?.[portfolioUri] ?? [];
  check(
    'rename US-001→US-009: правки по корпусу, все в US-009',
    renameEdits.length > 0 && renameEdits.every((e) => e.newText === 'US-009'),
    `files=${Object.keys(renameResp.result?.changes ?? {}).length} edits=${renameEdits.length}`,
  );

  // P1-10: rename обновляет упоминания ID в коде/тестах, а не только markdown
  const codeRefPath = join(repoRoot, 'tests', 'fixtures', '__lsp_rename_code_ref.ts');
  const codeRefUri = pathToFileURL(codeRefPath).href;
  const { writeFileSync, rmSync } = await import('node:fs');
  writeFileSync(codeRefPath, '// covers US-001 in code\n', 'utf8');
  try {
    const codeRenameId = request('textDocument/rename', {
      textDocument: { uri: portfolioUri },
      position: { line: 10, character: 4 },
      newName: 'US-009',
    });
    const codeRenameResp = await waitFor((m) => m.id === codeRenameId, 'rename with code refs');
    const codeEdits = codeRenameResp.result?.changes?.[codeRefUri] ?? [];
    check(
      'P1-10: rename US-001→US-009 обновляет упоминание в .ts-тесте',
      codeEdits.length === 1 && codeEdits[0]?.newText === 'US-009',
      `edits=${codeEdits.length}`,
    );
  } finally {
    rmSync(codeRefPath, { force: true });
  }

  const clashId = request('textDocument/rename', {
    textDocument: { uri: portfolioUri },
    position: { line: 10, character: 4 },
    newName: 'US-005',
  });
  const clashResp = await waitFor((m) => m.id === clashId, 'rename collision result');
  check(
    'rename в существующий US-005 отклоняется с ошибкой',
    !!clashResp.error,
    `error=${clashResp.error?.message ?? '(нет)'}`,
  );

  const foldId = request('textDocument/foldingRange', {
    textDocument: { uri: portfolioUri },
  });
  const foldResp = await waitFor((m) => m.id === foldId, 'foldingRange result');
  check(
    'foldingRange: разделы документа сворачиваются',
    (foldResp.result ?? []).some((r) => r.startLine === 10),
    `ranges=${(foldResp.result ?? []).length}`,
  );

  const tcPath = join(repoRoot, 'tests', 'fixtures', 'test-cases.md');
  const tcUri = pathToFileURL(tcPath).href;
  notify('textDocument/didOpen', {
    textDocument: { uri: tcUri, languageId: 'markdown', version: 1, text: readFileSync(tcPath, 'utf8') },
  });
  const tcRenameId = request('textDocument/rename', {
    textDocument: { uri: tcUri },
    position: { line: 13, character: 5 },
    newName: 'TC-099',
  });
  const tcResp = await waitFor((m) => m.id === tcRenameId, 'TC rename result');
  const tcEdits = tcResp.result?.changes?.[tcUri] ?? [];
  check(
    'rename TC-001→TC-099: правки в файле тест-кейсов',
    tcEdits.length >= 2 && tcEdits.every((e) => e.newText === 'TC-099'),
    `edits=${tcEdits.length} error=${tcResp.error?.message ?? '(нет)'}`,
  );

  const linkDocUri = pathToFileURL(join(repoRoot, 'spec', 'examples', 'portfolio', 'link-check.md')).href;
  notify('textDocument/didOpen', {
    textDocument: {
      uri: linkDocUri,
      languageId: 'markdown',
      version: 1,
      text: '# T\n\nСм. UC-OP-01 и [FR-01](FR-01-timeslot.md).\n',
    },
  });
  const docLinkId = request('textDocument/documentLink', {
    textDocument: { uri: linkDocUri },
  });
  const docLinkResp = await waitFor((m) => m.id === docLinkId, 'documentLink result');
  const docLinks = docLinkResp.result ?? [];
  check(
    'documentLink: токен и markdown-ссылка ведут на объявления',
    docLinks.some((l) => String(l.target).includes('UC-OP-01-purchase')) &&
      docLinks.some((l) => String(l.target).includes('FR-01-timeslot')),
    `links=${docLinks.length}`,
  );

  // P0-9: quick-fix SA-STR-001 на новом документе не должен дублировать US-001 из корпуса
  const freshUri = pathToFileURL(join(repoRoot, 'spec', 'examples', 'p0-9-fresh.md')).href;
  const markFresh = messages.length;
  notify('textDocument/didOpen', {
    textDocument: {
      uri: freshUri,
      languageId: 'markdown',
      version: 1,
      text: '# Свежая история\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n',
    },
  });
  const freshDiag = await waitFor(
    (m) =>
      m.method === 'textDocument/publishDiagnostics' &&
      m.params?.uri === freshUri &&
      (m.params.diagnostics ?? []).some((d) => d.code === 'SA-STR-001'),
    'publishDiagnostics SA-STR-001 (fresh)',
    markFresh,
  );
  const diag001 = freshDiag.params.diagnostics.find((d) => d.code === 'SA-STR-001');
  const freshActionId = request('textDocument/codeAction', {
    textDocument: { uri: freshUri },
    range: diag001.range,
    context: { diagnostics: [diag001] },
  });
  const freshResp = await waitFor((m) => m.id === freshActionId, 'codeAction SA-STR-001 (fresh)');
  const freshText = freshResp.result?.[0]?.edit?.changes?.[freshUri]?.[0]?.newText ?? '';
  const generatedId = /id: (US-\d+)/.exec(freshText)?.[1];
  const generatedNum = generatedId ? Number(generatedId.slice(3)) : 0;
  check(
    'P0-9: quick-fix учитывает воркспейс — сгенерирован свободный ID, не US-001',
    generatedNum > 20,
    `generated=${generatedId ?? '(нет)'}`,
  );

  const badLines = badText.split('\n').length - 1;
  const markChange = messages.length;
  notify('textDocument/didChange', {
    textDocument: { uri: badUri, version: 2 },
    contentChanges: [
      {
        range: {
          start: { line: badLines, character: 0 },
          end: { line: badLines, character: 0 },
        },
        text: '## Критерии приёмки\n\n- AC1: Проверяемо.\n',
      },
    ],
  });
  const afterChange = await waitFor(
    (m) =>
      m.method === 'textDocument/publishDiagnostics' &&
      m.params?.uri === badUri &&
      !(m.params.diagnostics ?? []).some((d) => d.code === 'SA-STR-007'),
    'publishDiagnostics after incremental change',
    markChange,
  );
  check(
    'incremental didChange: SA-STR-007 исчез после вставки раздела',
    true,
    `diagnostics=${afterChange.params.diagnostics.length}`,
  );

  // P1-12.4: includeDeclaration=false убирает объявления из references
  const noDeclId = request('textDocument/references', {
    textDocument: { uri: portfolioUri },
    position: { line: 10, character: 4 },
    context: { includeDeclaration: false },
  });
  const noDeclResp = await waitFor((m) => m.id === noDeclId, 'references without declarations');
  check(
    'P1-12.4: includeDeclaration=false исключает объявление US-001 из references',
    (noDeclResp.result ?? []).length < locations.length &&
      (noDeclResp.result ?? []).every(
        (l) => !String(l.uri).includes('US-001-timeslot') || l.range.start.line !== 10,
      ),
    `withDecl=${locations.length} withoutDecl=${(noDeclResp.result ?? []).length}`,
  );

  // P1-12.1: workspace/didChangeWatchedFiles инвалидирует просканированный индекс
  const watchedMark = messages.length;
  notify('workspace/didChangeWatchedFiles', { changes: [] });
  const watchedResp = await waitFor(
    (m) =>
      m.method === 'textDocument/publishDiagnostics' && m.params?.uri === badUri,
    'publishDiagnostics after didChangeWatchedFiles',
    watchedMark,
  );
  check(
    'P1-12.1: didChangeWatchedFiles вызывает перевалидацию',
    (watchedResp.params.diagnostics ?? []).length > 0,
  );

  // P1-52.2: открытый файл >512 КБ получает видимую диагностику, а не молчаливый пропуск
  const bigPath = join(repoRoot, 'spec', 'examples', '__p152-big.md');
  const bigUri = pathToFileURL(bigPath).href;
  writeFileSync(bigPath, `# Big\n\n${'x'.repeat(600_000)}\n`, 'utf8');
  try {
    const markBig = messages.length;
    notify('textDocument/didOpen', {
      textDocument: {
        uri: bigUri,
        languageId: 'markdown',
        version: 1,
        text: readFileSync(bigPath, 'utf8'),
      },
    });
    const bigDiag = await waitFor(
      (m) =>
        m.method === 'textDocument/publishDiagnostics' &&
        m.params?.uri === bigUri &&
        (m.params.diagnostics ?? []).some((d) => d.code === 'SA-KIT-LARGE'),
      'publishDiagnostics SA-KIT-LARGE (big file)',
      markBig,
    );
    check(
      'P1-52.2: файл >512 КБ → диагностика SA-KIT-LARGE',
      bigDiag.params.diagnostics.some((d) => d.code === 'SA-KIT-LARGE'),
      `diagnostics=${bigDiag.params.diagnostics.length}`,
    );
  } finally {
    rmSync(bigPath, { force: true });
  }

  const shutdownId = request('shutdown', null);
  const shutdownResp = await waitFor((m) => m.id === shutdownId, 'shutdown result');
  check('shutdown: result null', shutdownResp.result === null);
  notify('exit', undefined);
  const exitCode = await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolvePromise(null);
    }, 10000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolvePromise(code);
    });
  });
  check('exit после shutdown: код процесса 0', exitCode === 0, `code=${exitCode}`);
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  child.kill('SIGKILL');
  process.exitCode = 1;
}

console.log(process.exitCode ? 'LSP PHYSICAL TEST: FAIL' : 'LSP PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
