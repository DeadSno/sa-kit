# AGENTS.md — подключение SA-Kit

Скопируй `AGENTS.md` в корень репозитория; команды `sa-kit lint` и `sa-kit gate` вызываются после правки спецификаций. Хук-эквивалент — проверка перед коммитом через `node scripts/agent-steward-gate.mjs --path <file>` (exit 0/1/2).
