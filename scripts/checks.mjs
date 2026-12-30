#!/usr/bin/env node
/**
 * F-91: создаёт/обновляет GitHub Check Run с аннотациями из SARIF-отчёта.
 * Аннотации отправляются батчами ≤50 (лимит Checks API на запрос); повторный запуск
 * обновляет существующий check-run с тем же именем на том же SHA.
 *
 * Env:
 *   GITHUB_TOKEN (обязателен), GITHUB_REPOSITORY=owner/repo, GITHUB_SHA (head SHA),
 *   SARIF_FILE (по умолчанию sa-kit.sarif),
 *   SA_KIT_GITHUB_API — базовый URL API (для тестов),
 *   SA_KIT_SCRIPT_TIMEOUT_MS — таймаут запросов (по умолчанию 10000).
 *   SA_KIT_MAX_ANNOTATIONS — общий кап аннотаций (по умолчанию 250).
 */
import { readFileSync } from 'node:fs';

const CHECK_NAME = 'sa-kit';
const BATCH = 50;
const token = process.env.GITHUB_TOKEN ?? '';
const repo = process.env.GITHUB_REPOSITORY ?? '';
const sha = process.env.GITHUB_SHA ?? '';
const sarifFile = process.env.SARIF_FILE ?? 'sa-kit.sarif';
const apiBase = (process.env.SA_KIT_GITHUB_API ?? 'https://api.github.com').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.SA_KIT_SCRIPT_TIMEOUT_MS ?? 10_000) || 10_000;
const MAX_ANNOTATIONS = Number(process.env.SA_KIT_MAX_ANNOTATIONS ?? 250) || 250;

function fail(msg) {
  console.error(`checks: ${msg}`);
  process.exit(1);
}

if (!token) fail('нет GITHUB_TOKEN');
if (!repo.includes('/')) fail('нет GITHUB_REPOSITORY (owner/repo)');
if (!sha) fail('нет GITHUB_SHA');

/** Одна строка без markdown-инъекций: переносы → пробел, backtick → апостроф, скобки экранируются. */
function cleanText(s) {
  return String(s ?? '')
    .replace(/\r\n|\r|\n/g, ' ')
    .replaceAll('`', "'")
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]')
    .slice(0, 60_000);
}

let sarif;
try {
  sarif = JSON.parse(readFileSync(sarifFile, 'utf8'));
} catch (err) {
  fail(`не читается SARIF ${sarifFile}: ${err instanceof Error ? err.message : String(err)}`);
}

const results = sarif?.runs?.[0]?.results ?? [];
const counts = { error: 0, warning: 0, note: 0 };
const annotations = [];
for (const r of results) {
  const level = r.level ?? 'warning';
  counts[level] = (counts[level] ?? 0) + 1;
  if (annotations.length >= MAX_ANNOTATIONS) continue;
  const loc = r.locations?.[0]?.physicalLocation;
  const uri = loc?.artifactLocation?.uri ?? '';
  const startLine = Math.max(1, Number(loc?.region?.startLine ?? 1) || 1);
  const endLine = Math.max(startLine, Number(loc?.region?.endLine ?? startLine) || startLine);
  annotations.push({
    path: uri.split('#')[0] || 'unknown',
    start_line: startLine,
    end_line: endLine,
    annotation_level: level === 'error' ? 'failure' : level === 'warning' ? 'warning' : 'notice',
    title: cleanText(r.ruleId ?? 'sa-kit'),
    message: cleanText(r.message?.text ?? ''),
  });
}

const truncated = results.length - annotations.length;
const conclusion = (counts.error ?? 0) > 0 ? 'failure' : 'success';
const summary = [
  `Нарушений: ${results.length} (error: ${counts.error ?? 0}, warning: ${counts.warning ?? 0}, note: ${counts.note ?? 0})`,
  truncated > 0 ? `Показаны первые ${MAX_ANNOTATIONS} аннотаций, ещё ${truncated} — в SARIF/PR-комментарии.` : '',
]
  .filter(Boolean)
  .join('\n');

const batches = [];
for (let i = 0; i < annotations.length; i += BATCH) batches.push(annotations.slice(i, i + BATCH));
if (batches.length === 0) batches.push([]);

async function api(method, path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  let text;
  try {
    res = await fetch(`${apiBase}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2022-11-28',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    text = await res.text();
  } catch (err) {
    fail(`сеть/GitHub API: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) fail(`GitHub API ${method} ${path} → ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

const outputFor = (batch) => ({
  title: 'SA-Kit lint',
  summary,
  annotations: batch,
});

// F-91.1: обновляем существующий check-run с тем же именем на SHA, иначе создаём.
const list = await api(
  'GET',
  `/repos/${repo}/commits/${encodeURIComponent(sha)}/check-runs?check_name=${encodeURIComponent(CHECK_NAME)}`,
);
const existing = Array.isArray(list.check_runs) ? list.check_runs[0] : undefined;
let checkId;
if (existing?.id) {
  checkId = existing.id;
  await api('PATCH', `/repos/${repo}/check-runs/${checkId}`, {
    status: 'completed',
    conclusion,
    output: outputFor(batches[0]),
  });
} else {
  const created = await api('POST', `/repos/${repo}/check-runs`, {
    name: CHECK_NAME,
    head_sha: sha,
    status: 'completed',
    conclusion,
    output: outputFor(batches[0]),
  });
  checkId = created.id;
}
for (const batch of batches.slice(1)) {
  await api('PATCH', `/repos/${repo}/check-runs/${checkId}`, {
    output: outputFor(batch),
  });
}
console.log(
  `checks: check-run ${checkId} (${conclusion}), annotations=${annotations.length}, batches=${batches.length}`,
);
