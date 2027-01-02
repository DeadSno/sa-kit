#!/usr/bin/env node
/**
 * F-69: физический тест одношаговых host-инструментов на stateful stdio MCP:
 *   - без capability: sa_semantic_review / sa_interview честно рекомендуют
 *     start/submit и ручные вопросы;
 *   - с capability: sampling/createMessage → валидация findings по тексту и
 *     слияние отчёта; elicitation/create → вопросы из диагностик → черновик
 *     через draft-контракт (без записи файлов).
 * Использование: npm run build && node scripts/mcp-host-physical-test.mjs
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const mcpServer = join(repoRoot, 'dist', 'mcp', 'server.js');
if (!existsSync(mcpServer)) {
  console.error('mcp-host-physical: нет dist/mcp/server.js — выполните npm run build');
  process.exit(2);
}
const DOC = `---
id: US-100
type: user-story
title: Вход
status: draft
---

# Вход

Система хорошо работала при входе пользователя.

## Критерии приёмки

- AC1: Вход за 2 секунды.

## Негативный сценарий

Ошибка пароля.
`;
const QUOTE = 'хорошо работала';

let failures = 0;
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`);
  if (!cond) failures++;
}

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-f69-'));
const proj = join(tmp, 'proj');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'a.md'), DOC, 'utf8');

const makeClient = (capabilities) => {
  const client = new Client({ name: 'f69-probe', version: '0.0.1' }, { capabilities });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpServer],
    cwd: proj,
    env: process.env,
  });
  return { client, transport };
};

try {
  // 1) Без capability.
  const plain = makeClient({});
  await plain.client.connect(plain.transport);
  const noCapReview = await plain.client.callTool({
    name: 'sa_semantic_review',
    arguments: { path: 'a.md' },
  });
  const noCapInterview = await plain.client.callTool({
    name: 'sa_interview',
    arguments: { path: 'a.md' },
  });
  check(
    'F-69.1/F-69.2: без capability честный ответ «используйте start/submit» и ручные вопросы',
    noCapReview.isError !== true &&
      noCapReview.structuredContent?.supported === false &&
      String(noCapReview.structuredContent?.fallback ?? '').includes('sa_semantic_start') &&
      noCapInterview.isError !== true &&
      noCapInterview.structuredContent?.supported === false &&
      String(noCapInterview.structuredContent?.fallback ?? '').includes('elicitation/create'),
    `review=${noCapReview.structuredContent?.supported} interview=${noCapInterview.structuredContent?.supported}`,
  );
  await plain.client.close();

  // 2) С capability sampling + elicitation.
  const cap = makeClient({ sampling: {}, elicitation: { form: {} } });
  let samplingHits = 0;
  let elicitationHits = 0;
  cap.client.setRequestHandler('sampling/createMessage', async () => {
    samplingHits++;
    return {
      model: 'stub-host',
      role: 'assistant',
      content: {
        type: 'text',
        text: JSON.stringify({
          findings: [
            {
              ruleId: 'SA-SEM-003',
              severity: 'warn',
              message: '«хорошо работала» нельзя проверить',
              evidenceQuote: QUOTE,
            },
            {
              ruleId: 'SA-SEM-003',
              severity: 'warn',
              message: 'ложная цитата',
              evidenceQuote: 'нет такого текста',
            },
          ],
        }),
      },
    };
  });
  cap.client.setRequestHandler('elicitation/create', async () => {
    elicitationHits++;
    return { action: 'accept', content: { question: 1, answer: 'Уточнить измеримый критерий' } };
  });
  await cap.client.connect(cap.transport);

  const reviewed = await cap.client.callTool({
    name: 'sa_semantic_review',
    arguments: { path: 'a.md' },
  });
  const r = reviewed.structuredContent ?? {};
  check(
    'F-69.1: sa_semantic_review в один вызов через sampling + validateFindings',
    reviewed.isError !== true &&
      samplingHits === 1 &&
      r.supported === true &&
      r.semantic?.accepted === 1 &&
      r.semantic?.dropped === 1 &&
      (r.report?.files ?? []).some((f) =>
        (f.diagnostics ?? []).some((d) => d.ruleId === 'SA-SEM-003'),
      ),
    `hits=${samplingHits} payload=${JSON.stringify(r).slice(0, 220)}`,
  );

  const interviewed = await cap.client.callTool({
    name: 'sa_interview',
    arguments: { path: 'a.md' },
  });
  const iv = interviewed.structuredContent ?? {};
  check(
    'F-69.2: sa_interview через elicitation → вопросы из диагностик → черновик по draft-контракту',
    interviewed.isError !== true &&
      elicitationHits === 1 &&
      iv.supported === true &&
      (iv.questions ?? []).length > 0 &&
      iv.proposal?.text === 'Уточнить измеримый критерий' &&
      DOC.includes(String(iv.proposal?.evidenceQuote ?? '')) &&
      readdirSync(proj).sort().join(',') === 'a.md',
    `hits=${elicitationHits} questions=${iv.questions?.length} proposal=${iv.proposal?.text} files=${readdirSync(proj).join(',')}`,
  );
  await cap.client.close();
} catch (err) {
  check(
    'mcp-host physical: исключение',
    false,
    err instanceof Error ? err.stack ?? err.message : String(err),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? '\nmcp-host-physical: ВСЕ ПРОВЕРКИ ПРОШЛИ'
    : `\nmcp-host-physical: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`,
);
process.exit(failures === 0 ? 0 : 1);
