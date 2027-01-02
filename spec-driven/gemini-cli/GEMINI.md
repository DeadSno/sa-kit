# SA-Kit — Gemini CLI конвенция

После правки требований запускай `sa-kit lint <paths>` и `sa-kit gate --report sa-kit-report.json`.

- exit 0 — гейт пройден, ошибок `SA-STR-001…059` нет.
- exit 1 — ошибки или score ниже `--fail-under` (по умолчанию 70): исправь и повтори.
- exit 2 — ошибка конфигурации/входа: проверь `sa-kit.config.json`.

Объективный гейт перед завершением: `node scripts/agent-steward-gate.mjs --path <file>` (exit 0/1/2).
