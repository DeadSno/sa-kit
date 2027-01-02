---
description: "Проверить спецификацию Agent OS линтером SA-Kit"
---

# Agent OS: SA-Kit Requirements Gate

## Prerequisites

- Node.js >= 22.12 (`npx -y sa-kit`) или `sa-kit` в PATH.
- Спецификации Agent OS в `specs/` (или явные пути в `$ARGUMENTS`).

## Steps

1. `npx -y sa-kit lint ${ARGUMENTS:-specs}` — структурная проверка требований.
2. Exit `0` — можно переходить к планированию задач; `1` — показать нарушения и
   исправить (`--fix` для скелетов, затем ручная правка формулировок); `2` — ошибка
   конфига/IO, не продолжать.
3. Все `error` (`SA-STR-001…059`) должны быть закрыты или зафиксированы в baseline
   (`--baseline-update`) до генерации плана реализации.

Для семантики используйте MCP-инструменты `sa_semantic_start`/`sa_semantic_submit`.
