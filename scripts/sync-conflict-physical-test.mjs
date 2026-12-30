#!/usr/bin/env node
/**
 * Физический тест конфликт-резолюции sa_sync_jira: настоящий процесс
 * dist/mcp/server.js в temp-воркспейсе + loopback-стаб трекера.
 * Использование: npm run build && node scripts/sync-conflict-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'mcp', 'server.js');
const stub = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify([
      { iid: 1, title: 'История', description: 'Описание из трекера', state: 'closed' },
    ]),
  );
});
await new Promise((r) => stub.listen(0, '127.0.0.1', r));
const port = stub.address().port;
// F-54.1: loopback-стабы Яндекс Tracker и Kaiten (тот же MCP-процесс).
const yandexStub = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  if ((req.url ?? '').includes('/v2/issues/_search')) {
    res.end(JSON.stringify([{ key: 'QUEUE-1', summary: 'Оплата', description: 'Из Яндекс Трекера' }]));
  } else {
    res.end(JSON.stringify({ key: 'QUEUE-2' }));
  }
});
await new Promise((r) => yandexStub.listen(0, '127.0.0.1', r));
const yandexPort = yandexStub.address().port;
const kaitenStub = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  if ((req.url ?? '').includes('/cards')) {
    res.end(JSON.stringify([{ id: 7, title: 'Оплата', description: 'Из Kaiten' }]));
  } else {
    res.end(JSON.stringify({ id: 8 }));
  }
});
await new Promise((r) => kaitenStub.listen(0, '127.0.0.1', r));
const kaitenPort = kaitenStub.address().port;
const root = mkdtempSync(join(tmpdir(), 'sa-kit-conflict-phys-'));
writeFileSync(join(root, 'sa-kit.config.json'), JSON.stringify({ include: ['*.md'] }), 'utf8');
writeFileSync(
  join(root, 'local.md'),
  '---\nid: FR-001\ntype: prd\ntitle: История\nstatus: approved\n---\n\n# История\n\nЛокальное описание.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
  'utf8',
);

const child = spawn(process.execPath, [cli], {
  cwd: root,
  env: {
    ...process.env,
    GITLAB_BASE_URL: `http://127.0.0.1:${port}`,
    GITLAB_TOKEN: 'gl-token',
    YANDEX_TRACKER_BASE_URL: `http://127.0.0.1:${yandexPort}`,
    YANDEX_TRACKER_TOKEN: 'ya-token',
    KAITEN_BASE_URL: `http://127.0.0.1:${kaitenPort}`,
    KAITEN_TOKEN: 'kt-token',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let buf = '';
const responses = new Map();
child.stdout.on('data', (c) => {
  buf += c.toString('utf8');
  const lines = buf.split('\n');
  buf = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined) responses.set(msg.id, msg);
    } catch {
      // ignore noise
    }
  }
});
const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
const waitFor = async (id, timeoutMs = 15000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (responses.has(id)) return responses.get(id);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout id=${id}`);
};

function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

try {
  send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'conflict-probe', version: '0.0.1' },
    },
  });
  await waitFor(1);
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const callTool = async (id, args) => {
    send({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: 'sa_sync_jira', arguments: args },
    });
    const msg = await waitFor(id);
    const content = msg.result?.content?.[0]?.text ?? '{}';
    return JSON.parse(content);
  };
  const base = { tracker: 'gitlab', projectKey: 'group/proj', syncMode: 'pull' };
  const reported = await callTool(2, base);
  const skipped = await callTool(3, { ...base, conflictPolicy: 'skip' });
  const localWins = await callTool(4, {
    ...base,
    conflictPolicy: 'source-wins',
    sourceOfTruth: 'local',
  });
  check(
    'F-35.1: report/skip/sourceOfTruth=local на реальном MCP-процессе',
    reported.conflicts?.length === 1 &&
      reported.conflicts[0]?.localStatus === 'approved' &&
      reported.conflicts[0]?.trackerStatus === 'closed' &&
      skipped.pulled === 0 &&
      skipped.conflicts?.length === 1 &&
      localWins.documents?.[0]?.status === 'approved',
    `report=${reported.conflicts?.length} skip=${skipped.pulled} localWins=${localWins.documents?.[0]?.status}`,
  );

  // F-54.1: Яндекс Tracker и Kaiten через тот же MCP-процесс (env задаётся на старте ниже нельзя —
  // поэтому стабы подняты до spawn, см. RU-блоки в начале файла не требуются: env уже задан).
  const yandex = await callTool(5, {
    tracker: 'yandex',
    projectKey: 'QUEUE',
    syncMode: 'pull',
  });
  const kaiten = await callTool(6, {
    tracker: 'kaiten',
    projectKey: '123',
    syncMode: 'pull',
  });
  check(
    'F-54.1: sa_sync_jira yandex/kaiten pull через MCP-процесс',
    Array.isArray(yandex.documents) &&
      Array.isArray(kaiten.documents) &&
      yandex.documents.length >= 1 &&
      kaiten.documents.length >= 1,
    `yandex=${yandex.documents?.length} kaiten=${kaiten.documents?.length} err=${yandex.error ?? kaiten.error ?? ''}`,
  );
} finally {
  child.kill();
  stub.close();
  yandexStub.close();
  kaitenStub.close();
  rmSync(root, { recursive: true, force: true });
}
console.log(process.exitCode ? 'SYNC CONFLICT PHYSICAL TEST: FAIL' : 'SYNC CONFLICT PHYSICAL TEST: PASS');
