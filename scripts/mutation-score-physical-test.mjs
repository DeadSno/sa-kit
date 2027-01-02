#!/usr/bin/env node
/**
 * F-66.2: физический прогон `sa-kit mutation-score` на комплекте
 * `init --domain-template bank --full` + требование без покрытия (score <100)
 * → после добора TC (score = 100); детерминизм по seed и ошибки входа.
 * Использование: npm run build && node scripts/mutation-score-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
if (!existsSync(cli)) {
  console.error('mutation-score-physical: нет dist/cli/index.js — выполните npm run build');
  process.exit(2);
}

let failures = 0;
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`);
  if (!cond) failures++;
}
function runCli(args, cwd) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env: process.env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
  });
}

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-mutation-'));
try {
  const init = await runCli(['init', '--domain-template', 'bank', '--full'], tmp);
  const base = await runCli(['mutation-score', '--format', 'json'], tmp);
  const baseJson = JSON.parse(base.stdout);
  check(
    'F-66: init --domain-template bank --full → базовый комплект полностью покрыт (score 100)',
    init.status === 0 && base.status === 0 && baseJson.score === 100 && baseJson.survived.length === 0,
    `status=${base.status} score=${baseJson.score} killed=${baseJson.killed?.length}`,
  );

  // Добавляем требование без AC и без связанного TC — его мутации выживают.
  writeFileSync(
    join(tmp, 'spec', 'FR-900.md'),
    '---\nid: FR-900\ntype: prd\ntitle: Обработка запроса\nstatus: draft\n---\n\n# Обработка запроса\n\nСистема должна обрабатывать запрос за 3 секунды.\n',
    'utf8',
  );
  const before = await runCli(['mutation-score', '--format', 'json'], tmp);
  const beforeJson = JSON.parse(before.stdout);
  const a = await runCli(['mutation-score', '--format', 'json', '--seed', '7'], tmp);
  const b = await runCli(['mutation-score', '--format', 'json', '--seed', '7'], tmp);
  check(
    'F-66.2: требование без TC/AC даёт score <100 (survived > 0), результат детерминирован',
    before.status === 0 &&
      beforeJson.score < 100 &&
      beforeJson.survived.length > 0 &&
      beforeJson.survived.some((m) => m.docId === 'FR-900') &&
      a.stdout === b.stdout,
    `score=${beforeJson.score} survived=${beforeJson.survived?.length} det=${a.stdout === b.stdout}`,
  );

  // Добор TC с ассертом «за 3 с» убивает все мутации FR-900.
  writeFileSync(
    join(tmp, 'spec', 'TC-900.md'),
    '---\nid: TC-900\ntype: test-case\ntitle: Тест запроса\nstatus: draft\nrelations:\n  - verifies: FR-900\n---\n\n# TC-900\n\nПроверка за 3 с.\n',
    'utf8',
  );
  const after = await runCli(['mutation-score', '--format', 'json'], tmp);
  const afterJson = JSON.parse(after.stdout);
  const text = await runCli(['mutation-score'], tmp);
  check(
    'F-66.2: после добора TC mutation score = 100 (killed/survived/equivalent в text и json)',
    after.status === 0 &&
      afterJson.score === 100 &&
      afterJson.survived.length === 0 &&
      text.status === 0 &&
      text.stdout.includes('Mutation score: 100%'),
    `score=${afterJson.score} killed=${afterJson.killed?.length} survived=${afterJson.survived?.length}`,
  );

  const badFormat = await runCli(['mutation-score', '--format', 'xml'], tmp);
  const badSeed = await runCli(['mutation-score', '--seed', '-1'], tmp);
  check(
    'F-66.2: битые --format/--seed → exit 2',
    badFormat.status === 2 && badSeed.status === 2,
    `format=${badFormat.status} seed=${badSeed.status}`,
  );
} catch (err) {
  check(
    'mutation-score physical: исключение',
    false,
    err instanceof Error ? err.stack ?? err.message : String(err),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? '\nmutation-score-physical: ВСЕ ПРОВЕРКИ ПРОШЛИ'
    : `\nmutation-score-physical: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`,
);
process.exit(failures === 0 ? 0 : 1);
