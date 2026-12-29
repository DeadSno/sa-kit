# SA-Kit — Roadmap (открытые задачи)

Структура: **деталь** (компонент) → **задача** → **подзадача**.
В этом файле только открытые задачи, подтверждённые по коду ветки `dev` и, где
возможно, воспроизведённые запуском на собранном `dist` (2026-12-29). Уже закрытые
пункты — в [`CHANGELOG.md`](CHANGELOG.md).

Приоритеты: **P0** — ломает основные сценарии или безопасность; **P1** — ложные
срабатывания, точность, надёжность; **P2** — архитектура, производительность, CI/CD, docs.

---

# Подтверждённые дефекты (аудит ветки dev 2026-12-29, HEAD `a0d0099`/`77a274a`; ранее — перепроверка 2026-12-28, HEAD `77d9882`)

## Деталь: GitHub Action, CI и Release

### Задача P2-9 (остаток): Выполнить публикацию VSIX
Закрыто кодом: корневой `action.yml` для Marketplace (идентичен `action/action.yml`, проверка в action-physical), шаг публикации VSIX в release при заданном `VSCE_PAT`, пути скриптов через `GITHUB_ACTION_PATH`.
- Подзадача P2-9.3 (исполнение): завести секреты `VSCE_PAT`/`OVSX_TOKEN` и выполнить первую публикацию VSIX/Action в Marketplace (действие мейнтейнера вне репозитория).

---

# Улучшения универсальности и точности (анализ 2026-12-29, HEAD `77a274a`)

## Деталь: Конфиг и конвенции документов

### Задача P2-94 (остаток): Кастомные префиксы ID не поддерживаются (frontmatterFieldMap готов)
Проверено: `src/core/config/index.ts:1381-1465` отклоняет `ids.patterns` без встроенного префикса `US|UC|FR|NFR|TC`, `ID_TOKEN_REGEX`/`HEADING_ID_RE` зафиксированы в `src/core/ids/index.ts:5,22`; 11 файлов содержат хардкод `(?:US|UC|FR|NFR|TC)` (ids, parser, graph, tracer, navigation, fixer, templates, rules, config, cli/init, importer). Утверждение «AsciiDoc не поддерживается» не подтвердилось: `adocToMarkdown` есть (`src/core/parser/index.ts:320,353`). Закрыто в проходе 113: `frontmatterFieldMap` (`config.frontmatterFieldMap` → `metaToFrontmatter`/`synthesizeFrontmatter`/`splitCollection`/`--fix`, кэш парсинга учитывает карту; тест + физический CLI: кастомные ключи «Код/Состояние/Наименование/Вид» дают id US-001 без SA-STR-001/013). Остаток — кастомные префиксы ID.
- Подзадача P2-94.2: спроектировать конфиг `ids.prefixes` (например, `{"REQ":"prd","SRS":"nfr"}`) и конфиг-зависимый слой распознавания ID без глобального состояния (multi-workspace безопасность): функции `idTokenRegex(prefixes)`/`headingIdRegex(prefixes)` в `src/core/ids/index.ts` + проброс через parser/docsOfInputs/rules/graph/tracer/navigation/fixer; дефолтная политика и ReDoS-гард сохраняются, JSON-схема перегенерируется.
- Подзадача P2-94.3: регрессии unit + физический CLI/LSP/MCP прогон на фикстуре с префиксом `REQ-101` (линт, граф, trace, references/rename, --fix) и проверка, что два воркспейса с разными prefix-наборами в одном процессе не протекают.

---

# Новые функции (открытые)

## Деталь: LSP и редакторские возможности

### Задача F-08 (остаток): Semantic review из редактора через host-модель
Закрыто: команда `saKit.reviewWithHostModel` (LM API), цепочка вынесена в core `reviewWithHostModel` и покрыта unit-тестом с фейковой моделью (F-08.3 как логика).
- Подзадача F-08.3 (остаток): Живая интеграционная проверка в VS Code хосте с LM-провайдером (в CI недоступна).

## Деталь: Экосистема, локализация и видимость

### Задача F-24 (остаток): Spec Kit extension и каталог расширений
Закрыто: пакет расширения `spec-kit-extension/` (schema 1.0: `extension.yml`, команда `speckit.sa-kit.lint`, hook `after_specify`, шаблон конфига, README), unit-тест валидации манифеста, запись в `docs/INTEGRATION.md` и `docs/LISTINGS.md`.
- Подзадача F-24.2 (исполнение): Подать заявку в каталог расширений Spec Kit (действие мейнтейнера; строка в LISTINGS.md).

### Задача F-20 (остаток): Видимость проекта
Закрыто кодом: анимированный демо-SVG в README (`assets/demo.svg`, генератор `scripts/generate-demo-svg.mjs`), статичный сайт `docs/site/` + workflow Pages, чеклист листингов `docs/LISTINGS.md`, публикация VSIX/OpenVSX шагами release при секретах.
- Подзадача F-20.3 (исполнение): подать заявки в каталоги MCP/LSP и выполнить публикации (действие мейнтейнера вне репозитория; связано с P2-9.3).

