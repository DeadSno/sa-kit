#!/usr/bin/env node
/**
 * P2-120.1: физическая проверка самого перформанс-гейта — нормальный прогон
 * проходит, искусственная регрессия (`--simulate-regression 1.5`) валит гейт.
 * Использование: npm run build && node scripts/perf-gate-physical-test.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const gate = join(repoRoot, 'scripts', 'perf-gate.mjs');
const baselinePath = join(repoRoot, 'scripts', 'perf-baseline.json');
let failed = false;
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failed = true;
}
const run = (...args) =>
  spawnSync(process.execPath, [gate, ...args], { cwd: repoRoot, encoding: 'utf8' });

const baselineExists = existsSync(baselinePath);
const baseline = baselineExists ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null;
check(
  'P2-120.1: baseline зафиксирован в репозитории (120 файлов, допуск 25%)',
  baseline?.schemaVersion === 1 &&
    baseline?.files === 120 &&
    baseline?.tolerancePercent === 25 &&
    typeof baseline?.metrics?.fullMs === 'number',
  baseline ? `${baseline.env}, full=${baseline.metrics.fullMs} мс` : 'отсутствует',
);

const normal = run();
check(
  'P2-120.1: обычный прогон гейта проходит (exit 0, PERF GATE PASS)',
  normal.status === 0 && normal.stdout.includes('PERF GATE PASS'),
  `exit=${normal.status}`,
);

const regressed = run('--simulate-regression', '1.5');
check(
  'P2-120.1: искусственная регрессия ×1.5 валит гейт (exit 1, PERF GATE FAIL)',
  regressed.status === 1 &&
    regressed.stderr.includes('PERF GATE FAIL') &&
    !regressed.stdout.includes('PERF GATE PASS'),
  `exit=${regressed.status}`,
);
if (failed) process.exit(1);
