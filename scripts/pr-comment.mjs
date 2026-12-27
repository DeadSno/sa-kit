#!/usr/bin/env node
/**
 * Публикует/обновляет PR-комментарий с итогом SA-Kit lint по SARIF-файлу.
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY=owner/repo, PR_NUMBER, SARIF_FILE (по умолчанию sa-kit.sarif),
 * SA_KIT_GITHUB_API — базовый URL GitHub API (для тестов),
 * SA_KIT_SCRIPT_TIMEOUT_MS — таймаут HTTP-запросов (по умолчанию 10000).
 */
import { readFileSync } from 'node:fs';

const MARKER = '<!-- sa-kit-lint -->';
const token = process.env.GITHUB_TOKEN ?? '';
const repo = process.env.GITHUB_REPOSITORY ?? '';
const prNumber = process.env.PR_NUMBER ?? '';
const sarifFile = process.env.SARIF_FILE ?? 'sa-kit.sarif';
const apiBase = (process.env.SA_KIT_GITHUB_API ?? 'https://api.github.com').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.SA_KIT_SCRIPT_TIMEOUT_MS ?? 10_000) || 10_000;
const MAX_RESPONSE_BYTES = 5_000_000;
const MAX_PAGES = 20;

function fail(msg) {
  console.error(`pr-comment: ${msg}`);
  process.exit(1);
}

if (!token) fail('нет GITHUB_TOKEN');
if (!repo.includes('/')) fail('нет GITHUB_REPOSITORY (owner/repo)');
if (!prNumber) fail('нет PR_NUMBER');

/** Одна строка без markdown-инъекций: переносы → пробел, backtick → апостроф, скобки экранируются (P2-16.1). */
function cleanText(s) {
  return String(s ?? '')
    .replace(/\r\n|\r|\n/g, ' ')
    .replaceAll('`', "'")
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]');
}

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
  const uri = cleanText(r.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? '?');
  const line = r.locations?.[0]?.physicalLocation?.region?.startLine ?? '?';
  return `- \`${uri}:${line}\` **${cleanText(r.ruleId)}** ${cleanText(r.message?.text ?? '')}`;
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  let buf;
  try {
    res = await fetch(`${apiBase}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
    buf = await res.arrayBuffer();
  } catch (err) {
    clearTimeout(timer);
    const aborted = err instanceof Error && err.name === 'AbortError';
    fail(
      `GitHub API ${init.method ?? 'GET'} ${path}: ${aborted ? `timeout ${TIMEOUT_MS}ms` : err instanceof Error ? err.message : String(err)}`,
    );
  }
  clearTimeout(timer);
  if (buf.byteLength > MAX_RESPONSE_BYTES) {
    fail(`GitHub API ${path}: ответ превышает лимит ${MAX_RESPONSE_BYTES} байт`);
  }
  const text = new TextDecoder().decode(buf);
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
// Пагинация поиска маркера (P2-16.2): первая страница может быть забита чужими комментариями.
let mine;
for (let page = 1; page <= MAX_PAGES && !mine; page++) {
  const existing = await api(`${commentsUrl}?per_page=100&page=${page}`);
  if (!Array.isArray(existing) || existing.length === 0) break;
  mine = existing.find((c) => typeof c.body === 'string' && c.body.includes(MARKER));
  if (existing.length < 100) break;
}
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
