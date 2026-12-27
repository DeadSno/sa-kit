#!/usr/bin/env node
/**
 * Objective gate для agent-steward (F-17.1): запускает sa-kit lint для путей истории,
 * разбирает JSON и возвращает 0 только при exit 0 (зелёный гейт).
 * Использование: node scripts/agent-steward-gate.mjs --path spec/us-001.md [--config ...] [--baseline ...]
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
const args = process.argv.slice(2);
function option(name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
const paths = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--path' && args[i + 1]) paths.push(args[++i]);
}
const extra = [];
for (const [flag, name] of [
  ['--config', option('--config')],
  ['--baseline', option('--baseline')],
]) {
  if (name) extra.push(flag, name);
}

const res = spawnSync(process.execPath, [cli, 'lint', ...paths, '--format', 'json', ...extra], {
  cwd: process.cwd(),
  encoding: 'utf8',
});
let report = null;
try {
  report = JSON.parse(res.stdout ?? '');
} catch {
  // exit 2 (ошибка конфига) оставляет report=null
}
if (res.status === 2 || report === null) {
  console.error(JSON.stringify({ gate: 'blocked', reason: 'config-error', stderr: res.stderr }));
  process.exit(2);
}
const blocking = report.files.flatMap((f) =>
  f.diagnostics.map((d) => ({ path: f.path, ruleId: d.ruleId, severity: d.severity, message: d.message })),
);
console.log(
  JSON.stringify({
    gate: res.status === 0 ? 'pass' : 'blocked',
    exitCode: res.status,
    score: report.summary.score,
    errors: report.summary.errors,
    blocking,
  }),
);
process.exit(res.status ?? 2);
