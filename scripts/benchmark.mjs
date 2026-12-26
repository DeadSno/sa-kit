#!/usr/bin/env node
/**
 * Бенчмарк SA-Kit на реальных корпусах (DeadSno/sa-portfolio + фикстуры репозитория).
 * Использование: pnpm build && node scripts/benchmark.mjs <path-to-sa-portfolio>
 * Печатает markdown-таблицы: сводка по режимам и счётчики по правилам.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
const portfolioRoot = process.argv[2] ? resolve(process.argv[2]) : null;

if (!existsSync(cli)) {
  console.error('benchmark: нет dist/cli/index.js — сначала pnpm build');
  process.exit(2);
}
if (!portfolioRoot || !existsSync(join(portfolioRoot, 'zooticket', 'docs'))) {
  console.error('benchmark: укажите путь к клону DeadSno/sa-portfolio');
  process.exit(2);
}

function runLint(label, cwd, args) {
  const res = spawnSync(process.execPath, [cli, 'lint', ...args, '--format', 'json'], {
    cwd,
    encoding: 'utf8',
  });
  let report;
  try {
    report = JSON.parse(res.stdout);
  } catch {
    console.error(`benchmark: ${label} не вернул JSON\n${res.stdout}\n${res.stderr}`);
    process.exit(1);
  }
  const byRule = new Map();
  for (const f of report.files) {
    for (const d of f.diagnostics) byRule.set(d.ruleId, (byRule.get(d.ruleId) ?? 0) + 1);
  }
  const rules = [...byRule.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`### ${label}`);
  console.log('');
  console.log('| Метрика | Значение |');
  console.log('|---|---:|');
  console.log(`| Файлов/требований | ${report.files.length} |`);
  console.log(`| Ошибок | ${report.summary.errors} |`);
  console.log(`| Предупреждений | ${report.summary.warnings} |`);
  console.log(`| Score | ${report.summary.score} |`);
  console.log('');
  console.log('| Правило | Кол-во |');
  console.log('|---|---:|');
  for (const [ruleId, count] of rules.length ? rules : [['—', 0]]) {
    console.log(`| ${ruleId} | ${count} |`);
  }
  console.log('');
  return report;
}

const reqDirs = [
  join(portfolioRoot, 'zooticket', 'docs', '01-requirements'),
  join(portfolioRoot, 'zooticket', 'docs', '02-use-cases'),
];
runLint('sa-portfolio, без пресета', portfolioRoot, reqDirs);
runLint('sa-portfolio, --preset zooticket', portfolioRoot, [...reqDirs, '--preset', 'zooticket']);
runLint('Фикстуры репозитория (spec/examples)', repoRoot, [
  'spec/examples/good',
  'spec/examples/theory',
  'spec/examples/portfolio',
]);
