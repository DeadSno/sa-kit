#!/usr/bin/env node
/**
 * Физический тест HTTP MCP: настоящий процесс dist/mcp/server.js --http,
 * настоящий HTTP-клиент SDK, проверка токена.
 * Использование: pnpm build && node scripts/mcp-http-physical-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const PORT = 3717;
const TOKEN = 'test-token';

// F-35.1: GitLab-стаб с первым ответом 429 и статусом issue для конфликт-резолюции.
let gitlabHits = 0;
const gitlabStub = createServer((req, res) => {
  gitlabHits++;
  if (gitlabHits === 1) {
    res.writeHead(429, { 'Retry-After': '0', 'content-type': 'application/json' });
    res.end('{"message":"rate limited"}');
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify([
      {
        iid: 1,
        title: 'История',
        description: 'Описание из GitLab',
        state: 'opened',
      },
    ]),
  );
});
await new Promise((r) => gitlabStub.listen(3727, '127.0.0.1', r));

// F-35.1: OIDC token endpoint стаб (client_credentials для GitLab без GITLAB_TOKEN).
let oidcHits = 0;
const oidcStub = createServer((req, res) => {
  oidcHits++;
  let body = '';
  req.on('data', (c) => (body += c.toString('utf8')));
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ access_token: 'oidc-physical-token', expires_in: 3600 }));
  });
});
await new Promise((r) => oidcStub.listen(3731, '127.0.0.1', r));

// F-35.1: Azure DevOps стаб (WIQL + batch work items).
let adoHits = 0;
const adoStub = createServer((req, res) => {
  adoHits++;
  let body = '';
  req.on('data', (c) => (body += c.toString('utf8')));
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url?.includes('/_apis/wit/wiql')) {
      res.end(JSON.stringify({ workItems: [{ id: 42, url: 'http://ado/42' }] }));
    } else if (req.url?.includes('/_apis/wit/workitems?ids=')) {
      res.end(
        JSON.stringify({
          value: [
            {
              id: 42,
              fields: {
                'System.Title': 'История',
                'System.Description': 'Описание из ADO',
                'System.State': 'New',
              },
            },
          ],
        }),
      );
    } else {
      res.end(JSON.stringify({ id: 43 }));
    }
  });
});
await new Promise((r) => adoStub.listen(3728, '127.0.0.1', r));

// F-35.1: Confluence стаб (pages по spaceKey).
let cfHits = 0;
const cfStub = createServer((req, res) => {
  cfHits++;
  let body = '';
  req.on('data', (c) => (body += c.toString('utf8')));
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.method === 'GET') {
      res.end(
        JSON.stringify({
          results: [
            {
              id: '777',
              title: 'История',
              version: { number: 3 },
              body: { storage: { value: '<p>Описание из Confluence</p>' } },
            },
          ],
        }),
      );
    } else {
      res.end(JSON.stringify({ id: '778' }));
    }
  });
});
await new Promise((r) => cfStub.listen(3729, '127.0.0.1', r));

// F-35.1: Notion стаб (database query).
let notionHits = 0;
const notionStub = createServer((req, res) => {
  notionHits++;
  let body = '';
  req.on('data', (c) => (body += c.toString('utf8')));
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url?.includes('/query')) {
      res.end(
        JSON.stringify({
          results: [
            {
              id: 'page-42',
              properties: {
                Name: { type: 'title', title: [{ plain_text: 'История' }] },
                Описание: {
                  type: 'rich_text',
                  rich_text: [{ plain_text: 'Описание из Notion' }],
                },
              },
            },
          ],
          has_more: false,
        }),
      );
    } else {
      res.end(JSON.stringify({ id: 'page-43' }));
    }
  });
});
await new Promise((r) => notionStub.listen(3730, '127.0.0.1', r));

const child = spawn(process.execPath, [join(repoRoot, 'dist', 'mcp', 'server.js'), '--http'], {
  cwd: repoRoot,
  env: {
    ...process.env,
    SA_KIT_MCP_PORT: String(PORT),
    SA_KIT_MCP_TOKEN: TOKEN,
    GITLAB_BASE_URL: 'http://127.0.0.1:3727',
    SA_KIT_OIDC_TOKEN_URL: 'http://127.0.0.1:3731/oauth/token',
    SA_KIT_OIDC_CLIENT_ID: 'sa-kit',
    SA_KIT_OIDC_CLIENT_SECRET: 's3cret',
    AZURE_DEVOPS_BASE_URL: 'http://127.0.0.1:3728/my-org',
    AZURE_DEVOPS_TOKEN: 'ado-pat',
    CONFLUENCE_BASE_URL: 'http://127.0.0.1:3729',
    CONFLUENCE_TOKEN: 'cf-pat',
    NOTION_BASE_URL: 'http://127.0.0.1:3730',
    NOTION_TOKEN: 'secret_notion',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stderrBuf = '';
child.stderr.on('data', (c) => {
  stderrBuf += c.toString('utf8');
  process.stderr.write(`[mcp-http stderr] ${c}`);
});

function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

// P1-32: HTTP на не-loopback хосте без токена обязан отказать при старте
const refused = spawnSync(process.execPath, [join(repoRoot, 'dist', 'mcp', 'server.js'), '--http'], {
  cwd: repoRoot,
  env: {
    ...process.env,
    SA_KIT_MCP_PORT: '3718',
    SA_KIT_MCP_HOST: '0.0.0.0',
    SA_KIT_MCP_TOKEN: '',
  },
  encoding: 'utf8',
  timeout: 15000,
});
check(
  'P1-32: 0.0.0.0 без токена — отказ старта с понятной ошибкой',
  refused.status === 1 &&
    `${refused.stdout ?? ''}${refused.stderr ?? ''}`.includes('без токена запрещён'),
  `status=${refused.status} error=${refused.error?.message ?? ''} stderr=${String(refused.stderr ?? '').slice(-200)}`,
);

try {
  const deadline = Date.now() + 20000;
  while (!stderrBuf.includes('listening') && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
  }
  check('сервер поднялся на HTTP', stderrBuf.includes('listening'), stderrBuf.trim().split('\n')[0] ?? '');
  if (!stderrBuf.includes('listening')) throw new Error('сервер не поднялся');

  const unauth = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'http-physical-test', version: '0.0.1' } },
    }),
  });
  check('без токена: 401', unauth.status === 401, `status=${unauth.status}`);

  const wrongToken = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}x`, 'content-type': 'application/json' },
    body: '{}',
  });
  check('P1-15: неверный токен другой длины: 401', wrongToken.status === 401, `status=${wrongToken.status}`);

  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
  });
  const client = new Client({ name: 'http-physical-test', version: '0.0.1' });
  await client.connect(transport);
  const { tools } = await client.listTools();
  check('с токеном: tools/list работает', tools.length >= 8, `tools=${tools.length}`);

  const badText = readFileSync(join(repoRoot, 'spec', 'examples', 'bad', 'auth-login.md'), 'utf8');

  // F-62.1: доменные промпты (7×3) и ресурсы sa-kit://domains через реальный HTTP-процесс.
  const { prompts } = await client.listPrompts();
  const { resources } = await client.listResources();
  const bankPrompt = await client.getPrompt({ name: 'bank-review', arguments: { content: badText } });
  const bankText = bankPrompt.messages[0]?.content?.text ?? '';
  const domainsRes = await client.readResource({ uri: 'sa-kit://domains' });
  const bankRes = await client.readResource({ uri: 'sa-kit://domains/bank' });
  check(
    'F-62.1: HTTP MCP отдаёт 21 доменный промпт и ресурсы sa-kit://domains(/bank)',
    prompts.length >= 23 &&
      resources.some((r) => r.uri === 'sa-kit://domains') &&
      bankText.includes('SA-CUS-912') &&
      JSON.parse(domainsRes.contents[0]?.text ?? '{}').length === 7 &&
      JSON.parse(bankRes.contents[0]?.text ?? '{}').name === 'bank',
    `prompts=${prompts.length} resources=${resources.length} bankPrompt=${bankText.length}`,
  );
  const result = await client.callTool({ name: 'sa_lint_structural', arguments: { content: badText } });
  const structured = result.structuredContent;
  check('callTool по HTTP: bad-фикстура exit=1', structured?.exitCode === 1);

  // P0-1: индекс воркспейса — ссылка на US-001 из корпуса не даёт ложного SA-STR-010
  const refDoc = `---\nid: US-991\ntype: user-story\ntitle: Ссылка\nstatus: draft\n---\n\n# Ссылка\n\nСм. US-001. Как пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
  const linkedResult = await client.callTool({
    name: 'sa_lint_structural',
    arguments: { content: refDoc },
  });
  const linkedIds = (linkedResult.structuredContent?.files?.[0]?.diagnostics ?? []).map(
    (d) => d.ruleId,
  );
  check(
    'P0-1: MCP по HTTP видит US-001 из corpus — нет ложного SA-STR-010',
    !linkedIds.includes('SA-STR-010'),
    `rules=${linkedIds.join(', ')}`,
  );
  const planned = await client.callTool({
    name: 'sa_plan_fixes',
    arguments: { content: '# Без fm\n\nТекст.\n' },
  });
  check(
    'P2-10: sa_plan_fixes по HTTP возвращает план с новым ID',
    planned.isError !== true && String(planned.structuredContent?.files?.[0]?.source ?? '').includes('id: US-'),
    `isError=${planned.isError}`,
  );
  const tpl = await client.callTool({ name: 'sa_init_template', arguments: { target: 'gost' } });
  check(
    'P2-10: sa_init_template target=gost по HTTP',
    tpl.isError !== true && String(tpl.structuredContent?.template ?? '').includes('FR-01'),
  );
  const escaped = await client.callTool({
    name: 'sa_lint_structural',
    arguments: { content: '# T\n', path: '../../etc/passwd' },
  });
  check(
    'P1-15: content + path ../../etc/passwd отклоняется по HTTP',
    escaped.isError === true && String(escaped.content?.[0]?.text ?? '').includes('вне корня'),
    String(escaped.content?.[0]?.text ?? '').slice(0, 100),
  );
  const synced = await client.callTool({
    name: 'sa_sync_jira',
    arguments: { tracker: 'gitlab', projectKey: 'group/proj', syncMode: 'pull' },
  });
  check(
    'F-35.1: MCP по HTTP повторяет GET после 429 (Retry-After) и pull работает',
    synced.isError !== true &&
      synced.structuredContent?.pulled === 1 &&
      String(synced.structuredContent?.documents?.[0]?.path ?? '').includes('GL-group_proj-1') &&
      gitlabHits === 2,
    `hits=${gitlabHits} oidcHits=${oidcHits} pulled=${synced.structuredContent?.pulled}`,
  );
  check('F-35.1: OIDC token получен один раз и закэширован', oidcHits === 1, `oidcHits=${oidcHits}`);
  oidcStub.close();
  gitlabStub.close();
  const adoSynced = await client.callTool({
    name: 'sa_sync_jira',
    arguments: { tracker: 'ado', projectKey: 'MyProj', syncMode: 'pull' },
  });
  check(
    'F-35.1: MCP по HTTP sync tracker=ado pull через WIQL работает',
    adoSynced.isError !== true &&
      adoSynced.structuredContent?.pulled === 1 &&
      String(adoSynced.structuredContent?.documents?.[0]?.path ?? '').includes('ADO-MyProj-42') &&
      adoHits >= 2,
    `hits=${adoHits} pulled=${adoSynced.structuredContent?.pulled}`,
  );
  adoStub.close();
  const cfSynced = await client.callTool({
    name: 'sa_sync_jira',
    arguments: { tracker: 'confluence', projectKey: 'DEV', syncMode: 'pull' },
  });
  check(
    'F-35.1: MCP по HTTP sync tracker=confluence pull работает',
    cfSynced.isError !== true &&
      cfSynced.structuredContent?.pulled === 1 &&
      String(cfSynced.structuredContent?.documents?.[0]?.path ?? '').includes('CF-DEV-777') &&
      cfHits >= 1,
    `hits=${cfHits} pulled=${cfSynced.structuredContent?.pulled}`,
  );
  cfStub.close();
  const notionSynced = await client.callTool({
    name: 'sa_sync_jira',
    arguments: { tracker: 'notion', projectKey: 'db-123', syncMode: 'pull' },
  });
  check(
    'F-35.1: MCP по HTTP sync tracker=notion pull работает',
    notionSynced.isError !== true &&
      notionSynced.structuredContent?.pulled === 1 &&
      String(notionSynced.structuredContent?.documents?.[0]?.path ?? '').includes('NOTION-page-42') &&
      notionHits >= 1,
    `hits=${notionHits} pulled=${notionSynced.structuredContent?.pulled}`,
  );
  notionStub.close();

  // F-69: без capability — честный отказ; с capability — sampling и elicitation в один вызов.
  const noCapReview = await client.callTool({ name: 'sa_semantic_review', arguments: { content: badText } });
  const noCapInterview = await client.callTool({ name: 'sa_interview', arguments: { content: badText } });
  check(
    'F-69.1/F-69.2: без capability sa_semantic_review/sa_interview честно рекомендуют start/submit и ручные вопросы',
    noCapReview.isError !== true &&
      noCapReview.structuredContent?.supported === false &&
      String(noCapReview.structuredContent?.fallback ?? '').includes('sa_semantic_start') &&
      noCapInterview.isError !== true &&
      noCapInterview.structuredContent?.supported === false &&
      String(noCapInterview.structuredContent?.fallback ?? '').includes('elicitation/create'),
    `review=${noCapReview.structuredContent?.supported} interview=${noCapInterview.structuredContent?.supported}`,
  );

  // Ветки с capability проверяются на stateful stdio MCP в scripts/mcp-host-physical-test.mjs
  // (stateless legacy HTTP не сохраняет client capabilities между запросами).
  await client.close();
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  const waitClose = (timeoutMs) =>
    new Promise((resolvePromise) => {
      const timer = setTimeout(() => resolvePromise(null), timeoutMs);
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        resolvePromise({ code, signal });
      });
    });
  child.kill('SIGINT');
  let ended = await waitClose(4000);
  let via = 'SIGINT handler';
  if (!ended) {
    // Windows не доставляет SIGINT дочернему процессу без консоли — фолбэк на SIGTERM
    child.kill('SIGTERM');
    ended = await waitClose(4000);
    via = 'SIGTERM fallback';
  }
  if (!ended) {
    child.kill('SIGKILL');
    ended = await waitClose(2000);
    via = 'SIGKILL fallback';
  }
  check(
    'завершение процесса после сигнала',
    ended !== null && via !== 'SIGKILL fallback',
    `via=${via} code=${ended?.code} signal=${ended?.signal}`,
  );
}

console.log(process.exitCode ? 'MCP HTTP PHYSICAL TEST: FAIL' : 'MCP HTTP PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
