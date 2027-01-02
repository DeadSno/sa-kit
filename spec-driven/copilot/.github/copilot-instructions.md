# SA-Kit — GitHub Copilot instructions

При работе с требованиями запускай `sa-kit lint <paths>` и `sa-kit gate --report sa-kit-report.json` перед финализацией.

- exit 0 — спецификация проходит проверку (`SA-STR-001…059`).
- exit 1 — есть error-диагностики или score ниже `--fail-under` (70): исправь и повтори.
- exit 2 — невалидный конфиг/путь: проверь `sa-kit.config.json`.

Объективный гейт: `node scripts/agent-steward-gate.mjs --path <file>` (exit 0/1/2).
