#!/usr/bin/env bash
# F-58.2: отправка отчёта SA-Kit в Telegram (секреты только из env).
set -euo pipefail
: "${TELEGRAM_BOT_TOKEN:?задайте TELEGRAM_BOT_TOKEN}"
: "${TELEGRAM_CHAT_ID:?задайте TELEGRAM_CHAT_ID}"
npx -y sa-kit@0.0.5 lint "spec/**/*.md" --format json --fail-under 70 > sa-kit-report.json || true
npx -y sa-kit@0.0.5 review-notify --report sa-kit-report.json --target telegram --out sa-kit-telegram.txt
curl -fsS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
  --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
  --data-urlencode "parse_mode=MarkdownV2" \
  --data-urlencode "text@sa-kit-telegram.txt"
