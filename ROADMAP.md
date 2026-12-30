# SA-Kit — Roadmap (открытые задачи)

Структура: **деталь** (компонент) → **задача** → **подзадача**.
В этом файле только открытые задачи, подтверждённые по коду ветки `dev` и, где
возможно, воспроизведённые запуском на собранном `dist` (2026-12-29). Уже закрытые
пункты — в [`CHANGELOG.md`](CHANGELOG.md).

Приоритеты: **P0** — ломает основные сценарии или безопасность; **P1** — ложные
срабатывания, точность, надёжность; **P2** — архитектура, производительность, CI/CD, docs.

---

# Подтверждённые дефекты (аудит Qwen ветки dev перепроверен по коду и физическим прогонам на собранном `dist`, 2026-12-29, HEAD `4bf577c`; ранее — аудит 2026-12-29, HEAD `a0d0099`/`77a274a`, и перепроверка 2026-12-28, HEAD `77d9882`). База перепроверки: `npm test` 507/507, все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` (dev) — SA-STR-018 P/R 100%/100% на собственном корпусе; внешние ReqEval/INCOSE-корпуса в репозитории отсутствуют, их цифры — по `docs/BENCHMARK.md` (2026-12-27), не перемерены.

## Деталь: Кастомные правила и паки

## Деталь: Импорт PDF



## Деталь: Архитектура ядра



## Деталь: GitHub Action, CI и Release

### Задача P2-9 (остаток): Выполнить публикацию VSIX
Закрыто кодом: корневой `action.yml` для Marketplace (идентичен `action/action.yml`, проверка в action-physical), шаг публикации VSIX в release при заданном `VSCE_PAT`, пути скриптов через `GITHUB_ACTION_PATH`.
- Подзадача P2-9.3 (исполнение): завести секреты `VSCE_PAT`/`OVSX_TOKEN` и выполнить первую публикацию VSIX/Action в Marketplace (действие мейнтейнера вне репозитория).

---

# Новые функции (открытые)

## Деталь: LSP и редакторские возможности

### Задача F-08 (остаток): Semantic review из редактора через host-модель
Закрыто: команда `saKit.reviewWithHostModel` (LM API), цепочка вынесена в core `reviewWithHostModel` и покрыта unit-тестом с фейковой моделью (F-08.3 как логика).
- Подзадача F-08.3 (остаток): Живая интеграционная проверка в VS Code хосте с LM-провайдером (в CI недоступна).

### Задача F-56 (остаток): живые прогоны редакторских клиентов
Закрыто кодом: Neovim (`editors/neovim/`), Zed (`editors/zed/`), Obsidian (`editors/obsidian/`), JetBrains LSP4IJ (`editors/jetbrains-lsp4ij/`), VS Code (`vscode-extension/`) — все поверх одного LSP-контракта, физически проверен бэкенд.
- Подзадача F-56.1b: живой прогон плагинов в Neovim/Zed/Obsidian/JetBrains и сборка Zed WASM при наличии соответствующего toolchain (в CI недоступны).

## Деталь: Экосистема, локализация и видимость

### Задача F-24 (остаток): Spec Kit extension и каталог расширений
Закрыто: пакет расширения `spec-kit-extension/` (schema 1.0: `extension.yml`, команда `speckit.sa-kit.lint`, hook `after_specify`, шаблон конфига, README), unit-тест валидации манифеста, запись в `docs/INTEGRATION.md` и `docs/LISTINGS.md`.
- Подзадача F-24.2 (исполнение): Подать заявку в каталог расширений Spec Kit (действие мейнтейнера; строка в LISTINGS.md).

### Задача F-20 (остаток): Видимость проекта
Закрыто кодом: анимированный демо-SVG в README (`assets/demo.svg`, генератор `scripts/generate-demo-svg.mjs`), статичный сайт `docs/site/` + workflow Pages, чеклист листингов `docs/LISTINGS.md`, публикация VSIX/OpenVSX шагами release при секретах.
- Подзадача F-20.3 (исполнение): подать заявки в каталоги MCP/LSP и выполнить публикации (действие мейнтейнера вне репозитория; связано с P2-9.3).
- Подзадача F-20.4 (контент/кейсы; из аудита Qwen H-11/H-17): публикации в каталоги awesome-* (analysis-tools.dev, awesome-mcp-servers, awesome-requirements-engineering — список в `docs/LISTINGS.md`), статья на Habr («System Analysis as Code») и 2–3 публичных кейса на реальных требованиях (open-source/волонтёрские проекты).

## Деталь: Rule-паки, граф и трассировка

## Деталь: Точность языка и формальные модели

### Задача F-42: Опциональный POS-адаптер и языки словарей (поверх существующего lexicon-слоя)
Предпосылки аудита Qwen подтверждены `docs/BENCHMARK.md`, а не изобретены: ReqEval SA-STR-018 P=55%/R=11% (`BENCHMARK.md:210`), INCOSE R18→SA-STR-028 R=38% (`:242`) — задокументированы как сознательные ограничения без POS-анализа (`:210,244`). С тех пор добавлен лёгкий слой `src/core/rules/lexicon.ts` (`lemmaOf:38`, `isVerbLike:208`, `tokenize:219`) и на собственном external-labeled (263 кейса) 018 даёт 100%/100% (прогон `corpus-eval --external-labeled`, 2026-12-29) — но внешние ReqEval/INCOSE-корпуса перепроверить нечем (в репозитории отсутствуют). Словарные языки сейчас ru/en/de/fr (`src/core/config/index.ts:535`), есть `dictionaries.stemmed` (`:538`).
- Подзадача F-42.1: закрыта проходом 160 (интерфейс `PosAdapter`, загрузчик wink с fallback, `dictionaries.posAdapter`, подключение в SA-STR-018).
- Подзадача F-42.2: перемер на ReqEval/INCOSE при подключении корпусов (`corpus-eval --reqeval-dir/--incose-csv`), числа — в BENCHMARK.md; расширение 018/028 без POS-гейта P/R не делать.








## Деталь: Доменные профили и паки





## Деталь: Процесс, роли и baseline



## Деталь: Интеграции, форматы и экосистема





### Задача F-57 (остаток): self-hosted team server
Закрыто: F-57.1 (браузерное ядро `src/browser/`, шиммы `node:*`, tsup-бандл `dist/browser/sa-kit-browser.global.js`, playground `docs/site/playground.html` — физически проверен в изолированном VM без Node-рантайма), F-57.2 (ADR-7 в `docs/ARCHITECTURE.md` обновлён).
- Подзадача F-57.3 (только после первых живых пользователей): self-hosted team server — history storage + командный дашборд; local-first сохранить как дефолт.





### Задача F-61 (остаток): открытый RU-корпус требований
Закрыто кодом: `sa-kit fp-fn-report` (локальная очередь FP/FN в `spec/corpus/fp-fn-queue.jsonl`, формат `corpus-eval --external-labeled`), double-sided контракт F-60 и физическая связка со steward-гейтом.
- Подзадача F-61.2: публикация открытого RU-корпуса требований (с согласия источников) и active-learning петля поверх него.


