#!/usr/bin/env node
/**
 * Физический тест семантического CLI-контура: локальный HTTP-стаб
 * OpenAI-compatible API + НАСТОЯЩИЙ процесс dist/cli с --semantic direct --fix-semantic.
 * Использование: pnpm build && node scripts/semantic-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
const QUOTE = 'система хорошо работала';
const REPLACEMENT = 'показывает главную страницу не более чем за 2 секунды';

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c.toString('utf8')));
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
function runCli(extraArgs) {
  // async spawn обязателен: spawnSync заблокировал бы event loop и HTTP-стаб в этом же процессе
  return new Promise((resolvePromise) => {
    const child = spawn(
      process.execPath,
      [cli, 'lint', docPath, '--config', configPath, '--semantic', 'direct', ...extraArgs],
      { cwd: repoRoot },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
  });
}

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
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(process.exitCode ? 'SEMANTIC PHYSICAL TEST: FAIL' : 'SEMANTIC PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
