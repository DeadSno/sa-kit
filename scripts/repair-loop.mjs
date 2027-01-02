#!/usr/bin/env node
/**
 * F-93.2: эталонный цикл починки требований с бюджетом и объективным гейтом:
 *   lint → sa_plan_fixes → sa_apply_fix → re-lint (≤3 итераций),
 *   затем objective-gate (scripts/agent-steward-gate.mjs).
 * Использует настоящий CLI и настоящий MCP stdio-процесс; файлы меняются только
 * через sa_apply_fix с docHash (TOCTOU-защита).
 *
 * Использование:
 *   node scripts/repair-loop.mjs --path <файл|каталог> [--config <path>] [--max-iterations 3] [--max-fixes 10]
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
const mcp = join(repoRoot, 'dist', 'mcp', 'server.js');
const gate = join(repoRoot, 'scripts', 'agent-steward-gate.mjs');

const args = process.argv.slice(2);
function option(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const target = option('--path', '');
const configPath = option('--config', undefined);
const maxIterations = Number(option('--max-iterations', '3'));
const maxFixes = Number(option('--max-fixes', '10'));
if (!target || !Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 3) {
  console.error('repair-loop: нужен --path <файл|каталог>; --max-iterations — целое 1..3');
  process.exit(2);
}
const cwd = process.cwd();
const extra = configPath ? ['--config', configPath] : [];

function lint() {
  const r = spawnSync(process.execPath, [cli, 'lint', target, '--format', 'json', ...extra], {
    cwd,
    encoding: 'utf8',
  });
  let report = null;
  try {
    report = JSON.parse(r.stdout ?? '');
  } catch {
    // exit 2 — ошибка конфигурации
  }
  return { status: r.status ?? 2, report, stderr: r.stderr ?? '' };
}

function objectiveGate() {
  const r = spawnSync(
    process.execPath,
    [gate, ...(configPath ? ['--config', configPath] : []), ...splitPaths()],
    { cwd, encoding: 'utf8' },
  );
  return { status: r.status ?? 2, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function splitPaths() {
  return target.split(',').map((s) => s.trim()).filter(Boolean).flatMap((p) => ['--path', p]);
}

const transport = new StdioClientTransport({ command: process.execPath, args: [mcp], cwd, env: process.env });
const client = new Client({ name: 'repair-loop', version: '0.0.1' });
await client.connect(transport);

const trace = [];
let outcome = 'budget-exceeded';
try {
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const before = lint();
    if (before.status === 2 || before.report === null) {
      outcome = 'config-error';
      trace.push({ iteration, lint: before.status, error: before.stderr.trim().slice(0, 200) });
      break;
    }
    const errors = before.report.summary?.errors ?? 0;
    trace.push({ iteration, lint: before.status, score: before.report.summary?.score, errors });
    if (before.status === 0) {
      outcome = 'repaired';
      break;
    }

    // Все файлы с error-диагностиками чиним через MCP plan/apply (docHash TOCTOU).
    const errorPaths = [
      ...new Set(
        (before.report.files ?? [])
          .filter((f) => (f.diagnostics ?? []).some((d) => d.severity === 'error'))
          .map((f) => f.path),
      ),
    ].sort();
    let applied = 0;
    for (const rel of errorPaths) {
      if (applied >= maxFixes) break;
      const plan = await client.callTool({ name: 'sa_plan_fixes', arguments: { path: rel } });
      const payload = plan.structuredContent ?? {};
      const docHash = payload.docHash;
      if (!docHash) continue;
      const apply = await client.callTool({
        name: 'sa_apply_fix',
        arguments: { path: rel, docHash },
      });
      const appliedPayload = apply.structuredContent ?? {};
      if (appliedPayload.changed === true) applied += 1;
      trace[trace.length - 1].fixes = [
        ...(trace[trace.length - 1].fixes ?? []),
        { path: rel, changed: appliedPayload.changed ?? false, rules: appliedPayload.appliedRules ?? [] },
      ];
    }
    if (applied === 0) {
      outcome = 'no-progress';
      break;
    }
  }

  // Объективный гейт после цикла (не верим только exit 0 структурного линта).
  const finalLint = lint();
  if (finalLint.status === 0) {
    const g = objectiveGate();
    outcome = g.status === 0 && /"gate"\s*:\s*"pass"/.test(g.stdout) ? 'pass' : 'gate-blocked';
    trace.push({ objectiveGate: g.status, gate: g.stdout.trim().slice(0, 160) });
  }
} finally {
  await client.close();
}

console.log(JSON.stringify({ outcome, iterations: trace.filter((t) => t.iteration).length, budget: { maxIterations, maxFixes }, trace }, null, 2));
process.exit(outcome === 'pass' ? 0 : 1);
