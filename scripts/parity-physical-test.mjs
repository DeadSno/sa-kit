#!/usr/bin/env node
/**
 * P1-69.2: физический паритет каналов по документу >512 КБ.
 * Один и тот же .md (600+ КБ) проверяется через настоящие:
 *   - CLI: dist/cli/index.js lint big.md --format json
 *   - MCP: dist/mcp/server.js sa_lint_structural { path: 'big.md' }
 *   - LSP: dist/lsp/server.js initialize + didOpen -> publishDiagnostics
 * Ожидание: файл режется на #chunk-N во всех трёх каналах, набор ruleId совпадает.
 * Использование: npm run build && node scripts/parity-physical-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cliPath = join(repoRoot, 'dist', 'cli', 'index.js');
const mcpPath = join(repoRoot, 'dist', 'mcp', 'server.js');
const lspPath = join(repoRoot, 'dist', 'lsp', 'server.js');
for (const p of [cliPath, mcpPath, lspPath]) {
  if (!existsSync(p)) {
    console.error(`parity-physical-test: нет ${p} — сначала npm run build`);
    process.exit(2);
  }
}

function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

// Фикстура: 7 разделов по ~85 КБ (в сумме > 512 000 байт), нарушение в каждом.
const fm = '---\nid: US-900\ntype: user-story\ntitle: Большой документ\nstatus: draft\n---\n';
const pad = 'Служебный текст раздела для объёма. '.repeat(30).repeat(80);
let body = '# Большой документ\n\n';
for (let i = 1; i <= 7; i++) {
  body += `## Раздел ${i}\n\n${pad}\n\nПользователь должен быстро входить в систему.\n\n`;
}
const bigSource = `${fm}\n${body}`;
if (Buffer.byteLength(bigSource, 'utf8') <= 512_000) {
  throw new Error('фикстура не превышает лимит 512000 байт');
}

const root = mkdtempSync(join(tmpdir(), 'sa-kit-parity-'));
writeFileSync(join(root, 'sa-kit.config.json'), JSON.stringify({ include: ['*.md'] }), 'utf8');
writeFileSync(join(root, 'big.md'), bigSource, 'utf8');

const sortedIds = (ids) => [...new Set(ids)].sort();
const ruleIdsFromReport = (report) =>
  sortedIds(
    (report.files ?? []).flatMap((f) => (f.diagnostics ?? []).map((d) => d.ruleId)),
  );

let cliIds = [];
let mcpIds = [];
let lspIds = [];
let cliFiles = [];
let mcpFiles = [];
let lspCodes = [];

try {
  // --- CLI ---
  const cliRun = spawnSync(
    process.execPath,
    [cliPath, 'lint', 'big.md', '--format', 'json'],
    { cwd: root, encoding: 'utf8' },
  );
  let cliReport;
  try {
    cliReport = JSON.parse(cliRun.stdout);
  } catch {
    throw new Error(`CLI не вернул JSON: ${cliRun.stdout.slice(0, 200)} ${cliRun.stderr.slice(0, 200)}`);
  }
  cliIds = ruleIdsFromReport(cliReport);
  cliFiles = (cliReport.files ?? []).map((f) => f.path);

  // --- MCP (stdio, newline-delimited JSON-RPC) ---
  const mcpChild = spawn(process.execPath, [mcpPath], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let mcpBuf = '';
  const mcpResponses = new Map();
  mcpChild.stdout.on('data', (c) => {
    mcpBuf += c.toString('utf8');
    const lines = mcpBuf.split('\n');
    mcpBuf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined) mcpResponses.set(msg.id, msg);
      } catch {
        // stderr/notification-шум пропускаем
      }
    }
  });
  const mcpSend = (msg) => mcpChild.stdin.write(`${JSON.stringify(msg)}\n`);
  const mcpWait = async (id, timeoutMs = 20000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (mcpResponses.has(id)) return mcpResponses.get(id);
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`MCP timeout id=${id}`);
  };
  try {
    mcpSend({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'parity-probe', version: '0.0.1' },
      },
    });
    await mcpWait(1);
    mcpSend({ jsonrpc: '2.0', method: 'notifications/initialized' });
    mcpSend({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'sa_lint_structural', arguments: { path: 'big.md' } },
    });
    const mcpResp = await mcpWait(2);
    if (mcpResp.result?.isError) {
      throw new Error(`MCP isError: ${mcpResp.result?.content?.[0]?.text ?? ''}`);
    }
    const mcpReport =
      mcpResp.result?.structuredContent ??
      JSON.parse(mcpResp.result?.content?.[0]?.text ?? '{}');
    mcpIds = ruleIdsFromReport(mcpReport);
    mcpFiles = (mcpReport.files ?? []).map((f) => f.path);
  } finally {
    mcpChild.kill();
  }

  // --- LSP (stdio, Content-Length framing) ---
  const lspChild = spawn(process.execPath, [lspPath], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let lspBuf = Buffer.alloc(0);
  const lspMessages = [];
  lspChild.stdout.on('data', (chunk) => {
    lspBuf = Buffer.concat([lspBuf, chunk]);
    for (;;) {
      const headerEnd = lspBuf.indexOf('\r\n\r\n');
      if (headerEnd < 0) break;
      const header = lspBuf.subarray(0, headerEnd).toString('utf8');
      const len = Number(/Content-Length: (\d+)/i.exec(header)?.[1] ?? NaN);
      if (!Number.isFinite(len) || lspBuf.length < headerEnd + 4 + len) break;
      const body = lspBuf.subarray(headerEnd + 4, headerEnd + 4 + len).toString('utf8');
      lspMessages.push(JSON.parse(body));
      lspBuf = lspBuf.subarray(headerEnd + 4 + len);
    }
  });
  const lspSend = (obj) => {
    const data = JSON.stringify(obj);
    lspChild.stdin.write(`Content-Length: ${Buffer.byteLength(data)}\r\n\r\n${data}`);
  };
  const lspWait = async (predicate, label, from = 0, timeoutMs = 20000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = lspMessages.slice(from).find(predicate);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`LSP timeout: ${label}`);
  };
  try {
    const bigPath = join(root, 'big.md');
    const bigUri = pathToFileURL(bigPath).href;
    lspSend({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        processId: null,
        rootUri: pathToFileURL(root).href,
        capabilities: {},
        workspaceFolders: [{ uri: pathToFileURL(root).href, name: 'parity' }],
      },
    });
    await lspWait((m) => m.id === 1, 'initialize');
    lspSend({ jsonrpc: '2.0', method: 'initialized', params: {} });
    const mark = lspMessages.length;
    lspSend({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: bigUri,
          languageId: 'markdown',
          version: 1,
          text: bigSource,
        },
      },
    });
    const diagMsg = await lspWait(
      (m) =>
        m.method === 'textDocument/publishDiagnostics' &&
        m.params?.uri === bigUri &&
        (m.params?.diagnostics ?? []).length > 0,
      'publishDiagnostics (big.md)',
      mark,
    );
    lspCodes = (diagMsg.params.diagnostics ?? []).map((d) => d.code).filter(Boolean);
    lspIds = sortedIds(lspCodes.filter((c) => c !== 'SA-KIT-LARGE'));
    lspSend({ jsonrpc: '2.0', id: 2, method: 'shutdown', params: null });
    await lspWait((m) => m.id === 2, 'shutdown');
    lspSend({ jsonrpc: '2.0', method: 'exit', params: null });
  } finally {
    lspChild.kill();
  }

  check(
    'P1-69.2: CLI режет >512 КБ .md на #chunk-N и находит нарушения',
    cliFiles.length > 1 && cliFiles.every((p) => p.startsWith('big.md#chunk-')) && cliIds.length > 0,
    `files=${cliFiles.length} rules=${cliIds.join(',')}`,
  );
  check(
    'P1-69.2: MCP sa_lint_structural режет >512 КБ .md на #chunk-N и находит те же нарушения',
    mcpFiles.length > 1 &&
      mcpFiles.every((p) => p.startsWith('big.md#chunk-')) &&
      mcpIds.length > 0,
    `files=${mcpFiles.length} rules=${mcpIds.join(',')}`,
  );
  check(
    'P1-69.2: LSP didOpen >512 КБ .md даёт диагностики по частям + SA-KIT-LARGE',
    lspIds.length > 0 && lspCodes.includes('SA-KIT-LARGE'),
    `rules=${lspIds.join(',')} codes=${lspCodes.length}`,
  );
  check(
    'P1-69.2: набор ruleId одинаков в CLI, MCP и LSP',
    JSON.stringify(cliIds) === JSON.stringify(mcpIds) &&
      JSON.stringify(cliIds) === JSON.stringify(lspIds),
    `CLI=[${cliIds.join(',')}] MCP=[${mcpIds.join(',')}] LSP=[${lspIds.join(',')}]`,
  );
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log(process.exitCode ? 'PARITY PHYSICAL TEST: FAIL' : 'PARITY PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
