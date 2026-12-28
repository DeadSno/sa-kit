#!/usr/bin/env node
/**
 * Физический тест P2-71: каналы при cwd != rootDir воркспейса.
 * LSP (stdio, cwd=repoRoot, rootUri=temp) и MCP (stdio с SA_KIT_ROOT_DIR=temp,
 * cwd=repoRoot): SA-STR-011 разрешает ссылки от корня воркспейса.
 * Плюс выборочная перепроверка security-контуров: confinement пути MCP и
 * HTTP-токен MCP (без токена — 401).
 * Использование: pnpm build && node scripts/rootdir-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const lspServer = join(repoRoot, 'dist', 'lsp', 'server.js');
const mcpServer = join(repoRoot, 'dist', 'mcp', 'server.js');
if (!existsSync(lspServer) || !existsSync(mcpServer)) {
  console.error('rootdir-physical-test: нет собранных серверов — сначала pnpm build');
  process.exit(2);
}

function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-rootdir-'));
const proj = join(tmp, 'proj');
mkdirSync(join(proj, 'spec'), { recursive: true });
const aText =
  '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\n[other](other.md) и [missing](missing.md)\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка.\n';
writeFileSync(join(proj, 'spec', 'a.md'), aText, 'utf8');
writeFileSync(join(proj, 'spec', 'other.md'), '# O\n\nТекст.\n', 'utf8');

try {
  // --- LSP: процесс cwd=repoRoot, rootUri=temp-проекта ---
  const child = spawn('node', [lspServer], { cwd: repoRoot, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = Buffer.alloc(0);
  const messages = [];
  child.stdout.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) break;
      const len = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, headerEnd).toString())?.[1] ?? NaN);
      if (!Number.isFinite(len) || buffer.length < headerEnd + 4 + len) break;
      messages.push(JSON.parse(buffer.subarray(headerEnd + 4, headerEnd + 4 + len).toString()));
      buffer = buffer.subarray(headerEnd + 4 + len);
    }
  });
  child.stderr.on('data', (c) => process.stderr.write(`[lsp stderr] ${c}`));
  const send = (o) => child.stdin.write(`Content-Length: ${Buffer.byteLength(JSON.stringify(o))}\r\n\r\n${JSON.stringify(o)}`);
  let nextId = 1;
  const waitFor = async (pred, label) => {
    for (let k = 0; k < 300; k++) {
      const found = messages.find(pred);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timeout: ${label}`);
  };
  const rootUri = pathToFileURL(proj).href;
  const initId = nextId++;
  send({ jsonrpc: '2.0', id: initId, method: 'initialize', params: { processId: null, rootUri, capabilities: {}, workspaceFolders: [{ uri: rootUri, name: 'proj' }] } });
  await waitFor((m) => m.id === initId, 'lsp initialize');
  send({ jsonrpc: '2.0', method: 'initialized', params: {} });
  const aUri = pathToFileURL(join(proj, 'spec', 'a.md')).href;
  send({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri: aUri, languageId: 'markdown', version: 1, text: aText } } });
  const notif = await waitFor(
    (m) => m.method === 'textDocument/publishDiagnostics' && m.params?.uri === aUri,
    'lsp diagnostics',
  );
  const diags011 = (notif.params.diagnostics ?? []).filter((d) => d.code === 'SA-STR-011');
  check(
    'P2-71 LSP cwd!=rootDir: SA-STR-011 только на отсутствующий missing.md',
    diags011.length === 1 && String(diags011[0]?.message).includes('missing.md'),
    `011=${JSON.stringify(diags011.map((d) => d.message))}`,
  );
  const shutId = nextId++;
  send({ jsonrpc: '2.0', id: shutId, method: 'shutdown', params: null });
  await waitFor((m) => m.id === shutId, 'lsp shutdown');
  send({ jsonrpc: '2.0', method: 'exit' });
  child.kill('SIGKILL');

  // --- MCP stdio: cwd=repoRoot, корень через SA_KIT_ROOT_DIR ---
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpServer],
    cwd: repoRoot,
    env: { ...process.env, SA_KIT_ROOT_DIR: proj },
  });
  const client = new Client({ name: 'rootdir-probe', version: '0.0.1' }, { capabilities: {} });
  await client.connect(transport);
  const lintRes = await client.callTool({ name: 'sa_lint_structural', arguments: { path: 'spec/a.md' } });
  const payload = lintRes.structuredContent ?? JSON.parse(lintRes.content?.[0]?.text ?? '{}');
  const mcp011 = (payload.files?.[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-011');
  check(
    'P2-71 MCP cwd!=rootDir (SA_KIT_ROOT_DIR): SA-STR-011 только на missing.md',
    mcp011.length === 1 && String(mcp011[0]?.message).includes('missing.md'),
    `011=${JSON.stringify(mcp011.map((d) => d.message))}`,
  );
  // Confinement: выход за корень запрещён.
  const escapeRes = await client.callTool({ name: 'sa_lint_structural', arguments: { path: '../outside.md' } });
  check('P2-71 MCP confinement: ../outside.md отклоняется', escapeRes.isError === true, `isError=${escapeRes.isError}`);
  await client.close();

  // --- MCP HTTP: запрос без токена отклоняется ---
  const PORT = 3731;
  const httpChild = spawn(process.execPath, [mcpServer, '--http'], {
    cwd: repoRoot,
    env: { ...process.env, SA_KIT_MCP_PORT: String(PORT), SA_KIT_MCP_TOKEN: 'rootdir-token', SA_KIT_ROOT_DIR: proj },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let httpErr = '';
  httpChild.stderr.on('data', (c) => { httpErr += c.toString(); });
  try {
    for (let k = 0; k < 100 && !httpErr.includes('listening'); k++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    check('P2-71 MCP HTTP поднялся (cwd=repoRoot, SA_KIT_ROOT_DIR=temp)', httpErr.includes('listening'), httpErr.trim().split('\n')[0] ?? '');
    const unauth = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    check('P2-71 MCP HTTP без токена — 401', unauth.status === 401, `status=${unauth.status}`);
  } finally {
    httpChild.kill('SIGKILL');
  }
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(process.exitCode ? 'ROOTDIR PHYSICAL TEST: FAIL' : 'ROOTDIR PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
