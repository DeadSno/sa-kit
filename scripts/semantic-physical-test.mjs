#!/usr/bin/env node
/**
 * Физический тест семантического CLI-контура: локальный HTTP-стаб
 * OpenAI-compatible API + НАСТОЯЩИЙ процесс dist/cli с --semantic direct --fix-semantic.
 * Использование: pnpm build && node scripts/semantic-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
const QUOTE = 'система хорошо работала';
const REPLACEMENT = 'показывает главную страницу не более чем за 2 секунды';

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c.toString('utf8')));
  req.on('end', () => {
    const findings = body.includes(QUOTE)
      ? [
          {
            ruleId: 'SA-SEM-003',
            severity: 'error',
            message: '«хорошо работала» нельзя проверить',
            evidenceQuote: QUOTE,
            replacement: REPLACEMENT,
          },
        ]
      : [];
    const payload = JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ findings }) } }],
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(payload);
  });
});
await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
const port = server.address().port;

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-semantic-'));
const docPath = join(tmp, 'doc.md');
const configPath = join(tmp, 'sa-kit.config.json');
writeFileSync(docPath, readFileSync(join(repoRoot, 'spec', 'examples', 'theory', 'bad-theory.md'), 'utf8'), 'utf8');
writeFileSync(
  configPath,
  JSON.stringify({
    semantic: {
      mode: 'direct',
      provider: 'openai-compatible',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: 'stub-model',
    },
    privacy: 'local-only',
    cache: { enabled: false },
  }),
  'utf8',
);

function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}
function runCli(extraArgs, cfgPath = configPath, targetDoc = docPath) {
  // async spawn обязателен: spawnSync заблокировал бы event loop и HTTP-стаб в этом же процессе
  return new Promise((resolvePromise) => {
    const child = spawn(
      process.execPath,
      [cli, 'lint', targetDoc, '--config', cfgPath, '--semantic', 'direct', ...extraArgs],
      { cwd: repoRoot },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
  });
}

let voteServer;
try {
  const original = readFileSync(docPath, 'utf8');
  const dry = await runCli(['--fix-semantic', '--dry-run']);
  check(
    'dry-run: план замены напечатан, файл не изменён',
    dry.stderr.includes('[dry-run]') &&
      dry.stderr.includes(QUOTE) &&
      readFileSync(docPath, 'utf8') === original,
    `stderr=${(dry.stderr.trim().split('\n')[0] ?? '').slice(0, 120)}`,
  );

  const applied = await runCli(['--fix-semantic']);
  const after = readFileSync(docPath, 'utf8');
  check(
    'apply: файл обновлён заменой, цитата убрана',
    applied.stderr.includes('--fix-semantic обновил') &&
      after.includes(REPLACEMENT) &&
      !after.includes(QUOTE),
  );
  check('apply: процесс завершился', applied.status !== null, `status=${applied.status}`);

  // F-68.1: self-consistency (samples: 3) — 2 голоса из 3 принимаются с confidence 0,67;
  // SARIF-property; каждый голос расходует общий бюджет вызовов.
  let voteCalls = 0;
  voteServer = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c.toString('utf8')));
    req.on('end', () => {
      voteCalls++;
      // Нечётные вызовы дают находку, чётные — пустой ответ: 2/3 голоса.
      const findings =
        voteCalls % 2 === 1
          ? [
              {
                ruleId: 'SA-SEM-003',
                severity: 'error',
                message: '«хорошо работала» нельзя проверить',
                evidenceQuote: QUOTE,
              },
            ]
          : [];
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ findings }) } }],
        }),
      );
    });
  });
  await new Promise((resolvePromise) => voteServer.listen(0, '127.0.0.1', resolvePromise));
  const votePort = voteServer.address().port;
  const voteProj = join(tmp, 'votes');
  mkdirSync(voteProj, { recursive: true });
  const voteDoc = join(voteProj, 'doc.md');
  writeFileSync(voteDoc, readFileSync(join(repoRoot, 'spec', 'examples', 'theory', 'bad-theory.md'), 'utf8'));
  const voteConfig = join(voteProj, 'sa-kit.config.json');
  writeFileSync(
    voteConfig,
    JSON.stringify({
      semantic: {
        mode: 'direct',
        provider: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${votePort}/v1`,
        model: 'stub-votes',
        samples: 3,
      },
      privacy: 'local-only',
      cache: { enabled: false },
    }),
    'utf8',
  );

  voteCalls = 0;
  const voted = await runCli(['--format', 'json'], voteConfig, voteDoc);
  const votedReport = JSON.parse(voted.stdout);
  const votedDiag = (votedReport.files ?? [])
    .flatMap((f) => f.diagnostics ?? [])
    .find((d) => d.ruleId === 'SA-SEM-003');
  check(
    'F-68.1: samples=3 — находка при 2 голосах из 3 с confidence=0,67 (3 вызова)',
    voted.status === 0 && voteCalls === 3 && votedDiag?.confidence === 0.67,
    `calls=${voteCalls} confidence=${votedDiag?.confidence ?? '(нет)'}`,
  );

  voteCalls = 0;
  const votedSarif = await runCli(['--format', 'sarif'], voteConfig, voteDoc);
  const sarifReport = JSON.parse(votedSarif.stdout);
  const sarifDiag = (sarifReport.runs?.[0]?.results ?? []).find(
    (r) => r.ruleId === 'SA-SEM-003',
  );
  check(
    'F-68.1: confidence попадает в SARIF properties',
    votedSarif.status === 0 && sarifDiag?.properties?.['sa-kit/confidence'] === 0.67,
    `confidence=${sarifDiag?.properties?.['sa-kit/confidence'] ?? '(нет)'}`,
  );

  voteCalls = 0;
  const budgeted = await runCli(['--format', 'json', '--semantic-max-calls', '2'], voteConfig, voteDoc);
  const budgetedReport = JSON.parse(budgeted.stdout);
  const budgetedDiag = (budgetedReport.files ?? [])
    .flatMap((f) => f.diagnostics ?? [])
    .find((d) => d.ruleId === 'SA-SEM-003');
  check(
    'F-68.1: все голоса расходуют общий бюджет (maxCalls=2 → 3-й голос не выполняется, находки нет)',
    voteCalls === 2 && budgetedDiag === undefined && /бюджет семантики/.test(budgeted.stderr),
    `calls=${voteCalls} diag=${Boolean(budgetedDiag)}`,
  );
  voteServer.close();

  // F-68.2: semantic-calibrate по FP/FN-очереди (информационно, exit 0).
  const calProj = join(tmp, 'calibrate');
  mkdirSync(calProj, { recursive: true });
  const badTheory = readFileSync(join(repoRoot, 'spec', 'examples', 'theory', 'bad-theory.md'), 'utf8');
  const queuePath = join(calProj, 'fp-fn-queue.jsonl');
  writeFileSync(
    queuePath,
    [
      JSON.stringify({ id: 'FP-1', document: badTheory, expect: null }),
      JSON.stringify({ id: 'TP-1', document: badTheory, expect: ['SA-SEM-003'] }),
      JSON.stringify({
        id: 'FN-1',
        document: '# T\n\nЧистый текст без спорных формулировок.\n',
        expect: ['SA-SEM-003'],
      }),
    ].join('\n') + '\n',
    'utf8',
  );
  const calConfig = join(calProj, 'sa-kit.config.json');
  writeFileSync(
    calConfig,
    JSON.stringify({
      semantic: {
        mode: 'direct',
        provider: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'stub-model',
        samples: 2,
      },
      privacy: 'local-only',
      cache: { enabled: false },
    }),
    'utf8',
  );
  const runCal = (args) =>
    new Promise((resolvePromise) => {
      const child = spawn(process.execPath, [cli, 'semantic-calibrate', ...args], {
        cwd: calProj,
        env: process.env,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
      child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
      child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
    });

  const calJson = await runCal(['--queue', queuePath, '--config', calConfig, '--format', 'json', '--semantic', 'direct']);
  const cal = JSON.parse(calJson.stdout);
  check(
    'F-68.2: semantic-calibrate — buckets vs FP/FN (TP 1 / FP 1 / FN 1, bucket 1.00)',
    calJson.status === 0 &&
      cal.cases === 3 &&
      cal.tp === 1 &&
      cal.fp === 1 &&
      cal.fn === 1 &&
      cal.precision === 0.5 &&
      cal.recall === 0.5 &&
      Array.isArray(cal.buckets) &&
      cal.buckets.length === 1 &&
      cal.buckets[0]?.label === '1.00' &&
      cal.buckets[0]?.predicted === 2 &&
      cal.buckets[0]?.tp === 1 &&
      cal.buckets[0]?.fp === 1,
    `status=${calJson.status} tp=${cal.tp} fp=${cal.fp} fn=${cal.fn} buckets=${JSON.stringify(cal.buckets)}`,
  );

  const calText = await runCal(['--queue', queuePath, '--config', calConfig, '--semantic', 'direct']);
  check(
    'F-68.2: semantic-calibrate text — сводка и расхождения',
    calText.status === 0 &&
      calText.stdout.includes('Калибровка семантики: кейсов 3') &&
      calText.stdout.includes('precision 50%, recall 50%') &&
      calText.stdout.includes('FP-1') &&
      calText.stdout.includes('FN-1'),
    `status=${calText.status}`,
  );

  const calMissing = await runCal(['--queue', join(calProj, 'no-such.jsonl'), '--config', calConfig, '--semantic', 'direct']);
  const calBadFormat = await runCal(['--queue', queuePath, '--config', calConfig, '--format', 'xml', '--semantic', 'direct']);
  check(
    'F-68.2: ошибки входа calibrate (нет очереди / битый формат) → exit 2',
    calMissing.status === 2 && calBadFormat.status === 2,
    `missing=${calMissing.status} badFormat=${calBadFormat.status}`,
  );
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  server.close();
  if (typeof voteServer !== 'undefined') voteServer.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(process.exitCode ? 'SEMANTIC PHYSICAL TEST: FAIL' : 'SEMANTIC PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
