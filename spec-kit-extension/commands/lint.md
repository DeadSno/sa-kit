---
description: "Проверить спецификацию Spec Kit линтером SA-Kit (структурные правила, оценка качества)"
---

# SA-Kit Lint

## Prerequisites

- Node.js >= 22.12 (или установленный `sa-kit` в PATH)
- В корне проекта есть каталог `specs/` со спецификацией Spec Kit

## User Input

$ARGUMENTS

## Steps

### Step 1: Запустить линтер

Пресет `speckit` отключает правила ID/AC-заголовков под формат Spec Kit и оставляет
словарь и проверку ссылок (триада SA-STR-005 работает только для документов
с `type: user-story`):

```bash
npx -y sa-kit lint specs --preset speckit $ARGUMENTS
```

### Step 2: Разобрать результат

- exit `0` — нарушений, валящих гейт, нет;
- exit `1` — есть ошибки или score ниже порога; покажи пользователю список нарушений
  из вывода и предложи исправления (можно `npx -y sa-kit lint specs --preset speckit --fix`);
- exit `2` — ошибка конфига/IO: покажи текст ошибки и не продолжай генерацию.

### Step 3: Гейт перед реализацией

Если в выводе есть `error` (`SA-STR-001…028`), не переходи к `/speckit.plan` или
`/speckit.implement`, пока нарушения не исправлены или не зафиксированы через
`--baseline-update`. Для семантической проверки используйте MCP-инструменты
`sa_semantic_start`/`sa_semantic_submit` (см. README sa-kit).
