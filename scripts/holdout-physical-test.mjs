#!/usr/bin/env node
/**
 * Физический тест hold-out протокола P2-36.2: corpus-eval на временном CSV
 * печатает раздельные dev/test-метрики с фиксированным sha256-разбиением.
 * Использование: npm run build && node scripts/holdout-physical-test.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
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

  // P1-60: основной corpus-eval гейт также фиксирует dev/test до evaluate()
  const mainSplit = spawnSync(
    process.execPath,
    [join(repoRoot, 'scripts', 'corpus-eval.mjs'), '--fail-under-precision', '90', '--fail-under-recall', '90'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  const splitOut = `${mainSplit.stdout ?? ''}${mainSplit.stderr ?? ''}`;
  const splitOk =
    mainSplit.status === 0 &&
    splitOut.includes('Hold-out (P1-60)') &&
    splitOut.includes('### dev stemmed=false') &&
    splitOut.includes('### test stemmed=false') &&
    splitOut.includes('### dev stemmed=true') &&
    splitOut.includes('### test stemmed=true') &&
    !splitOut.includes('corpus-eval: test');
  console.log(`${splitOk ? 'PASS' : 'FAIL'}  P1-60: основной corpus-eval делит dev/test и гейтит только dev`);
  if (!splitOk) process.exitCode = 1;

  // P1-59.2: внешний размеченный сет с документами/мульти-файлами,
  // по каждой строке отчёт P/R (без включения в dev-гейт)
  const extRun = spawnSync(
    process.execPath,
    [join(repoRoot, 'scripts', 'corpus-eval.mjs'), '--external-labeled', join(repoRoot, 'spec', 'corpus', 'external-labeled.jsonl')],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  const extOut = `${extRun.stdout ?? ''}${extRun.stderr ?? ''}`;
  const extOk =
    extRun.status === 0 &&
    extOut.includes('## Внешний размеченный сет (P1-59.2): кейсов=263') &&
    extOut.includes('| SA-STR-009 | 22 | 0 | 0 | 100% | 100% |') &&
    extOut.includes('| SA-STR-025 | 21 | 0 | 0 | 100% | 100% |') &&
    extOut.includes('| SA-STR-035 | 21 | 0 | 0 | 100% | 100% |') &&
    extOut.includes('| SA-STR-028 | 1 | 0 | 0 | 100% | 100% |') &&
    extOut.includes('| SA-STR-034 | 22 | 0 | 0 | 100% | 100% |') &&
    extOut.includes('| SA-STR-030 | 21 | 0 | 0 | 100% | 100% |') &&
    extOut.includes('| SA-STR-021 | 21 | 0 | 0 | 100% | 100% |');
  console.log(`${extOk ? 'PASS' : 'FAIL'}  P1-59.2/P1-59.3/P1-61: внешний сет 263 кейса, 20+ на правило, P/R по 009/021/025/030/034/035`);
  if (!extOk) process.exitCode = 1;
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

  // P2-73: явные внешние пути и пороги валидируются, а не игнорируются молча
  const evalRun = (args) =>
    spawnSync(process.execPath, [join(repoRoot, 'scripts', 'corpus-eval.mjs'), ...args], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
  const missingPromise = evalRun(['--promise-csv', join(tmp, 'no-promise.csv')]);
  const missingIncose = evalRun(['--incose-csv', join(tmp, 'no-incose.csv')]);
  const missingReqEval = evalRun(['--reqeval-dir', join(tmp, 'no-reqeval')]);
  const missingValue = evalRun(['--promise-csv']);
  const badGate = evalRun(['--fail-under-precision', 'abc']);
  const badRange = evalRun(['--fail-under-recall', '101']);
  const p731 =
    missingPromise.status === 2 &&
    `${missingPromise.stdout}${missingPromise.stderr}`.includes('PROMISE CSV не найден') &&
    missingIncose.status === 2 &&
    `${missingIncose.stdout}${missingIncose.stderr}`.includes('INCOSE CSV не найден') &&
    missingValue.status === 2 &&
    `${missingValue.stdout}${missingValue.stderr}`.includes('требуется значение');
  console.log(`${p731 ? 'PASS' : 'FAIL'}  P2-73.1: --promise-csv/--incose-csv без значения или файла → exit 2`);
  if (!p731) process.exitCode = 1;
  const reqevalDir = join(tmp, 'reqeval');
  mkdirSync(join(reqevalDir, 'data'), { recursive: true });
  writeFileSync(
    join(reqevalDir, 'data', 'training.tsv'),
    'id\ttext\tclass\n1\tThe report is generated at night.\tNOCUOUS\n',
    'utf8',
  );
  writeFileSync(
    join(reqevalDir, 'data', 'test.tsv'),
    'id\ttext\tclass\n2\tIt is generated.\tINNOCUOUS\n',
    'utf8',
  );
  const validReqEval = evalRun(['--reqeval-dir', reqevalDir]);
  const p732 =
    missingReqEval.status === 2 &&
    `${missingReqEval.stdout}${missingReqEval.stderr}`.includes('каталог ReqEval не найден') &&
    validReqEval.status === 0 &&
    `${validReqEval.stdout}${validReqEval.stderr}`.includes('## ReqEval');
  console.log(`${p732 ? 'PASS' : 'FAIL'}  P2-73.2: --reqeval-dir проверяет каталог/TSV, валидный каталог работает`);
  if (!p732) process.exitCode = 1;
  const p733 =
    badGate.status === 2 &&
    `${badGate.stdout}${badGate.stderr}`.includes('0..100') &&
    badRange.status === 2 &&
    `${badRange.stdout}${badRange.stderr}`.includes('0..100');
  console.log(`${p733 ? 'PASS' : 'FAIL'}  P2-73.3: --fail-under-precision/recall валидируют число 0..100`);
  if (!p733) process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
