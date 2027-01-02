#!/usr/bin/env node
/**
 * P2-122: ручной запуск mutation adequacy (Stryker) по src/core/rules/** и parser.
 * Не блокирует CI: запускается вручную/ежемесячно мейнтейнером; печатает mutation score
 * и top-10 выживших мутаций, JSON-отчёт — в reports/mutation/mutation.json.
 *
 * Использование: npx pnpm install && node scripts/stryker-run.mjs [--incremental]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const useIncremental = args.includes('--incremental');

function findBin(name) {
  for (const dir of [
    resolve(process.cwd(), 'node_modules', '.bin'),
    resolve(process.cwd(), '..', 'node_modules', '.bin'),
  ]) {
    const cmd = join(dir, process.platform === 'win32' ? `${name}.cmd` : name);
    if (existsSync(cmd)) return cmd;
  }
  return null;
}

const strykerBin = findBin('stryker');
if (!strykerBin) {
  console.error(
    'stryker-run: не найден локальный stryker — выполните: npx pnpm install (или npx pnpm test)',
  );
  process.exit(2);
}

const reportPath = resolve(process.cwd(), 'reports', 'mutation', 'mutation.json');
console.log(
  `stryker-run: запуск мутации по src/core/rules/** и src/core/parser/**${useIncremental ? ' (incremental)' : ''}…`,
);
const started = Date.now();
const runArgs = useIncremental ? ['run', '--incremental'] : ['run'];
const run = spawnSync(strykerBin, runArgs, {
  cwd: process.cwd(),
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
});
const stdout = run.stdout ?? '';
const stderr = run.stderr ?? '';
const lastLines = [...stdout.split(/\r?\n/), ...stderr.split(/\r?\n/)]
  .map((l) => l.trim())
  .filter(Boolean)
  .slice(-40);
for (const line of lastLines) console.log(line);

let report = null;
if (existsSync(reportPath)) {
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch {
    report = null;
  }
}
const survived = [];
let killed = 0;
let total = 0;
let timeout = 0;
if (report?.files) {
  for (const file of Object.values(report.files)) {
    for (const mutant of file.mutants ?? []) {
      total++;
      if (mutant.status === 'Killed') killed++;
      else if (mutant.status === 'Survived') survived.push({ file: mutant.location?.sourcePath ?? '(file)', id: mutant.id, mutatorName: mutant.mutatorName, replacement: mutant.replacement });
      else if (mutant.status === 'TimedOut') timeout++;
    }
  }
}
const score = total === 0 ? null : Math.round((killed / total) * 10000) / 100;
survived.sort(
  (a, b) =>
    String(a.file).localeCompare(String(b.file)) ||
    String(a.mutatorName).localeCompare(String(b.mutatorName)),
);
console.log(
  `\nstryker-run: mutation score ${score === null ? 'n/a' : `${score}%`} (killed ${killed}/${total}, timeout ${timeout}, ${(Date.now() - started) / 1000} c)`,
);
if (survived.length > 0) {
  console.log('top-10 выживших мутаций:');
  for (const s of survived.slice(0, 10)) {
    console.log(`- ${s.file} #${s.id} [${s.mutatorName}] ${String(s.replacement ?? '').slice(0, 80)}`);
  }
}
console.log(`stryker-run: отчёт ${reportPath}`);
try {
  rmSync(resolve(process.cwd(), '.stryker-tmp'), { recursive: true, force: true });
} catch {}
process.exit(run.status ?? 1);
