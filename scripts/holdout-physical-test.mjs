#!/usr/bin/env node
/**
 * Физический тест hold-out протокола P2-36.2: corpus-eval на временном CSV
 * печатает раздельные dev/test-метрики с фиксированным sha256-разбиением.
 * Использование: npm run build && node scripts/holdout-physical-test.mjs
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const csv = [
  ['id', 'text', 'R07&08'],
  ['1', 'The system must respond quickly.', '1'],
  ['2', 'The system shall respond within 2 seconds.', '0'],
  ['3', 'The system must be able to start fast.', '1'],
  ['4', 'The system shall store logs for 30 days.', '0'],
  ['5', 'The system must operate as soon as possible.', '1'],
  ['6', 'The system shall process orders in 2 s.', '0'],
  ['7', 'The system must handle data promptly.', '1'],
  ['8', 'The system shall authenticate users in 200 ms.', '0'],
]
  .map((row) => row.join(','))
  .join('\n');
const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-holdout-'));
const csvPath = join(tmp, 'incose.csv');
writeFileSync(csvPath, csv, 'utf8');
try {
  const run = spawnSync(
    process.execPath,
    [join(repoRoot, 'scripts', 'corpus-eval.mjs'), '--incose-csv', csvPath],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const ok =
    run.status === 0 &&
    out.includes('Hold-out (P2-36.2)') &&
    out.includes('### INCOSE dev') &&
    out.includes('### INCOSE test');
  console.log(`${ok ? 'PASS' : 'FAIL'}  P2-36.2: INCOSE hold-out dev/test метрики раздельны`);
  if (!ok) process.exitCode = 1;
  // P2-36.1/F-33.1: третий независимый корпус PROMISE_exp — dev/test отчёт по SA-STR-034
  const promiseCsv = [
    'ProjectID,RequirementText,_class_',
    '1,"The system shall respond within 2 seconds.",PE',
    '1,"The product shall be available 99.9% of the time.",A',
    '2,"The system shall be easy to operate.",US',
    '2,"The system shall display the user name.",F',
  ].join('\n');
  const promisePath = join(tmp, 'promise.csv');
  writeFileSync(promisePath, promiseCsv, 'utf8');
  const promiseRun = spawnSync(
    process.execPath,
    [join(repoRoot, 'scripts', 'corpus-eval.mjs'), '--promise-csv', promisePath],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  const promiseOut = `${promiseRun.stdout ?? ''}${promiseRun.stderr ?? ''}`;
  const promiseOk =
    promiseRun.status === 0 &&
    promiseOut.includes('## PROMISE_exp') &&
    promiseOut.includes('### PROMISE dev') &&
    promiseOut.includes('### PROMISE test') &&
    promiseOut.includes('SA-STR-034 TP=1 FP=0 FN=2') &&
    promiseOut.includes('PROMISE профиль Structural-правил');
  console.log(`${promiseOk ? 'PASS' : 'FAIL'}  P2-36.1/F-33.1: PROMISE_exp --promise-csv даёт dev/test SA-STR-034`);
  if (!promiseOk) process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
