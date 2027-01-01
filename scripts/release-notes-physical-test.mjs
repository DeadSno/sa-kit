#!/usr/bin/env node
/**
 * F-74.1/F-74.2/F-74.3: физический прогон `sa-kit release-notes --since <ref>`
 * и `sa-kit release-bom` на двух git-ревизиях:
 *   - добавление требования, удаление с supersedes, изменение AC и ужесточение порога;
 *   - breaking-эвристики + draft-предложения, отсутствие ложных на косметике;
 *   - BOM (версии/статусы/покрытие) до и после ревизии.
 * Использование: npm run build && node scripts/release-notes-physical-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const DOC = (id, statement, ac, extraFm = '', version = '1', status = 'draft') =>
  `---\nid: ${id}\ntype: prd\ntitle: ${id}\nstatus: ${status}\nversion: ${version}\n${extraFm}---\n\n# ${id}\n\n${statement}\n\n## Критерии приёмки\n\n- ${ac}\n\n## Негативный сценарий\n\nОшибка ввода.\n`;

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-release-notes-'));
const proj = join(tmp, 'proj');
try {
  mkdirSync(join(proj, 'spec', 'tests'), { recursive: true });
  git(['init'], proj);
  git(['config', 'user.email', 'sa-kit@example.local'], proj);
  git(['config', 'user.name', 'SA-Kit Smoke'], proj);
  writeFileSync(
    join(proj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], trace: { strict: true } }, null, 2),
    'utf8',
  );
  // Базовая ревизия.
  writeFileSync(
    join(proj, 'spec', 'FR-001.md'),
    DOC('FR-001', 'Система должна отвечать не более чем за 2 с.', 'AC1: Ответ за 2 секунды.'),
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
  writeFileSync(
    join(proj, 'spec', 'tests', 'TC-001.md'),
    '---\nid: TC-001\ntype: test-case\ntitle: Тест оплаты\nstatus: draft\ncovers: FR-001.AC1\n---\n\n# TC-001\n\ncovers FR-001.AC1\n',
    'utf8',
  );
  git(['add', '-A'], proj);
  git(['commit', '-m', 'base'], proj);
  const base = git(['rev-parse', 'HEAD'], proj);

  // F-74.3: BOM базовой ревизии (версии/статусы/покрытие).
  const baseBomRun = await runCli(['release-bom', '--format', 'json'], proj);
  let baseBom = null;
  try {
    baseBom = JSON.parse(baseBomRun.stdout);
  } catch {
    baseBom = null;
  }
  check(
    'F-74.3: release-bom базовой ревизии содержит версии/статусы/покрытие AC',
    baseBomRun.status === 0 &&
      baseBom?.summary?.requirements === 3 &&
      baseBom?.entries?.find((e) => e.id === 'FR-001')?.version === '1' &&
      baseBom?.entries?.find((e) => e.id === 'FR-001')?.ac?.covered === 1,
    `status=${baseBomRun.status} reqs=${baseBom?.summary?.requirements} covered=${baseBom?.entries?.find((e) => e.id === 'FR-001')?.ac?.covered}`,
  );

  // Новая ревизия: FR-001 ужесточает порог и AC, заменяет FR-002, поднимает версию/статус; добавлен US-003.
  writeFileSync(
    join(proj, 'spec', 'FR-001.md'),
    DOC(
      'FR-001',
      'Система должна отвечать не более чем за 1 с.',
      'AC1: Ответ за 1 секунду.',
      'supersedes: FR-002\n',
      '2',
      'approved',
    ),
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

  // F-74.2: breaking-эвристики + draft-предложения; superseded не даёт ложного requirement-removed.
  const kinds = (notes?.breaking ?? []).map((b) => `${b.id}:${b.kind}`);
  const proposalsValid =
    Array.isArray(notes?.breaking) &&
    notes.breaking.length > 0 &&
    notes.breaking.every(
      (b) =>
        !b.proposal ||
        (typeof b.proposal.text === 'string' &&
          b.proposal.text.length > 0 &&
          typeof b.proposal.evidenceQuote === 'string' &&
          b.proposal.evidenceQuote.length > 0),
    );
  check(
    'F-74.2: breaking находит ac-removed и threshold-tightened, не флагает superseded, идеи через draft-контракт',
    jsonRun.status === 0 &&
      kinds.includes('FR-001:ac-removed') &&
      kinds.includes('FR-001:threshold-tightened') &&
      !kinds.some((k) => k.endsWith(':requirement-removed')) &&
      proposalsValid &&
      md.includes('## Разрушающие изменения') &&
      md.includes('Предложение (draft):'),
    `kinds=${kinds.join(',')} proposals=${proposalsValid}`,
  );

  // F-74.3: BOM новой ревизии (md + json) — версии/статусы/новое требование/покрытие.
  const bomRun = await runCli(['release-bom', '--format', 'json'], proj);
  const bomMdRun = await runCli(['release-bom', '--format', 'md'], proj);
  let bom = null;
  try {
    bom = JSON.parse(bomRun.stdout);
  } catch {
    bom = null;
  }
  const fr1 = bom?.entries?.find((e) => e.id === 'FR-001');
  check(
    'F-74.3: release-bom-reflecting версии/статусы/покрытие и md-таблица',
    bomRun.status === 0 &&
      bomMdRun.status === 0 &&
      bom?.summary?.requirements === 3 &&
      fr1?.version === '2' &&
      fr1?.status === 'approved' &&
      fr1?.ac?.covered === 1 &&
      bom.entries.some((e) => e.id === 'US-003') &&
      !bom.entries.some((e) => e.id === 'FR-002') &&
      bomMdRun.stdout.includes('# Спецификация релиза (BOM)') &&
      bomMdRun.stdout.includes('| FR-001 | prd | FR-001 | approved | 2 |'),
    `status=${bomRun.status}/${bomMdRun.status} reqs=${bom?.summary?.requirements} fr1=${fr1?.version}/${fr1?.status}/ac=${fr1?.ac?.covered}`,
  );

  // Косметическая правка после коммита новой ревизии → ни breaking, ни смысловых изменений.
  git(['add', '-A'], proj);
  git(['commit', '-m', 'after'], proj);
  const after = git(['rev-parse', 'HEAD'], proj);
  const us1Path = join(proj, 'spec', 'US-001.md');
  writeFileSync(us1Path, `${readFileSync(us1Path, 'utf8')}  \n`, 'utf8');
  const cosmetic = await runCli(['release-notes', '--since', after, '--format', 'json'], proj);
  let cosmeticJson = null;
  try {
    cosmeticJson = JSON.parse(cosmetic.stdout);
  } catch {
    cosmeticJson = null;
  }
  check(
    'F-74.2/F-74.3: ложных breaking/изменений на косметике нет',
    cosmetic.status === 0 &&
      Array.isArray(cosmeticJson?.breaking) &&
      cosmeticJson.breaking.length === 0 &&
      (cosmeticJson?.added ?? []).length === 0 &&
      (cosmeticJson?.removed ?? []).length === 0 &&
      (cosmeticJson?.superseded ?? []).length === 0 &&
      (cosmeticJson?.acChanged ?? []).length === 0,
    `status=${cosmetic.status} breaking=${cosmeticJson?.breaking?.length} added=${cosmeticJson?.added?.length}`,
  );

  const noSince = await runCli(['release-notes'], proj);
  const badRef = await runCli(['release-notes', '--since', 'no-such-ref'], proj);
  const badFormat = await runCli(['release-notes', '--since', base, '--format', 'xml'], proj);
  const badBomFormat = await runCli(['release-bom', '--format', 'xml'], proj);
  check(
    'ошибки входа (без --since / битый реф / битый формат) → exit 2',
    noSince.status === 2 &&
      badRef.status === 2 &&
      badFormat.status === 2 &&
      badBomFormat.status === 2,
    `noSince=${noSince.status} badRef=${badRef.status} badFormat=${badFormat.status} badBom=${badBomFormat.status}`,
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
