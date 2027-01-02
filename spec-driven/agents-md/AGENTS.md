# SA-Kit: конвенция AGENTS.md

Перед завершением работы с требованиями вызови `sa-kit lint <paths>` (или `sa-kit lint --config sa-kit.config.json`) и `sa-kit gate --report sa-kit-report.json`.

- exit 0 — требования проходят структурный гейт; можно продолжать.
- exit 1 — есть ошибки (`SA-STR-001…059`) или score ниже `--fail-under` (по умолчанию 70): исправь и повтори.
- exit 2 — ошибка конфигурации/входа: уточни пути и конфиг, не игнорируй.

Объективный гейт: `node scripts/agent-steward-gate.mjs --path <file>` (exit 0 только при нулевых error-диагностиках).
