---
description: "Проверить требования BMAD-METHOD линтером SA-Kit перед переходом к архитектуре и implementing"
---

# BMAD: SA-Kit Requirements Gate

## Prerequisites

- Node.js >= 22.12 (`npx -y sa-kit`) или установленный `sa-kit` в PATH.
- Артефакты BMAD (PRD/FR/UC/NFR) в `docs/` либо явные пути в `$ARGUMENTS`.

## Steps

1. Запустить структурную проверку (по умолчанию `docs`, если аргументы пусты):

```bash
npx -y sa-kit lint ${ARGUMENTS:-docs}
```

2. Разобрать exit code: `0` — гейт пройден; `1` — есть ошибки или score ниже
   `thresholds.failUnder` (покажите диагностики и предложите правки, при необходимости
   `npx -y sa-kit lint --fix docs`); `2` — ошибка конфига/IO: генерацию останавливаем.
3. Перед `/bmad-architect`/реализацией закрыть все `error` (`SA-STR-001…056`) или
   зафиксировать известные нарушения через `--baseline-update`.

Семантическую проверку выполняйте через MCP `sa_semantic_start`/`sa_semantic_submit`.
