# SA-Kit — Roadmap (открытые задачи)

Структура: **деталь** (компонент) → **задача** → **подзадача**.
В этом файле только открытые задачи, подтверждённые по коду ветки `dev` и, где
возможно, воспроизведённые запуском на собранном `dist` (2026-12-29). Уже закрытые
пункты — в [`CHANGELOG.md`](CHANGELOG.md).

Приоритеты: **P0** — ломает основные сценарии или безопасность; **P1** — ложные
срабатывания, точность, надёжность; **P2** — архитектура, производительность, CI/CD, docs.

---

# Подтверждённые дефекты (аудит Qwen ветки dev перепроверен по коду и физическим прогонам на собранном `dist`, 2026-12-29, HEAD `4bf577c`; повторная перепроверка внешнего ревью 2026-12-30, HEAD `9d10a3d` + незакоммиченные правки P1-64…P1-67; ранее — аудит 2026-12-29, HEAD `a0d0099`/`77a274a`, и перепроверка 2026-12-28, HEAD `77d9882`). База перепроверки 2026-12-30: `npm run typecheck` PASS, `npm test` 603/603, `npm run build` PASS (с предупреждением esbuild про `import.meta` в IIFE), `npm run coverage` lines 92.85 / branches 75.45 / functions 92.77 / statements 89.74, `corpus-eval` (dev, stemmed=true) 100%/100%; из 9 `scripts/*-physical-test.mjs` PASS 7, FAIL `cli-physical-test.mjs` (P0-22) и `browser-physical-test.mjs` (P2-132), `npm run lint` — 2 ошибки (P0-22); внешние ReqEval/INCOSE/PROMISE-корпуса в репозитории отсутствуют, их цифры — по `docs/BENCHMARK.md` (2026-12-27), не перемерены.

## Деталь: Кастомные правила и паки

## Деталь: Импорт PDF

### Задача P1-67: RTF-импорт искажает кириллицу `\uN`
Подтверждено физическим прогоном `import req.rtf` на RTF с `\u1055?\u1080?…`: сгенерировано «П?и?с?ф?е?м?а?» вместо «Система». `rtfToText` (`src/core/importer/markup.ts:251-255`) добавляет Unicode-символ, но не пропускает обязательный по спецификации RTF запасной ANSI-символ (`?` или `\'xx`) после `\uN`.
- Подзадача P1-67.1: пропускать один fallback-символ (включая `\'xx`) после `\uN`; unit- и физический прогон на кириллическом RTF.



## Деталь: Архитектура ядра

### Задача P1-69: расхождение каналов по капу 512 КБ (CLI режет, MCP/LSP пропускают)
Подтверждено физически на документе 630 КБ: `lint` (`src/cli/collect.ts:49-57`, `splitLargeDocument` в `src/core/parser/index.ts:349-423`) режет `.md`/`.adoc` на `#chunk-N` и выдаёт диагностики, тогда как `sa_lint_structural` через MCP отвечает «Документ превышает лимит 512KB» (`src/mcp/tools.ts:220-233`), `WorkspaceContext.collectInputs` (`src/core/workspace/index.ts:179-183`) и LSP (`src/lsp/server.ts:436-441`) вообще пропускают файл. Комментарий `src/core/workspace/index.ts:180` о «едином капе для CLI/MCP/LSP/расширения» не соответствует поведению: IDE/host-канал может быть зелёным там, где CLI падает. Утверждение внешнего ревью «кап 512 КБ пропускает большие коллекции целиком» опровергнуто для `.md`/`.adoc` (P2-116), но подтверждено для остальных форматов и для MCP/LSP.
- Подзадача P1-69.1: перенести `splitLargeDocument` в общий слой (`WorkspaceContext` + `resolveDoc` + LSP) с общим лимитом и `#chunk-N`-путями; убрать неверный комментарий о едином капе либо явно зафиксировать и документировать разницу.
- Подзадача P1-69.2: физический паритет-тест: один документ >512 КБ → одинаковый набор ruleId в CLI, MCP и LSP (или явный общий `skippedLarge` во всех трёх каналах).

