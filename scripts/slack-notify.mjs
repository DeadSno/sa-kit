#!/usr/bin/env node
/**
 * Отправляет итог SA-Kit lint в Slack webhook (F-14).
 * Env: SLACK_WEBHOOK_URL, SARIF_FILE (по умолчанию sa-kit.sarif),
 * SA_KIT_SCRIPT_TIMEOUT_MS — таймаут HTTP-запроса (по умолчанию 10000).
 */
import { readFileSync } from 'node:fs';

const webhook = process.env.SLACK_WEBHOOK_URL ?? '';
const sarifFile = process.env.SARIF_FILE ?? 'sa-kit.sarif';
const TIMEOUT_MS = Number(process.env.SA_KIT_SCRIPT_TIMEOUT_MS ?? 10_000) || 10_000;
const MAX_RESPONSE_BYTES = 2_000_000;
if (!webhook) {
  console.error('slack-notify: нет SLACK_WEBHOOK_URL');
  process.exit(1);
}
let sarif;
try {
  sarif = JSON.parse(readFileSync(sarifFile, 'utf8'));
} catch (err) {
  console.error(`slack-notify: не читается SARIF: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
const results = sarif?.runs?.[0]?.results ?? [];
const errors = results.filter((r) => r.level === 'error').length;
const warnings = results.filter((r) => r.level === 'warning').length;
const text = `SA-Kit lint: нарушений ${results.length} (error: ${errors}, warning: ${warnings})`;
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
let res;
let responseText = '';
try {
  res = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
    signal: controller.signal,
  });
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_RESPONSE_BYTES) {
    console.error(`slack-notify: ответ превышает лимит ${MAX_RESPONSE_BYTES} байт`);
    process.exit(1);
  }
  responseText = new TextDecoder().decode(buf);
} catch (err) {
  clearTimeout(timer);
  const aborted = err instanceof Error && err.name === 'AbortError';
  console.error(
    `slack-notify: ${aborted ? `timeout ${TIMEOUT_MS}ms` : err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
}
clearTimeout(timer);
if (!res.ok) {
  console.error(`slack-notify: Slack вернул ${res.status}: ${responseText.slice(0, 200)}`);
  process.exit(1);
}
console.log('slack-notify: отправлено');
