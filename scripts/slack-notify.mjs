#!/usr/bin/env node
/**
 * Отправляет итог SA-Kit lint в Slack webhook (F-14).
 * Env: SLACK_WEBHOOK_URL, SARIF_FILE (по умолчанию sa-kit.sarif).
 */
import { readFileSync } from 'node:fs';

const webhook = process.env.SLACK_WEBHOOK_URL ?? '';
const sarifFile = process.env.SARIF_FILE ?? 'sa-kit.sarif';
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
const res = await fetch(webhook, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text }),
});
if (!res.ok) {
  console.error(`slack-notify: Slack вернул ${res.status}: ${(await res.text()).slice(0, 200)}`);
  process.exit(1);
}
console.log('slack-notify: отправлено');
