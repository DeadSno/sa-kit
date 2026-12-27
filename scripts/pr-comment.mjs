#!/usr/bin/env node
/**
 * Публикует/обновляет PR-комментарий с итогом SA-Kit lint по SARIF-файлу.
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY=owner/repo, PR_NUMBER, SARIF_FILE (по умолчанию sa-kit.sarif),
 * SA_KIT_GITHUB_API — базовый URL GitHub API (для тестов).
 */
import { readFileSync } from 'node:fs';

const MARKER = '<!-- sa-kit-lint -->';
const token = process.env.GITHUB_TOKEN ?? '';
const repo = process.env.GITHUB_REPOSITORY ?? '';
const prNumber = process.env.PR_NUMBER ?? '';
const sarifFile = process.env.SARIF_FILE ?? 'sa-kit.sarif';
const apiBase = (process.env.SA_KIT_GITHUB_API ?? 'https://api.github.com').replace(/\/$/, '');

function fail(msg) {
  console.error(`pr-comment: ${msg}`);
  process.exit(1);
}

if (!token) fail('нет GITHUB_TOKEN');
if (!repo.includes('/')) fail('нет GITHUB_REPOSITORY (owner/repo)');
if (!prNumber) fail('нет PR_NUMBER');

let sarif;
try {
  sarif = JSON.parse(readFileSync(sarifFile, 'utf8'));
} catch (err) {
  fail(`не читается SARIF ${sarifFile}: ${err instanceof Error ? err.message : String(err)}`);
}

const results = sarif?.runs?.[0]?.results ?? [];
const byLevel = { error: 0, warning: 0, note: 0 };
for (const r of results) byLevel[r.level ?? 'warning'] = (byLevel[r.level ?? 'warning'] ?? 0) + 1;
const lines = results.slice(0, 20).map((r) => {
  const uri = r.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? '?';
  const line = r.locations?.[0]?.physicalLocation?.region?.startLine ?? '?';
  return `- \`${uri}:${line}\` **${r.ruleId}** ${r.message?.text ?? ''}`;
});
const body = [
  MARKER,
  '## SA-Kit lint',
  '',
  `Нарушений: ${results.length} (error: ${byLevel.error ?? 0}, warning: ${byLevel.warning ?? 0}, note: ${byLevel.note ?? 0})`,
  '',
  ...(lines.length > 0 ? lines : ['Чисто.']),
  results.length > 20 ? `\n…и ещё ${results.length - 20}` : '',
]
  .filter(Boolean)
  .join('\n');

async function api(path, init = {}) {
  const res = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!res.ok) fail(`GitHub API ${init.method ?? 'GET'} ${path}: ${res.status} ${text.slice(0, 300)}`);
  return json;
}

const commentsUrl = `/repos/${repo}/issues/${prNumber}/comments`;
const existing = await api(`${commentsUrl}?per_page=100`);
const mine = Array.isArray(existing)
  ? existing.find((c) => typeof c.body === 'string' && c.body.includes(MARKER))
  : undefined;
if (mine?.id) {
  await api(`/repos/${repo}/issues/comments/${mine.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ body }),
  });
  console.log(`pr-comment: обновлён комментарий ${mine.id}`);
} else {
  await api(commentsUrl, { method: 'POST', body: JSON.stringify({ body }) });
  console.log('pr-comment: создан комментарий');
}