### Задача P2-118: кэш нормализации источника для evidenceQuote
Подтверждено по коду и замеру: `findQuoteOccurrences` (`src/core/semantic/index.ts:69-97`) при промахе точного поиска вызывает `normalizeWithMap(sourceText)` (`:85`) на каждую находку; `validateFindings` (`:123`) и `diagnosticsFromFindings` (`:154`) вызывают его повторно. Микробенч на 200 КБ × 30 находок с переносом в цитате: 467 мс против 3,8 мс при точном совпадении (~123×).
- Подзадача P2-118.1: кэшировать нормализованный текст + spans один раз на документ (WeakMap по `sourceText` или prepared-контекст в `validateFindings`), позиции UTF-16 и поведение поиска не меняются.
- Подзадача P2-118.2: микробенч в `scripts/benchmark.mjs`, числа до/после в `docs/BENCHMARK.md`; критерий — ≥5× ускорение и регрессия на переносах/неразрывных пробелах.

### Задача P2-119: устойчивость extractJson к прозе со скобками
Подтверждено физически: `extractJson` (`src/core/semantic/index.ts:170-197`) берёт срез `min(indexOf('{','[')) … max(lastIndexOf('}'), lastIndexOf(']'))`; из 4 кейсов («проза с {скобками} до JSON», «два JSON-объекта», «```json», «проза после JSON») падают 3, проходит только fenced-блок.
- Подзадача P2-119.1: прогрессивный brace-matching от каждого кандидата с учётом строк/экранирования, первый валидный JSON побеждает; текущий срез — fallback.
- Подзадача P2-119.2: 4 юнит-кейса выше + физический `--semantic direct` на болтливом ответе стаба.

### Задача P2-133: мёртвый конфиг thresholds.dedupMaxDocs и недостижимая notice
Подтверждено по коду: `dedupMaxDocs` всё ещё принимается схемой (`src/core/config/index.ts:283,300`), но после P2-112.1 (инвертированный индекс + prefix-filter в `src/core/rules/helpers.ts:528-573`) дубликаты ищутся на корпусе любого размера, `notice` в `src/core/validator/index.ts:314-317` всегда `undefined`, а переводы в `src/core/reporter/index.ts:378-379` и `src/cli/i18n.ts:842` описывают никогда не возникающее сообщение. Утверждение ревью «SA-STR-025 молча ограничивается 500 документами, O(N²)» опровергнуто; MinHash/LSH не нужен (точный prefix-filter + opt-in hash-эмбеддинги F-45.2 уже есть).
- Подзадача P2-133.1: пометить `dedupMaxDocs` deprecated (или удалить с миграционным предупреждением), убрать мёртвые строки перевода и добавить docs-check на отсутствие упоминаний как работающего лимита.

## Деталь: Трассировка и граф

### Задача P1-68: strict trace — ID в комментарии внутри тестового файла даёт покрытие
Уточнение утверждения ревью «ID в комментарии/строке/README считается покрытием»: после F-30.5 упоминания в продакшн-коде и прозе README уже отнесены к `mention` и в coverage-% не входят (`src/core/tracer/index.ts:437-438,301-305`), трейсер сканирует 22 расширения (не 24), кэш 512 по mtime+size и лимиты 1 МБ/10 МБ подтверждены (`:12-37,52-69`). Осталось: в файле пути `tests/…`/`*.test.*` любой ID в комментарии или строке считается `covers` (`:432-438`). Воспроизведено физически: `tests/a.test.js` с `// comment mentioning US-999` даёт `coverage: 100%`, `covers: [tests/a.test.js:1]`; `trace --gaps` уже умеет orphan-тесты (`src/cli/commands/trace.ts:62-63,408`), отдельной команды `--orphan-code` не требуется.
- Подзадача P1-68.1: опциональный `trace.strict` / `--strict-trace`: покрытием считаются только структурированные связи (`verifies:` во frontmatter TC, `@covers US-042`, pytest-маркер, JUnit `classname/name`, заголовок TC в `--include-docs`); комментарии/строки внутри тестов — в `mentions` (info-уровень), не в coverage-%.
- Подзадача P1-68.2: конвенция `@covers` для JS/TS/Java/C# + документирование в `docs/INTEGRATION.md`; дефолт не менять до 0.2.0 (миграционный флаг), пересчёт покрытия ZooTicket в обоих режимах в `docs/BENCHMARK.md`.

## Деталь: CLI и отчёты

### Задача P2-127: keyed-каталог i18n CLI + переиспользование скомпилированных regex
Подтверждено: `src/cli/i18n.ts` (991 строка, ~230 фраз) ищет RU-подстроки whitespace-независимыми регулярками и на **каждый** вызов `cliTranslate` сортирует каталог и перекомпилирует все regex (`:976-990`); правка русской фразы молча ломает EN-матчинг. Замер: lint 60 файлов с `--locale en` ~654 мс против ~603 мс с `ru` (~50 мс накладных при ~300 строках вывода).
- Подзадача P2-127.1: ключи `t('lint.err.format', {…})` для всех CLI-строк, фразовый слой — fallback на переходный период; тест паритета «каждый ключ есть в ru/en».
- Подзадача P2-127.2: предкомпилировать regex фразового fallback один раз на модуль (до перехода на ключевой каталог); проверить, что EN-вывод не замедляется на большом корпусе.

## Деталь: GitHub Action, CI и Release

### Задача P0-22: незакоммиченные правки ломают CI (SyntaxError в cli-physical и 2 ошибки biome)
Подтверждено физически: (1) `node scripts/cli-physical-test.mjs` падает до первого check с `SyntaxError: Invalid Unicode escape sequence` — в строке `'P1-67: RTF \uN …'` (`scripts/cli-physical-test.mjs:4347`) не экранизован бэкслеш перед `uN`; (2) `npm run lint` (biome) возвращает 2 ошибки форматирования из тех же правок: `src/cli/commands/exchange.ts:334` и `tests/unit/importer.test.ts:673`, плюс 2 warnings/2 infos в `src/core/importer/markup.ts:109,143` и `src/core/importer/pdf.ts:872,895`. Без исправления падают `ci.yml:31,57` и `release.yml:54,61`, а `npm test` (603/603) и `npm run typecheck` при этом зелёные.
- Подзадача P0-22.1: экранировать `\uN` в строке проверки (или использовать `String.raw`), прогнать `node scripts/cli-physical-test.mjs` до PASS вместе со сценарием P1-67 и проверить, что RTF-импорт кириллицы реально работает.
- Подзадача P0-22.2: `npm run lint:fix` на затронутых файлах рабочего дерева, повторить `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` и все 9 физических скриптов.

### Задача P2-9 (остаток): Выполнить публикацию VSIX
Закрыто кодом: корневой `action.yml` для Marketplace (идентичен `action/action.yml`, проверка в action-physical), шаг публикации VSIX в release при заданном `VSCE_PAT`, пути скриптов через `GITHUB_ACTION_PATH`.
- Подзадача P2-9.3 (исполнение): завести секреты `VSCE_PAT`/`OVSX_TOKEN` и выполнить первую публикацию VSIX/Action в Marketplace (действие мейнтейнера вне репозитория).

### Задача P2-120: перформанс-регрессионный гейт CI
Подтверждено: `scripts/benchmark.mjs` и `scripts/benchmark-incremental.mjs` есть, порога и job в `ci.yml` нет (CI-матрица ubuntu/windows × Node 22/24, coverage 85/85/70/85 при факте lines 92.85 / branches 75.45 / functions 92.77 / statements 89.74, adapters-coverage 20/20/15/22, corpus-гейт 90/90, CodeQL, dependabot, release по `workflow_dispatch` с тегом, provenance и verify-consistency — всё подтверждено).
- Подзадача P2-120.1: job `perf` (ubuntu, Node 22): full-lint 120 файлов и инкремент против зафиксированного baseline с допуском ±25%; baseline обновляется явным коммитом; физическая проверка — искусственная регрессия валит гейт.

### Задача P2-121: property-based тесты парсера и фиксера
Подтверждено: `fast-check` отсутствует в `package.json`, property-сьютов нет (507 тестов на HEAD `63a468b` → 603 теста сейчас, но cover-факт не означает отсутствие мутаций).
- Подзадача P2-121.1: devDependency `fast-check`, фиксированный сид; инварианты — `--fix` сохраняет EOL/BOM и текст вне вставок, `parse∘serialize` идемпотентен, позиции UTF-16 в границах текста на случайных md (эмодзи, CRLF, вложенные секции). 3 property-сьютa в `tests/unit`.

### Задача P2-122: mutation adequacy ядра (Stryker)
Подтверждено: Stryker-конфигурации и прогонов нет.
- Подзадача P2-122.1: `scripts/stryker-run.mjs` + конфиг на `src/core/rules/**` и parser; запуск ручной/ежемесячный, не блокирует CI; mutation score и top-10 выживших мутаций → в `docs/BENCHMARK.md` и отдельные задачи на добор тестов.

### Задача P2-126: per-rule helpUri в SARIF и генерируемый каталог правил
Подтверждено: `helpUri` захардкожен на корень README (`src/core/reporter/index.ts:702`), `docs/RULES.md` и `explain` отсутствуют; реестр содержит 56 правил, максимальный ID `SA-STR-056` (диапазон `SA-STR-057…061` свободен).
- Подзадача P2-126.1: генератор `scripts/generate-rules-doc.mjs` из реестра + размеченных фикстур корпуса (`docs/RULES.md`: описание, good/bad, конфиг-ключ, якорь); docs-check гейт на актуальность.
- Подзадача P2-126.2: `helpUri = …/docs/RULES.md#sa-str-021` в SARIF; юнит «каждое правило имеет секцию и якорь» + физический SARIF-прогон.

### Задача P2-129: вендоринг внешних корпусов и внешний harness в CI
Подтверждено: `spec/corpus/` содержит только `labeled.jsonl`, `external-labeled.jsonl`, `domain-labeled.jsonl`; ReqEval/INCOSE/PROMISE отсутствуют, `corpus-eval --reqeval-dir/--incose-csv/--promise-csv` проверен лишь на синтетических мини-фикстурах (`scripts/holdout-physical-test.mjs`), а цифры в `docs/BENCHMARK.md` не воспроизводятся из клона. Это главная дыра доказательности; лицензии CC BY 4.0 позволяют вендоринг с атрибуцией.
- Подзадача P2-129.1: `spec/corpus/external/` — вендоренные ReqEval (212 разметок), INCOSE GtWR v4 CSV (Zenodo 18771450), PROMISE_exp CSV + `ATTRIBUTION.md` (источник, лицензия, дата, SHA256).
- Подзадача P2-129.2: informational CI-job `external-eval` с holdout-протоколом и артефактом; регрессия >5 п.п. на стабильном подмножестве blocking только по явному решению мейнтейнера.

### Задача P2-130: контракт стабильности и критерии 0.1.0
Подтверждено: `docs/STABILITY.md` отсутствует; rule ID, `schemaVersion`, config-схема и pack `coreVersion` уже существуют, но обязательства не зафиксированы.
- Подзадача P2-130.1: `docs/STABILITY.md`: semver-обязательства на rule ID (не переиспользовать, удаление через deprecation), report `schemaVersion`, config-схему, pack `coreVersion`, exit-коды 0/1/2, MCP-контракты; политика deprecation (≥1 minor с warn).
- Подзадача P2-130.2: чеклист релиза 0.1.0: P2-129 закрыт, P1-68.1–68.2 закрыты, playground жив (F-57.1 уже закрыт), одна живая editor-интеграция end-to-end (F-08.3 или F-56.1b), STABILITY.md опубликован.

### Задача P2-131: ADR-9 — дистрибуция и engines (spike, решение)
Уточнение: утверждение ревью «ADR-7 блокирует browser-core» опровергнуто — F-57.1/F-57.2 закрыты (браузерный бандл + playground, ADR-7 пересмотрен). Осталось: `engines.node >=22.12.0` (`package.json:67`, ADR-1) из-за MCP SDK и отсутствие standalone/Docker для аналитика без Node.
- Подзадача P2-131.1: измеримый spike: (a) tsup-бандл CLI с runtime-зависимостями внутрь + engines ≥20 для CLI-бинаря, MCP-bin проверяет Node при старте; (b) Node SEA / bun compile; (c) таблица «цена/риск/что ломает» → ADR-9 (draft) в `docs/ARCHITECTURE.md`; прототип бандла физически запускается на Node 20.

### Задача P2-132: browser-physical-test не в CI и рассинхрон ассета playground
Подтверждено физически: после `npm run build` (без `build:playground`) `dist/browser/sa-kit-browser.global.js` отличается от `docs/site/assets/sa-kit-browser.global.js` (911538 vs 911456 байт), и `node scripts/browser-physical-test.mjs` падает на проверке «ассет playground синхронизирован». При этом скрипт не вызывается ни в `ci.yml`, ни в `release.yml` (там только 8 физических скриптов), т.е. рассинхрон в CI не ловится, а пользователь получает устаревший playground.
- Подзадача P2-132.1: добавить `browser-physical-test.mjs` в CI и release; сделать синхронизацию ассета частью `npm run build` (или явной проверкой в сборке), чтобы `build` и `build:playground` не расходились.
- Подзадача P2-132.2: убрать предупреждение esbuild `empty-import-meta` для IIFE (`src/core/rules/pos-adapter.ts:54` — `createRequire(import.meta.url)` в браузере падает в catch и сообщает «wink-nlp не установлен» вместо «в браузере недоступен»); в браузерном шве передавать явный `requireFn`.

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

### Задача F-63: числовая консистентность — интервалы, перцентили, размерности
Предпосылка уточнена перепроверкой: общий слой единиц `src/core/rules/units.ts` и диапазоны/допуски в SA-STR-043 (`src/core/rules/families/structure.ts:1039-1089`) уже есть, F-45.1 добавил opt-in парафразные числовые противоречия. Физически подтверждён остаток: «не менее 100 мс» vs «не более 50 мс» и перцентильная чушь `p50 ≤ 500 мс, p95 ≤ 100 мс, p99 ≤ 50 мс` не дают ни одного профильного нарушения (только общие 007/009). Нужна детерминированная интервальная алгебра, а не расширение 043 без гейта.
- Подзадача F-63.1: парсинг «≥/≤/от/до/не менее/не более/±допуск» через `units.ts`, пересечение/несовместимость диапазонов одного параметра кросс-документно → SA-STR-057 (warn), без дублей с 043/F-45.1.
- Подзадача F-63.2: SA-STR-058 перцентильная консистентность (`p50≤p90≤p95≤p99`, «среднее ≤ p95» в одном окне/операции) + по 6 кейсов (позитив/негатив/граница) на каждое правило.
- Подзадача F-63.3 (opt-in): SA-STR-059 размерностный анализ составных единиц NFR («МБ/с», «мс/с»); маппинг INCOSE R33 расширять только после P2-129.

### Задача F-66: mutation score требований на базе kata-мутатора
Подтверждено: детерминированный мутатор уже есть (`generateKataExercises`/`applyMutation`, `src/core/kata/index.ts:87-189`), метрики адекватности тестов по требованиям нет; зависит от P1-68 (честный strict-trace).
- Подзадача F-66.1: выделить мутации (число→число±, единица→другая, модальность→отрицание, порог→граница) с сидом в отдельный API.
- Подзадача F-66.2: CLI `sa-kit mutation-score` — мутировать требования, считать «убита» ли мутация связанным TC/AC-ассертом, отчёт killed/survived/equivalent; физический сценарий на `init --domain-template bank --full` (score <100 → после добора TC = 100).

### Задача F-67: глубокий анализ диаграмм состояний (livelock, bounded reachability, error-exit)
Предпосылка подтверждена по коду и физически: SA-STR-045 (`src/core/rules/families/structure.ts:1396-1484`) строит граф Mermaid `stateDiagram(-v2)` и проверяет только недостижимость из `[*]` и тупиковые состояния; на фикстуре с циклом `A→B→A`, выходом `B→Done→[*]` профильной диагностики нет (только общие 005/007/009). Нет livelock-анализа, проверки terminal-состояний на error-exit и ограниченной достижимости.
- Подзадача F-67.1: в том же графе — livelock-циклы без выхода в terminal ( SCC без выхода ), опциональный `diagrams.requireErrorExit` (каждое terminal-состояние имеет переход по ошибке), bounded-достижимость «все состояния достижимы из start за ≤N шагов» (N из конфига); без новых зависимостей.
- Подзадача F-67.2: по 3 золотых диаграммы на каждый дефект + физический CLI-прогон с проверкой, что корректная диаграмма не даёт ложных срабатываний.








## Деталь: Семантика и хост-модель

### Задача F-68: self-consistency ансамбль + confidence + калибровка
Подтверждено: `validateFindings` (`src/core/semantic/index.ts:99-146`) — один проход, без поля confidence и голосования; бюджет `semantic.budget`/`maxCalls` уже есть, локальная FP/FN-очередь (`sa-kit fp-fn-report`, F-61.1) есть.
- Подзадача F-68.1: opt-in `semantic.samples: 2|3` в рамках существующего бюджета: находка принимается при ≥2 голосах, поле `confidence` в finding (bump `schemaVersion`, SARIF property), детерминированный порядок слияния.
- Подзадача F-68.2: `sa-kit semantic-calibrate` против `fp-fn-queue.jsonl` — confidence-бакеты vs фактические FP/FN, informational; unit с фейковой моделью + расширение `semantic-physical-test.mjs`.

### Задача F-69: MCP sampling и elicitation API
Подтверждено: в `src/mcp/` нет вызовов `sampling/createMessage` и `elicitation` (существуют только доменные промпты с именем `elicitation`, `src/mcp/domain-prompts.ts`), start/submit остаётся двухшаговым.
- Подзадача F-69.1: `sa_semantic_review` в один вызов через sampling при наличии capability; без capability — честный ответ «используйте start/submit», контракт не ломается; валидация тем же `validateFindings`.
- Подзадача F-69.2: `sa_interview` через elicitation API (вопросы из диагностик → черновик через существующий draft-контракт); `mcp-http-physical-test.mjs` с mock-клиентом для обеих веток capability.

### Задача F-70: контекстное host-ревью и diff-aware семантика
Подтверждено: `buildSemanticPrompt` (`src/core/semantic/prompts.ts:130-153`) передаёт только правила и текст документа — без глоссария, граф-соседей и связанных NFR; `semantic-diff` (F-52) существует отдельно и в ревью не участвует. Это прямой источник FP «противоречий», разрешённых в другом документе.
- Подзадача F-70.1: расширить промпт глоссарием принятых терминов, граф-соседями (`derives/refines/supersedes`) и связанными NFR с токен-бюджетом и детерминированным отбором; `evidenceQuote`-контракт и `validateFindings` не меняются.
- Подзадача F-70.2: `review --since <ref>` / опция семантики только по изменённым требованиям (snapshots `semantic-diff` + incremental-каркас), остальное — из кэша; unit «сосед попал в промпт, бюджет соблюдён» + физический прогон на двух ревизиях фикстуры.

## Деталь: Доменные профили и паки





### Задача F-73: Risk Radar — интегральный индекс риска требования
Подтверждено: `computeVolatility` (F-48), граф/impact (F-30.3), coverage gaps (`trace --gaps`), `semantic-diff` (F-52) существуют по отдельности, интегратора нет.
- Подзадача F-73.1: детерминированная centrality графа (power-iteration PageRank, фиксированные итерации/затухание) + индекс риска = нормированные volatility × centrality × (1−coverage) × semantic-change-flag (веса в конфиге, формула в JSDoc).
- Подзадача F-73.2: CLI `sa-kit risk [--since] [--top] [--format text|json|html]` + секция в dashboard; физический прогон на git-фикстуре с churn+gaps+центральностью, детерминизм при равных входах.

### Задача F-80: expression-DSL паков (числовые/датовые условия без code-плагинов)
Подтверждено: `CustomRuleSchema` (`src/core/config/schemas.ts:12-75`) — 12 `kind`, все условия на regex/графе/диапазоне с конвертацией единиц; произвольных сравнений frontmatter-полей, дат и логических комбинаций нет.
- Подзадача F-80.1: безопасный mini-expression язык (`priority >= 3 and due < today() + 30d`): без циклов/рекурсии/IO, лимиты длины/узлов по образцу `pattern-guard.ts`, новый `kind` в `PackFileSchema` и `validateCustomRules`.
- Подзадача F-80.2: 3 миграционных примера из существующих regex-правил доменов, `docs/PACKS.md`, fuzz-тест гарда на враждебных выражениях + физический CLI на банке.

### Задача F-74: Requirements BOM и breaking-change детектор
Подтверждено: `semantic-diff` (F-52) умеет снимки и сравнение, `buildRequirementGraph` и `supersedes`-цепочки есть, но экспорта «спецификации релиза» и классификации разрушающих изменений нет.
- Подзадача F-74.1: `sa-kit release-notes --since <ref>` — added/removed/superseded/AC-changed по снапшотам `semantic-diff`, вывод md/json.
- Подзадача F-74.2: эвристики breaking: удалён AC, усилена модальность (`should→shall`), удалено требование без `supersedes`; ужесточён числовой порог — после F-63.1 (интервалы). Предложение `supersedes`/бампа версии через draft-контракт, без автоправки.
- Подзадача F-74.3: BOM-экспорт «спецификация релиза» (требования + версии + статусы + покрытие, json/md); физический сценарий на двух ревизиях фикстуры, ложных на косметике нет.

### Задача F-81: pack authoring kit — `sa-kit packs test` / `packs new`
Подтверждено: `src/cli/commands/packs.ts` содержит только `list` и `install`; `corpus-eval` (labeled.jsonl, dev/test, P/R) уже существует и может быть обобщён на мини-корпус пака.
- Подзадача F-81.1: golden/anti-кейсы пака в формате `labeled.jsonl` рядом с файлом пака, `packs test <file>` — P/R-гейт по этому корпусу (переиспользование `corpus-eval`), `packs new` — скаффолд пака + минимального корпуса.
- Подзадача F-81.2: CI-smoke для встроенных паков/доменов, метаданные `corpus`/`minCoreVersion` в community-index (`docs/PACKS.md`); физический прогон «пак с битой regex валит свой гейт → исправленный проходит».

## Деталь: Процесс, роли и baseline



### Задача F-75: compliance evidence bundle для аудитора
Подтверждено: trace-матрица, approvals/DoR/DoD (`review-status`, F-51.2), baseline, provenance правил есть; упаковщика для аудитора нет.
- Подзадача F-75.1: CLI `sa-kit evidence --domain gost|aspice|iec62304 [--since] [--out bundle.zip]`: матрица трассировки, approval-состояния, baseline-diff, DoR/DoD, provenance правил, manifest с SHA256 каждого артефакта и HTML-оглавление.
- Подзадача F-75.2: физический прогон на `init --domain-template aspice --full`: все ссылки манифеста валидны, комплект проходит доменный lint.

### Задача F-76: целостность approvals (docHash), CCB и effective dating
Подтверждено: `computeApprovalState` / `evaluateWorkflowGates` (`src/core/review-workflow/index.ts:75,110`) работают по тексту комментариев без привязки к версии документа; `registryKindFromHeading` (`src/core/rules/helpers.ts:135-151`) знает 8 видов реестров; `validFrom`/`validTo` и `--as-of` в коде отсутствуют.
- Подзадача F-76.1: approval привязывается к `docHash` (переиспользовать TOCTOU-контур фиксера): правка после approve → `pending` с пометкой «одобрена другая версия»; опционально git-подпись автора; физический сценарий «approve → правка → pending».
- Подзадача F-76.2: `registryKind cr` (change-request) со статусной машиной `proposed→approved→implemented→verified` поверх `review-workflow`; SA-STR-035 проверяет владельца/срок; unit статус-машины + расширение registry-clock-теста.
- Подзадача F-76.3: `validFrom`/`validTo` во frontmatter и `lint --as-of <date>` (срез корпуса на дату, просроченные — исключены с notice); связано с F-75 (evidence bundle).

### Задача F-79: реестры threat/FMEA (STRIDE, FMEA)
Подтверждено физически: `## Реестр STRIDE` с таблицей без владельца/срока не даёт SA-STR-035 (только общие 005/007/009); `registryKindFromHeading` (`src/core/rules/helpers.ts:135-151`) и whitelist в SA-STR-035 (`src/core/rules/families/structure.ts:119-131`) не знают `stride`/`fmea`.
- Подзадача F-79.1: добавить `registryKind stride|fmea` в `registryKindFromHeading`, SA-STR-035 (владелец/срок + связь с требованием), привязку STRIDE-угроз к элементам DFD (049) и FMEA-строк к NFR; шаблоны в `src/core/elicitation/`.
- Подзадача F-79.2: золотой/анти-кейс реестра в `spec/corpus/labeled.jsonl` + физический CLI-прогон (без владельца → SA-STR-035, с владельцем и связью → чисто).

## Деталь: Интеграции, форматы и экосистема





### Задача F-57 (остаток): self-hosted team server
Закрыто: F-57.1 (браузерное ядро `src/browser/`, шиммы `node:*`, tsup-бандл `dist/browser/sa-kit-browser.global.js`, playground `docs/site/playground.html` — физически проверен в изолированном VM без Node-рантайма), F-57.2 (ADR-7 в `docs/ARCHITECTURE.md` обновлён).
- Подзадача F-57.3 (только после первых живых пользователей): self-hosted team server — history storage + командный дашборд; local-first сохранить как дефолт.





### Задача F-83: `sa-kit explain <rule>` + per-rule справка
Подтверждено: `explain` и `docs/RULES.md` отсутствуют, `helpUri` ведёт в корень README (P2-126); 56 правил размечены в корпусе.
- Подзадача F-83.1: описание правила, good/bad примеры из размеченных фикстур, конфиг-ключи и ссылка на якорь `docs/RULES.md`; RU/EN, `--format json`.
- Подзадача F-83.2: физический прогон `explain` для каждого из 56 правил — не пустой вывод и оба примера присутствуют.

### Задача F-84: `lint --changed` и `lint --watch`
Подтверждено: в `src/cli/commands/lint.ts` нет ни `--changed`, ни `--watch`; `--incremental-state` (F-02.2) и `--baseline` есть.
- Подзадача F-84.1: `--changed [<ref>]` — файлы от merge-base (без git — понятная ошибка), комбинация с incremental-state.
- Подзадача F-84.2: `--watch` — debounce, пересчёт через `runIncremental`, стабильный вывод, чистый Ctrl+C; физический сценарий на tmp-git-репозитории и scripted watch с таймаутом.

### Задача F-85: режим скоринга на требование
Подтверждено: `scoreFor` (`src/core/validator/index.ts:24-27`) штрафуется на файл, `summarize` (`:232-243`) гейтит средний и `minFileScore`; Partial mitigation — P2-114.2 добавил метрики `penaltyPerRequirement`/`penaltyPerThousandWords` (`:157-170`), но они не влияют на score/gate.
- Подзадача F-85.1: `scoring.mode: "file" | "per-requirement"` (дефолт `file`): во втором режиме штраф нормируется на число требований в коллекции, режим помечается в отчёте; юнит «коллекция 30 требований с 3 нарушениями: file проваливает, per-requirement проходит» + оба режима в `docs/BENCHMARK.md` на ZooTicket.

### Задача F-90: конвертеры SARIF → GitLab codequality / SonarQube / Code Climate
Подтверждено: `--format` поддерживает `text|json|sarif|html|badge|csv` (`src/cli/commands/lint.ts`), конвертеров в чужие схемы нет; SARIF уже генерируется.
- Подзадача F-90.1: `lint --format gitlab-codequality|sonar|codeclimate` (или `report-convert`), описатели MegaLinter/trunk.io в `ci/`; юнит-валидация каждой схемы + физический CLI-прогон всех форматов.

### Задача F-93: пакеты agent-конвенций и эталонный repair-loop
Уточнение: `spec-driven/claude-code/` уже есть (не дублировать), контракт `docs/AGENT-STEWARD-GATE.md` и `scripts/agent-steward-gate.mjs` есть; не хватает остальных агентов и документированного цикла починки.
- Подзадача F-93.1: конвенции для AGENTS.md, Cursor rules, Copilot instructions, Windsurf, Cline, Gemini CLI по образцу `spec-driven/*` (manifest.yml, команды вызывают `sa-kit lint/gate`), unit-валидация манифестов.
- Подзадача F-93.2: эталонный цикл `lint → sa_plan_fixes → sa_apply_fix → re-lint` с бюджетом и objective-gate: физический прогон на bad-фикстуре до exit 0 за ≤3 итерации.

### Задача F-88: `sa-kit site` — статичный портал требований корпуса
Подтверждено: `docs/site/` содержит только маркетинговую страницу, kata и playground (`index.html`, `kata.html`, `playground.html`); генератора портала по корпусу нет, хотя граф (mermaid/dot/json), dashboard-тренды, trace-матрица и HTML-репортёр уже есть.
- Подзадача F-88.1: генератор статичного сайта корпуса: навигация по ID, страница требования (поля, связи, покрытие, история), trace-матрица, граф, тренды, клиентский поиск по JSON-индексу; без сети, один каталог на выходе.
- Подзадача F-88.2: физически проверить сборку портала для `spec/examples`, валидность всех внутренних ссылок и работу через `file://`; живое демо в `docs/site` по решению мейнтейнера.

### Задача F-91: GitHub Checks API в GitHub Action
Подтверждено: `action.yml`, `scripts/pr-comment.mjs` и `scripts/action-physical-test.mjs` есть, но `checks`/`check-run` нигде не создаются; `GITHUB_TOKEN` в воркфлоу доступен.
- Подзадача F-91.1: вход `checks: true` в `action.yml`: создавать/обновлять check-run с аннотациями из SARIF через штатный `GITHUB_TOKEN` (батчинг ≤50 аннотаций), fallback на существующий pr-comment; секреты только из env.
- Подзадача F-91.2: расширить `action-physical-test.mjs` API-стабом (create/update check-run, батчинг, markdown-экранирование) до PASS.

### Задача F-92: DOCX export round-trip
Подтверждено: импорт DOCX есть (`src/core/importer/office.ts`, `import --format docx`), а `export` (`src/cli/commands/exchange.ts`) поддерживает только `reqif|jira`; «отдать ТЗ заказчику в Word с сохранёнными ID» невозможно.
- Подзадача F-92.1: `export --format docx`: заголовки, ID, поля frontmatter и таблицы AC, минимальные OOXML-стили без новых тяжёлых зависимостей (по образцу собственного office-парсера).
- Подзадача F-92.2: физический round-trip `export→import→lint` на комплекте из 5 типов требований (ID/поля/AC сохранены, exit 0) + юнит на враждебных строках (`<>&"`, кавычки, кириллица).

### Задача F-61 (остаток): открытый RU-корпус требований
Закрыто кодом: `sa-kit fp-fn-report` (локальная очередь FP/FN в `spec/corpus/fp-fn-queue.jsonl`, формат `corpus-eval --external-labeled`), double-sided контракт F-60 и физическая связка со steward-гейтом.
- Подзадача F-61.2: публикация открытого RU-корпуса требований (с согласия источников) и active-learning петля поверх него.


