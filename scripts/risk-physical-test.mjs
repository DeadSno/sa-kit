#!/usr/bin/env node
/**
 * F-73.2: физический прогон `sa-kit risk` на git-фикстуре с churn, пробелами
 * покрытия и центральностью графа; детерминизм при равных входах, --since,
 * --top, text/json/html и секция Risk Radar в dashboard.
 * Использование: npm run build && node scripts/risk-physical-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
if (!existsSync(cli)) {
  console.error('risk-physical: нет dist/cli/index.js — выполните npm run build');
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
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim() || `exit ${r.status}`}`);
  return r.stdout.trim();
}

const DOC = (id, extra = '') =>
  `---\nid: ${id}\ntype: prd\ntitle: ${id}\nstatus: draft\n${extra}---\n\n# ${id}\n\nСистема должна обрабатывать заявку за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Ответ за 2 секунды.\n\n## Негативный сценарий\n\nОшибка.\n`;

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-risk-'));
const proj = join(tmp, 'proj');
try {
  mkdirSync(join(proj, 'spec'), { recursive: true });
  git(['init'], proj);
  git(['config', 'user.email', 'sa-kit@example.local'], proj);
  git(['config', 'user.name', 'SA-Kit Smoke'], proj);
  writeFileSync(
    join(proj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'] }),
    'utf8',
  );
  writeFileSync(join(proj, 'spec', 'FR-001.md'), DOC('FR-001'), 'utf8');
  writeFileSync(join(proj, 'spec', 'FR-002.md'), DOC('FR-002', 'relations:\n  - derives:FR-001\n'), 'utf8');
  writeFileSync(
    join(proj, 'spec', 'TC-001.md'),
    '---\nid: TC-001\ntype: test-case\ntitle: Test\nstatus: draft\ncovers: FR-001.AC1\n---\n\n# TC-001\n\ncovers FR-001.AC1\n',
    'utf8',
  );
  git(['add', '-A'], proj);
  git(['commit', '-m', 'base'], proj);

  // Два дополнительных коммита по FR-001 (churn) + правка AC у FR-002.
  writeFileSync(join(proj, 'spec', 'FR-001.md'), DOC('FR-001').replace('за 2 секунды', 'за 1 секунду'), 'utf8');
  git(['add', '-A'], proj);
  git(['commit', '-m', 'churn-1'], proj);
  writeFileSync(join(proj, 'spec', 'FR-001.md'), DOC('FR-001').replace('за 1 секунду', 'за 3 секунды'), 'utf8');
  writeFileSync(join(proj, 'spec', 'FR-002.md'), DOC('FR-002', 'relations:\n  - derives:FR-001\n').replace('за 2 секунды', 'за 4 секунды'), 'utf8');
  git(['add', '-A'], proj);
  git(['commit', '-m', 'churn-2'], proj);
  const base = git(['rev-parse', 'HEAD~2'], proj);

  const first = await runCli(['risk', '--format', 'json'], proj);
  const second = await runCli(['risk', '--format', 'json'], proj);
  const report = JSON.parse(first.stdout);
  check(
    'F-73.1/F-73.2: risk JSON детерминирован, FR-001 лидирует по churn+центральности',
    first.status === 0 &&
      second.status === 0 &&
      first.stdout === second.stdout &&
      report.items.length === 2 &&
      report.items[0]?.id === 'FR-001' &&
      report.items[0]?.volatility === 1 &&
      report.items[0]?.uncovered === 0 &&
      report.items[1]?.uncovered === 1,
    `status=${first.status} top=${report.items[0]?.id} score=${report.items[0]?.score} det=${first.stdout === second.stdout}`,
  );

  const sinceRun = await runCli(['risk', '--since', base, '--format', 'json'], proj);
  const sinceReport = JSON.parse(sinceRun.stdout);
  check(
    'F-73.2: --since <ref> выставляет семантический флаг изменений',
    sinceRun.status === 0 &&
      sinceReport.since === base &&
      sinceReport.items.some((i) => i.semanticChange === 1),
    `status=${sinceRun.status} since=${sinceReport.since} changed=${sinceReport.items.filter((i) => i.semanticChange).length}`,
  );

  const textRun = await runCli(['risk', '--format', 'text', '--top', '1'], proj);
  const htmlRun = await runCli(['risk', '--format', 'html', '--top', '2'], proj);
  check(
    'F-73.2: форматы text (--top 1) и html',
    textRun.status === 0 &&
      textRun.stdout.includes('FR-001') &&
      !textRun.stdout.includes('FR-002') &&
      htmlRun.status === 0 &&
      htmlRun.stdout.includes('<h1>Risk Radar</h1>') &&
      htmlRun.stdout.includes('<td>FR-002</td>'),
    `text=${textRun.status} html=${htmlRun.status}`,
  );

  const riskPath = join(proj, 'risk.json');
  writeFileSync(riskPath, sinceRun.stdout, 'utf8');
  const hist = await runCli(['lint', '--history', '.sa-kit-history.jsonl'], proj);
  const dash = await runCli(['dashboard', '--risk', 'risk.json', '--out', 'dashboard.html'], proj);
  const dashHtml = existsSync(join(proj, 'dashboard.html'))
    ? readFileSync(join(proj, 'dashboard.html'), 'utf8')
    : '';
  check(
    'F-73.2: секция Risk Radar в dashboard',
    existsSync(join(proj, '.sa-kit-history.jsonl')) &&
      dash.status === 0 &&
      dashHtml.includes('<h2>Risk Radar') &&
      dashHtml.includes('<td>FR-001</td>'),
    `hist=${hist.status} dash=${dash.status} h2=${dashHtml.includes('<h2>Risk Radar')} fr1=${dashHtml.includes('<td>FR-001</td>')}`,
  );

  const bad = await runCli(['risk', '--since', 'no-such-ref'], proj);
  const badFormat = await runCli(['risk', '--format', 'xml'], proj);
  check(
    'F-73.2: ошибки входа (битый ref / формат) → exit 2',
    bad.status === 2 && badFormat.status === 2,
    `bad=${bad.status} badFormat=${badFormat.status}`,
  );
} catch (err) {
  check(
    'risk physical: исключение',
    false,
    err instanceof Error ? err.stack ?? err.message : String(err),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? '\nrisk-physical: ВСЕ ПРОВЕРКИ ПРОШЛИ'
    : `\nrisk-physical: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`,
);
process.exit(failures === 0 ? 0 : 1);
