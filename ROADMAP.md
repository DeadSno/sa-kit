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

### Задача P2-115 (остаток): внешний адаптер для сложных/сканированных PDF
Закрыто кодом: `PdfDecodeQuality` (`src/core/importer/pdf.ts`), счётчик не-ASCII WinAnsi-fallback + `\uFFFD`, предупреждение в CLI `import` при >30% риска, регрессии на CP1251- и ToUnicode-фикстурах.
- Подзадача P2-115.3 (opt-in, позже): адаптер pdf.js/qpdf или OCR-хук для сложных/сканированных PDF отдельной зависимостью — ядро остаётся без внешних зависимостей (`pdf.ts:4`).

## Деталь: Архитектура ядра

### Задача P2-117 (остаток): монолиты config/mcp, домены зашиты в ядро
Подтверждено подсчётом и кодом на HEAD `4bf577c`: `src/core/config/index.ts` — 1734 строки, `src/mcp/tools.ts` — 1631 строка (совпало с аудитом Qwen дословно); `DOMAIN_PROFILES` — 7 доменов в коде (`config/index.ts:899-1210`, список `:885-891`), доменная логика money-consistency живёт в ядре (`src/core/rules/index.ts:143-192`). Инфраструктура выноса уже есть: `DomainProfileManifestSchema` (`config:48-64`), `externalDomainProfiles`, `PackFileSchema` (`:41-45`). Аудит Node-минимума закрыт: `@hono/node-server@2.2.0` и `vitest@5.1.2` требуют `>=22.12.0`, обоснование в ADR-1 (`docs/ARCHITECTURE.md`).
- Подзадача P2-117.1: встроенные DOMAIN_PROFILES → версионируемые JSON-манифесты (данные рядом с кодом/сборкой); ядро — только generic kinds, домены — данные; валютные словари money-consistency — тоже данными (связь с P2-111).
- Подзадача P2-117.2: разрезать `config/index.ts` и `src/mcp/tools.ts` по швам при касаниях (домены — по P2-117.1, группы MCP-инструментов), без big-bang переписывания.
- Подзадача P2-117.4: ADR-7 «один пакет» (`docs/ARCHITECTURE.md:22`) пересматривать только при появлении browser-core/паков как отдельных артефактов (связь — F-50, F-57), сейчас не трогать.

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

### Задача F-56: Упакованные клиенты для не-VS Code редакторов и IDE
В репозитории один редакторский клиент — `vscode-extension/`; упакованных Neovim/Zed-плагинов и JetBrains-интеграции нет (каталогов/манифестов нет), голый LSP при этом работает с внешними клиентами.
- Подзадача F-56.1: packaged Neovim plugin и Zed extension поверх LSP (диагностика/навигация/быстрые исправления как в VS Code).
- Подзадача F-56.2: JetBrains через LSP4IJ; Obsidian plugin (lint требований прямо в vault аналитика).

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
- Подзадача F-42.1: opt-in POS-адаптер (wink-nlp/compromise для EN; RU — морфословарь/расширение lexicon) за интерфейсом `lexicon.ts`; ядро по умолчанию детерминировано и без новых зависимостей.
- Подзадача F-42.2: перемер на ReqEval/INCOSE при подключении корпусов (`corpus-eval --reqeval-dir/--incose-csv`), числа — в BENCHMARK.md; расширение 018/028 без POS-гейта P/R не делать.
- Подзадача F-42.3 (лемматизация RU): словари es/pt/uk/pl в `dictionaries.languages` закрыты проходом 137; остаток — лемматизация RU словарём вместо стемминга, где это выгоднее.

### Задача F-43 (остаток): EARS-компилятор
Подтверждено по коду: SA-STR-026/027 — только regex-шаблоны EARS при `ears.enabled` (`src/core/rules/families/clarity.ts:357-466`), компиляции в таблицу решений/автомат и генерации TC из EARS нет. Полнота комбинаций SA-STR-050 (проход 133) и граничные AC/given-when-then SA-STR-056 (проход 140) закрыты.
- Подзадача F-43.1: EARS-компилятор: формулировка → таблица решений/автомат, детерминированная проверка полноты условий, генерация TC из EARS (поверх generate-контура).

