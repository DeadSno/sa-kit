#!/usr/bin/env node
/**
 * Pack-smoke: ставит собранный tarball в чистый временный каталог и проверяет
 * установленный bin (lint эталонной фикстуры) и MCP-handshake установленного сервера.
 * Использование: node scripts/pack-smoke.mjs <path-to-sa-kit-0.0.1.tgz>
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const tarball = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(tarball)) {
  console.error(`pack-smoke: не найден tarball: ${process.argv[2] ?? '(аргумент не передан)'}`);
  process.exit(2);
}

const dir = mkdtempSync(join(tmpdir(), 'sa-kit-pack-'));
const isWin = process.platform === 'win32';
console.log(`pack-smoke: tarball=${tarball}`);
console.log(`pack-smoke: tmp=${dir}`);

function runShell(command, cwd) {
  return spawnSync(command, { cwd, shell: true, encoding: 'utf8' });
}

function assertOk(label, result, expectStatus = 0) {
  if (result.status !== expectStatus) {
    console.error(`pack-smoke: FAIL ${label} (status=${result.status})`);
    console.error(result.stdout ?? '');
    console.error(result.stderr ?? '');
    throw new Error(label);
  }
  console.log(`pack-smoke: OK ${label}`);
}

async function mcpHandshake(serverJs) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('node', [serverJs], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      rejectPromise(new Error(`MCP handshake: timeout, stdout=${out.slice(0, 300)}`));
    }, 15000);
    const finish = (fn, value) => {
      clearTimeout(timer);
      child.kill();
      fn(value);
    };
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      const lines = out.trim().split('\n').filter(Boolean);
      for (const line of lines) {
        let parsed;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (parsed.id === 2) {
          const names = (parsed.result?.tools ?? []).map((t) => t.name);
          if (!names.includes('sa_lint_structural')) {
            finish(rejectPromise, new Error(`tools/list без sa_lint_structural: ${names.join(',')}`));
          } else {
            finish(resolvePromise, names);
          }
          return;
        }
      }
    });
    child.on('error', (err) => finish(rejectPromise, err));
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`,
    );
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  });
}

let smokePassed = false;
try {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'sa-kit-pack-smoke', private: true, version: '0.0.0' }),
    'utf8',
  );
  assertOk('npm install tarball', runShell(`npm install --no-audit --no-fund "${tarball}"`, dir));

  const bin = join(dir, 'node_modules', '.bin', isWin ? 'sa-kit.cmd' : 'sa-kit');
  const version = runShell(`"${bin}" --version`, dir);
  assertOk('--version', version);
  if (!/^\d+\.\d+\.\d+/.test((version.stdout ?? '').trim()))
    throw new Error(`--version без семантической версии: ${version.stdout}`);
  console.log(`pack-smoke: OK bin version ${(version.stdout ?? '').trim()}`);

  const goodFixture = join(dir, 'node_modules', 'sa-kit', 'spec', 'examples', 'good', 'auth-login.md');
  const lint = runShell(`"${bin}" lint "${goodFixture}"`, dir);
  assertOk('lint good fixture', lint);
  if (!(lint.stdout ?? '').includes('score 100')) throw new Error(`lint good без score 100:\n${lint.stdout}`);
  console.log('pack-smoke: OK lint good fixture (score 100)');

  const names = await mcpHandshake(join(dir, 'node_modules', 'sa-kit', 'dist', 'mcp', 'server.js'));
  console.log(`pack-smoke: OK MCP handshake, tools: ${names.join(', ')}`);
  console.log('pack-smoke: PASS');
  smokePassed = true;
} catch (err) {
  console.error(`pack-smoke: FAIL ${err instanceof Error ? err.message : String(err)}`);
  console.error(`pack-smoke: каталог сохранён для разбора: ${dir}`);
  process.exit(1);
} finally {
  if (smokePassed) rmSync(dir, { recursive: true, force: true });
}
