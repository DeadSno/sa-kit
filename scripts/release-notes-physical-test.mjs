#!/usr/bin/env node
/**
 * F-74.1: физический прогон `sa-kit release-notes --since <ref>` на двух
 * git-ревизиях: добавление требования, удаление с `supersedes`, изменение AC.
 * Проверяются exit-коды, JSON-классификация и markdown-отчёт.
 *
 * Использование: npm run build && node scripts/release-notes-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
if (!existsSync(cli)) {
  console.error('release-notes-physical: нет dist/cli/index.js — выполните npm run build');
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
function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')}: ${r.stderr.trim() || `exit ${r.status}`}`);
  }
  return r.stdout.trim();
}

const DOC = (id, statement, ac, extraFm = '') =>
  `---\nid: ${id}\ntype: prd\ntitle: ${id}\nstatus: draft\n${extraFm}---\n\n# ${id}\n\n${statement}\n\n## Критерии приёмки\n\n- ${ac}\n\n## Негативный сценарий\n\nОшибка ввода.\n`;

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-release-notes-'));
const proj = join(tmp, 'proj');
try {
  mkdirSync(join(proj, 'spec'), { recursive: true });
  git(['init'], proj);
  git(['config', 'user.email', 'sa-kit@example.local'], proj);
  git(['config', 'user.name', 'SA-Kit Smoke'], proj);
  writeFileSync(
    join(proj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'] }, null, 2),
    'utf8',
  );
  // Базовая ревизия.
  writeFileSync(
    join(proj, 'spec', 'FR-001.md'),
    DOC('FR-001', 'Система обрабатывает заявку.', 'AC1: Ответ за 2 секунды.'),
    'utf8',
  );
  writeFileSync(
    join(proj, 'spec', 'FR-002.md'),
    DOC('FR-002', 'Устаревшая обработка заявки.', 'AC1: Заявка регистрируется за 3 секунды.'),
    'utf8',
  );
  writeFileSync(
    join(proj, 'spec', 'US-001.md'),
    DOC('US-001', 'Как пользователь, я хочу подавать заявку, чтобы получить услугу.', 'AC1: Заявка создаётся за 2 секунды.'),
    'utf8',
  );
  git(['add', '-A'], proj);
  git(['commit', '-m', 'base'], proj);
  const base = git(['rev-parse', 'HEAD'], proj);

  // Новая ревизия в working tree: FR-001 меняет AC и заменяет FR-002; добавляется US-003.
  writeFileSync(
    join(proj, 'spec', 'FR-001.md'),
    DOC('FR-001', 'Система обрабатывает заявку.', 'AC1: Ответ за 1 секунду.', 'supersedes: FR-002\n'),
    'utf8',
  );
  rmSync(join(proj, 'spec', 'FR-002.md'), { force: true });
  writeFileSync(
    join(proj, 'spec', 'US-003.md'),
    DOC('US-003', 'Как пользователь, я хочу отслеживать заявку, чтобы видеть статус.', 'AC1: Статус обновляется за 2 секунды.'),
    'utf8',
  );

  const jsonRun = await runCli(['release-notes', '--since', base, '--format', 'json'], proj);
  let notes = null;
  try {
    notes = JSON.parse(jsonRun.stdout);
  } catch {
    notes = null;
  }
  check(
    'F-74.1: release-notes JSON классифицирует added/superseded/removed/AC-changed',
    jsonRun.status === 0 &&
      notes?.since === base &&
      JSON.stringify(notes?.added) === JSON.stringify(['US-003']) &&
      JSON.stringify(notes?.superseded) === JSON.stringify(['FR-002']) &&
      JSON.stringify(notes?.removed) === JSON.stringify([]) &&
      Array.isArray(notes?.acChanged) &&
      notes.acChanged.length === 1 &&
      notes.acChanged[0]?.id === 'FR-001' &&
      notes.acChanged[0]?.removed?.some((x) => x.includes('2 секунды')) &&
      notes.acChanged[0]?.added?.some((x) => x.includes('1 секунду')),
    `status=${jsonRun.status} added=${JSON.stringify(notes?.added)} superseded=${JSON.stringify(notes?.superseded)} removed=${JSON.stringify(notes?.removed)} ac=${notes?.acChanged?.length}`,
  );

  const mdRun = await runCli(['release-notes', '--since', base], proj);
  const md = mdRun.stdout;
  check(
    'F-74.1: release-notes md содержит все четыре раздела и +/- строки AC',
    mdRun.status === 0 &&
      md.includes(`# Release notes (с ${base})`) &&
      md.includes('## Добавленные требования\n- US-003') &&
      md.includes('## Удалённые требования\n- (нет)') &&
      md.includes('## Заменённые требования (supersedes)\n- FR-002') &&
      md.includes('FR-001: − AC1: Ответ за 2 секунды.') &&
      md.includes('FR-001: + AC1: Ответ за 1 секунду.'),
    `status=${mdRun.status}`,
  );

  const noSince = await runCli(['release-notes'], proj);
  const badRef = await runCli(['release-notes', '--since', 'no-such-ref'], proj);
  const badFormat = await runCli(['release-notes', '--since', base, '--format', 'xml'], proj);
  check(
    'F-74.1: ошибки входа (без --since / битый реф / битый формат) → exit 2',
    noSince.status === 2 && badRef.status === 2 && badFormat.status === 2,
    `noSince=${noSince.status} badRef=${badRef.status} badFormat=${badFormat.status}`,
  );
} catch (err) {
  check(
    'release-notes physical: исключение',
    false,
    err instanceof Error ? err.stack ?? err.message : String(err),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? '\nrelease-notes-physical: ВСЕ ПРОВЕРКИ ПРОШЛИ'
    : `\nrelease-notes-physical: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`,
);
process.exit(failures === 0 ? 0 : 1);
