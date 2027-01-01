#!/usr/bin/env node
/**
 * F-81.2: CI-smoke для встроенных rule-паков и доменных шаблонов:
 *   1) `packs list --format json` — все записи индекса совместимы с ядром;
 *   2) для каждого пака индекса с метаданным `corpus` — `packs test` с P/R-гейтом 100%/100%;
 *   3) для каждого встроенного домена — `init --domain-template <domain> --full` → `lint` (exit 0).
 * Использование: npm run build && node scripts/pack-domain-smoke.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
if (!existsSync(cli)) {
  console.error('pack-domain-smoke: нет dist/cli/index.js — выполните npm run build');
  process.exit(2);
}
const { DOMAIN_PROFILES, CORE_VERSION } = await import(
  pathToFileURL(join(repoRoot, 'dist', 'index.js')).href
);

let failures = 0;
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`);
  if (!cond) failures++;
}

function runCli(args, cwd) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env: process.env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
  });
}

const indexDir = join(repoRoot, 'spec', 'packs');
const index = JSON.parse(readFileSync(join(indexDir, 'community-index.json'), 'utf8'));

// 1) Индекс: все записи совместимы, есть minCoreVersion и corpus.
const list = await runCli(['packs', 'list', '--format', 'json'], repoRoot);
let listJson = null;
try {
  listJson = JSON.parse(list.stdout);
} catch {
  listJson = null;
}
const metadataOk =
  Array.isArray(index.packs) &&
  index.packs.length > 0 &&
  index.packs.every(
    (p) =>
      /^\d+\.\d+\.\d+$/.test(String(p.minCoreVersion ?? '')) &&
      typeof p.corpus === 'string' &&
      p.corpus.length > 0 &&
      existsSync(join(indexDir, p.corpus)) &&
      existsSync(join(indexDir, p.path)),
  );
check(
  `F-81.2: manifest community-index имеет minCoreVersion/corpus для всех ${index.packs.length} паков (ядро ${CORE_VERSION})`,
  list.status === 0 && metadataOk && listJson?.coreVersion === CORE_VERSION,
  `status=${list.status} metadata=${metadataOk} entries=${listJson?.packs?.length}`,
);
check(
  'F-81.2: packs list помечает все записи индекса совместимыми',
  list.status === 0 &&
    Array.isArray(listJson?.packs) &&
    listJson.packs.length === index.packs.length &&
    listJson.packs.every((p) => p.compatible === true),
  `compatible=${(listJson?.packs ?? []).filter((p) => p.compatible).length}/${index.packs.length}`,
);

// 2) P/R-гейт встроенных паков по собственным корпусам.
for (const entry of index.packs) {
  const packPath = join(indexDir, entry.path);
  const corpusPath = join(indexDir, entry.corpus ?? '');
  if (!existsSync(corpusPath)) {
    check(`F-81.2: корпус пака ${entry.name} отсутствует`, false, corpusPath);
    continue;
  }
  const run = await runCli(
    [
      'packs',
      'test',
      packPath,
      '--corpus',
      corpusPath,
      '--format',
      'json',
      '--min-precision',
      '1',
      '--min-recall',
      '1',
    ],
    repoRoot,
  );
  let result = null;
  try {
    result = JSON.parse(run.stdout);
  } catch {
    result = null;
  }
  check(
    `F-81.2: packs test ${entry.name} — P/R 100%/100%`,
    run.status === 0 &&
      result?.passed === true &&
      result?.precision === 1 &&
      result?.recall === 1 &&
      (result?.misses ?? []).length === 0,
    `status=${run.status} cases=${result?.cases} P=${result?.precision} R=${result?.recall} misses=${(result?.misses ?? []).length}`,
  );
}

// 3) Доменные шаблоны: init --domain-template <domain> --full → lint (exit 0).
const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-domain-smoke-'));
try {
  for (const domain of Object.keys(DOMAIN_PROFILES)) {
    const proj = join(tmp, domain);
    mkdirSync(proj, { recursive: true });
    const init = await runCli(['init', '--domain-template', domain, '--full'], proj);
    const lint = await runCli(['lint'], proj);
    const summary = (lint.stdout.match(/Итого:[^\n]*/) ?? [''])[0];
    check(
      `F-81.2: init --domain-template ${domain} --full → lint exit 0`,
      init.status === 0 && lint.status === 0,
      `init=${init.status} lint=${lint.status} ${summary}`,
    );
  }
} catch (err) {
  check(
    `F-81.2: доменный smoke — неперехваченное исключение`,
    false,
    err instanceof Error ? err.message : String(err),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? '\npack-domain-smoke: ВСЕ ПРОВЕРКИ ПРОШЛИ'
    : `\npack-domain-smoke: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`,
);
process.exit(failures === 0 ? 0 : 1);
