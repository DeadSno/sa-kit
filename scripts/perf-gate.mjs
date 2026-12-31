#!/usr/bin/env node
/**
 * P2-120.1: перформанс-гейт CI — full-lint 120 файлов и инкремент против зафиксированного
 * baseline (минимум из 7 прогонов после 2 прогревочных — устойчив к фоновым пикам;
 * отдельные базы по ключу `<platform>|<major Node>` в `envBaselines`, например
 * `linux|22` для CI ubuntu; допуск ±25%: замедление >25% блокирует, ускорение >25% —
 * предупреждение с предложением обновить baseline явным коммитом;
 * `--strict` блокирует и ускорение).
 * Использование:
 *   npm run build && node scripts/perf-gate.mjs
 *   node scripts/perf-gate.mjs --update-baseline
 *   node scripts/perf-gate.mjs --simulate-regression 1.5   (физическая проверка гейта)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, runIncremental, runStructural } from '../dist/index.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const baselinePath = join(repoRoot, 'scripts', 'perf-baseline.json');
const args = process.argv.slice(2);
const updateBaseline = args.includes('--update-baseline');
const strict = args.includes('--strict');
const simIdx = args.indexOf('--simulate-regression');
const regressionFactor = simIdx >= 0 ? Number(args[simIdx + 1]) : 1;
if (!Number.isFinite(regressionFactor) || regressionFactor <= 0) {
  console.error('perf-gate: --simulate-regression требует положительное число');
  process.exit(2);
}

const N = 120;
const RUNS = 7;
const WARMUP = 2;
const METRICS = ['fullMs', 'incrementalUnchangedMs', 'incrementalOneChangedMs'];

// Детерминированный корпус из 120 требований (как в scripts/benchmark-incremental.mjs):
// непересекающаяся лексика тел, иначе SA-STR-025 каскадно меняет пары-duplicates.
const files = Array.from({ length: N }, (_, i) => {
  const id = `US-${String(i + 1).padStart(3, '0')}`;
  const uniqueBody = Array.from({ length: 15 }, (_, j) => `тема${i}слово${j}альфа`).join(' ') + '.';
  const body = i === 0 ? 'Система работает быстро.' : i === 1 ? 'См. US-001.' : uniqueBody;
  return {
    path: `spec/us-${i + 1}.md`,
    source: `---\nid: ${id}\ntype: user-story\ntitle: T${i + 1}\nstatus: draft\n---\n\n# T${i + 1}\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 100 мс.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
  };
});
const changedFiles = files.map((f, i) =>
  i === 0 ? { ...f, source: f.source.replace('быстро', 'медленно') } : f,
);
const config = structuredClone(DEFAULT_CONFIG);

function sample() {
  const fullT0 = performance.now();
  const full = runStructural(files, config);
  const fullMs = performance.now() - fullT0;

  const state = { hashes: new Map() };
  const first = runIncremental(files, config, state);
  const unchangedT0 = performance.now();
  const unchanged = runIncremental(files, config, state, first.report);
  const incrementalUnchangedMs = performance.now() - unchangedT0;
  const changedT0 = performance.now();
  const oneChanged = runIncremental(changedFiles, config, state, first.report);
  const incrementalOneChangedMs = performance.now() - changedT0;

  if (
    unchanged.unchangedFiles.length !== N ||
    oneChanged.changedFiles.length !== 1 ||
    oneChanged.affectedFiles.length !== 1 ||
    full.files.length !== N
  ) {
    throw new Error('perf-gate: неожиданные множества файлов в инкрементальном прогоне');
  }
  return { fullMs, incrementalUnchangedMs, incrementalOneChangedMs };
}

const round = (x) => Number(x.toFixed(2));

for (let i = 0; i < WARMUP; i++) sample();
const collected = Object.fromEntries(METRICS.map((m) => [m, []]));
for (let i = 0; i < RUNS; i++) {
  const s = sample();
  for (const m of METRICS) collected[m].push(s[m] * regressionFactor);
}
// Минимум серии устойчивее медианы к случайным фоновым пикам планировщика:
// регрессия в коде поднимает и минимум, а разовый OS-скачок — нет.
const actual = Object.fromEntries(METRICS.map((m) => [m, round(Math.min(...collected[m]))]));

// Ключ среды: baseline в CI (ubuntu/Node 22) и на win32/Node 26 различаются
// из-за планировщика/файловой системы — сравниваем каждую среду со своей базой.
const envKey = `${process.platform}|${process.versions.node.split('.')[0]}`;

if (updateBaseline) {
  let prev = {};
  try {
    prev = JSON.parse(readFileSync(baselinePath, 'utf8'));
  } catch {
    prev = {};
  }
  const baseline = {
    schemaVersion: 1,
    updated: new Date().toISOString().slice(0, 10),
    files: N,
    runs: RUNS,
    tolerancePercent: 25,
    env: `${process.platform} / Node ${process.version}`,
    metrics: actual,
    ...(prev.envBaselines ? { envBaselines: prev.envBaselines } : {}),
  };
  if (envKey === 'linux|22' && baseline.envBaselines) {
    baseline.envBaselines[envKey] = {
      measuredAt: `CI ${new Date().toISOString().slice(0, 10)}`,
      ...actual,
    };
  }
  writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
  console.log(`perf-gate: baseline обновлён (${envKey}) → ${baselinePath}`);
  console.log(JSON.stringify(baseline, null, 2));
  process.exit(0);
}

let baseline;
try {
  baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
} catch {
  console.error('perf-gate: нет scripts/perf-baseline.json — сначала --update-baseline');
  process.exit(2);
}
const tolerance = baseline.tolerancePercent ?? 25;
const envBase = baseline.envBaselines?.[envKey];
const baseMetrics = envBase ?? baseline.metrics;
const failures = [];
const warnings = [];
console.log(
  `| Метрика (${N} файлов, минимум ${RUNS}; база ${envBase ? envKey : baseline.env}) | Baseline | Факт | Допуск ±${tolerance}% |`,
);
console.log('|---|---:|---:|---:|');
for (const m of METRICS) {
  const b = baseMetrics[m];
  const a = actual[m];
  const hi = round(b * (1 + tolerance / 100));
  const lo = round(b * (1 - tolerance / 100));
  console.log(`| ${m} | ${b} мс | ${a} мс | ${lo}…${hi} мс |`);
  if (a > hi) failures.push(`${m}: ${a} мс > ${hi} мс (база ${b} мс, регрессия)`);
  else if (a < lo) {
    const msg = `${m}: ${a} мс < ${lo} мс (быстрее базы — обновите baseline явным коммитом)`;
    if (strict) failures.push(msg);
    else warnings.push(msg);
  }
}
if (regressionFactor !== 1) {
  console.log(`Симуляция регрессии: все замеры умножены на ${regressionFactor} (проверка гейта).`);
}
for (const w of warnings) console.log(`PERF GATE WARN  ${w}`);
if (failures.length > 0) {
  for (const f of failures) console.error(`PERF GATE FAIL  ${f}`);
  process.exit(1);
}
console.log('PERF GATE PASS');
