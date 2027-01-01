#!/usr/bin/env node
/**
 * F-75.2: физический прогон `sa-kit evidence --domain aspice` на комплекте
 * `init --domain-template aspice --full`:
 *   - доменный lint проходит (exit 0);
 *   - ZIP-пакет читается, все ссылки manifest/HTML валидны, SHA256 совпадают;
 *   - артефакты (трассировка, approvals, baseline-diff, DoR/DoD, provenance) не пусты.
 * Использование: npm run build && node scripts/evidence-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
if (!existsSync(cli)) {
  console.error('evidence-physical: нет dist/cli/index.js — выполните npm run build');
  process.exit(2);
}
const { readZipEntries } = await import(pathToFileURL(join(repoRoot, 'dist', 'index.js')).href);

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

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-evidence-'));
try {
  const init = await runCli(['init', '--domain-template', 'aspice', '--full'], tmp);
  const domainLint = await runCli(['lint', '--domain', 'aspice'], tmp);
  check(
    'F-75.2: init --domain-template aspice --full → доменный lint exit 0',
    init.status === 0 && domainLint.status === 0,
    `init=${init.status} lint=${domainLint.status}`,
  );

  const baselineUpdate = await runCli(['lint', '--domain', 'aspice', '--baseline-update'], tmp);
  const baselineRun = await runCli(
    ['evidence', '--domain', 'aspice', '--since', 'v0.0.6', '--out', 'bundle.zip', '--baseline', '.sa-kit-baseline.json'],
    tmp,
  );
  const bundlePath = join(tmp, 'bundle.zip');
  check(
    'F-75.2: evidence --domain aspice --baseline ... → ZIP создан (exit 0)',
    baselineUpdate.status === 0 && baselineRun.status === 0 && existsSync(bundlePath),
    `status=${baselineRun.status} stderr=${baselineRun.stderr.trim().slice(0, 120)}`,
  );

  if (existsSync(bundlePath)) {
    const zip = readZipEntries(readFileSync(bundlePath));
    const getText = (p) => zip.get(p)?.toString('utf8') ?? null;
    const manifestRaw = getText('manifest.json');
    const manifest = manifestRaw ? JSON.parse(manifestRaw) : null;
    const html = getText('index.html') ?? '';
    const artifacts = Array.isArray(manifest?.artifacts) ? manifest.artifacts : [];
    const badArtifacts = artifacts.filter((a) => {
      const buf = zip.get(a.path);
      return !(
        buf !== undefined &&
        buf.length === a.bytes &&
        createHash('sha256').update(buf).digest('hex') === a.sha256 &&
        (a.path === 'index.html' || html.includes(`href="${a.path}"`))
      );
    });
    check(
      'F-75.1: manifest SHA256 всех артефактов и все ссылки HTML валидны',
      manifest?.schemaVersion === 1 &&
        manifest?.kind === 'sa-kit-evidence-bundle' &&
        manifest?.domain === 'aspice' &&
        manifest?.since === 'v0.0.6' &&
        badArtifacts.length === 0,
      `artifacts=${artifacts.length} zip=${zip.size} bad=${badArtifacts.map((a) => a.path).join(',')}`,
    );

    const traceCsv = getText('traceability.csv') ?? '';
    const approvals = JSON.parse(getText('approvals.json') ?? '{}');
    const baseDiff = JSON.parse(getText('baseline-diff.json') ?? '{}');
    const dorDod = JSON.parse(getText('dor-dod.json') ?? '{}');
    const prov = JSON.parse(getText('rules-provenance.json') ?? '{}');
    check(
      'F-75.1: артефакты трассировки/approvals/baseline/DoR-DoD/provenance заполнены',
      traceCsv.includes('id') &&
        typeof approvals.approval?.status === 'string' &&
        typeof approvals.gates?.definitionOfReady === 'boolean' &&
        baseDiff.hasBaseline === true &&
        typeof dorDod.summary?.score === 'number' &&
        prov.domain === 'aspice' &&
        Array.isArray(prov.domainProfileRules) &&
        prov.domainProfileRules.length > 0,
      `trace=${traceCsv.split('\n').length} rows domainRules=${prov.domainProfileRules?.length}`,
    );
  }

  const badDomain = await runCli(['evidence', '--domain', 'bogus'], tmp);
  check('F-75.1: неизвестный домен → exit 2', badDomain.status === 2, `status=${badDomain.status}`);
} catch (err) {
  check(
    'evidence physical: исключение',
    false,
    err instanceof Error ? err.stack ?? err.message : String(err),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? '\nevidence-physical: ВСЕ ПРОВЕРКИ ПРОШЛИ'
    : `\nevidence-physical: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`,
);
process.exit(failures === 0 ? 0 : 1);
