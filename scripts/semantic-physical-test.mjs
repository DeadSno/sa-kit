#!/usr/bin/env node
/**
 * Физический тест семантического CLI-контура: локальный HTTP-стаб
 * OpenAI-compatible API + НАСТОЯЩИЙ процесс dist/cli с --semantic direct --fix-semantic.
 * Использование: pnpm build && node scripts/semantic-physical-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
const QUOTE = 'система хорошо работала';
const REPLACEMENT = 'показывает главную страницу не более чем за 2 секунды';

const seenPrompts = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c.toString('utf8')));
  req.on('end', () => seenPrompts.push(body));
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

  // F-70.1: контекстно-зависимый промпт — глоссарий + граф-сосед + бюджет.
  const ctxProj = join(tmp, 'context');
  mkdirSync(join(ctxProj, 'spec'), { recursive: true });
  writeFileSync(
    join(ctxProj, 'spec', 'FR-001.md'),
    '---\nid: FR-001\ntype: prd\ntitle: Оформление\nstatus: draft\n---\n\n# Оформление\n\nсистема хорошо работала над заказом.\n\n## Критерии приёмки\n\n- AC1: Ответ за 2 секунды.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  writeFileSync(
    join(ctxProj, 'spec', 'FR-002.md'),
    '---\nid: FR-002\ntype: prd\ntitle: Детализация заказа\nstatus: draft\nrelations:\n  - derives:FR-001\n---\n\n# Детализация заказа\n\nСистема детализирует заказ за 1 секунду.\n\n## Критерии приёмки\n\n- AC1: Виден за 1 секунду.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const runLintCtx = (cfgPath) =>
    new Promise((resolvePromise) => {
      const child = spawn(
        process.execPath,
        [cli, 'lint', '--config', cfgPath, '--semantic', 'direct', '--format', 'json'],
        { cwd: ctxProj, env: process.env },
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
      child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
      child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
    });
  const ctxConfig = (extra = {}) =>
    JSON.stringify({
      include: ['spec/**/*.md'],
      glossary: { terms: [{ preferred: 'заказ', forbidden: ['order'] }] },
      semantic: {
        mode: 'direct',
        provider: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'stub-model',
        ...extra,
      },
      privacy: 'local-only',
      cache: { enabled: false },
    });
  const fullCfg = join(ctxProj, 'sa-kit.config.json');
  writeFileSync(fullCfg, ctxConfig(), 'utf8');
  const beforePrompts = seenPrompts.length;
  const ctxRun = await runLintCtx(fullCfg);
  const captured = seenPrompts
    .slice(beforePrompts)
    .filter((p) => p.includes('Документ (FR-001)'))
    .join('\n');
  check(
    'F-70.1: промпт содержит глоссарий и граф-соседа FR-002 (derives)',
    ctxRun.status === 0 &&
      captured.includes('Справочный контекст') &&
      captured.includes('«заказ» (не использовать: order)') &&
      captured.includes('FR-002') &&
      captured.includes('derives'),
    `status=${ctxRun.status} prompts=${seenPrompts.length - beforePrompts}`,
  );

  const tinyCfg = join(ctxProj, 'sa-kit-tiny.config.json');
  writeFileSync(tinyCfg, ctxConfig({ contextMaxChars: 160 }), 'utf8');
  const beforeTiny = seenPrompts.length;
  const tinyRun = await runLintCtx(tinyCfg);
  const capturedTiny = seenPrompts
    .slice(beforeTiny)
    .filter((p) => p.includes('Документ (FR-001)'))
    .join('\n');
  check(
    'F-70.1: бюджет contextMaxChars=160 — глоссарий есть, соседи отсечены',
    tinyRun.status === 0 &&
      capturedTiny.includes('«заказ»') &&
      !capturedTiny.includes('FR-002'),
    `status=${tinyRun.status}`,
  );

  // F-70.2: lint --since <ref> — семантика только по изменённым, остальные из кэша.
  const diffProj = join(tmp, 'diffaware');
  mkdirSync(join(diffProj, 'spec'), { recursive: true });
  const diffDoc = (id) =>
    `---\nid: ${id}\ntype: prd\ntitle: ${id}\nstatus: draft\n---\n\n# ${id}\n\nсистема хорошо работала над делом.\n\n## Критерии приёмки\n\n- AC1: Ответ за 2 секунды.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(join(diffProj, 'spec', 'FR-001.md'), diffDoc('FR-001'), 'utf8');
  writeFileSync(join(diffProj, 'spec', 'FR-002.md'), diffDoc('FR-002'), 'utf8');
  const diffConfig = join(diffProj, 'sa-kit.config.json');
  writeFileSync(
    diffConfig,
    JSON.stringify({
      include: ['spec/**/*.md'],
      semantic: {
        mode: 'direct',
        provider: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'stub-model',
      },
      privacy: 'local-only',
      cache: { enabled: true, dir: '.sa-kit/cache' },
    }),
    'utf8',
  );
  const gitDiff = (args) => {
    const r = spawnSync('git', args, { cwd: diffProj, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);
    return r.stdout.trim();
  };
  gitDiff(['init']);
  gitDiff(['config', 'user.email', 'sa-kit@example.local']);
  gitDiff(['config', 'user.name', 'SA-Kit Smoke']);
  gitDiff(['add', '-A']);
  gitDiff(['commit', '-m', 'base']);
  const runLintDiff = (args) =>
    new Promise((resolvePromise) => {
      const child = spawn(process.execPath, [cli, 'lint', ...args], {
        cwd: diffProj,
        env: process.env,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
      child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
      child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
    });

  // Первый полный прогон греет кэш обоих документов.
  const warm = await runLintDiff(['--config', diffConfig, '--semantic', 'direct', '--format', 'json']);
  const warmReport = JSON.parse(warm.stdout);
  const warmHas = (p) =>
    (warmReport.files ?? []).some(
      (f) => f.path.endsWith(p) && (f.diagnostics ?? []).some((d) => d.ruleId === 'SA-SEM-003'),
    );
  check(
    'F-70.2: полный прогон греет кэш (находки по обоим документам)',
    warm.status === 0 && warmHas('FR-001.md') && warmHas('FR-002.md'),
    `status=${warm.status}`,
  );

  // Меняем только FR-001 (AC-строка; формулировка-сниппет контекста не меняется).
  const fr1Path = join(diffProj, 'spec', 'FR-001.md');
  writeFileSync(fr1Path, readFileSync(fr1Path, 'utf8').replace('Ответ за 2 секунды', 'Ответ за 3 секунды'), 'utf8');

  const beforeSince = seenPrompts.length;
  const sinceRun = await runLintDiff([
    '--config',
    diffConfig,
    '--semantic',
    'direct',
    '--since',
    'HEAD',
    '--format',
    'json',
  ]);
  const sinceReport = JSON.parse(sinceRun.stdout);
  const sincePrompts = seenPrompts.slice(beforeSince);
  const sinceHas = (p) =>
    (sinceReport.files ?? []).some(
      (f) => f.path.endsWith(p) && (f.diagnostics ?? []).some((d) => d.ruleId === 'SA-SEM-003'),
    );
  check(
    'F-70.2: --since HEAD — провайдер вызван только для FR-001, FR-002 из кэша',
    sinceRun.status === 0 &&
      sincePrompts.some((p) => p.includes('Документ (FR-001)')) &&
      !sincePrompts.some((p) => p.includes('Документ (FR-002)')) &&
      sinceHas('FR-001.md') &&
      sinceHas('FR-002.md') &&
      sinceRun.stderr.includes('--since HEAD'),
    `status=${sinceRun.status} prompts=${sincePrompts.length} fr1=${sinceHas('FR-001.md')} fr2=${sinceHas('FR-002.md')}`,
  );

  const badSince = await runLintDiff([
    '--config',
    diffConfig,
    '--semantic',
    'direct',
    '--since',
    'no-such-ref',
    '--format',
    'json',
  ]);
  check(
    'F-70.2: битый --since ref → exit 2',
    badSince.status === 2,
    `status=${badSince.status}`,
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