### Задача F-45: NLI-противоречия парафраз и embeddings-дедуп (opt-in)
Часть предпосылки аудита Qwen ОПРОВЕРГНУТА по коду: числовые противоречия одного параметра уже ловит SA-STR-043 (`structure.ts:939-1248`) — одинаковый нормализованный шаблон предложения с разными значениями/единицами/диапазонами/допусками. Мимо проходят разные формулировки одного параметра («до 100 пользователей» vs «не более 50 concurrent users» — разные шаблоны); SA-STR-039 (`structure.ts:714-781`) — только полярность «должен/не должен» при идентичном предикате. Embeddings/minhash в src отсутствуют (grep — 0, см. также P2-112).
- Подзадача F-45.1: opt-in NLI/cross-encoder для парафразных противоречий поверх шаблонов 039/043; включение по умолчанию — только после гейта на внешнем корпусе.
- Подзадача F-45.2: embeddings-кандидаты дедупа поверх Jaccard SA-STR-025 (парафразы без общих слов): локальная модель или хост-модель, детерминированный fallback на текущий Jaccard.

### Задача F-53 (остаток): каталог упражнений на сайте
Закрыто кодом: `src/core/kata/index.ts` (7 мутаций, seed-детерминизм, уровни 1–3) и CLI `sa-kit kata` с `--self-check` обратной связью.
- Подзадача F-53.2 (опционально): каталог упражнений на docs/site.

## Деталь: Доменные профили и паки

### Задача F-49: Углубление доменных профилей из regex-заглушек в содержательные чек-листы + полный комплект init
Подтверждено по коду: `DOMAIN_PROFILES` (`src/core/config/index.ts:899-1210`, 7 доменов). Банк — 5 правил required-field/required-section/money-consistency (`:918-965`): нет 115-ФЗ/161-ФЗ/PCI DSS, ключей идемпотентности, reconciliation, rounding modes, иерархии лимитов. ASPICE (`:1057-1098`) и IEC 62304 (`:1099-1135`) — только наличие разделов regex; двусторонней трассировки sys→sw→test как политики нет (нужен F-41), цепочек hazard→risk control→verification и SOUP-реестра нет. ГОСТ (`:1136-1172`) — gostRef/разделы; комплектности ТЗ по 34.602, стадий и генератора ТЗ нет. `init --domain-template` генерирует один FR-001 (`domainTemplateDoc`, `config:1319-1361`), комплекта BRD→SRS→UC→TC нет.
- Подзадача F-49.1: закрыта проходом 142 (SA-CUS-915/916/917, `required-tokens` + `whenPattern`).
- Подзадача F-49.2: ASPICE/IEC 62304 — двусторонняя трассировка graph-policy (F-41), verification criteria; IEC 62304: цепочки hazard→risk control→verification, SOUP-реестр, класс безопасности как связь.
- Подзадача F-49.3: ГОСТ — комплектность ТЗ (34.602-2009), стадии; нотации IDEF0/IDEF1X; генератор ТЗ.
- Подзадача F-49.4: закрыта проходом 138 (`sa-kit init --domain-template <domain> --full`).



## Деталь: Процесс, роли и baseline

### Задача F-51 (остаток): review workflow и DoR/DoD-гейты
Закрыто: PM-поля MoSCoW/RICE + scope-creep (проход 134), elicitation kits/RACI/conflict log (проход 143). Review-команда есть (F-39), history-approved метки и их подсчёт есть (`src/core/dashboard/index.ts:19,57-91`, F-37.1).
- Подзадача F-51.2: review workflow: multi-reviewer комментарии в Markdown, статусная машина approval поверх history-approved, DoR/DoD-гейты в gate-политике.

## Деталь: Интеграции, форматы и экосистема

