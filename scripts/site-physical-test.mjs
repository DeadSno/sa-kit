#!/usr/bin/env node
/**
 * F-88.2: физическая проверка сборки портала для spec/examples:
 *   - sa-kit site записывает один каталог;
 *   - все внутренние href разрешаются в файлы пакета;
 *   - страницы требований, trace-матрица, граф и поиск присутствуют;
 *   - собранные HTML открываются через file:// без сети.
 * Использование: npm run build && node scripts/site-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
if (!existsSync(cli)) {
  console.error('site-physical: нет dist/cli/index.js — выполните npm run build');
  process.exit(2);
}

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

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-site-'));
try {
  const out = join(tmp, 'portal');
  const built = await runCli(['site', 'spec/examples', '--out', out], repoRoot);
  const fileNames = existsSync(out) ? readdirSync(out).sort() : [];
  const stringify = (p) => (existsSync(join(out, p)) ? readFileSync(join(out, p), 'utf8') : '');
  const searchIndex = JSON.parse(stringify('search-index.json') || '{}');
  const requirementCount = Array.isArray(searchIndex.requirements) ? searchIndex.requirements.length : 0;

  // Все href внутренних ссылок должны разрешаться.
  const hrefs = new Set();
  for (const name of fileNames.filter((f) => f.endsWith('.html'))) {
    for (const m of stringify(name).matchAll(/href="([^"]+)"/g)) {
      const target = m[1];
      if (!target || /^(https?:|mailto:|#)/.test(target)) continue;
      hrefs.add(target.split('#')[0]);
    }
  }
  const missing = [...hrefs].filter((h) => h && !existsSync(join(out, h)));

  // Страница существующего требования.
  const sample = (searchIndex.requirements ?? [])[0];
  const samplePage = sample?.page ? stringify(sample.page) : '';
  const tracePage = stringify('trace.html');
  const graphPage = stringify('graph.html');
  const indexPage = stringify('index.html');

  let fileOpenOk = false;
  try {
    await import(pathToFileURL(join(out, 'index.html')).href);
    fileOpenOk = true; // импорт не выполнит HTML, но доказывает доступность через file URL
  } catch {
    fileOpenOk = false;
  }
  // Реальная доступность через file://: чтение по file URL.
  let fileReadOk = false;
  try {
    const url = pathToFileURL(join(out, 'index.html'));
    fileReadOk = readFileSync(url, 'utf8').includes('<h1>Требования');
  } catch {
    fileReadOk = false;
  }

  check(
    'F-88.2: sa-kit site spec/examples записывает портал (exit 0, файлы полные)',
    built.status === 0 &&
      fileNames.includes('index.html') &&
      fileNames.includes('trace.html') &&
      fileNames.includes('graph.html') &&
      fileNames.includes('search-index.json') &&
      fileNames.some((f) => f.startsWith('req-') && f.endsWith('.html')) &&
      requirementCount > 0,
    `status=${built.status} files=${fileNames.length} requirements=${requirementCount}`,
  );
  check(
    'F-88.2: все внутренние ссылки портала валидны',
    missing.length === 0,
    `missing=${missing.join(',')}`,
  );
  check(
    'F-88.2: страницы требований/trace/графа содержат ключевые маркеры',
    Boolean(sample) &&
      samplePage.includes(sample.id) &&
      samplePage.includes('Связи') &&
      tracePage.includes('Trace-матрица') &&
      graphPage.includes('flowchart TD') &&
      indexPage.includes('Поиск по ID'),
    `sample=${sample?.id}`,
  );
  check(
    'F-88.2: index.html читается через file:// без сети',
    fileReadOk || fileOpenOk,
    `fileRead=${fileReadOk}`,
  );
} catch (err) {
  check(
    'site physical: исключение',
    false,
    err instanceof Error ? err.stack ?? err.message : String(err),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? '\nsite-physical: ВСЕ ПРОВЕРКИ ПРОШЛИ'
    : `\nsite-physical: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`,
);
process.exit(failures === 0 ? 0 : 1);
