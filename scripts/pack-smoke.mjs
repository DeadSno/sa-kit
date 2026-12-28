#!/usr/bin/env node
/**
 * Pack-smoke: ставит собранный tarball в чистый временный каталог и проверяет
 * установленный bin (lint эталонной фикстуры) и MCP-handshake установленного сервера.
 * Использование: node scripts/pack-smoke.mjs <path-to-sa-kit-0.0.4-alpha.tgz | каталог с ним | glob>
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

/**
 * Аргумент может быть файлом tarball (локально), каталогом с ним (CI передаёт
 * $RUNNER_TEMP: pwsh сам не раскрывает glob для native-команд) или glob-паттерном
 * с одним '*'. Для каталога/глоба берём самый свежий совпавший файл.
 */
function newestMatching(dir, prefix, suffix) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;
  const matches = readdirSync(dir)
    .filter((n) => n.startsWith(prefix) && n.endsWith(suffix))
    .map((n) => join(dir, n))
    .filter((p) => statSync(p).isFile())
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return matches[0] ?? null;
}

function resolveTarball(arg) {
  if (!arg) return null;
  if (existsSync(arg)) {
    const st = statSync(arg);
    if (st.isFile()) return resolve(arg);
    if (st.isDirectory()) return newestMatching(arg, 'sa-kit-', '.tgz');
    return null;
  }
  const base = basename(arg);
  const star = base.indexOf('*');
  if (star < 0) return null;
  return newestMatching(dirname(arg), base.slice(0, star), base.slice(star + 1));
}

const tarballArg = process.argv[2];
const tarball = resolveTarball(tarballArg);
if (!tarball) {
  console.error(`pack-smoke: не найден tarball: ${tarballArg ?? '(аргумент не передан)'}`);
  process.exit(2);
}

const dir = mkdtempSync(join(tmpdir(), 'sa-kit-pack-'));
const isWin = process.platform === 'win32';
console.log(`pack-smoke: tarball=${tarball}`);
console.log(`pack-smoke: tmp=${dir}`);

function runShell(command, cwd) {
  return spawnSync(command, { cwd, shell: true, encoding: 'utf8' });
}

// P2-72: tarball содержит spec/packs, но не корпус и не примеры (балласт репозитория).
const tarList = spawnSync('tar', ['-tzf', tarball], { encoding: 'utf8' });
if (tarList.status === 0) {
  const entries = tarList.stdout.split(/\r?\n/);
  const hasPacks = entries.some((e) => e === 'package/spec/packs/technical.json');
  const hasBallast = entries.some(
    (e) => e.startsWith('package/spec/corpus/') || e.startsWith('package/spec/examples/'),
  );
  if (!hasPacks || hasBallast) {
    console.error(`pack-smoke: FAIL состав tarball (packs=${hasPacks}, ballast=${hasBallast})`);
    process.exit(1);
  }
  console.log('pack-smoke: OK состав tarball (spec/packs есть, corpus/examples нет)');
} else {
  console.log('pack-smoke: WARN не удалось перечислить tarball (tar недоступен) — состав не проверен');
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

  // P2-72: spec/examples больше не входят в tarball — фикстуру пишем сами.
  const goodFixture = join(dir, 'good-auth-login.md');
  writeFileSync(
    goodFixture,
    '---\nid: US-005\ntype: user-story\ntitle: Вход по паролю\nstatus: approved\npriority: must\n---\n\n# Вход по паролю\n\nКак зарегистрированный пользователь, я хочу входить по адресу почты и паролю, чтобы получать доступ к своим заказам.\n\n## Критерии приёмки\n\n- AC1: При условии существующей учётной записи, когда пользователь вводит верный пароль, тогда открывается главная страница за не более чем 2 секунды.\n- AC2: Неверный пароль отклоняется после третьей попытки, учётная запись блокируется на 15 минут.\n\n## Негативный сценарий\n\nПри пустом пароле форма показывает ошибку «Заполните пароль» и не отправляет запрос.\n',
    'utf8',
  );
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