### Задача F-54 (остаток): RU-трекеры и экспорт в test-management
Подтверждено по коду: sync (`sa_sync_jira`) поддерживает jira/notion/ado/confluence (`src/mcp/tools.ts:703-705,762,882`); RU-трекеров нет. Field mapping/webhooks в sync нет; экспорта TC в test-management нет. Витрина публикации с badge закрыта проходом 141 (`sa-kit showcase`).
- Подзадача F-54.1: RU-трекеры по спросу — Яндекс Tracker, Kaiten (далее Redmine и др.).
- Подзадача F-54.2: экспорт TC в TestIT (RU) и один из Allure TestOps/Xray/Zephyr/TestRail; field mapping, webhooks, статус-машина трекер↔документ в sync.

### Задача F-55 (остаток): форматы импорта и нотаций по спросу
Подтверждено по коду: импорт — doorstop/strictdoc/sphinx-needs/reqif/docx/xlsx/pdf (`src/core/importer/index.ts:197-580`) и OpenAPI (`src/core/openapi/index.ts:45`); парсинг md+adoc (`config:526`). Отсутствуют: ODT/RTF/HTML/DITA/MediaWiki/Confluence-storage/Google Docs, нотации rst/org/typ. Проверки диаграмм есть (Mermaid/PlantUML/Graphviz/BPMN/DFD/ER/UML — SA-STR-037/040/046/048/049/052/053), импорта диаграмм как узлов графа нет. OpenAPI drift закрыт проходом 135 (`detectOpenApiDrift`, CLI `openapi-drift`).
- Подзадача F-55.1: импорт по спросу: HTML, ODT/RTF, Confluence storage format, Google Docs export, Obsidian vault как источник.
- Подзадача F-55.2: парсеры rst/org/typ (+include); импорт диаграмм BPMN XML (Camunda), draw.io, Structurizr/C4, SysML v2, IDEF0/IDEF1X в граф.

### Задача F-57: Browser-playground на сайте и (позже) team server
Подтверждено по коду: ядро плотно зависит от node:fs/node:crypto (21 импорт в `src/core/**` на HEAD `4bf577c`), сборка — только node22-target; сайт `docs/site/` есть (F-20 закрыто кодом), живого демо нет. Team server: локальная JSONL-история есть (dashboard), командного сервера нет.
- Подзадача F-57.1: выделить browser-core (parser/rules без fs/crypto: интерфейс хеша вместо node:crypto) и собрать playground: «вставь требование — получи диагностики» на docs/site.
- Подзадача F-57.2: пересмотр ADR-7 при появлении browser-артефакта (`docs/ARCHITECTURE.md:22`, связь с P2-117.4).
- Подзадача F-57.3 (только после первых живых пользователей): self-hosted team server — history storage + командный дашборд; local-first сохранить как дефолт.

### Задача F-58: CI-экосистема и боты (нативные артефакты, reviewdog, GitHub App/Telegram)
Подтверждено по коду (часть H-08 аудита опровергнута): примеры `ci/gitlab-ci.example.yml` и `ci/azure-pipelines.example.yml` уже есть — нет нативных GitLab component/Azure task; reviewdog/Danger/SonarQube отсутствуют (файлов нет); GitHub Action composite есть, Slack-notify в нём уже реализован (`action/action.yml:49-54`) — Telegram-бота и GitHub App нет.
- Подзадача F-58.1: нативные артефакты GitLab component и Azure DevOps task поверх существующих example-конфигов; reviewdog/Danger через SARIF-формат отчёта; SonarQube plugin по спросу.
- Подзадача F-58.2: GitHub App PR-review поверх SARIF/PR-comment; Telegram-бот ревью (Slack — не дублировать существующий notify).



### Задача F-61 (остаток): открытый RU-корпус требований
Закрыто кодом: `sa-kit fp-fn-report` (локальная очередь FP/FN в `spec/corpus/fp-fn-queue.jsonl`, формат `corpus-eval --external-labeled`), double-sided контракт F-60 и физическая связка со steward-гейтом.
- Подзадача F-61.2: публикация открытого RU-корпуса требований (с согласия источников) и active-learning петля поверх него.


