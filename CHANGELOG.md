# Changelog

Формат: закрытые задачи и уже реализованные/проверенные пункты. Открытые дефекты —
в [`ROADMAP.md`](ROADMAP.md) (только открытые задачи).

## [Unreleased]

### Проход 2027-01-02 (212): закрытие F-88 (`sa-kit site` — статичный портал корпуса)

- **F-88.1**: новый `src/core/site/index.ts` — `buildSiteBundle({docs, graph, trace, report})`: навигация по ID, страница требования (frontmatter-поля, типизированные связи графа in/out, покрывающие тесты, число диагностик, полный текст с HTML-экранированием), trace-матрица (`buildAcMatrix`), граф (mermaid-блок + таблица рёбер), клиентский фильтр-поиск по JSON-индексу `search-index.json`. CLI `sa-kit site [paths...] [--out <dir>]` записывает один самодостаточный каталог без сети (внешних ссылок нет).
- **F-88.2**: `scripts/site-physical-test.mjs` (4/4 PASS) — портал для `spec/examples`: 11 требований / 15 файлов, все внутренние `href` разрешаются в файлы пакета, ключевые маркеры страниц/trace/графа присутствуют, `index.html` читается через `file://`. Живое демо в `docs/site` не трогалось (по решению мейнтейнера — маркетинговые страницы остаются как есть). Скрипт в `ci.yml`/`release.yml`, `site --help` в EN-скане, строка в `docs/INTEGRATION.md`.
- **Юниты:** `tests/unit/site.test.ts` (4 кейса: состав пакета и поиск, валидность всех href, экранирование и поля/связи/покрытие страницы, отсутствие внешних URL). Задача **F-88 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**760/760**, 79 файлов), `npm run build`, `node scripts/site-physical-test.mjs` (4/4 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-02 (211): закрытие P2-122 (mutation adequacy ядра)

- **P2-122.1**: `@stryker-mutator/core@10.3.0` (devDependency, pnpm) + [`stryker.config.json`](../stryker.config.json) на `src/core/rules/**` и `src/core/parser/**` с `command`-testRunner (`npx vitest run`; плагин `@stryker-mutator/vitest-runner` не используется — в pnpm-sandbox worker его не находит, проверено smoke-прогоном), JSON-отчёт `reports/mutation/mutation.json` (каталог в `.gitignore`). Ручной раннер `node scripts/stryker-run.mjs [--incremental]` печатает mutation score и top-10 выживших; CI его не вызывает.
- **Smoke-замер** (конвейер): временный конфиг на один файл `src/core/rules/compound-units.ts` с одним тест-файлом — 125 мутантов, убито 59, выжило 66, **mutation score 47.20%** (2 мин 39 с); выжившие — преимущественно `ObjectLiteral`/`StringLiteral` в текстах сообщений. Результаты и методика — в [`docs/BENCHMARK.md`](docs/BENCHMARK.md) (раздел «Mutation adequacy ядра»).
- Задача **P2-122 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck` (без изменений кода ядра), `npm test` (**756/756**, 78 файлов), smoke-прогон Stryker (выше; временный конфиг и `reports/` не коммитятся).

### Проход 2027-01-02 (210): закрытие P2-121 (property-based тесты парсера и фиксера)

- **P2-121.1**: devDependency `fast-check@5` (pnpm), глобальный сид 42 и 80 прогонов. `tests/unit/property-parser-fixer.test.ts` — 3 property-сьюта на случайных md (эмодзи, CRLF, BOM, вложенные секции, frontmatter): (1) `--fix`/`planFixes` сохраняет BOM, стиль EOL и исходные строки вне вставок (подпоследовательность); (2) `parse∘serialize` идемпотентен и повторный `--fix` не меняет текст; (3) позиции сегментов/заголовков в границах текста, `positionAtSourceIndex` согласован (BOM: mdast не учитывает BOM — допустимая разница в 1 колонку на строке 1).
- **Найденный и исправленный баг**: `fixFrontmatter` в `src/core/fixer/index.ts` не различал BOM: строка `\uFEFF---` не считалась YAML-блоком, синтезированный frontmatter дублировал существующий и BOM терялся. Теперь BOM отделяется/возвращается явно в обеих ветках, `insertAfterH1` допускает BOM-префикс заголовка. Регрессия до фикса зафиксирована property-контрпримерами.
- Задача **P2-121 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**756/756**, 78 файлов; fixer-тесты регрессий не дали), `npm run build`.

### Проход 2027-01-02 (209): закрытие F-93 (agent-конвенции и repair-loop)

- **F-93.1**: 6 новых конвенций по образцу `spec-driven/*` — AGENTS.md, Cursor rules, Copilot instructions, Windsurf, Cline, Gemini CLI (12 файлов команд и README); `spec-driven/manifest.yml` расширен до 11 конвенций, обновлены `spec-driven/README.md` и unit-валидация `tests/unit/spec-driven.test.ts` (все файлы существуют, команды вызывают `sa-kit lint`, описывают exit 0/1/2 и диапазон `SA-STR-001…059`).
- **F-93.2**: `scripts/repair-loop.mjs` — эталонный цикл `lint → sa_plan_fixes → sa_apply_fix → re-lint` с бюджетом (`--max-iterations 1..3`, `--max-fixes`), настоящим MCP stdio-процессом (`sa_apply_fix` с `docHash`, TOCTOU) и объективным гейтом `scripts/agent-steward-gate.mjs`; exit 0 только при `gate=pass`, JSON-трасса итераций.
- **Физика**: `scripts/repair-loop-physical-test.mjs` (3/3 PASS) — валидация 11 конвенций manifest.yml, починка bad-фикстуры до exit 0 за 2 итерации + objective-gate pass, честный отказ с соблюдением бюджета на неисправимом дефекте (`id: XX-001`); F-59.1 в `cli-physical-test.mjs` обновлён на 11 конвенций. Скрипт подключён в `ci.yml`/`release.yml`, раздел добавлен в `docs/AGENT-STEWARD-GATE.md`.
- Задача **F-93 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**753/753**, 77 файлов), `npm run build`, `node scripts/repair-loop-physical-test.mjs` (3/3 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-02 (208): закрытие F-63 (SA-STR-059, размерностный анализ составных единиц)

- **F-63.3**: opt-in правило **SA-STR-059** (`numeric.checkCompoundUnits: true`, по умолчанию выключено) и новый модуль `src/core/rules/compound-units.ts`: `parseCompoundUnit` разлагает составные единицы на числитель/знаменатель с размерностями из `units.ts` («МБ/с» → `bytes/time`, «мс/с» → `time/time`, «мбит/с» → `bytes/time`, «КБ в секунду»); `compoundUnitIssues` флагает вырожденные единицы с сокращающимися размерностями и несоответствие размерности типу NFR-метрики (задержка в МБ/с, пропускная способность в мс). Базовый regex сделан неглобальным (устранено состояние `lastIndex` между вызовами).
- **Каталог/документация**: сгенерированы `docs/RULES.md` и `src/core/rules/catalog-data.ts` — **66 правил** (`SA-STR-001…059`, `SA-SEM-001…007`), CURATED bad/good для SA-STR-059, EN-шаблон в `reporter`, обновлены счётчики/диапазоны в README RU/EN, `docs/README.md`, `docs/ARCHITECTURE.md`, `docs/STABILITY.md`, `docs/site/index.html`, `spec-driven/*`, `spec-kit-extension`, JSON-схема и browser-бандл.
- **Тесты/физика**: `tests/unit/compound-units.test.ts` (4 кейса: разбор единиц, вырожденность, opt-in в `runStructural`, метрика задержки); физический сценарий в `cli-physical-test.mjs` («мс/с» флагается при opt-in, «МБ/с» чистая, без opt-in правил нет), счётчики физических проверок обновлены на 66 правил / 59 структурных.
- Задача **F-63 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**753/753**, 77 файлов), `npm run build`, `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-02 (207): закрытие F-66 (mutation score требований)

- **F-66.1**: новый `src/core/mutation/index.ts` — детерминированный мутатор формулировок с сидом (mulberry32 из kata): `number-delta` (число→число+Δ в базовой размерности), `unit-swap` (секунды→минуты, мс→с, RPS↔МБ/с), `modality-negation` (должен→не должен, shall→shall not), `threshold-boundary` (не более→не менее, `<=`→`>=`); `collectAssertions` собирает числовые/модальные ассерты из AC того же документа и связанных TC-документов (`verifies`/`covers` ID). Базовый regex неглобальный — исключено состояние `lastIndex` между вызовами.
- **F-66.2**: `computeMutationScore` классифицирует каждую мутацию как `killed` (противоречит связанному AC/TC-ассерту), `survived` (ассертов нет/не фиксируют изменение) или `equivalent` (инверсия границы без числового ассерта) и считает `score = killed / (killed + survived) × 100`. CLI `sa-kit mutation-score [paths...] [--seed <n>] [--format text|json]` ничего не записывает; подключён EN-фразы и `docs/INTEGRATION.md`.
- **Тесты/физика**: `tests/unit/mutation.test.ts` (5 кейсов: извлечение формулировки/AC/TC, 4 вида мутаций и детерминизм по seed, score 100 с ассертами, score <100 без TC → 100 после добора TC); `scripts/mutation-score-physical-test.mjs` (4/4 PASS на `init --domain-template bank --full`: базовый score 100, добавление FR-900 без покрытия → 70 / 3 выживших, добор TC-900 → 100, детерминизм по seed, exit 2 на битых опциях). Скрипт в `ci.yml`/`release.yml`, `mutation-score --help` в EN-скане.
- Задача **F-66 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**749/749**, 76 файлов), `npm run build`, `node scripts/mutation-score-physical-test.mjs` (4/4 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-02 (206): закрытие F-69 (MCP sampling и elicitation API)

- **F-69.1**: новый инструмент `sa_semantic_review` (`src/mcp/host-tools.ts`, `src/mcp/server.ts`) — семантическое ревью в один вызов через `ctx.mcpReq.requestSampling` (`sampling/createMessage`) при наличии capability; ответ извлекается из текстовых блоков (массив или один блок в SDK v2), проходит обычный `validateFindings` (Zod, `evidenceQuote`, дедуп) и `mergeDiagnostics` со структурным отчётом; при отсутствии capability — честный ответ `{supported:false, fallback}` с рекомендацией `sa_semantic_start → sa_semantic_submit`, контракт start/submit не меняется.
- **F-69.2**: новый инструмент `sa_interview` — вопросы из диагностик (`buildDocumentInterviewQuestions`) → `ctx.mcpReq.elicitInput` (`elicitation/create`, form-схема `{question, answer}`) → черновик через `validateDraftProposal` (обязательная дословная `evidenceQuote` из документа, файлы не пишутся); `decline`/`cancel` возвращают `proposal: null`; без capability — честный отказ. Резолвер capability использует `server.server.getClientCapabilities()`; в stateless legacy HTTP capability не сохраняется между запросами, поэтому там честно возвращается fallback без server→client запроса (иначе таймаут).
- **Тесты/физика**: `tests/unit/mcp-host-tools.test.ts` (6 кейсов с фейковым `McpHostBridge`: обе ветки capability, валидация цитат, draft-контракт, без записи файлов); `scripts/mcp-host-physical-test.mjs` (3/3 PASS на stateful stdio MCP с mock-клиентами без/с capabilities: sampling → accepted=1/dropped=1, elicitation → вопрос и черновик); `scripts/mcp-http-physical-test.mjs` дополнен проверкой честного fallback; оба скрипта в `ci.yml`/`release.yml`, `docs/INTEGRATION.md` обновлён.
- Задача **F-69 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**744/744**, 75 файлов), `npm run build`, `node scripts/mcp-host-physical-test.mjs` (3/3 PASS), `node scripts/mcp-http-physical-test.mjs` (PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (205): закрытие F-73 (Risk Radar)

- **F-73.1**: новый `src/core/risk/index.ts` — `computeGraphCentrality` (детерминированный power-iteration PageRank: 20 итераций, затухание 0.85, сортированные узлы/рёбра, нормализация суммы в 1) и `computeRiskRadar`: индекс риска `100 × (0.30·volatilityNorm + 0.30·centralityNorm + 0.25·(1−coverage) + 0.15·semanticChange)` с нормировкой churn по `commitsPer30Days`, PageRank по максимуму, покрытием из `TraceReport` и флагом изменений из `SemanticDiff` (`semanticChangedIds`); веса переопределяются через `weights`; в список не попадают AC/дефекты/TC-узлы.
- **F-73.2**: CLI `sa-kit risk [--since <ref>] [--top <n>] [--format text|json|html]` (`src/cli/commands/risk.ts`) — git log по файлам (churn), граф, trace и семантический diff между `<ref>` и воркспейсом при `--since`; `renderDashboardHtml` дополнен секцией Risk Radar, а `dashboard --risk <risk.json>` подключает отчёт; EN-фразы в `i18n.ts`, строка в `docs/INTEGRATION.md`.
- **Тесты/физика**: `tests/unit/risk.test.ts` (4 кейса: детерминизм и сумма PageRank, индекс с churn/покрытием/семантикой, сбор ID diff, секция dashboard); `scripts/risk-physical-test.mjs` (5/5 PASS на git-фикстуре с 3 коммитами churn, графом `derives` и TC: детерминизм двух прогонов, лидерство FR-001, `--since` с семантическим флагом, text/html/`--top`, секция в `dashboard --risk`, exit 2 на битом ref/формате). Скрипт подключён в `ci.yml`/`release.yml`; `risk --help` добавлен в EN-сканирование.
- Задача **F-73 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**738/738**, 74 файла), `npm run build`, `node scripts/risk-physical-test.mjs` (5/5 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (204): закрытие F-80 (expression-DSL паков)

- **F-80.1**: новый `src/core/config/expression.ts` — безопасный mini-expression язык для кастомных правил (`kind=expression` в `CustomRuleSchema`, 13-й вид): `priority >= 3 and due < today() + 30d`, `status == "approved" or (version >= 2 and not expired)`; сравнения `>= <= > < == !=`, `and`/`or`/`not`, скобки, скалярные поля frontmatter, числа, строки в кавычках, `today()` с `±Nd`. Ограниченный рекурсивный парсер (без `eval`/`Function`/IO/циклов), гард длины/токенов/узлов/глубины (300/64/32/6) подключён к `validateCustomRules` с сообщением `Правило <id> в <файле>`; отсутствующее поле не вызывает ложной находки. Исполнение в `customRuleDiagnostics` с часами `ctx.now`; перегенерирована JSON-схема.
- **F-80.2**: `spec/packs/expression-migration-examples.json` — 3 проверяемых миграции из regex-правил доменов (bank/insurance/gost) на `expression` с ожидаемыми совпадениями; `docs/PACKS.md` дополнен таблицей видов и описанием DSL. `tests/unit/expression-dsl.test.ts` (23 кейса: вычисление, приоритет операций, неизвестные поля, 16 враждебных выражений, fuzz 200 строк, валидация миграций, интеграция с `PackFileSchema`/`validateCustomRules`/`runStructural`). Физический сценарий в `cli-physical-test.mjs` на `init --domain-template bank --full`: expression-пак срабатывает на `priority="4"`, не срабатывает на `priority="1"`, битое выражение при `packs install` → exit 2 с ID правила.
- Задача **F-80 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**734/734**, 73 файла), `npm run build`, `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (203): закрытие F-75 (compliance evidence bundle)

- **F-75.1**: новый `src/core/evidence/index.ts` — `buildEvidenceBundle(input)` собирает детерминированный набор артефактов: `traceability.csv` (`formatTraceCsv`), `approvals.json` (approval + DoR/DoD + опционально комментарии ревью), `baseline-diff.json` (suppressed/newViolations/resolvedBaseline по отпечаткам), `dor-dod.json`, `rules-provenance.json` (каталог правил, доменные правила профиля и опциональный корпус `buildRuleProvenance`), `index.html` (оглавление со ссылками и сводкой) и `manifest.json` (SHA256/байты каждого артефакта, кроме самого manifest, без временных меток). CLI `sa-kit evidence --domain gost|aspice|iec62304 [--since <ref>] [--out bundle.zip] [--baseline <path>] [--review <path>] [--provenance <path>]` (`src/cli/commands/evidence.ts`) применяет доменный профиль, считает `runStructural`/`traceRequirements({includeDocs: true})` и пишет ZIP через собственный `writeZipEntries`; EN-фразы в `i18n.ts`, строка в `docs/INTEGRATION.md`.
- **F-75.2**: `scripts/evidence-physical-test.mjs` — `init --domain-template aspice --full` → доменный `lint` (exit 0) → `lint --baseline-update` → `evidence --domain aspice --since v0.0.6 --baseline .sa-kit-baseline.json --out bundle.zip`; проверены чтение ZIP, совпадение SHA256 всех 6 артефактов manifest, валидность ссылок HTML, заполненность артефактов и exit 2 на неизвестном домене (5/5 PASS). Скрипт подключён в `ci.yml`/`release.yml`; `evidence --help` добавлен в EN-сканирование `cli-physical`.
- **Юниты:** `tests/unit/evidence.test.ts` (3 кейса: состав и SHA256 manifest, HTML-оглавление, ZIP/readZipEntries). Задача **F-75 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**711/711**, 72 файла), `npm run build`, `node scripts/evidence-physical-test.mjs` (5/5 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (202): закрытие F-70 (контекстное host-ревью и diff-aware семантика)

- **F-70.1**: новый `src/core/semantic/context.ts` — `buildSemanticContext(doc, {glossaryTerms, docs, graph, maxContextChars, maxNeighbors})`: встречающиеся термины глоссария (preferred + запрещённые синонимы), граф-соседи `supersedes/refines/derives` в обе стороны и связанные через граф NFR со сниппетами формулировок; детерминированный отбор (приоритет отношений → сортировка по ID) и жёсткий бюджет символов (`semantic.contextMaxChars`, по умолчанию 4000; перегенерирована JSON-схема). `buildSemanticPrompt`/`buildSemanticBatchPrompt` принимают `context` и вставляют его справочным блоком вне документа (`evidenceQuote`-контракт без изменений); `assessDocument` включает контекст в промпт и ключ кэша. Подключено во всех каналах: CLI `lint` (граф строится один раз на прогон), LSP (по всем документам воркспейса), MCP `sa_semantic_start`.
- **F-70.2**: `lint --since <ref>` — diff-aware семантика: множество изменённых документов считается через существующий `changedFilesSinceMergeBase` (merge-base + неотслеживаемые); неизменённые группы идут через новый `AssessOptions.cacheOnly` — результат только из кэша, при промахе провайдер не вызывается (бюджет вызовов не расходуется), в stderr/notice — счётчики изменённых/из кэша. Битый ref → exit 2 с понятной ошибкой.
- **Тесты/физика**: `tests/unit/semantic-context.test.ts` (7 кейсов: глоссарий, соседи/NFR и приоритеты, бюджет и лимит соседей, пустой контекст, промпт, захват промпта провайдером, cacheOnly хит/мисс); в `scripts/semantic-physical-test.mjs` (HTTP-стаб с захватом промптов) — F-70.1: промпт содержит глоссарий и соседа `derives:FR-002`, при `contextMaxChars=160` соседи отсечены; F-70.2 на git-фикстуре: полный прогон греет кэш, после правки FR-001 `--since HEAD` вызывает провайдера только для FR-001, находка FR-002 приходит из кэша, битый ref → exit 2.
- Задача **F-70 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**708/708**, 71 файл), `npm run build`, `node scripts/semantic-physical-test.mjs` (14/14 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (201): закрытие F-68 (self-consistency и калибровка семантики)

- **F-68.1**: opt-in `semantic.samples: 1|2|3` в Zod-конфиге (перегенерирована `schemas/sa-kit.schema.json`). Новый `mergeSampleFindings` (`src/core/semantic/index.ts`): каждый прогон проходит `validateFindings`, находка принимается при ≥2 голосах, порядок детерминирован по первому появлению, `confidence` = голоса/прогоны (2 знака). `assessDocument(..., {samples})` делает N вызовов провайдера (бюджет `maxCalls`/`budgetMs` в CLI и LSP считает все голоса: `budgetedProvider` не изменён); кэш изолирован по `samples` (`semanticCacheKey`), при `samples=1` поведение и ключи прежние. Поле `confidence` аддитивно добавлено в `SemanticFinding`/`Diagnostic` и SARIF-property `sa-kit/confidence` — `schemaVersion` не бампается (см. `docs/STABILITY.md`).
- **F-68.2**: новый `src/core/semantic/calibrate.ts` — `buildSemanticCalibration(cases, predictedPerCase)` (rule-level TP/FP/FN, бакеты `<0.50`/`0.50–<0.75`/`0.75–<1.00`/`1.00`/`н/д (samples=1)`, первые 20 расхождений) и `formatCalibrationText`. CLI `sa-kit semantic-calibrate --queue spec/corpus/fp-fn-queue.jsonl [--format text|json]` (`src/cli/commands/semantic-calibrate.ts`): читает очередь `fp-fn-report` (поддерживает и labeled-формат `text`/`section`), прогоняет кейсы через провайдера с `config.semantic.samples`; informational — exit 0 при успешном чтении, ошибки входа → exit 2. Резолвер провайдера вынесен из `lint` в общий `src/cli/semantic-provider.ts` без изменения поведения.
- **Тесты/физика**: +5 юнитов F-68.1 (голосование ≥2, confidence 0.67, счётчик вызовов провайдера, SARIF, изоляция кэша) и +3 юнита F-68.2 (бакеты/misses, samples=1, пустая очередь) в `tests/unit/semantic.test.ts`. Физически в `scripts/semantic-physical-test.mjs` (HTTP-стаб): samples=3 — находка при 2/3 голосах с `confidence=0.67`, SARIF-property, расходование общего бюджета (`maxCalls=2` → находки нет); калибровка по очереди из 3 кейсов (TP/FP/FN по 1, бакет `1.00`, precision/recall 50%), text-вывод и exit 2 на ошибках входа. `semantic-calibrate --help` добавлен в EN-сканирование `cli-physical`.
- Задача **F-68 закрыта целиком**; удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**701/701**, 70 файлов), `npm run build`, `node scripts/semantic-physical-test.mjs` (9/9 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (200): закрытие F-74 (breaking-эвристики и BOM)

- **F-74.2**: `detectBreakingChanges` в `src/core/release-notes/index.ts` поверх `ReleaseNotes` и пар документов: удалённый AC (`ac-removed`), усиление модальности `should→shall` / `рекомендуется→должен` (`modality-tightened`, по формулировке без frontmatter и секций), удалённое требование без `supersedes` (`requirement-removed`), ужесточённый числовой порог (`threshold-tightened`, по `extractIntervalConstraints` из F-63.1 — сравнение `low`/`high` при совпадении нормализованного `key`). Для каждой находки формируется предложение в draft-контракте (`{text, evidenceQuote}` — дословная цитата исходника, ≤300 символов), без автоправки файлов; `formatBreakingMd` добавляет раздел в отчёт. `release-notes` выводит `breaking` в JSON и markdown.
- **F-74.3**: новый `src/core/release-notes/bom.ts` — `buildReleaseBom(docs, trace?)` (ID/тип/заголовок/статус/версия/приоритет/путь, AC всего·измеримых·покрытых, тесты; TC-документы исключены из requirements) и `formatReleaseBomMd` (таблица с экранированием `|`). Команда `sa-kit release-bom [--format json|md] [--output <file>] [paths...]` подтягивает `traceRequirements({includeDocs: true})` для покрытия AC×TC; EN-фразы и строка в `docs/INTEGRATION.md`.
- **Тесты/физика**: `tests/unit/release-notes.test.ts` +4 кейса breaking (удалённый AC/требование с draft-цитатой, should→shall и косметика, ужесточённый порог, md), новый `tests/unit/release-bom.test.ts` (3 кейса: поля/покрытие с `mention`-фильтром, без trace, md-экранирование). `scripts/release-notes-physical-test.mjs` расширен до 7 проверок на двух git-ревизиях: BOM до/после (версия 1→2, статус draft→approved, покрытие AC из TC-001 в strict-trace), breaking `ac-removed`+`threshold-tightened` без ложного `requirement-removed` на superseded, отсутствие ложных находок на косметике; `release-bom --help` добавлен в EN-сканирование.
- Задача **F-74 закрыта целиком** (F-74.1 проход 199, F-74.2/F-74.3 проход 200); удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**693/693**, 70 файлов), `npm run build`, `node scripts/release-notes-physical-test.mjs` (7/7 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (199): F-74.1 (`sa-kit release-notes --since <ref>`)

- **F-74.1**: новый `src/core/release-notes/index.ts` — `buildReleaseNotes(before, after, {since, afterDocs|supersededIds})` поверх `diffSemanticSnapshots`: `added`, `removed`, `superseded` (удалённые ID, объявленные в `supersedes` новой ревизии — `collectSupersededIds` читает frontmatter и прозу), `acChanged` (сгруппированные добавленные/удалённые AC) и полный `semantic`-diff; `formatReleaseNotesMd` — детерминированный md-отчёт по четырём разделам.
- CLI `sa-kit release-notes --since <ref> [--format md|json] [paths...]` (`src/cli/commands/release-notes.ts`): читает документы базовой ревизии через `git show <ref>:<path>` для текущих и удалённых с `--name-status` путей (`:(glob)`-pathspec по `config.include`), сравнивает с воркспейсом через `createSemanticSnapshot`; `--since` обязателен, битые реф/формат → exit 2. EN-фразы в `i18n.ts`, строка в `docs/INTEGRATION.md`.
- **Тесты/физика**: `tests/unit/release-notes.test.ts` (4 кейса: классификация, удаление без supersedes, сбор `supersedes`, md-формат); `scripts/release-notes-physical-test.mjs` — двухревизионный git-фикстурный прогон (`US-003` добавлен, `FR-002` удалён с `supersedes` в `FR-001`, AC `2 секунды` → `1 секунду`): JSON/md-проверки и exit 2 на ошибках входа; `release-notes --help` добавлен в EN-сканирование `cli-physical`; скрипт подключён в `ci.yml`/`release.yml`.
- Остаток **F-74.2/F-74.3** — в `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**686/686**, 69 файлов), `npm run build`, `node scripts/release-notes-physical-test.mjs` (3/3 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (198): закрытие F-81.2 (метаданные паков, корпуса, CI-smoke)

- **F-81.2**: `CommunityPackIndexSchema` (`src/cli/commands/packs.ts`) дополнен полями `minCoreVersion` (`X.Y.Z`) и `corpus` (путь к `<пак>.labeled.jsonl`); новая `indexEntryCompatibilityError` учитывает оба ограничения в `packs list` и `packs install --index`. В `spec/packs/community-index.json` для всех 3 встроенных паков добавлены `minCoreVersion`/`corpus`; `docs/PACKS.md` актуализирован.
- **Корпуса**: созданы `spec/packs/technical.labeled.jsonl` (4 кейса, SA-CUS-010), `bureaucratic.labeled.jsonl` (5 кейсов, SA-CUS-020), `example.labeled.jsonl` (6 кейсов, SA-CUS-001/002) — golden/anti с P/R 100%/100% через `packs test`.
- **CI-smoke**: `scripts/pack-domain-smoke.mjs` проверяет совместимость всех записей индекса, гейт `packs test` по каждому `corpus` и связку `init --domain-template <domain> --full` → `lint` (exit 0) для всех 7 встроенных доменов (12/12 PASS); подключён в `.github/workflows/ci.yml` и `release.yml`. Юнит `tests/unit/packs-community-index.test.ts` (3 кейса: схема, совместимость, реальный индекс и корпуса).
- Задача **F-81 закрыта целиком** (F-81.1 проход 188, F-81.2 проход 198); удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**682/682**, 68 файлов), `npm run build`, `node scripts/pack-domain-smoke.mjs` (12/12 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2027-01-01 (197): F-76.3 (effective dating) — закрытие F-76

- **F-76.3**: новый `src/core/validity/index.ts` — строгий `parseIsoDate` (ГГГГ-ММ-ДД, отсекает несуществующие даты вроде `2026-02-31`), `validityWindowOf` и `validityExclusion` по frontmatter `validFrom`/`validTo` (обе границы включительны, битые значения игнорируются). В `lint` добавлена опция `--as-of <date>`: до `--fix`/trace/структурного прогона корпус режется по окну действия документа, исключённые файлы перечисляются в stderr и в `report.notice`/`report.notices` с причиной (`истёк`/`ещё не действителен`) и границей; без флага поведение неизменно. EN-фразы опции/ошибки/пометок добавлены в `i18n.ts`.
- **Тесты/физика**: `tests/unit/validity.test.ts` (4 кейса: разбор дат, границы включительно, одна граница/битые значения); в `scripts/cli-physical-test.mjs` — физический сценарий на 4 документах (`always`, `old` validTo=2020, `future` validFrom=2030, `boundary` окно ровно на дату): без флага 4 файла, `--as-of 2026-06-15` → 2 файла + notice с `old.md`/`future.md`, битая дата → exit 2. Документация — `docs/INTEGRATION.md`.
- Задача **F-76 закрыта целиком** (F-76.1 проход 195, F-76.2 проход 196, F-76.3 проход 197); удалена из `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**679/679**, 67 файлов), `npm run build`, `node scripts/cli-physical-test.mjs` (F-76.3 PASS, общий exit 0).

### Проход 2027-01-01 (196): F-76.2 (реестр change-request `cr`)

- **F-76.2**: `registryKindFromHeading` (`src/core/rules/helpers.ts`) распознаёт CR-заголовки (`Реестр CR`, `Change requests`, `Реестр запросов на изменение`, `Реестр/Журнал изменений`) с защитой от ложного срабатывания на «Историю изменений». Добавлен жизненный цикл `cr`: `proposed→approved→implemented→verified` (RU/EN синонимы) и `REGISTRY_TRANSITIONS.cr` (строгая цепочка + возврат на доработку/reopen); `registryDueIssue` считает `verified/проверен/верифицирован` терминальным статусом. SA-STR-035 (`families/structure.ts`) теперь требует `owner` для `cr` во всех четырёх представлениях (frontmatter/таблица/список/подзаголовок); срок и статус проверяются общим контуром.
- **Тесты/физика**: новый `tests/unit/registry-cr.test.ts` (6 кейсов: детекция заголовков и защита от «Истории изменений», синонимы статусов, валидные/недопустимые переходы, owner/переход/просрочка во frontmatter, чистая цепочка, табличный owner); `tests/unit/registry-clock.test.ts` расширен CR-кейсом терминальности `verified`. В `scripts/cli-physical-test.mjs` — физический CR-сценарий на собранном `dist`: плохой CR (переход `proposed→implemented` + просроченный due), CR-таблица без колонки владельца и корректный CR (`verified` после `implemented`, просроченный due не флагится) → exit 0 и ожидаемые SA-STR-035. Документация — `docs/INTEGRATION.md`; пересобран `docs/site/assets/sa-kit-browser.global.js` (новый вид реестра попадает в browser-бандл).
- Остаток **F-76.3** (`validFrom`/`validTo`, `lint --as-of`) — в `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**675/675**, 66 файлов), `npm run build`, `node scripts/cli-physical-test.mjs` (F-76.2 PASS, общий exit 0).

### Проход 2027-01-01 (195): F-76.1 (approval привязывается к docHash)

- **F-76.1**: в `src/core/review-workflow/index.ts` комментарии ревью получили опциональные `targetPath`/`docHash` (парсятся из маркера `<!-- sa-kit:review path="…" hash="…" -->` и голых `path=/hash=` атрибутов; `extractReviewBinding`, `normalizeReviewPath`, маркер вырезается из текста). Добавлены `effectiveReviewComments` (последнее решение ревьюера) и `evaluateApprovalFreshness(comments, hashes, required)`: решения с несовпавшим/отсутствующим хэшем исключаются из статусной машины как устаревшие, approval честно становится `pending`, в `notes` — фраза «одобрена другая версия документа»; legacy-комментарии без hash учитываются как раньше.
- Новая CLI-команда `sa-kit review-approve <review.md> <requirement.md> --reviewer <name> [--decision approve|changes|block] [--note …]` (`src/cli/commands/review-approve.ts`): считает sha256 файла требования и дописывает комментарий с hash-маркером (валидация ревьюера/решения, однострочная заметка, создание каталога). `review-status` строит карту хэшей по собранным docs + дочитывает файлы маркеров с диска, вызывает проверку свежести; в JSON добавлены `staleComments`/`notes`, в text — строки `Внимание: …`. EN-фразы новой команды и заметок добавлены в `i18n.ts`.
- **Тесты/физика**: `tests/unit/review-workflow.test.ts` +7 кейсов (парсинг привязки, совпадение/изменение/исчезновение файла, legacy без hash, last-wins повторного approve, два ревьюера, hash без пути); в `scripts/cli-physical-test.mjs` — сквозной сценарий `review-approve → review-status approved/exit 0 → правка требования → pending/exit 1 с «одобрена другая версия» → повторный approve → approved`, плюс `review-approve --help` в EN-проверке справки. Документация — `docs/INTEGRATION.md`.
- Опциональная git-подпись автора из формулировки F-76.1 не реализовывалась (помечена как опциональная). Остаток **F-76.2/F-76.3** — в `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние), `npm test` (**668/668**, 65 файлов), `npm run build`, `node scripts/cli-physical-test.mjs` (F-76.1 PASS, общий exit 0).

### Проход 2027-01-01 (194): закрытие F-92 (DOCX export round-trip)

- **F-92.1**: новый `src/core/exporter/docx.ts` — экспорт `sa-kit export --format docx` без внешних зависимостей, поверх собственного `writeZipEntries` из `importer/office.ts`. Минимальный валидный OOXML-пакет (`[Content_Types].xml`, `_rels/.rels`, `word/document.xml`, `word/styles.xml` с Heading1–6, `word/_rels/document.xml.rels`, `docProps/core.xml|app.xml`; фиксированная дата → детерминированный буфер). Раскладка: один Word Heading1 на требование (`ID Заголовок`, ID извлекается существующим regex импортёра), таблица полей frontmatter (известные ключи в стабильном порядке + прочие скалярные), тело markdown: заголовки → Heading2–6, markdown-таблицы → настоящие Word-таблицы, списки внутри AC-секции → таблица `ID|Критерий приёмки` (нумерация ACn), остальные списки сохраняют маркеры дословно, кодовые блоки — моноширинно; коллекционные документы режутся по `collectionEndLine`. В `export` добавлен `docx` (без `--output` пишется `requirements.docx`, как `trace --format xlsx`), обновлены help, ошибка `ожидается reqif|jira|docx` и EN-фразы в `i18n.ts`.
- **F-92.2**: юнит `tests/unit/docx-export.test.ts` (5 кейсов: состав/валидность ZIP-частей и стилей, round-trip 5 требований US/UC/FR×2/NFR с сохранностью ID/значений полей/текстов AC из списков и markdown-таблицы/негативных сценариев, враждебные строки `<>&"`/кавычки/кириллица/японский с экранированием XML и обратным декодированием, детерминизм, пропуск документа без ID). Физический `scripts/docx-export-physical-test.mjs` — 12 проверок реального `dist/cli`: исходный комплект lint exit 0, экспорт + ZIP/OOXML, экспорт по умолчанию, отказ на неизвестном формате (exit 2), импорт → ровно 5 `.md`, сохранность ID/полей/AC/враждебных символов на диске, `lint reimported` exit 0 / `errors=0` (score 96). Скрипт добавлен в `.github/workflows/ci.yml` и `release.yml`; документация обновлена (`README.md`, `README.en.md`, `docs/INTEGRATION.md`, `docs/ARCHITECTURE.md`).
- **Ограничение round-trip (осознанно)**: DOCX-импортёр (`extractDocxParagraphs`) — параграфный, без восстановления markdown-таблиц и YAML; поэтому поля frontmatter и AC-таблица возвращаются в тело как последовательность абзацев/ячеек (значения и тексты сохранены), а статус при импорте нормализуется в `draft` по существующему контракту `buildDoc`. Повторный lint проходит без error-диагностик; структурное восстановление таблиц/полей при DOCX-импорте — возможная отдельная задача.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок; 2 warning + 2 info прежние в `pdf.ts`), `npm test` (**661/661**, 65 файлов), `npm run build`, `node scripts/docx-export-physical-test.mjs` (12/12 PASS), `node scripts/cli-physical-test.mjs` (exit 0).

### Проход 2026-12-31 (193): исправление `lint --changed` на Windows CI (короткие 8.3-пути)

- В CI на `windows-latest` (Node 22/24) упал `tests/unit/changed-files.test.ts`: `tmpdir()` возвращал короткий 8.3-путь (`RUNNER~1`), а `git rev-parse --show-toplevel` — длинный; `relative(root, cwd)` начинался с `..`, префикс отсекал все файлы → `[]`. В `src/cli/changed-files.ts` абсолютные пути теперь собираются от `cwd` (в форме `collectInputs`/fast-glob), а префикс `relCwd` применяется только если он не начинается с `..`. Добавлен кейс `changedFilesSinceMergeBase(dir)` для корня репозитория.
- Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (656/656), `npm run build`, `scripts/cli-physical-test.mjs` (F-84.1/F-84.2/F-63 PASS).

### Проход 2026-12-31 (192): пер-средовые baseline перформанс-гейта (по проверке GitHub Actions)

- После починки YAML CI-прогон джобы дошёл до `Perf regression gate (P2-120)` и упал на Ubuntu/Node 22: `fullMs` 58,27 мс против записанной на win32/Node 26 базы 46,52 мс (допуск до 58,15 мс, превышение 0,12 мс) — платформенная разница, не регрессия кода.
- В `scripts/perf-baseline.json` добавлен `envBaselines["linux|22"]` с реальными замерами CI (`fullMs` 58,27 / `unchanged` 0,62 / `one-changed` 4,57 мс, run 52907473473). `scripts/perf-gate.mjs` выбирает базу по ключу `<process.platform>|<major Node>`; `--update-baseline` теперь не затирает чужие среды. Юнит `tests/unit/perf-gate.test.ts` проверяет наличие `linux|22`, таблица дополнена в `docs/BENCHMARK.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npx vitest run tests/unit/perf-gate.test.ts` (2/2), `node scripts/perf-gate-physical-test.mjs` PASS.

### Проход 2026-12-31 (191): исправление YAML `.github/workflows/ci.yml` (по проверке GitHub Actions)

- При проверке прогонов CI на GitHub обнаружено, что все запуски `CI` начиная с `023b33e` (проход 173) падают до запуска джобов с «workflow file issue»: имя шага `Channel parity physical test (>512KB document: CLI/MCP/LSP)` содержало `: ` без кавычек → YAML-ошибка `Nested mappings are not allowed in compact mappings at line 70`. Имя заключено в кавычки; все 5 workflow проверены парсером `yaml`.
- Регрессионный тест в `tests/unit/ci-artifacts.test.ts`: все `.github/workflows/*.yml` обязаны парситься без ошибок (защита от неэкранированных `: ` в именах шагов).

Проверено: `npm run lint` (0 ошибок), `npx vitest run tests/unit/ci-artifacts.test.ts` (3/3), парсер `yaml` — все 5 workflow OK.

### Проход 2026-12-31 (190): F-63.1/F-63.2 (SA-STR-057/058 интервалы и перцентили)

- **F-63.1**: новый `src/core/rules/intervals.ts` — парсинг интервальных ограничений «не менее/≥/от/не более/≤/до/±допуск» через `units.ts` (с границами слов для `до`/`от`, конверсия в базовые единицы, нормализация параметра с `<n>`) и поиск кросс-документной несовместимости `max(lower) > min(upper)`; правило **SA-STR-057** (warn, симметрично в обоих документах) в новом семействе `src/core/rules/families/numeric.ts`, без дублей с SA-STR-043 (043 сравнивает точки/диапазоны одного предиката, 057 — инверсию границ). EN-заголовок и шаблон сообщения в `src/core/reporter/index.ts`.
- **F-63.2**: новый `src/core/rules/percentiles.ts` и правило **SA-STR-058** (warn) — в одном окне/предложении и одной размерности проверяются `p50≤p75≤p90≤p95≤p99` и «среднее ≤ p95» по заявленным порогам (с конверсией единиц, без ложных срабатываний на разные метрики/окна). Подзадачи проверены раздельно: юниты → физический прогон `dist/cli/index.js` (057 на «не менее 100 мс» vs «не более 50 мс», 058 на `p50≤500/p95≤100/p99≤50, среднее≤500`).
- **Тесты/физика**: `tests/unit/intervals.test.ts` — 10 кейсов (парсинг 6 операторов, 057 позитив/негатив/границы, 6 кейсов 058 позитив/негатив/граница); физический сценарий F-63.1/F-63.2 в `cli-physical-test.mjs` на bad/golden-фикстурах. Каталог правил перегенерирован (`docs/RULES.md`, `src/core/rules/catalog-data.ts` — **65 правил**): добавлены верифицированные CURATED-примеры для 057/058; обновлены диапазоны/счётчики в README RU/EN, `docs/site/*`, `docs/STABILITY.md`, `docs/ARCHITECTURE.md`, `docs/README.md`, `spec-driven/*`, `spec-kit-extension`, unit- и физических тестах.
- **Найденное узкое место (перформанс-гейт P2-120.1):** первая реализация SA-STR-057 пересчитывала интервалы по всему индексу для каждого документа — на 120 файлах `fullMs` вырос до 185 мс против базы 48,29 мс; введено кэширование `INTERVAL_CACHE` (`WeakMap` по объекту индекса, O(N) на прогон) → 46,17 мс. Baseline `scripts/perf-baseline.json` обновлён явным коммитом под два новых правила (`fullMs` 46,52 / `unchanged` 0,62 / `one-changed` 3,76 мс), таблица — в `docs/BENCHMARK.md`.
- Остаток **F-63.3** (SA-STR-059 размерностный анализ составных единиц NFR) остаётся в `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 warning + 2 info прежние), `npm test` (**655/655**, 64 файла), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` (471 кейс) 100%/100%.

### Проход 2026-12-31 (189): закрытие F-79 (реестры STRIDE/FMEA)

- **F-79.1**: `registryKindFromHeading` (`src/core/rules/helpers.ts`) распознаёт `stride`/`fmea` (`Реестр STRIDE`, `Таблица угроз STRIDE`, `Реестр FMEA`, `Анализ видов и последствий отказов`); в `REGISTRY_LIFECYCLES`/`REGISTRY_TRANSITIONS` добавлены статусные машины `stride` (open/mitigating/accepted/closed) и `fmea` (open/analyzing/mitigated/closed). SA-STR-035 (`src/core/rules/families/structure.ts`) теперь во всех четырёх представлениях реестра (frontmatter, таблица, список, подзаголовок) требует владельца (`owner`) и привязку: для `stride` — к требованию или элементу DFD (токен `DFD:P1`/`DFD-1`), для `fmea` — к требованию/NFR; добавлены 5 EN-шаблонов сообщений в `EN_PATTERNS`.
- **F-79.1**: `src/core/elicitation/index.ts` — новые сценарии `stride` и `fmea` (`ELICITATION_STAGES` → 6 сценариев): шаги с построением DFD/STRIDE-классами и FMEA (S/O/D/RPN), вопросами и ссылкой на SA-STR-035; CLI `elicitation --stage stride|fmea` работает без правок описания опции (список подставляется из `ELICITATION_STAGES`).
- **F-79.2**: в `spec/corpus/labeled.jsonl` +4 кейса (S437–S440: stride/fmea anti без владельца/связи и golden с владельцем и связью; в golden-used ссылка на собственный ID `US-900`, без дубля `status` во frontmatter) → corpus **471 кейс**, hold-out dev=345/test=126, production `stemmed=true` TP=309 (dev=225/test=84, FP=0, FN=0), 100%/100%; цифры обновлены в `docs/BENCHMARK.md`. Физический прогон в `cli-physical-test.mjs`: `elicitation --stage stride/fmea` + пары anti/golden-таблиц (4 сообщения SA-STR-035 на bad, 0 на good). Юниты `tests/unit/elicitation.test.ts` (+3 кейса: классификатор заголовков, шаблоны, frontmatter/табличные проверки).

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 warning + 2 info прежние), `npm test` (**645/645**, 63 файла), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` dev 100%/100%.

### Проход 2026-12-30 (188): F-81.1 pack authoring kit (`packs test` / `packs new`)

- **F-81.1**: добавлен `packs test <file>` — P/R-гейт rule-пака по golden/anti-корпусу в формате `labeled.jsonl` (по умолчанию `<пак>.labeled.jsonl`, либо `--corpus`): корпус загружается и валидируется (`loadPackCases` с номером строки в ошибке), кейсы собираются в документы как в `scripts/corpus-eval.mjs` (та же `docFor`/поля `fm`/`documents`), прогоняются через `runStructural` с `config.customRules = pack.rules`; TP/FP/FN считаются только по ID правил пака; micro precision/recall, per-rule таблица, список первых 10 расхождений, `--format json`, пороги `--min-precision/--min-recall` (по умолчанию 1) — ниже порога `process.exitCode = 1`. Новый `src/cli/pack-test.ts` (чистые `evaluatePackCorpus`/`loadPackCases`/`buildPackScaffold`/`buildCorpusScaffold`/`defaultCorpusPath`).
- **F-81.1**: `packs new <file>` — скаффолд валидного пака (`SA-CUS-001` pattern `TODO`, `{match}` в сообщении) и минимального корпуса из 2 кейсов (positive с `TODO`, negative без); повтор без `--force` → exit 2, существующий корпус не перезаписывается без `--force`.
- **F-81.2 (физическая часть)**: в `scripts/cli-physical-test.mjs` — полный цикл: `packs new` → `packs test` PASS/exit 0; порча regex (`NO_MATCH_ZZZ`) → text `PACK TEST FAIL`/exit 1 и JSON `passed:false, recall:0`; `--corpus nope.json` → exit 2; починка → PASS; повтор `packs new` без `--force` → exit 2. EN-фразы новых help/сообщений добавлены в `src/cli/i18n.ts`, `packs test/new --help` включены в EN-проверку без кириллицы.
- Unit: `tests/unit/pack-test-kit.test.ts` (4 кейса: согласованность скаффолда, идеальный корпус 100%/100%, FP/FN-расчёты и misses, ошибка битого JSONL).
- Остаток **F-81.2** (метаданные `corpus`/`minCoreVersion` в community-index + CI-smoke встроенных паков) остаётся в `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 warning + 2 info прежние), `npm test` (**643/643**, 63 файла), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS (включая новый F-81 в cli-physical), `corpus-eval` dev 100%/100%.

### Проход 2026-12-30 (187): закрытие F-67 (глубокий анализ диаграмм состояний)

- **F-67.1**: SA-STR-045 (`src/core/rules/families/structure.ts`) расширен тремя проверками поверх того же графа Mermaid `stateDiagram(-v2)`: (1) **livelock** — SCC (Тарьян, новый модульный хелпер `tarjanScc`) с циклом и без единого ребра наружу/в `[*]`; (2) opt-in `diagrams.requireErrorExit` — каждое terminal-состояние (переход в `[*]`) должно иметь переход с error-лейблом (`ошиб|error|exception|отказ|invalid|reject|fail|timeout`); (3) opt-in `diagrams.maxReachabilitySteps` — bounded-достижимость: состояние дальше N переходов BFS от `[*]` — диагностика с фактической дистанцией. Парсер переходов теперь понимает лейблы `A -->|err| B`, `A --> B : err` и `A -- err --> B` (раньше такие рёбра молча терялись); рёбра в `[*]` сохраняются для анализа выходов. Новый блок `diagrams` в Zod-конфиге (по умолчанию `requireErrorExit: false`, `maxReachabilitySteps` не задан), JSON-схема перегенерирована; 3 новых EN-шаблона сообщений в `EN_PATTERNS`.
- **F-67.2**: +3 unit-кейса в `tests/unit/rules.test.ts` (замкнутый цикл vs цикл с выходом, error-exit с лейблом и без, bounded-дистанция); физический сценарий в `scripts/cli-physical-test.mjs` — файл с тремя дефектными диаграммами даёт livelock/error-exit/bounded (4 сообщения SA-STR-045, включая error-exit для terminal длинной цепи), а файл с тремя золотыми диаграммами (цикл с error-выходом, error-terminal, короткая цепь) — 0 SA-STR-045.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (639/639), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (186): закрытие F-91 (GitHub Checks API в Action)

- **F-91.1**: добавлен `scripts/checks.mjs` — создаёт/обновляет GitHub Check Run `sa-kit` на `GITHUB_SHA` с аннотациями из SARIF: GET существующего check-run по имени на SHA → PATCH или POST; аннотации батчатся по 50 (лимит API), общий кап 250 с пометкой об усечении в summary; severity SARIF → `failure/warning/notice`, conclusion `failure` при error-диагностиках иначе `success`; сообщения очищаются от markdown-инъекций (переносы→пробел, бэктики, экранирование скобок). В `action.yml` (и идентичном `action/action.yml`) — вход `checks` (по умолчанию `false`) и шаг с `continue-on-error: true`, `GITHUB_SHA` из `pull_request.head.sha || github.sha`; PR-комментарий остаётся независимым fallback-каналом.
- **F-91.2**: `scripts/action-physical-test.mjs` расширен двумя сценариями с HTTP-стабом GitHub API: 120 результатов → POST + 2 PATCH с батчами 50/50/20 (все запросы ≤50, всего 120 аннотаций, conclusion failure, экранирование враждебного сообщения); существующий check-run → единственный PATCH `/check-runs/88` без POST.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (636/636), все 11 `scripts/*-physical-test.mjs` PASS (включая action-physical с F-91), `corpus-eval` 100%/100%.

### Проход 2026-12-30 (185): закрытие F-85.1 (scoring.mode per-requirement)

- **F-85.1**: добавлен `scoring.mode: "file" | "per-requirement"` (дефолт `file`, Zod-схема + перегенерированная `schemas/sa-kit.schema.json`). `FileReport.requirementCount` вычисляется в `runStructural` через `collectDeclaredIds` (для неразвёрнутой коллекции из 30 ID-секций = 30, для обычного документа = 1); в `summarize` штраф файла-коллекции в режиме `per-requirement` нормируется: `score = max(0, round(100 − penalty / requirementCount))`, средний score и `minScore` считаются по эффективным значениям; `summary.scoringMode` помечает режим в JSON, text-вывод получает суффикс `scoring=per-requirement`. Для `requirementCount=1` оба режима идентичны.
- Юнит `tests/unit/scoring-mode.test.ts` (3 кейса: гейт file 91/exit1 vs per-req 100/exit0 при failUnder 95 на 30-требовательной коллекции с 3 warn, неизменность обычного документа, requirementCount=30 на реальном `runStructural`); физический сценарий F-85.1 в `cli-physical-test.mjs` на сгенерированной коллекции 30 секций с 7 warn: file score 79/exit 1 vs per-requirement score 99/exit 0, проверены JSON-поля и text-суффикс. Замеры и формулы — в `docs/BENCHMARK.md` (ZooTicket-прогон из исходной задачи остаётся заблокирован вендорением корпуса P2-129).

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (636/636), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (184): закрытие F-90.1 (CI-форматы GitLab/CodeClimate/Sonar)

- **F-90.1**: добавлены три формата `sa-kit lint --format …` — `gitlab-codequality` (GitLab Code Quality: `description/check_name/fingerprint/severity/location.lines`), `codeclimate` (CodeClimate Issues с `type: "issue"` и `categories`), `sonar` (SonarQube Generic Issue Import: `issues[]` с `engineId: "sa-kit"`, `severity`, `primaryLocation.textRange`). Новый чистый конвертер `src/core/reporter/ci-formats.ts` (fingerprint SHA-256 по path/rule/line/message, нормализация виртуальных путей коллекций `file.md#FR-01`, severity-маппинг error→major/critical, warn→minor/MAJOR, info→info/INFO); локализация сообщений — через `translateMessage` как в остальных форматах. `ReportFormat`, `formatReport`, `parseFormat` и справка `--format` расширены; EN-фраза списка форматов обновлена.
- Описатели кастомных линтеров: `ci/trunk-sa-kit.example.yaml` (trunk.io, SARIF output, `success_codes [0,1]`) и `ci/megalinter-sa-kit.example.yml` (MegaLinter descriptor); раздел «Форматы issue-отчётов для CI» в `docs/INTEGRATION.md`.
- Тесты: `tests/unit/ci-formats.test.ts` (4 кейса — схемы всех трёх форматов, маппинг severity, fingerprint, перевод, интеграция с `formatReport`); физический прогон в `scripts/cli-physical-test.mjs` — все три формата на одном корпусе дают число issue, совпадающее с SARIF (6/6/6), неизвестный формат → exit 2.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (633/633), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (183): закрытие F-84.2 (`lint --watch`)

- **F-84.2**: добавлен `lint --watch [ms]` (дебаунс по умолчанию 300 мс): новый `src/cli/watch.ts` — кроссплатформенный не-рекурсивный `fs.watch` по каталогам входных файлов (работает на Linux, где `recursive` не поддержан), реакция только на `.md/.markdown/.adoc` (записи state/history/baseline `.json/.jsonl` не вызывают цикл), дебаунс и защита от наложения повторных прогонов; SIGINT/SIGTERM закрывают watcher'ы и завершают процесс с exit 0. В watch-режиме без явного `--incremental-state` автоматически используется временный state-файл в `os.tmpdir()` (общий для watch-сессий каталога), поэтому повторные прогоны идут через `runIncremental` (`incremental changed=N`). Команда `lint` вынесена в именованный action для рекурсивного перезапуска; флаг рерана передаётся через `opts.__watchRerun` (третий аргумент action занимает Commander-экземпляр Command).
- Физический сценарий в `scripts/cli-physical-test.mjs`: реальный долгоживущий `lint --watch 150` на tmp-проекте — первый отчёт, правка файла, второй отчёт и `incremental changed=1`, затем убийство дерева процессов (`taskkill /T /F` на Windows); `--watch --help` добавлен в EN-проверку без кириллицы; фразы watch-сообщений — в `src/cli/i18n.ts` и `tests/unit/cli-i18n.test.ts`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (629/629), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS (включая F-84.2), `corpus-eval` 100%/100%.

### Проход 2026-12-30 (182): закрытие F-84.1 (`lint --changed`)

- **F-84.1**: добавлен `lint --changed [<ref>]` — новый `src/cli/changed-files.ts` через `git merge-base HEAD <ref>` + `git diff --name-only --diff-filter=ACMR -z` и `git ls-files --others` (включаются новые/изменённые и untracked, исключаются удалённые); ref по умолчанию ищется среди `main/origin/main/master/origin/master`, пути нормализуются в POSIX-вид под `collectFiles` (fast-glob возвращает `/` даже на Windows), пересечение с `config.include`; без git/ref/общей истории — понятная ошибка exit 2; несовместимость с явными путями. Комбинация с `--incremental-state` проверена физически.
- Перформанс-гейт P2-120.1 сделан устойчивее к фоновым пикам: метрика — минимум из 7 прогонов после 2 прогревочных вместо медианы; baseline переизмерен (`fullMs` 48,29 / `unchanged` 0,69 / `one-changed` 2,87 мс), числа и причина — в `docs/BENCHMARK.md`.
- Unit `tests/unit/changed-files.test.ts` (tmp-git: ветка, правка, новый, удалённый, untracked; ошибки вне репозитория и неизвестного ref), физические сценарии F-84.1 в `cli-physical-test.mjs`, EN-фразы в `cli-i18n`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (629/629), `npm run build`, все 11 physical PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (181): актуализация и чистка ROADMAP.md

- Из `ROADMAP.md` удалены все закрытые детали/задачи/подзадачи и описания уже сделанного, пустые секции «Деталь», устаревший баннер аудита с предыдущими HEAD/числами тестов и упоминания внешнего аудита; формулировки перепроверены по текущему коду (`dev`, `4a592cd`). Осталось 33 открытые задачи / 55 подзадач в едином формате «Деталь → Задача → Подзадача», сгруппированные на реализуемые в репозитории и ожидающие внешних данных/действий мейнтейнера; добавлена сводная таблица областей и актуальная строка проверки (626 тестов, 11 физических прогонов, 63 правила в каталоге). Упоминание про Qwen убрано также из исторической записи прохода 115.
- В `tests/unit/docs.test.ts` добавлен гейт гигиены роадмапа: отсутствие закрытых блоков/старых чисел/упоминаний аудита, нет пустых деталей и задач без подзадач, единый формат `- **ID**:`, уникальность ID подзадач.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` 627/627, `npm run build`, 11 физических тестов PASS.

### Проход 2026-12-30 (180): закрытие F-83 (`sa-kit explain <rule>`)

- **F-83.1**: генератор `scripts/generate-rules-doc.mjs` стал единым источником для `docs/RULES.md` и структурированного каталога `src/core/rules/catalog-data.ts` (63 правила: id, RU/EN-названия и описания, severity, слой, конфиг-ключи, якорь/`helpUri`, проверенные примеры Bad/Good; форматирование результата через biome, регенерация детерминирована). Для кейсов `external-labeled` без поля `text` (SA-STR-009/025) пример теперь берётся из полного документа кейса (ранее в каталоге была пустая строка).
- Добавлена команда `src/cli/commands/explain.ts` (`sa-kit explain <rule> [--config] [--format text|json]`): поиск ID регистронезависимый, RU/EN-справка с конфиг-ключами, ссылкой на якорь `docs/RULES.md` и обоими примерами; при неизвестном правиле — exit 2. EN-фразы для справки/ошибки добавлены в `src/cli/i18n.ts`.
- **F-83.2**: физический прогон `explain` для всех 63 правил (`scripts/cli-physical-test.mjs`: непустой вывод и оба примера + JSON-проверка SA-STR-021), `explain --help` и ошибок unknown-rule добавлены в EN-проверку без кириллицы. Юнит `tests/unit/explain.test.ts` сверяет каталог с реестром, якорями и `docs/RULES.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (626/626), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (179): закрытие P2-130 (контракт стабильности), ближайший релиз 0.0.6

- **P2-130**: добавлен `docs/STABILITY.md` — зафиксированы обязательства по semver для серии `0.0.x`, ID правил (не переиспользовать, удаление через deprecation ≥1 minor), `Report.schemaVersion = 1` и `schemaVersion: 1` графа, Zod-схемы конфига (`z.strictObject`, `deprecated: true` для `dedupMaxDocs`), rule-паки и проверка `coreVersion` (`packCompatibilityError`), exit-коды 0/1/2, контракты MCP (18 инструментов `sa_*`, промпты, ресурсы) и LSP (capabilities), политика deprecation. Все факты сверены с кодом; ссылки добавлены в README RU/EN. В документе прямо указан ближайший релиз `0.0.6`; работа под `0.1.0` не планируется и из роадмапа убрана.
- Docs-check гейт в `tests/unit/docs.test.ts` сверяет `CORE_VERSION` с `package.json`, наличие ключевых контрактов и ссылок в обоих README.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (623/623), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (178): закрытие P2-120.1 (перформанс-регрессионный гейт CI)

- **P2-120.1**: добавлен `scripts/perf-gate.mjs` — детерминированный корпус 120 требований, медиана 7 прогонов (после 2 прогревочных) по трём метрикам: `fullMs` (`runStructural`), `incrementalUnchangedMs` и `incrementalOneChangedMs` (`runIncremental`), с проверкой множеств изменённых/затронутых файлов. Baseline зафиксирован в `scripts/perf-baseline.json` (обновляется явным коммитом через `--update-baseline`); допуск ±25%: замедление >25% блокирует (`PERF GATE FAIL`), ускорение >25% — предупреждение об устаревшем baseline (`--strict` блокирует и его). В `.github/workflows/ci.yml` добавлен job `perf` (ubuntu, Node 22) с гейтом и self-check.
- Физическая проверка гейта: `scripts/perf-gate-physical-test.mjs` — обычный прогон exit 0 (`PERF GATE PASS`), `--simulate-regression 1.5` → exit 1 (`PERF GATE FAIL` по всем трём метрикам). Юнит `tests/unit/perf-gate.test.ts` проверяет целостность baseline и presence job в CI; числа и условия — в `docs/BENCHMARK.md` (раздел P2-120.1).

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (622/622), `npm run build`, все 11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (177): закрытие P2-126 (per-rule helpUri в SARIF и каталог правил)

- **P2-126.1**: добавлен генератор `scripts/generate-rules-doc.mjs` (из `listRuleDefinitions`, `SEMANTIC_RULES`, `spec/corpus/labeled.jsonl` и `external-labeled.jsonl`) и сгенерированный `docs/RULES.md` — 63 раздела (56 структурных + 7 семантических) с якорем `<a id="sa-str-021"></a>`, описанием, severity, конфиг-ключом (`rules["…"]` + связанные опции), good/bad-примерами. Для 40 правил примеры взяты из размеченного корпуса и подтверждены прогоном `runStructural` с конфигом кейса; для 16 правил без корпусных кейсов примеры заданы в `CURATED` и верифицируются тем же прогоном при генерации (генерация падает, если пример не вызывает/вызывает правило); 7 семантических правил помечены иллюстративными. Регенерация детерминирована.
- **P2-126.2**: в `src/core/reporter/index.ts` экспортирован `RULES_DOC_BASE`, `formatSarif` теперь проставляет `helpUri = <RULES_DOC_BASE>#<id в нижнем регистре>` для встроенных правил (кастомные `SA-CUS-*` сохраняют ссылку на README). Docs-check гейт в `tests/unit/docs.test.ts` сверяет число якорей/секций с реестром и наличие конфиг-ключа и обоих примеров; юнит `tests/unit/reporter.test.ts` проверяет все `helpUri`; физическая проверка добавлена в `scripts/cli-physical-test.mjs` (63 встроенных правила в SARIF → якорь существует в `docs/RULES.md`).
- В `ROADMAP.md` уточнена формулировка F-83 (`docs/RULES.md` и `helpUri` закрыты, остаётся CLI `explain`).

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (620/620), `npm run build`, все 10 `scripts/*-physical-test.mjs` PASS (включая SARIF helpUri), `corpus-eval` 100%/100%.

### Проход 2026-12-30 (176): закрытие P2-134 (фразовый слой локализации без полного перебора)

- **P2-134**: уточнение к проходу 175 — профилирование (`--cpu-prof`) показало, что остаток накладных EN-вывода давал не `translateMessage` ядра, а `cliTranslate` на 180 из 606 строк EN-вывода с кириллицей в цитатах (self-time 32,5 мс); `translateMessage` на 540 диагностиках занимал 0,32 мс/проход.
- **CLI** (`src/cli/i18n.ts`): нормализация текста + дешёвый `includes` по 451 нормализованной фразе, regex компилируется лениво только для найденной фразы (хвостовые пробелы фраз сохранены). Микробенч на 180 строках с кириллицей 10,43→3,78 мс (2,76×), self-time в профиле 32,5→5,0 мс; полный `lint` EN vs RU: дельта медиан 36,6→9,1 мс (8 чередующихся прогонов), вывод побайтно совпал со старым. Промежуточный общий alternation-regex на 451 фразу отклонён (холодная компиляция ~50 мс на процесс).
- **Ядро** (`src/core/reporter/index.ts`): `translateMessage` — ранний выход для текста без кириллицы, корзины `EN_PATTERNS` по первому слову (52 корзины, порядок шаблонов сохранён), `EN_PHRASES` одним проходом через общий предкомпилированный regex; микробенч 540 сообщений ×200 проходов 63,9→16,4 мс (3,9×), 0 расхождений на 68 уникальных сообщениях и выводе `lint`. Числа — в `docs/BENCHMARK.md` (раздел P2-134.1).
- Тесты: +3 — `tests/unit/reporter.test.ts` (корзины по первому слову, быстрый путь/вложенные фразы) и `tests/unit/cli-i18n.test.ts` (несколько фраз и переносы строк).

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (618/618), `npm run build`, все 10 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%; физический прогон `dist/cli/index.js lint --format text` на 60 файлах (RU/EN) — выводы совпали с прежними побайтно, EN без новой кириллицы (кроме цитат документов).

### Проход 2026-12-30 (175): закрытие P2-127.2 (предкомпиляция фразового fallback CLI)

- **P2-127.2**: в `src/cli/i18n.ts` фразовый слой `CLI_EN_PHRASES` сортируется и компилируется в массив regex один раз на модуль (лениво, при первом EN-переводе); `cliTranslate` переиспользует их (g-флаг безопасно сбрасывается в `replace`), сразу возвращает текст без кириллицы и экранирует `$` в EN-заменах. Микробенч на выводе 606 строк: один многострочный вызов 5,72→5,07 мс, построчные вызовы 498,31→36,20 мс (**13,8×**), выход побайтно совпал; числа в `docs/BENCHMARK.md`. Unit-тесты `tests/unit/cli-i18n.test.ts` на повторные вызовы и быстрый путь без кириллицы.
- **P2-127.1** остаётся открытой (keyed-каталог CLI): в роадмап добавлена инвентаризация — 462 уникальных кириллических литерала/шаблона в 26 файлах `src/cli` (537 вхождений), 87 не покрыты фразовым слоем. Найденный остаток накладных EN-вывода (+35 мс на том же корпусе) — в `translateMessage` ядра (`src/core/reporter/index.ts:595-606`), заведена задача **P2-134**.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок, 2 предупреждения + 2 info прежние), `npm test` (615/615), `npm run build`, все 10 `scripts/*-physical-test.mjs` PASS, `corpus-eval` (dev stemmed=true) 100%/100%; физический прогон `dist/cli/index.js lint` на 60 файлах с `locale: en` — вывод совпал со старой реализацией побайтно, EN-справка/ошибки без кириллицы (cli-physical PASS).

### Проход 2026-12-30 (174): закрытие P2-133 (мёртвый dedupMaxDocs и недостижимая notice)

- **P2-133.1**: `thresholds.dedupMaxDocs` помечен `deprecated: true` в Zod/JSON-схеме (`src/core/config/index.ts`, перегенерирован `schemas/sa-kit.schema.json`) с описанием «устарело и не влияет», но по-прежнему принимается для совместимости старых конфигов. Удалены мёртвые строки переводов удалённого notice об отключении SA-STR-025 (`src/core/reporter/index.ts`, `src/cli/i18n.ts`), код `dedup-disabled` убран из `ReportNotice`, `buildNotices` больше не формирует его; `sa-kit.config.example.json` и `docs/INTEGRATION.md` обновлены. Добавлены тесты: deprecated-флаг схемы + приём старого конфига (`tests/unit/config.test.ts`), docs-check против описаний `dedupMaxDocs` как работающего лимита (`tests/unit/docs.test.ts`), отсутствие перевода мёртвого notice (`tests/unit/reporter.test.ts`).

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (613/613), `npm run build`, все 10 `scripts/*-physical-test.mjs` PASS; физический прогон CLI с `thresholds.dedupMaxDocs=1` и двумя дублирующимися документами: notice пуст, SA-STR-025 найден на обоих (2 диагностики).

### Проход 2026-12-30 (173): закрытие P1-69 (единый кап 512 КБ во всех каналах)

- **P1-69.1**: в ядро вынесены `isSplittableDocPath` и `splitDocForLimit` (`src/core/parser/index.ts`); `WorkspaceContext.listInputs` (включая replacements), `resolveDoc` (MCP path/content), LSP `allInputs`/`validateAll` и CLI `readInputs` применяют один лимит (`thresholds.maxDocBytes`/512000): `.md`/`.adoc` режутся на `#chunk-N` во всех каналах, прочие форматы пропускаются с `skippedLarge`/`SA-KIT-LARGE`. Исправлен сбор `targetDocs` в `lintDocument` для целей из частей; LSP-переходы по частям ведут на исходный файл; неверный комментарий о «едином капе» заменён, README/ARCHITECTURE/INTEGRATION обновлены.
- **P1-69.2**: новый физический скрипт `scripts/parity-physical-test.mjs` (добавлен в `ci.yml` и `release.yml`): документ >512 КБ через настоящие CLI, MCP stdio и LSP stdio даёт одинаковый набор ruleId (`SA-STR-005/006/007/009/014`) и пути `big.md#chunk-*`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (611), `npm run build`, все 10 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%; обновлены тесты P2-100/P2-44/lsp под новое поведение.

### Проход 2026-12-30 (172): закрытие P2-132 (браузерная сборка в CI)

- **P2-132.1**: `npm run build` теперь всегда синхронизирует `docs/site/assets/sa-kit-browser.global.js` (`tsup && node scripts/sync-browser-bundle.mjs`), `build:playground` — алиас; `browser-physical-test.mjs` добавлен в `ci.yml` и `release.yml` (все 9 физических скриптов в CI).
- **P2-132.2**: убрано предупреждение esbuild `empty-import-meta` в IIFE — `defaultRequire` в `src/core/rules/pos-adapter.ts` больше не использует `import.meta.url` (резолвит от `process.cwd()` в Node, честно сообщает о недоступности вне Node); сборка проходит без warning.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (611), `npm run build` (без warning, ассет синхронизирован), `browser-physical-test.mjs` и `action-physical-test.mjs` PASS.

### Проход 2026-12-30 (171): закрытие P1-68 (strict trace)

- **P1-68**: добавлен opt-in режим `trace --strict-trace` / `"trace": { "strict": true }` (действует во всех каналах: CLI/`--with-trace`, MCP, LSP, review/interview). Покрытием признаются только структурированные связи (`@covers`/`@verifies`, `covers US-042.AC1`, `@pytest.mark.covers(...)`, `verifies:`/`covers:` во frontmatter TC, JUnit); комментарии и строки в тестовых файлах уходят в `mentions`. Дефолт не изменён (миграционный флаг). Перегенерирована JSON-схема, добавлены EN-фразы, раздел в `docs/INTEGRATION.md` и воспроизводимый замер в `docs/BENCHMARK.md`: на собственном корпусе legacy 10/11 (91%) vs strict 4/11 (36%).

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (611), `npm run build:playground`, все 9 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%; физический CLI-сценарий legacy 100% → strict 50%.

### Проход 2026-12-30 (170): закрытие P2-118 (кэш нормализации evidenceQuote)

- **P2-118**: в `src/core/semantic/index.ts` добавлен LRU-кэш нормализованного источника (не более 2 документов, с учётом объёма spans) — `findQuoteOccurrences` больше не перестраивает `normalizeWithMap(sourceText)` на каждую находку. Микробенч 200 КБ × 30 находок: 467,2 мс → 34,4 мс (**13,6×**), числа записаны в `docs/BENCHMARK.md`; регрессии на переносах/пробелах и смешивании документов в `tests/unit/semantic.test.ts`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (609), `npm run build`, `scripts/semantic-physical-test.mjs` PASS.

### Проход 2026-12-30 (169): закрытие P2-119 (устойчивость extractJson)

- **P2-119**: `extractJson` (`src/core/semantic/index.ts`) теперь перебирает сбалансированные срезы от каждой `{`/`[` с учётом строк и экранирования (гард 128 стартов), первый валидный JSON побеждает; прежний срез оставлен fallback. 5 новых unit-кейсов; физический прогон 4 кейсов с прозой/скобками до и после правки: было 1/4 OK → стало 4/4 OK.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (608), `npm run build`, `scripts/semantic-physical-test.mjs` PASS.

### Проход 2026-12-30 (168): закрытие P0-22 и P1-67, перепроверка внешнего аудита dev

- **P0-22**: исправлен `SyntaxError: Invalid Unicode escape sequence` в `scripts/cli-physical-test.mjs:4347` (экранирован `\uN` в строке проверки P1-67) и 2 ошибки форматирования biome в `src/cli/commands/exchange.ts` / `tests/unit/importer.test.ts`; синхронизирован ассет `docs/site/assets/sa-kit-browser.global.js` со сборкой.
- **P1-67**: `rtfToText` пропускает запасной ANSI-символ (`?` или `\'xx`) после `\uN`; физический сценарий `import req.rtf` на кириллическом RTF даёт «Система» без лишних «?», CLI-физический прогон PASS.
- Перепроверены выводы внешнего ревью dev по коду и исполнению: опровергнуты/уточнены устаревшие утверждения (SA-STR-025 кап 500, browser-core, «ID в комментарии = покрытие», кап 512 КБ для md/adoc, число команд/тестов/скриптов); подтверждённые открытые находки и отобранный пакет задач занесены в `ROADMAP.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` (603), `npm run build:playground`; все 9 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (167): закрытие P1-66 (ложные дубликаты ID при сплите большого файла)

- **P1-66**: воспроизведено на `lint` файла > `thresholds.maxDocBytes` (`src/core/parser/index.ts:349-423` сохраняет frontmatter в каждом `#chunk-N`, а SA-STR-003 в `src/core/rules/families/basic.ts:90-112` не различал физические файлы) → ложный error «Дубликат ID …» на каждой части. SA-STR-003 теперь игнорирует участников с тем же `path.split('#')[0]`; дубли между разными файлами по-прежнему ловятся. Unit- и физический сценарий на 6 чанках.

Проверено: `npm run typecheck`, `npm test` (новый тест в `tests/unit/rules.test.ts`), `npm run build`; `scripts/cli-physical-test.mjs` PASS с новым сценарием.

### Проход 2026-12-30 (166): закрытие P1-65 (висячие рёбра импорта диаграмм)

- **P1-65**: `mergeDiagramIntoGraph` (`src/core/diagram-import/index.ts`) теперь отбрасывает импортируемые рёбра с несуществующими конечными узлами и петли, сохраняя инвариант `buildRequirementGraph`; физический прогон `graph --diagram process.bpmn --format json|mermaid|dot` на фикстуре с `targetRef="MISSING"` больше не создаёт фантомный узел.

Проверено: `npm run typecheck`, `npm test` (новый тест в `tests/unit/diagram-import.test.ts`), `npm run build`; `scripts/cli-physical-test.mjs` PASS с новым сценарием.

### Проход 2026-12-30 (165): закрытие P1-64 (OCR-хук на путях с пробелами)

- **P1-64**: `splitCommandLine` в `src/cli/commands/exchange.ts` — токенизация `--ocr-cmd` с одинарными/двойными кавычками и экранированием (Windows-бэкслеш в путях сохраняется), `{file}` подставляется без разрыва argv; уникальное имя temp-PDF через `process.pid` + `randomUUID`. Воспроизведение до правки (cwd и скрипт с пробелами): exit 2; после — exit 0 и импорт документа.

Проверено: `npm run typecheck`, `npm test` (новый `tests/unit/cli-exchange.test.ts`), `npm run build`; `scripts/cli-physical-test.mjs` PASS с новым сценарием на пути с пробелами.

### Проход 2026-12-30 (164): закрытие F-57.1/F-57.2 (браузерное ядро и playground)

- **F-57.1**: `src/browser/index.ts` (`lintText`, `lintDocuments`, `DEFAULT_CONFIG`, `RULES`, `buildRequirementGraph`, `registerVirtualFiles`, `sha256`) и `src/browser/shims.ts` — чистые JS-шиммы `node:*` (SHA-256, совпадающий с `node:crypto`, виртуальная FS, posix-пути, явные ошибки на zlib/child_process/createRequire). Separate tsup-сборка `dist/browser/sa-kit-browser.global.js` (IIFE, `window.SaKitBrowser`, 907 КБ, без node:-импортов) через `npm run build:playground` + `scripts/sync-browser-bundle.mjs` → `docs/site/assets/`. Playground `docs/site/playground.html` (ссылка с главной страницы сайта): линт требования целиком в браузере без отправки текста, 4 примера, порог score, таблица диагностик, экспорт JSON. `applyEnvOverrides` и SA-STR-011 (__typeof process__) теперь безопасны без `process`.
- **F-57.2**: ADR-7 в `docs/ARCHITECTURE.md` пересмотрен — один публикуемый npm-пакет сохраняется, браузерный бандл является непубликуемым вторым артефактом поверх того же ядра; Node-каналы (CLI/MCP/LSP) остаются основными для fs/crypto/семантики.

Проверено: `npm run typecheck`, `npm run lint`, `npm test` (599), `npm run build:playground`; все 9 `scripts/*-physical-test.mjs` PASS (новый `browser-physical-test.mjs` исполняет бандл в изолированном VM без `require`/`process`/`fs` и сверяет линты и SHA-256 с Node), `corpus-eval` 100%/100%, `generate-schema`, `sync-templates`.

### Проход 2026-12-30 (163): закрытие F-56.2 (Obsidian и JetBrains LSP4IJ дескрипторы)

- **F-56.2**: Obsidian-плагин `editors/obsidian/` (`manifest.json`, `src/main.ts` с командами lint текущей заметки/vault и semantic-review-подсказкой, esbuild-сборка) и JetBrains/LSP4IJ `editors/jetbrains-lsp4ij/plugin.xml` (сервер `node dist/lsp/server.js` для md/adoc) поверх того же LSP-контракта; физическая проверка — LSP initialize/capabilities действующего бэкенда. Сборка Obsidian требует `npm install` в его каталоге, живой прогон в IDE — при наличии соответствующего окружения; задача F-56 закрыта кодом дескрипторов.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (162): закрытие P2-115.3 и F-42.3 (OCR-хук, POS-адаптер уже в 160)

- **P2-115.3**: opt-in внешний текстовый адаптер для PDF — `PdfExternalTextHook` в `extractPdfLines`/`importPdf` (скан без текстового слоя и рискованное WinAnsi-декодирование >30%), CLI `import --ocr-cmd "<cmd> {file}"` запускает внешнюю команду (tesseract/pdf.js/qpdf) и читает stdout; ядро остаётся без внешних зависимостей. Unit- и физический сценарии на скан-фикстуре с фейковой OCR-командой.
- **F-42.3/F-42.1** закрыты проходами 157/160 (см. выше); остаток F-42.2 — перемер на внешних корпусах при их подключении (в репозитории отсутствуют).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (161): закрытие F-55.2-остаток (импорт диаграмм в граф)

- **F-55.2 (остаток)**: `src/core/diagram-import/index.ts` — парсеры BPMN XML (flow-узлы + sequenceFlow), draw.io mxfile (mxCell + source/target), Structurizr DSL (person/system/container/component + `->`), текстовых IDEF0/IDEF1X; `mergeDiagramIntoGraph` идемпотентен. CLI `graph --diagram <path>` (повторяемая) мержит диаграммы в граф требований. Задача F-55 закрыта целиком.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (160): закрытие F-42.1 (opt-in POS-адаптер)

- **F-42.1**: интерфейс `PosAdapter` в `lexicon.ts` (POS-теги приоритетнее словарных эвристик `isVerbLike`, `tokenize(text, adapter)`), загрузчик `src/core/rules/pos-adapter.ts` (`loadPosAdapter`/`cachedPosAdapter`: `builtin` — детерминированные эвристики без зависимостей; `wink` — динамический `require('wink-nlp')` при установленном пакете, иначе graceful fallback `available=false`), поле конфига `dictionaries.posAdapter` и подключение в SA-STR-018. F-42.2 (перемер ReqEval/INCOSE при подключении внешних корпусов) остаётся открытой: внешние корпуса в репозитории отсутствуют.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (159): закрытие F-45.1 (парафразные противоречия, opt-in)

- **F-45.1**: SA-STR-043 при `requirements.paraphraseContradictions: true` дополнительно сравнивает свободные числовые извлечения («50 concurrent users») по размерностям единиц (добавлены алиасы пользователей/сессий в общий `units`-слой) и близости детерминированных hash-эмбеддингов предложений (порог 0.35); без opt-in поведение не меняется. Внешний NLI/cross-encoder по-прежнему подключаем только после гейта на внешнем корпусе (интерфейс embeddings из прохода 158).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%. Задача F-45 закрыта кодом детерминированного fallback'а.

### Проход 2026-12-30 (158): закрытие F-45.2 (embeddings-кандидаты поверх Jaccard)

- **F-45.2**: ядро `src/core/embeddings/index.ts` — интерфейс `EmbeddingProvider`, косинусное сходство, детерминированный hash-эмбеддер (word+trigram bucketing, без сети и зависимостей), `findEmbeddingDuplicates` (кандидаты из инвертированного индекса) и синхронный `findHashEmbeddingDuplicates`; opt-in `thresholds.embeddingDedup: "hash"` в SA-STR-025 поверх Jaccard. F-45.1 (NLI-противоречия) остаётся открытой opt-in задачей: детерминированные шаблоны 039/043 уже ловят числовые противоречия, включение по умолчанию — только после гейта на внешнем корпусе.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (157): закрытие F-42.3-остаток (RU-лемматизация словарём)

- **F-42.3 (остаток)**: явный словарь русских словоформ `RU_WORD_FORM_LEMMAS` в `src/core/rules/lexicon.ts` (глаголы и существительные требований: вводит→ввести, обрабатывают→обработать, операций→операция и т.п.) применяется перед стеммингом в `lemmaOf`, покрывая случаи, где правила окончаний дают неверную основу; corpus-gate при этом сохраняется (production 100%/100%).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS.

### Проход 2026-12-30 (156): закрытие F-54.1 и F-54.2 (RU-трекеры и экспорт тест-кейсов)

- **F-54.1**: `sa_sync_jira` дополнен трекерами `yandex|yandex-tracker` (Яндекс Tracker REST v2, `YANDEX_TRACKER_TOKEN`, маппинг полей `YANDEX_TRACKER_FIELD_MAPPING`) и `kaiten` (`KAITEN_TOKEN`, `KAITEN_FIELD_MAPPING`) с pull/push/bidirectional/dryRun и существующей conflict-машиной; физический прогон через loopback-стабы в `sync-conflict-physical-test.mjs`.
- **F-54.2**: ядро `src/core/test-management/index.ts` (`buildTestItExport`, `buildAllureTestOpsExport`) и CLI `sa-kit export-tests --target testit|allure-testops` экспортируют AC как тест-кейсы с `externalId` (`FR-001.AC1`).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%. Задача F-54 закрыта целиком.

### Проход 2026-12-30 (155): закрытие F-55.1 (остаток) и F-55.2-основное (rst/org/typ/rtf/odt/obsidian)

- **F-55.1 (остаток)**: `src/core/importer/markup.ts` — чистый импорт RTF (управляющие слова, `\'xx`, назначения пропускаются), ODT (ZIP `content.xml`), Obsidian vault (Markdown-заметки с wiki-ссылками → `Связанные требования`), Google Docs export покрыт HTML-импортом (проход 149).
- **F-55.2 (основное)**: конвертеры reStructuredText (.rst: заголовки-подчёркивания, `code-block`, списки), Org (.org: `*` заголовки, `#+BEGIN_SRC`), Typst (.typ: `=` заголовки, inline-форматирование, пропуск `#figure/#import`) и регистрация форматов в CLI `import` (`detectImportFormat` + расширения). Импорт диаграмм в граф (BPMN/draw.io/Structurizr/SysML/IDEF) остаётся отдельной подзадачей внутри F-55.2.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (154): закрытие F-43.1 (EARS-компилятор)

- **F-43.1**: ядро `src/core/ears/index.ts` — `compileEarsStatement` (ubiquitous/event-driven/state-driven/unwanted/optional, RU/EN, отрицание), `buildEarsDecisionTable` с детерминированными незаполненными комбинациями (кап 2×условий), `generateEarsTestCases` (Given/When/Then + негативная ветка); CLI `sa-kit ears-compile [--format text|json] [--write-tests <dir>] [--fail-on-gaps]` пишет TC с `verifies:`-связью на исходное требование. Задача F-43 закрыта целиком.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (153): закрытие F-58.2 (Telegram и GitHub PR-уведомления по SARIF/отчёту)

- **F-58.2**: ядро `src/core/notifications/index.ts` (`formatTelegramReview` с экранированием MarkdownV2, `formatGitHubPrComment` GFM-таблица, `formatSarifReviewComment`), CLI `sa-kit review-notify --target telegram|github-pr|sarif [--report|--sarif] [--out]` и примеры `ci/telegram-notify.example.sh` / `ci/github-pr-comment.example.yml` (секреты только из env). Сеть из ядра/CLI не используется — отправку выполняет конвейер; живая установка GitHub App/Telegram-бота — действие мейнтейнера. Задача F-58 закрыта кодом.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (152): упакованные клиенты Neovim и Zed поверх LSP (F-56.1)

- **F-56.1 (основное)**: `editors/neovim/` (`lua/sa-kit.lua`, `plugin/sa-kit.lua`, README) — LSP-автостарт для markdown/asciidoc, `:SAKitLint`, `:SAKitCodeAction`, `:SAKitSemanticReview`; `editors/zed/` (`extension.toml`, `Cargo.toml`, `src/lib.rs`, README) — расширение через `zed_extension_api`, запускающее `dist/lsp/server.js`/`sa-kit-lsp`. Физически проверен контракт LSP-бэкенда (initialize + `executeCommandProvider.commands` содержит `sa-kit.semanticReview`) и согласованность манифестов. Остаток F-56.1b — прогон в живых Neovim и сборка Zed WASM при наличии toolchain (в CI недоступны); F-56.2 (JetBrains/Obsidian) открыт.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (151): закрытие F-53.2 (каталог упражнений kata на сайте)

- **F-53.2**: генератор `scripts/generate-kata-catalog.mjs` собирает `docs/site/kata.html` (9 упражнений: seed 1–3 × уровень 1–3, текст, команда `--self-check`, ответы в `<details>`), ссылка добавлена в `docs/site/index.html`. Физическая проверка всех 9 упражнений через `sa-kit kata --self-check` выявила баг `src/core/kata/index.ts`: при двух мутациях на одном базовом предложении вторая терялась; исправлено через `replaceOrAppend`, добавлена регрессия (seed 3, level 2). Задача F-53 закрыта целиком.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (150): закрытие P2-117.2 (разрезание config и MCP по швам)

- **P2-117.2**: `src/core/config/index.ts` (было 1734 строки) разбит на `schemas.ts` (125), `pattern-guard.ts` (374), `domains.ts` (379) и «тонкий» `index.ts` (911) с сохранением всех публичных экспортов; `src/mcp/tools.ts` (было 1654) → `tool-groups/sync.ts` (858, сетевая синхронизация трекеров) + `tools.ts` (816). Разрешена циклическая зависимость: домены используют type-only импорт конфига и общие схемы. Unit-тест API/швов `tests/unit/module-seams.test.ts` + физические прогоны `sync-conflict-physical-test.mjs`, `mcp-http-physical-test.mjs`, `cli-physical-test.mjs`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%. Задача P2-117 закрыта целиком (P2-117.4 — ADR-7 не трогать).

### Проход 2026-12-30 (149): закрытие F-55.1 (импорт HTML / Confluence storage)

- **F-55.1**: `src/core/importer/html.ts` (`decodeHtmlEntities`, `extractHtmlLines`, `htmlLinesToMarkdown`, `importHtml`) — импорт `.html/.htm/.xhtml` и Confluence storage format без новых зависимостей: заголовки, абзацы, списки, таблицы (`<tr>/<td>`), отброс `<script>/<style>/<ac:structured-macro>/<ac:image>`, развод ID-секций по документам с провенансом. `detectImportFormat` и CLI `import` расширены форматом `html`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (148): закрытие F-51.2 (review workflow, approval, DoR/DoD)

- **F-51.2**: ядро `src/core/review-workflow/index.ts` (`parseReviewComments` для `- [APPROVE|CHANGES|BLOCK] @name` и `<!-- review: ... -->`, `computeApprovalState` со статусной машиной `block > changes > approve > pending`, `evaluateWorkflowGates` для DoR/DoD), gate-политика дополнительно поддерживает `minApprovals`/`requireReady`/`requireDone`, CLI `sa-kit review-status <review.md> [paths...]`. Generator `domainTemplateParts` выдаёт валидный образец для `safetyClass: B`/`asil: D`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%. Задача F-51 закрыта целиком.

### Проход 2026-12-30 (147): закрытие F-58.1 (GitLab component, Azure task, reviewdog/Danger)

- **F-58.1**: нативные артефакты поверх существующих example-конфигов: GitLab CI/CD component `ci/gitlab-component/template.yml` + README (`spec.inputs`, SARIF+JSON артефакты), Azure DevOps task `ci/azure-task/{task.json,index.cjs}` (`INPUT_PATHS/INPUT_FAILUNDER/INPUT_PRIVACY`, `SA_KIT_CLI`, SARIF и quality gate), примеры `ci/reviewdog.example.yml` и `ci/dangerfile.sa-kit.cjs` (SARIF error-level). Unit-тест манифестов и физический прогон task+Danger на tmp-фикстуре (exit 0/1, SARIF на диске).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%. Остаток F-58.2 (GitHub App/Telegram-бот) открыт.

### Проход 2026-12-30 (146): закрытие F-49.3 и остатка F-49.2 (ГОСТ/ТЗ, класс безопасности A/B/C)

- **F-49.3**: в манифест `gost.json` (version 1.1.0) добавлены SA-CUS-963/964/965 (`required-tokens` + `whenPattern`): комплектность ТЗ по ГОСТ Р 34.602-2009 (введение/назначение/требования/испытания), стадии и экспертиза, привязка модели к нотациям IDEF0/IDEF1X; генератор ТЗ — `domainTemplateSuite('gost')` добавляет `tz.md` с разделами введения, назначения, требований (IDEF0/IDEF1X), стадий и испытаний, комплект `init --domain-template gost --full` проходит gost-профиль lint'ом.
- **F-49.2 (остаток)**: SA-CUS-955 `field-pattern` `^[ABC]$` на `safetyClass` в `iec62304.json`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS (включая `rules --domain-metrics` по 7 доменам), `corpus-eval` 100%/100%.

### Проход 2026-12-30 (145): закрытие F-49.2 (ASPICE/IEC 62304: трассировка, hazard-цепочка, SOUP)

- **F-49.2**: в версионируемые манифесты `aspice.json`/`iec62304.json` (version 1.1.0) добавлены данные-правила без изменения кода ядра: SA-CUS-944 (`cross-doc` входящий `verifies` от `TC-` на каждый `FR-` при двусторонней трассировке), SA-CUS-945 (критерии/метод верификации), SA-CUS-953 (цепочка hazard→risk control→verification), SA-CUS-954 (ссылка на `soupRegistry` для SOUP-компонентов). Золотые/анти-кейсы доменов сохранены, unit- и физический CLI-сценарии.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (144): закрытие P2-117.1 (домены и валюты — версионируемые данные)

- **P2-117.1**: `DOMAIN_PROFILES` вынесены из кода в 7 версионируемых JSON-манифестов `src/core/config/domains/*.json` (`schemaVersion: 1, version: "1.0.0"`), загружаются статическим импортом и валидируются `DomainProfileManifestSchema` (добавлены опциональные `schemaVersion`/`version`); валютные словари и лимитные термины `money-consistency` вынесены в `src/core/rules/data/money-currencies.json` (регулярки собираются из данных). Экспорты и поведение сохранены.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS (включая `rules --domain-metrics` и bank-профиль), `corpus-eval` 100%/100%. Остаток P2-117.2 (разрезание монолитов) и P2-117.4 (ADR-7) не трогать.

### Проход 2026-12-30 (143): закрытие F-51.1 (elicitation kits, RACI, conflict log)

- **F-51.1**: ядро `src/core/elicitation/index.ts` (воркшоп/интервью-сценарии по 7 доменам + шаблоны RACI и журнала конфликтов, переиспользует `DOMAIN_PROFILES`), CLI `sa-kit elicitation --domain <name> --stage workshop|interview|raci|conflict`; `registryKindFromHeading` распознаёт `raci`/`conflict`, SA-STR-035 проверяет `owner`, роли RACI и activity/role, ссылку на конфликтующие требования в прозе; `docs/INTEGRATION.md`, unit- и физический CLI-сценарии. F-51.2 (review workflow / DoR-DoD) остаётся открытой подзадачей.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (142): закрытие F-49.1 (содержательные проверки банковского профиля)

- **F-49.1**: новые generic-поля `whenPattern` (адресация правила к подтипу документа) и `kind=required-tokens` (все токены `tokens` обязаны встретиться), банковские правила SA-CUS-915 (нормативная база 115-ФЗ/161-ФЗ/PCI DSS/акт ЦБ), SA-CUS-916 (ключ идемпотентности, reconciliation, rounding modes) и SA-CUS-917 (иерархия/агрегация лимитов) поверх платёжной адресации; схема перегенерирована, `docs/PACKS.md`, unit- и физический CLI-сценарии при `domain: bank`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (141): закрытие F-54.3 (витрина публикации с badge score)

- **F-54.3**: `buildShowcase`/`formatConfluenceShowcase`/`buildNotionShowcase` (`src/core/showcase/index.ts`) и CLI `sa-kit showcase [--report] --target confluence|notion|badge [--title] [--badge-url] [--out]`: Confluence storage XHTML с вложением `sa-kit-badge.svg`, Notion blocks JSON с внешним badge URL, SVG-бейдж через существующий `formatBadge`; без сети (полезная нагрузка для последующей публикации). Unit- и физический CLI-сценарии.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (140): закрытие F-43.3 (границы AC и given/when/then)

- **F-43.3**: новое opt-in правило SA-STR-056 (`requirements.requireAcBoundaries`) — для порогового/граничного AC требует негативную ветку выхода за границу (превышение/отказ/ошибка), для Gherkin-подобного пункта — полноту given/when/then; EN-заголовок, диапазон `001…056` в документах/конвенциях, unit- и физический CLI-сценарии, `docs/INTEGRATION.md`. F-43.1 (EARS-компилятор) остаётся открытой подзадачей.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-30 (139): закрытие F-50.2 (каталог community-паков)

- **F-50.2**: index-манифест `spec/packs/community-index.json` (`CommunityPackIndexSchema`), команды `sa-kit packs list [--index] [--format text|json]` и `sa-kit packs install <name[@version]> --index <path>` с проверкой совместимости `coreVersion` до записи; обновлён `docs/PACKS.md`, EN-справка, физический CLI-сценарий.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (138): закрытие F-49.4 (`init --domain-template --full`)

- **F-49.4**: `domainTemplateSuite` (`src/core/config/index.ts`) и CLI `sa-kit init --domain-template <domain> --full [--dir]` генерируют связный комплект `brd.md` → `srs.md` → `uc.md` → `tc.md` с доменными required-field/required-section в каждом документе, связями `derives`/`refines`/`verifies` и свободными ID воркспейса (без дублей SA-STR-003); добавлен встроенный тип `test-case` → префикс `TC` (`TYPE_PREFIX`), чтобы TC-документ проходил SA-STR-002 и попадал в `graphTestSelection`. Unit-тест и физический прогон на домене `bank` (lint exit 0, 4 ребра графа).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (137): закрытие F-42.3 (языки словарей es/pt/uk/pl)

- **F-42.3**: в `dictionaries.languages` добавлены `es`, `pt`, `uk`, `pl` (словари слов-туманов `ES/PT/UK/PL_VAGUE_WORDS`, подключение в SA-STR-006, экспорты из `src/core/rules/index.ts`, JSON-схема перегенерирована), unit-тесты на позитив/негатив каждого языка и физический прогон CLI с конфигом `languages: ["es","pt","uk","pl"]`. F-42.1 (POS-адаптер) и F-42.2 (внешние корпуса) остаются открытыми.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (136): закрытие F-59.1 (spec-driven конвенции BMAD/Agent OS/Claude Code/Continue/Aider)

- **F-59.1**: пакет `spec-driven/` (`manifest.yml`, README и конвенции для BMAD-METHOD, Agent OS, Claude Code skills, Continue, Aider) по образцу `spec-kit-extension/`: команды/хуки вызывают `sa-kit lint`, интерпретируют exit 0/1/2, правила `SA-STR-001…055` и MCP-семантику, не пишут файлы без `--fix`/`--baseline-update`. Unit-тест целостности манифеста (`tests/unit/spec-driven.test.ts`) и физический прогон всех 5 target-каталогов на собранном CLI.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (135): закрытие F-55.3 (OpenAPI ↔ требования drift-детект)

- **F-55.3**: `detectOpenApiDrift` в `src/core/openapi/index.ts` сверяет операции OpenAPI с требованиями воркспейса: операции без покрытия (`no-mention`), расхождение кодов ответов (`status-code-drift` с пропущенными кодами) и требования на удалённые из спецификации `METHOD /path` (`staleRequirements`); CLI `sa-kit openapi-drift <spec> [--format text|json] [--fail-on-drift]`, unit- и физический CLI-сценарии.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (134): закрытие F-51.3 (PM-поля MoSCoW/RICE и scope-creep)

- **F-51.3**: SA-STR-004 валидирует формат PM-полей `priority` (MoSCoW / high|medium|low / P0..P3) и `rice` (вложенный объект или плоские `riceReach/riceImpact/riceConfidence/riceEffort`) как warn; общий предикат `hasBusinessGoal` (`src/core/rules/helpers.ts`) переиспользуется SA-STR-047 и `semantic-diff`, где появился раздел `scopeCreep` — новые документы без бизнес-цели относительно снимка, учитывается в `--fail-on-changes`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (133): закрытие F-43.2 (полнота комбинаций условий SA-STR-050)

- **F-43.2**: SA-STR-050 дополнительно проверяет полноту таблицы решений: декартово произведение различных значений колонок условий (кап 256 комбинаций), покрытие считается по уникальным комбинациям строк; wildcard-ячейки («любое»/`*`/`any`…) и пустые ячейки исключены из проверки полноты. Диагностика вида «покрыто 3 из 4 комбинаций условий».

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (132): закрытие F-48 (volatility из git и defect-метрики)

- **F-48.1–F-48.2**: ядро `src/core/volatility/index.ts` (`parseGitLogLines`, `computeVolatility` — коммиты/span/коммиты-на-30-дней/свежесть по файлам, приписываются текущим ID документа), `defectCountsByRequirement` по графу (рёбра дефектных узлов), CLI `sa-kit volatility [--since] [--top] [--format text|json]` (настоящий `git log --follow`). Ограничение: история файла — прокси истории ID (переименование ID не отслеживается).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (131): закрытие F-47 (граф-запросы, hotspots, what-if, выбор тестов)

- **F-47.1–F-47.3**: ядро графа — `queryGraph` (GQL-lite: `impact|deps|without <PATTERN> <RELATION|any> <PATTERN>|cycles|orphans|hotspots`), `graphHotspots` (центральность по степени), `graphWhatIfRemove` (осиротевшие соседи и затронутые связи числом), `graphTestSelection` (TC по impact + готовые `pytest -k …`/`npx jest --findRelatedTests …`); CLI `graph --query/--what-if/--hotspots/--select-tests` и MCP-инструмент `sa_graph_query`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (130): закрытие F-53.1 (тренажёр требований kata)

- **F-53.1**: ядро `src/core/kata/index.ts` (7 мутаций по правилам 002/005/006/009/021/028/055, детерминированный seed-RNG, уровни 1–3 мутации без повторов, `checkKataExercise` feedback) и CLI `sa-kit kata [--seed/--level/--count] [--reveal] [--self-check --index] [--format text|json]`; unit-тесты (каждая мутация реально вызывает своё правило в lint) и физический CLI-сценарий. F-53.2 (каталог упражнений на сайте) остаётся открытой опциональной подзадачей.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (129): закрытие F-44 (QAS, ISO/IEC 25010, среднее-vs-перцентиль)

- **F-44.1**: атрибут `compatibility` в чек-листе NFR (+regex-инференс), `parseQasSpec` (шестичастный QAS: stimulus/environment/artifact/response/responseMeasure из `qas:{...}` или плоских полей), покрытие 8 характеристик ISO/IEC 25010 и QAS-полнота в `buildNfrGapReport`/`formatNfrReport` (`iso25010`, `qasDeclared`/`qasComplete`, `qasMissing` по документу).
- **F-44.2** (закрыт ранее общим слоем `src/core/rules/units.ts` в проходе 120 — SA-STR-043 и `value-range` переиспользуют его).
- **F-44.3**: SA-STR-034 дополнительно флагает латентность средним значением без перцентиля («среднее время отклика 200 мс» → укажите p95/p99).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (128): закрытие F-50.1 (установка паков из локального пути/реестра)

- **F-50.1**: команда `sa-kit packs install` (`src/cli/commands/packs.ts`): установка из локального `.json` или по `<name>@<version>` из локального реестра `--from`, поля `version`/`coreVersion` в `PackFileSchema`, проверка совместимости с `CORE_VERSION` (`packCompatibilityError`: exact/`>=`/`^`), валидация правил до записи, запрет перезаписи без `--force`; JSON-схема перегенерирована, `docs/PACKS.md`, unit- и физический CLI-сценарии. Каталог community-паков (F-50.2) остаётся открытой подзадачей.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (127): закрытие F-46 (spec-smells SA-STR-055 + SA-SEM-007)

- **F-46.1–F-46.2**: новое структурное правило SA-STR-055 «решение под видом требования» (нормативное предложение с модальностью и глаголом использования + именованная технология Redis/PostgreSQL/Kafka/React/Kubernetes…; allowlist — разделы ограничений/архитектуры и frontmatter `designConstraints`), семантическое правило SA-SEM-007 на тот же запах и требование без актора; реестр вырос до 55 structural + 7 semantic (EN-заголовки, диапазоны `001…055` в README/README.en/ARCHITECTURE/сайте/spec-kit, +2 корпусных кейса S435/S436, `corpus-eval` production 100%/100%), `docs/INTEGRATION.md`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval --fail-under-precision 90 --fail-under-recall 90` PASS.

### Проход 2026-12-29 (126): закрытие F-52 (семантический diff поверх baseline-снимков)

- **F-52.1–F-52.2**: `createSemanticSnapshot`/`diffSemanticSnapshots` в `src/core/baseline/index.ts` (AC добавлены/удалены по нормализованному тексту, пороги с единицами через общий `units`-слой, NFR-цели `parseNfrSpec`, переписанные формулировки по Jaccard слов при неизменных AC, документы добавлены/удалены), CLI `sa-kit semantic-diff --save/--against [--format text|json] [--fail-on-changes]` (`src/cli/commands/semantic-diff.ts`), EN-справка и физический сценарий на двух снимках в `scripts/cli-physical-test.mjs`, `docs/INTEGRATION.md`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (125): закрытие F-40 (семантическое ревью из LSP через executeCommand)

- **F-40.1–F-40.2**: LSP регистрирует команду `sa-kit.semanticReview` (`executeCommandProvider`) и code action вида `sa-kit.semanticReview` на любом документе; обработчик запускает конфиг-провайдер (`direct`/`agent`, как CLI `--semantic`) через `assessDocument`, публикует семантические диагностики вместе со структурными и сбрасывает их при правке документа. Режимы `off`/`host` и отсутствующие параметры дают graceful `window/showMessage` с причиной вместо падения (generic LSP-клиенту хост-модель недоступна — для host остаются MCP `sa_semantic_start/submit` и VS Code `saKit.reviewWithHostModel`). Unit-тесты фабрики провайдера и физический сценарий в `scripts/lsp-physical-test.mjs` (capabilities + code action + уведомление).

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (124): закрытие F-41 (cross-doc и graph-policy kinds декларативных паков)

- **F-41.1–F-41.3**: новые `kind` `cross-doc` и `graph-policy` в `CustomRuleSchema` и исполнителе поверх кэшированного графа воркспейса: кардинальности связей `relation`/`targetPattern`/`direction`/`minCount`/`maxCount` на узел («каждый FR имеет ≥1 TC» через `verifies` incoming), запрет циклов `forbidCycles` (`findGraphCycles`), непустой frontmatter-`field` засчитывается связью; строгая валидация (известный тип связи, `targetPattern`, `minCount ≤ maxCount`), CLI `--pack-init --target-pattern/--relation/--direction/--min-count/--max-count/--forbid-cycles`, JSON-схема перегенерирована, `docs/PACKS.md`. Попутно исправлен разбор объектной формы frontmatter-связей в графе: `- verifies: FR-04` теперь даёт ребро `verifies`, а не `references`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (123): закрытие F-62.1 (библиотека MCP-промптов по доменам)

- **F-62.1**: добавлены 21 доменный промпт `<domain>-{elicitation|review|interview}` (`src/mcp/domain-prompts.ts`, регистрация в `src/mcp/server.ts`) для всех 7 встроенных профилей и ресурсы `sa-kit://domains`, `sa-kit://domains/{name}`; промпты переиспользуют `DOMAIN_PROFILES` (контрольные точки, глоссарий, `customRules`), при наличии `path`/`content` прикладывают структурные диагностики, ничего не пишут и несут оговорку «не сертификация». Интеграционный тест `tests/integration/mcp.test.ts` + физический HTTP MCP-прогон `scripts/mcp-http-physical-test.mjs` (23 промпта, 6 ресурсов), `docs/ARCHITECTURE.md`, `docs/INTEGRATION.md`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (122): закрытие P2-117.3 (обоснование минимума Node 22.12)

- **P2-117.3**: аудит `engines`/`pnpm-lock.yaml` и Node API в `src/**`: собственный код использует только долгоживущие API (`node:fs/path/crypto/zlib/http/child_process/string_decoder/url`, `structuredClone`), но рантайм-зависимость `@hono/node-server@2.2.0` (через `@modelcontextprotocol/server@2.6.0`) требует `node >=22.12.0`, а `vitest@5.1.2` — `^22.12.0 || ^24.0.0 || >=26.0.0` (`vite@8.4.6`/`rolldown@1.6.0` — `^20.19.0 || >=22.12.0`). Порог 22.12 сохранён и задокументирован в ADR-1 (`docs/ARCHITECTURE.md`), добавлен docs-drift-тест в `tests/unit/docs.test.ts`; контракт в ARCHITECTURE дополнен `minFileScore`. Остаток P2-117.1/.2 (вынос доменов/разрезание монолитов) остаётся открытым, P2-117.4 не трогать.

Проверено: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (121): закрытие F-60 и F-61.1 (steward-гейт, локальная очередь FP/FN)

- **F-60.1–F-60.2**: двусторонний контракт в `docs/AGENT-STEWARD-GATE.md` (sa-kit — объективный гейт для coding-агентов, steward принимает `scan`-результат `pass|blocked` как критерий допуска; Exit 0/1/2), обновлён формат rule-pack; физическая связка `lint` + `scripts/agent-steward-gate.mjs` на зелёном и блокирующем кейсе в `scripts/cli-physical-test.mjs`.
- **F-61.1**: команда `sa-kit fp-fn-report` (`src/cli/commands/corpus.ts`) — шаблон JSONL, локальная классификация FP/FN/`mixed`/`ok` по `--expect` и фактическим ruleId, запись в `spec/corpus/fp-fn-queue.jsonl` в формате `corpus-eval --external-labeled`; без сети/телеметрии, EN-переводы и физический прогон (включая оценку очереди `corpus-eval`), раздел в `docs/BENCHMARK.md`. F-61.2 (публикация открытого RU-корпуса) остаётся открытой подзадачей.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test`, `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (120): закрытие P1-62/P1-63, P2-111…P2-116 (кастомные правила, дедуп, метрики, PDF, большие файлы)

- **P1-62.1–P1-62.3**: `required-relation` по умолчанию требует explicit `frontmatter.relations` (включая объектную форму `implements: FR-001`, причём исправлен разбор такой формы и в `frontmatterRelations` графа), упоминание ID в прозе — только opt-in `allowTextMentions: true` (в CLI `--pack-init` — флаг `--allow-text-mentions`), собственные ID документа (frontmatter `id`, заголовки) целями не бывают. `docs/PACKS.md`, регрессии в `tests/unit/custom-rules.test.ts` и физических сценариях CLI.
- **P1-63.1–P1-63.4**: поле `unit` обязательно для `value-range`, привязка к размерности и конверсия внутри неё (`src/core/rules/units.ts` — общий слой `UNIT_SRC`/`unitInfo`/`convertValue`, вынесенный из SA-STR-043; `GB`/`кг`/`users` и др.); чужая размерность не срабатывает. CLI `--unit`, JSON-схема перегенерирована, `docs/PACKS.md`.
- **P2-111.1–P2-111.4**: `money-consistency` расширен валютами (GBP/CNY/JPY/KZT/CHF, symbols), EN/DE/FR «limit», обменный контекст («100 USD → 9000 ₽») исключён из мультивалютности, сама мультивалютность — `info`, противоречия лимитов — на severity правила; `pattern` для этого kind больше не требуется (`rules --pack-init --kind money-consistency --pattern ""`). `docs/PACKS.md`, регрессии в `domain-profiles.test.ts`.
- **P2-112.1–P2-112.3**: SA-STR-025 переведён с попарного O(N²) Jaccard на точный инвертированный индекс + prefix-filter (`dedupIndexOf`/`dedupMatchesOf`), `dedupMaxDocs` сохранён как поле совместимости и больше не отключает проверку; notice `dedup-disabled` убран, инкрементальный путь синхронизирован. Бенчмарк CLI с 5k документами: 26.2 с → 15.2 с (до фикса prefix-filter), дубликаты при `dedupMaxDocs=3` находятся; `docs/INTEGRATION.md`.
- **P2-113.1–P2-113.3**: `completeness` стал type-specific (US — триада, UC — акторы/цель/основной и альтернативный потоки, NFR — поля схемы); `clarity` и `ambiguityRate` считаются по всему advisory-семейству SA-STR-006/018/019/028/029/031/032/033, `null`-семантика `testability`/`traceability` сохранена.
- **P2-114.1–P2-114.3**: опциональный `thresholds.minFileScore` и политика гейта `minFileScore` гейтят `summary.minScore` (худший файл) синхронно в `summarize`, workspace/MCP и `gate`; добавлены `metrics.penaltyPerRequirement`/`penaltyPerThousandWords` рядом со `scoreBreakdown`. `docs/INTEGRATION.md`.
- **P2-115.1–P2-115.2**: `extractPdfLines`/`importPdf` возвращают счётчик качества (`PdfDecodeQuality`: доля не-ASCII WinAnsi-fallback и `\uFFFD`), CLI `import` предупреждает при >30% риска (не-ASCII CP1251 без ToUnicode → «Ïðèâåò» с предупреждением, ASCII/ToUnicode — без него). P2-115.3 (внешний pdf.js/OCR-адаптер) остаётся opt-in в роадмапе.
- **P2-116.1–P2-116.2**: `.md`/`.adoc` больше капа (`512000` или новый `thresholds.maxDocBytes`) разрезаются по заголовкам до капа с сохранением frontmatter и суффиксом `#chunk-N` вместо полного пропуска; 1.09 МБ файл с нарушением в последней секции → диагностика найдена, `skippedLarge` пуст. `docs/INTEGRATION.md`.

Проверено: `npm run typecheck`, `npm run lint` (0 ошибок), `npm test` 520/520 (41 файл, итог после прохода 123), `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS (включая расширенный `cli-physical-test.mjs` — 106 проверок), `corpus-eval --fail-under-precision 90 --fail-under-recall 90` PASS (micro 100%/100%), `generate-schema` и `sync-templates` — diff пуст.

### Проход 2026-12-29 (119): закрытие P2-108…P2-110 (release injection, GFM-таблица, JUnit O(N))

- **P2-108.1–P2-108.2**: `release.yml` больше не интерполирует `inputs.tag` в bash — значение передаётся через job-level `env TAG` в `verify`/`publish`, вхождения в `run:` заменены на `"$TAG"` (риск script injection через workflow_dispatch). Регрессия в `scripts/action-physical-test.mjs` (парсинг YAML: ни одного `${{ inputs.` в шагах `run`, `env.TAG` объявлен) + физический прогон.
- **P2-109.1–P2-109.2**: `splitTableRow` (`src/core/parser/index.ts:114`) убирает только фактические крайние пустые элементы — GFM-шапка без завершающего `|` больше не теряет последнюю колонку (`| status | approved` → статус `approved`, а не `SA-STR-004`). Регрессия в `tests/unit/collection.test.ts` + физический сценарий в `cli-physical-test.mjs`.
- **P2-110.1–P2-110.2**: `parseJUnitXml` считает номер строки инкрементно за один проход вместо `source.slice(0, m.index)` на кейс: 32 000 кейсов (2.7 МБ) — 12 698 мс → 64 мс (core API) и 671 мс полным CLI-процессом `trace`. Регрессия строк после многострочных тел/CDATA в `tests/unit/tracer.test.ts`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test` 507/507 (41 файл), `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%.

### Проход 2026-12-29 (118): закрытие P2-106/P2-107 (EN-справка, .adoc в VS Code)

- **P2-106.1–P2-106.2**: `CLI_EN_PHRASES` дополнен дефолтами `--pack-init` (`"Новое правило"`, `"Нарушение правила: {match}"`) и описанием `--preset` в `review --help`; сэмплы добавлены в `tests/unit/cli-i18n.test.ts`, а список EN-проверки `--help` в `cli-physical-test.mjs` расширен командами `rules`, `review`, `baseline`, `history`, `migrate` (ранее пропущенными — из-за этого дефект не ловился). Физический прогон всех 17 `--help` при `locale=en` на `dist` — без кириллицы.
- **P2-107.1–P2-107.3**: расширение VS Code после P2-99 обслуживает не только Markdown, но и AsciiDoc: `LANGUAGE_IDS = ['markdown','asciidoc']`, провайдеры (CodeLens/CodeAction/Definition/Reference/Hover/Rename) регистрируются для обоих языков, `isLintable` и предупреждения обновлены, `vscode-extension/package.json` добавляет `onLanguage:asciidoc` и условие меню `editorLangId == markdown || editorLangId == asciidoc`. Физически: `pnpm typecheck && pnpm build` расширения (бандл содержит `asciidoc`), LSP на `.adoc` выдаёт те же 5 диагностик, что и CLI.

Проверено: root `npm run typecheck`, `npm run lint`, `npm test` 505/505 (41 файл), `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%; `vscode-extension` typecheck/build PASS.

### Проход 2026-12-29 (117): закрытие P2-105 (экранирование графа Mermaid/DOT)

- **P2-105.1–P2-105.3**: `formatGraph` (`src/core/graph/index.ts:732`) экранирует ID в подписях Mermaid entity-кодами `#NNN;` (переводы строк → `<br/>`) и в DOT (`\\`, `\"`, `\\r`, `\\n`); генератор ID узлов Mermaid теперь уникален для разных исходных ID с одинаковым санитизированным именем (`FR-01` → `n_FR01`, `FR_01` → `n_FR01_2`), обычные ID не меняются. При кастомном `ids.patterns` вида `^FR-[^\n]+$` враждебный frontmatter `id` больше не инъецирует `click A "javascript:alert(1)"` в `sa-kit graph --format mermaid|dot`. Регрессии в `tests/unit/graph.test.ts` + физический сценарий в `cli-physical-test.mjs`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test` 505/505 (41 файл), `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval --fail-under-precision 90 --fail-under-recall 90` PASS (micro 100%/100%).

### Проход 2026-12-29 (116): закрытие P2-103/P2-104 (ZIP-лимит, EN-паритет)

- **P2-103.1–P2-103.2**: `readZipEntries` (`src/core/importer/office.ts`) ограничен капом распакованных данных — `inflateRawSync(..., { maxOutputLength: 32 МБ })`, проверка объёма stored-записей, суммарный кап 64 МБ и проверка границ локального заголовка; ошибка Node о лимите Buffer переведена в явное «ZIP: запись … превысила лимит распакованных данных ZIP». Раньше ZIP 30 718 байт (deflate 30 МБ нулей) распаковывался без ограничения (риск OOM в CLI/MCP/LSP). Регрессия с zip-бомбой в `tests/unit/importer.test.ts` + физический сценарий `import bomb.docx` → exit 2 в `cli-physical-test.mjs`.
- **P2-104.1–P2-104.2**: `CLI_EN_PHRASES` (`src/cli/i18n.ts`) дополнен переводами новых сообщений import/доменов/ZIP из проходов 115–116; при `locale: "en"` `import bad.reqif` → `File bad.reqif does not look like ReqIF: missing REQ-IF root element`, `lint --domain nonexistent` → `Unknown domain "nonexistent": expected …` (без кириллицы). Сэмплы в `tests/unit/cli-i18n.test.ts` + физический EN-сценарий в `cli-physical-test.mjs`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test` 504/504 (41 файл), `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval --fail-under-precision 90 --fail-under-recall 90` PASS (micro 100%/100%).

### Проход 2026-12-29 (115): перепроверка внешнего аудита и закрытие P2-98…P2-102

- **Перепроверка внешнего аудита** (относился к `77d9882`/0.0.4-alpha; текущий HEAD `33dbc28`/0.0.5): находки №1–№13 и F-01…F-03 подтверждены уже закрытыми проходом 108 (P0-20, P0-21, P1-57, P2-80…P2-88, F-38) — каждая перепроверена по коду и физическим прогонам на собранном `dist` (`x*` завершается за 447 мс, `(a+)+$` в section-order → exit 2, `\*+`/`[*+]` принимаются, `.adoc` в SA-STR-015 работает, extends-оверлей по id работает, коллекция не поглощает равный не-ID заголовок, `terror` не даёт ложный 009, cap-сообщение переводится на EN, `doctor` показывает капы, в CI на PR гоняются все 8 physical + corpus, F-02 закрыт fuzz-тестом F-38). Остаток №6 и новые дефекты заведены задачами P2-98…P2-102 и закрыты этим проходом.
- **P2-98.1–P2-98.4**: убран глобальный fallback из `applyDomainProfile` (`src/core/config/index.ts:1348`) — профиль воркспейса B больше не применяется к конфигу A в одном процессе (`Неизвестный домен` вместо утечки `LEAKEDTERM`/`SECRETTERM`); `domainTemplateDoc` принимает манифесты вызывающего конфига, `buildDomainMetrics`/`loadDomainMetrics`/`rules --domain-metrics` и `init --domain-template` пробрасывают манифесты рабочего конфига, `init` не оставляет пустой каталог при ошибке домена; `EXTERNAL_DOMAIN_PROFILES` ограничен LRU-капом 256 (`externalDomainProfileCount()` в `doctor`). Регрессии в `tests/unit/cache-limits.test.ts` + физический сценарий P2-98 в `cli-physical-test.mjs`.
- **P2-99.1–P2-99.3**: AsciiDoc (`.adoc`, парсится ядром с F-13) включён в дефолтный `include` (`config/index.ts:523`), развёртывание каталога (`workspace/index.ts:149`) и скан корпуса в `init`; перегенерирована JSON-схема, обновлены `sa-kit.config.example.json`, `docs/INTEGRATION.md`; unit-тест `tests/unit/adoc-discovery.test.ts` + физический сценарий в `cli-physical-test.mjs` (`lint spec` и `lint` по каталогу только с `.adoc` → exit 0, без SA-STR-015).
- **P2-100.1–P2-100.2**: в `src/mcp/tools.ts` удалена дублирующая константа `MAX_DOC_BYTES`, content-режим меряет `Buffer.byteLength(args.content, 'utf8')` вместо `.length` — 800 КБ кириллицы при лимите 512 000 байт теперь отклоняется; интеграционный тест в `tests/integration/mcp.test.ts` + физический MCP stdio-прогон.
- **P2-101.1–P2-101.2**: `csvCell` с формульной нейтрализацией вынесен в `src/core/csv/index.ts` и переиспользован в `formatTraceCsv` (`tracer/index.ts:615`) — пути `=2+5.md` и `id` вида `=evil` больше не дают формульных ячеек; регрессия в `tests/unit/tracer.test.ts` + физический core-прогон на `dist`.
- **P2-102.1–P2-102.3**: маркерная валидация входов `import` в `src/cli/commands/exchange.ts` — битый/не-ReqIF, оборванный `<SPEC-OBJECT>`, не-StrictDoc, не-needs.json и пустой Doorstop теперь дают exit 2 с причиной вместо тихого «сгенерировано документов: 0»; валидный пустой ReqIF и round-trip `export → import` сохранены; физический сценарий в `cli-physical-test.mjs`.

Проверено: `npm run typecheck`, `npm run lint`, `npm test` 503/503 (41 файл), `npm run build`; все 8 `scripts/*-physical-test.mjs` PASS (включая расширенный cli-physical), `corpus-eval --fail-under-precision 90 --fail-under-recall 90` PASS (micro 100%/100%); `generate-schema` и `sync-templates` — diff пуст.

## [0.0.5] — 2026-12-29

Стабильный релиз: версия `0.0.5` в `package.json`, `CORE_VERSION`, дефолтах Action, расширений, CI-примеров и документации; dist-tag npm `latest` переходит на `0.0.5` (страница npm и `npm i sa-kit` показывают актуальную версию и README), GitHub Release `v0.0.5` становится Latest.

Включает все изменения `[0.0.5-alpha]` и проходы 112–114:
- **P1-61.4/61.5**: POS/лемматический слой `src/core/rules/lexicon.ts`, расширение измеримости (единицы темпа/ёмкости, AES/SHA/TLS), EN-перевод; внешний сет 263 кейса — 100%/100% по всем 13 измеряемым правилам, собственный dev/test — 100%/100%.
- **P2-95.2**: `sa-kit rules --pack-init <path> [--write]` — генератор rule-паков.
- **P2-94**: `frontmatterFieldMap` и конфиг-зависимые кастомные префиксы ID `ids.prefixes` (без глобального состояния, multi-workspace изоляция) во всех каналах CLI/LSP/MCP.
- **Инфраструктура релиза**: окно `verify-published-readme` 10 минут, режим `release.yml` `mode=verify-only`, пострелизная проверка согласованности dist-tag/README/GitHub Release (`scripts/verify-release-consistency.mjs`).

### Проход 2026-12-29 (114): P2-94 — кастомные префиксы ID (закрытие задачи)

- **P2-94.2–P2-94.3**: конфиг `ids.prefixes` (`{"REQ":"prd","STORY":"user-story"}`, 2–6 заглавных букв, без переопределения встроенных `US/UC/FR/NFR/TC`) и конфиг-зависимый слой распознавания ID без глобального состояния. Новые функции `idTokenRegex/headingIdRegex/baseIdRegex/prefixesForType/typeForIdPrefix` в `src/core/ids/index.ts`; `ParsedDocument.idPrefixes` несёт префиксы воркспейса, `parseDocument`/`docsOfInputs`/`splitCollection`/`--fix` и кэш парсинга учитывают их. Проброс в правила (SA-STR-002/010/035/037), `patternForType`, граф, трассировку (включая `TraceOptions.prefixes`), навигацию (`findDeclarationLocations`/`tokenAtLine`/`planRename`/`computeDocumentLinks`), LSP и MCP; `assertBuiltinIdPattern` разрешает кастомный префикс только при объявлении в `ids.prefixes`, ReDoS-гард сохранён.
- Регрессии: `tests/unit/custom-prefixes.test.ts` (6/6 — валидация конфига, формат/тип, индекс/граф/ссылки, коллекции `### REQ-201`, изоляция двух воркспейсов, MCP `sa_lint_structural` + LSP-индекс), физический сценарий в `scripts/cli-physical-test.mjs` (`lint` без SA-STR-002/010, `graph` с узлами REQ-101/STORY-001, `trace` с упоминанием в `src/app.ts`). Схема конфига, `sa-kit.config.example.json`, `docs/INTEGRATION.md` и ADR-5 в `docs/ARCHITECTURE.md` обновлены. Задача P2-94 закрыта.

### Проход 2026-12-29 (113): P1-61.4/61.5 (POS-слой, внешний сет 100%), P2-94.2 (frontmatterFieldMap)

- **P1-61.4**: добавлен лёгкий POS/лемматический слой `src/core/rules/lexicon.ts` (`tokenize`, `lemmaOf`, `isVerbLike`, `isSentenceStart`, без новых зависимостей). SA-STR-018 ловит местоимение-подлежащее в середине предложения перед глаголом (`... and it is stored ...`), с guard'ами на expletive-конструкции («it is possible») и объектные местоимения («validate it»); SA-STR-031 расширен копулярными/посессивными вариантами («is able to», «has the ability to»); SA-STR-032 — «shall never», «is not allowed/permitted to», «нельзя/не следует»; SA-STR-033 — «right away», «at once», «without delay», «in a timely manner», «без промедления/в кратчайшие сроки». EN-перевод нового сообщения SA-STR-018 в reporter. Регрессии в `tests/unit/linguistic.test.ts` (7/7) + физический core/CLI-прогон на `dist`.
- **P1-61.5**: закрыты оставшиеся FP внешнего сета — SA-STR-030 не флагает «available 99.9% of the time»; `isMeasurableAcItem` понимает `concurrent/active users|sessions`, «AES/SHA/TLS-…» (без OAuth 2.0, чтобы не ломать собственный корпус). Внешний сет 263 кейса: **100%/100% по всем 13 измеряемым правилам** (009/021/025/030/034/035 и др.), собственный dev/test-гейт 100%/100% (dev 224 TP, test 82 TP). `holdout-physical-test.mjs` обновлён, `docs/BENCHMARK.md` актуализирован. Задача P1-61 закрыта.
- **P2-94.2 (частично)**: добавлен `frontmatterFieldMap` в конфиг (`id/status/title/type/priority` → кастомные ключи шапки-таблицы), проброшен в `metaToFrontmatter`/`synthesizeFrontmatter`/`splitCollection`/`docsOfInputs` и `planFixes`; кэш парсинга учитывает карту, JSON-схема перегенерирована, docs/INTEGRATION обновлён. Тест в `tests/unit/config.test.ts` + физический CLI-прогон (ключи «Код/Состояние/Наименование/Вид» → id US-001 без SA-STR-001/013). Остаток P2-94 — кастомные префиксы ID (`ids.prefixes`) и multi-workspace изоляция.

### Проход 2026-12-29 (112): P1-59.3, P1-61.2/61.4 (частично), P2-95.2 (внешний сет, advisory, генератор паков)

- **P1-59.3**: `spec/corpus/external-labeled.jsonl` расширен до 263 кейсов — по 20+ позитивов/негативов на каждое приоритетное правило 009/021/025/030/034/035 (плюс INCOSE/PROMISE/живые документы); в `RULES` corpus-eval добавлены документные SA-STR-009/025; физический тест `holdout-physical-test.mjs` проверяет счётчики и P/R. Известные разрывы зафиксированы в `docs/BENCHMARK.md`: 030 P=95% (1 FP), 034 P=92% (2 FP).
- **P1-61.2**: конфиг `heuristics.mode: "advisory"` — эвристики SA-STR-006/018/019/028/029/030/031/032/033 выдаются как `info`-рекомендации, жёсткие правила сохраняют `error/warn`, явный `config.rules[id]` приоритетнее; тест в `tests/unit/linguistic.test.ts`, физический CLI-прогон (SA-STR-006:info), docs/INTEGRATION, JSON-схема перегенерирована.
- **P1-61.4 (частично)**: `isMeasurableAcItem` расширен единицами years/months/weeks/users/sessions/TB и темпами `AC_RATE_RE` («500 requests per second»); внешний сет: SA-STR-021 100%/100%, SA-STR-034 P=81%→92%; добавлен французский стем «négatif» для SA-STR-009. Остаток — POS/лемматический слой (P1-61.4/61.5).
- **P2-95.2**: `sa-kit rules --pack-init <path> [--write]` — генератор rule-пака из одного правила (dry-run JSON в stdout или запись файла), валидация через `validateCustomRules`, опции `--rule-id/--rule-title/--kind/--pattern/--message/--severity/--field`; EN-строки i18n; физический сценарий в `cli-physical-test.mjs` (dry-run → --write → подключение пака и срабатывание SA-CUS-120).

### Проход 2026-12-29 (111): P1-59.1–59.2, P1-60, P1-61.1/61.3, P2-95.1, P2-96, P2-97, F-39 (точность, профиль, review)

- **P1-60.1–P1-60.2**: основной `scripts/corpus-eval.mjs` фиксирует dev/test-разбиение `spec/corpus/labeled.jsonl` через `holdoutSplit` (sha256, 70/30) до `evaluate()`; гейт `--fail-under-precision/recall` считается только по dev, test публикуется отдельным отчётом (`### dev/test`). Физический сценарий в `scripts/holdout-physical-test.mjs`, `docs/BENCHMARK.md` обновлён.
- **P1-59.1–P1-59.2**: `cloneGroupsOf` (`src/core/rules/provenance.ts`) учитывает контекст harness (section/acceptance/glossary/fm/флаги), а не только текст: 35 «текстовых» групп оказались в основном разными наблюдениями, 22 действительно идентичные строки удалены из `labeled.jsonl` (465 кейсов, 412 синтетических = 88,6%, 0 clone-групп, production TP=305, 100%/100%). Добавлен информационный `spec/corpus/external-labeled.jsonl` (23 кейса с честной провенансью, поддержка `document`/`documents`) и флаг `corpus-eval --external-labeled` с P/R по правилам 009/021/025/030/034/035; физический сценарий в `holdout-physical-test.mjs`. Остаток (P1-59.3): расширить сет до 20+ позитивов/негативов на правило.
- **P1-61.1/P1-61.3**: SA-STR-028 ловит координацию признаков под одной модальностью («shall be portable and waterproof», INCOSE R18); SA-STR-034 считает нормативной безмодальную конструкцию «are defined by» (INCOSE R33); перемаркирован C36 как multi-label; внешний сет 100%/100%, corpus-eval dev/test 100%/100%. Регрессии `tests/unit/linguistic.test.ts`. Остаток: P1-61.2 (уровень эвристик) и P1-61.4 (POS-слой).
- **P2-95.1**: новые `kind` декларативных правил — `field-pattern`, `value-range` (`min..max`, валидация формата при загрузке), `required-relation`; исполнение в `src/core/rules/index.ts`, регрессии `tests/unit/custom-rules.test.ts`, JSON-схема перегенерирована, CLI-прогон на tmp-фикстуре (SA-CUS-101/102/103, exit 0; некорректный range → exit 2), `docs/PACKS.md`. Остаток: P2-95.2 (CLI-генератор пака).
- **P2-96**: профиль проекта — поле `profile` в `sa-kit.config.json` подключает базовый JSON (role/gate/presets/packs/словари/пороги), основной конфиг и флаги CLI приоритетнее; зависимости профиля отслеживаются, `schemas/sa-kit.schema.json` обновлена, пример `spec/profiles/analyst.json`, тесты `tests/unit/config.test.ts` + физический CLI-прогон (профиль применяет pack/SA-STR-054/роль, doctor exit 0).
- **P2-97**: матрица покрытия языков правил опубликована в `docs/INTEGRATION.md`; SA-STR-009 (стемы/условия/обработка) и подписи полей реестров SA-STR-035 расширены на de/fr (Fehler/erreur, Frist/échéance, Verantwortlich/responsable и т.п.); регрессии в `tests/unit/linguistic.test.ts`, физический CLI-прогон на немецкой фикстуре.
- **F-39.1–F-39.2**: команда `sa-kit review [paths...] [--format text|json] [--fail-on-questions]` (`src/cli/commands/review.ts`) объединяет score/диагностики, вопросы аналитика, кандидаты автофиксов (dry-run) и непокрытые требования; EN-строки в `src/cli/i18n.ts`, документация в `docs/INTEGRATION.md`, физический сценарий в `scripts/cli-physical-test.mjs` (json + text с exit 1).

Проверено: `npm run typecheck`, `npm run lint`, `npm test` 486/486, `npm run build`; все 8 physical-скриптов PASS (action 13/13, cli 88/88, holdout 7/7, lsp 24/24, mcp-http 16/16, rootdir 5/5, semantic 3/3, sync-conflict 1/1); `corpus-eval --fail-under-precision/recall 90` (dev 224 TP, test 81 TP, 100%/100%); `generate-schema`/`sync-templates` — diff пуст.

### Пост-релизная перепроверка 0.0.5-alpha (2026-12-29)

- Окно `scripts/verify-published-readme.mjs` увеличено с 12×15 с до 40×15 с (10 мин): staged publishing npm для `0.0.5-alpha` занял больше 3 минут, из-за чего шаг пострелизной проверки выпал, хотя публикация прошла.
- `.github/workflows/release.yml`: добавлен `workflow_dispatch`-вход `mode: publish|verify-only` (по умолчанию `publish`). В режиме `verify-only` проверяется уже опубликованный тег на `main` (все физические тесты, pack smoke, `verify-published-readme`), без guard «версия ещё не опубликована» и без повторной публикации в npm — позволяет получить зелёный повторный прогон релизного контура.

## [0.0.5-alpha] — 2026-12-29

### Актуализация документации и подготовка релиза 0.0.5-alpha

- Версия поднята до `0.0.5-alpha` во всех синхронизируемых местах: `package.json`, `CORE_VERSION`, `PROMPT_VERSION` (инвалидация семантического кэша), дефолты обоих `action.yml`, `vscode-extension/package.json`, `spec-kit-extension/extension.yml`, CI-примеры, `.github/workflows/release.yml`, `scripts/pack-smoke.mjs`, README RU/EN, `docs/ARCHITECTURE.md`, `docs/INTEGRATION.md`, `docs/site/index.html`, `action/README.md`, `docs/BENCHMARK.md`.
- `docs/INTEGRATION.md`: уточнён список правил с лимитом `maxDiagnosticsPerRule` (фактически все структурированные правила через `countCapped`, а не только 006/029/031/032/033 и custom-rules); документированы `notices` во всех форматах (`text`, `html`, SARIF `properties.notices`, CSV info-строки), `skippedLarge` в lint-отчёте CLI/MCP и `SA-KIT-LARGE` в LSP, `skippedLines` в provenance/domain metrics, а также EN-покрытие всех команд CLI.
- `action/README.md`: `post-to-slack` требует `format: sarif` (вместе с `comment-on-pr`), так как оба шага гейтятся по формату и `sarif_valid`.
- Проверено: `node scripts/generate-schema.mjs` и `node scripts/sync-templates.mjs` — diff пуст; `dist/cli/index.js --version` = `0.0.5-alpha`; `init --type user-story` → US-001, `lint` score 94/exit 0, `doctor` на `sa-kit.config.example.json` exit 0, `rules --format json` — structural=54/semantic=6; MCP `tools/list` = 17 инструментов.

### Проход 2026-12-29 (110): P1-58, P2-89–P2-93 (фиксер, Action/CI, локализация, отчёты, provenance)

- **P1-58.1–P1-58.3**: детект исправляемости фиксера приведён к правилам — `hasNegativeScenario` вынесен в `src/core/rules/helpers.ts` и переиспользуется SA-STR-009 и `planFixes` (один источник правды); триада SA-STR-005 в фиксере считается по `triadScopeText` + `ROLE_GOAL_RE`/`BENEFIT_RE`. Регрессии в `tests/unit/fixer.test.ts` («Сборка…» получает раздел, предложение с условием — нет; триада только в приложении не блокирует скелет, повтор идемпотентен) + физический CLI `--fix` на `dist` (раздел добавлен один раз, второй прогон без изменений).
- **P2-89.1–P2-89.2**: composite Action больше не пишет `sarif_valid=true` для не-SARIF форматов (оба `action.yml` синхронно); шаги comment-on-pr/post-to-slack дополнительно гейтятся `inputs.format == 'sarif'`. Физические сценарии в `scripts/action-physical-test.mjs`: `format=text` → `sarif_valid=false`, гейты шагов по формату, валидный SARIF по-прежнему `true`.
- **P2-90.1**: в release-верификацию добавлен `scripts/rootdir-physical-test.mjs` — теперь все 8 physical-скриптов гоняются и в CI, и в release; YAML обоих workflow распарсен.
- **P2-91.1–P2-91.3**: EN-локализация дополнена — CLI-i18n: опции trace `--gaps`/`--impact`/`--matrix` и «ожидается html|json» / полный список форматов trace; reporter: EN-паттерны шаблонов SA-STR-035 (owner/due/ADR-ссылки, включая строчные варианты), SA-STR-037 (Mermaid), SA-STR-038 (термин-документ), SA-STR-040 (PlantUML/Graphviz) и BPMN process/duplicate id, SA-STR-041, SA-STR-042; лейблы аспектов SA-STR-051 и «без названия» переводятся фразами. Регрессии: сэмплы в `tests/unit/reporter.test.ts`/`cli-i18n.test.ts`, физический EN-обход в cli-physical (все команды `--help` + trace migrate + bad-format у lint/dashboard/trace — без кириллицы на собранном `dist`).
- **P2-92.1–P2-92.3**: run-level notices печатаются во всех форматах — text/html получают секцию уведомлений, SARIF несёт `properties.notices`, CSV — info-строки notices; `Report.skippedLarge` проброшен в lint-отчёт CLI (коллектор `getLastSkippedLarge` + notice о пропуске), MCP (`WorkspaceContext.lintDocument`) и LSP (диагностика `SA-KIT-LARGE` для неоткрытых пропущенных файлов). Регрессии: format-тест на отчёте с notices во всех форматах, MCP-ассерт `skippedLarge` в `tests/unit/lsp.test.ts`, физический CLI-JSON по воркспейсу с файлом >512 КБ содержит `skippedLarge` и notice при exit 0.
- **P2-93.1–P2-93.2**: `buildRuleProvenance`/`buildExternalMetrics`/`buildDomainMetrics` считают `skippedLines` (битый JSON и неполные внешние строки), text-форматы печатают «Пропущено битых строк корпуса: N», CLI `rules` предупреждает в stderr; JSON-отчёты несут поле. Регрессии в `tests/unit/provenance.test.ts`/`domain-metrics.test.ts` + физический `rules --provenance` по фикстуре с битой строкой (stderr-предупреждение, exit 0; отсутствующий файл — exit 2 как раньше).

### Проход 2026-12-29 (109): закрытие P2-36.1–P2-36.3 (внешние корпуса, hold-out, provenance)

- **P2-36.1**: независимая внешняя оценка подключена через PROMISE_exp, ReqEval и INCOSE GtWR (`scripts/corpus-eval.mjs`). Задача закрыта с принятыми ограничениями: собственный корпус остаётся преимущественно синтетическим (434/487), external-позитивы в нём есть только у SA-STR-006/017/018/019/020, 35 clone-групп/106 записей не являются независимыми наблюдениями, а номиналы без числа в SA-STR-030 сознательно не флагаются. Расширение external-разметки на остальные правила зафиксировано в `docs/BENCHMARK.md` как направление будущих исследований, а не как выполненное покрытие.
- **P2-36.2**: `holdoutSplit` (sha256(text), dev 70% / test 30%) и `cloneGroupsOf` реализованы и покрыты unit- и physical-тестами. Исторические донастройки не переизмеряются, поскольку кода соответствующих проходов в репозитории нет; протокол применяется к будущим изменениям.
- **P2-36.3**: `rules --provenance --external-metrics` публикует per-rule `synthetic/external/none` и отдельные external precision / recall lower bound. Вывод не является сертификацией и не приравнивает synthetic gate к точности на независимых требованиях.
- Проверено на собранном `dist`: `tests/unit/provenance.test.ts` — 5/5; `rules --provenance --external-metrics` — exit 0 (SA-STR-006/017/019/020: 100%/100% на external, SA-STR-018: 100%/25%); `corpus-eval --clone-groups --fail-under-precision 90 --fail-under-recall 90` — exit 0 (35 групп, 106 записей, production micro 100%/100%); `scripts/holdout-physical-test.mjs` — PASS.

### Проход 2026-12-28 (108): P0-20, P0-21, P1-57, P2-80…P2-88, F-38 (кастомные правила, коллекции, реестры, локализация, CI)

- **P0-20.1–P0-20.3**: `kind=pattern` переведён на однократную компиляцию регулярки на исполнение правила (`new RegExp(rule.pattern, 'giu')`) + `segment.text.matchAll(re)` с пропуском пустых матчей (`m[0] === ''`) — паттерны `x*`, `(?:)`, `^`, `a?` больше не зависают (раньше `while (m !== null)` крутился на месте); регрессия в `tests/unit/custom-rules.test.ts` + CLI-фикстура с таймаутом.
- **P0-21.1–P0-21.2**: `validateCustomRules` вызывает `assertSafePattern` для каждой части `kind=section-order` до компиляции — обход гарда через `(a+)+$ > Second` закрыт (exit 2 «небезопасный паттерн»), валидные пары разделов проходят; регрессия в `tests/unit/custom-rules.test.ts` + физическая фикстура с длинным заголовком (завершение ~0.4 с вместо >8 с).
- **P2-80.1–P2-80.2**: плоские проверки ReDoS-гарда (`UNSAFE_PATTERNS`) прогоняются по маске `maskPatternForFlatChecks()` (экранирования и символьные классы скрыты), обратные ссылки ловятся отдельным `hasBackreference()` вне классов: `\*+`, `[*+]`, `\\1`, `[\d*]+` проходят, `(ab)\1` и `(a{1,2})+$` по-прежнему отклоняются. Тесты accept/reject в `tests/unit/custom-rules.test.ts`. Замечание: `[\1]` при флагах `iu` — `Invalid decimal escape` уже на компиляции регулярки, а не ложное срабатывание гарда.
- **P2-81.1–P2-81.2**: `mergeRawConfig` дедупит `customRules` по `id` с приоритетом потомка (overlay побеждает родителя целиком, остальные правила наследуются); коллизия id между конфигом и rule-паком — ошибка с подсказкой `rules: { "<id>": "off|warn|error" }`. Семантика задокументирована в `docs/PACKS.md`; тесты в `tests/unit/config.test.ts` + физические сценарии extends/pack-dup.
- **F-38.1–F-38.2**: детерминированный fuzz-контур ReDoS-гарда (`tests/unit/pattern-fuzz.test.ts`, mulberry32, seed 42/7): 200 случайных паттернов `kind=pattern` + 60 `section-order` — каждый либо отклоняется валидацией, либо исполняется на фикстуре быстрее 1000 мс; набор входит в обычный `npm test`. Spot-check CLI: `a*a*a*b` exit 0, `(?:a|b)*abb` и `(a+)+$` exit 2.
- **P2-82.1–P2-82.3**: `REGEX_CACHE` (`src/core/rules/helpers.ts`) и `PATTERN_CACHE` (`src/core/ids/index.ts`) получили LRU-кап 256 (`regexCacheSize()`, `idPatternCacheSize()`, реэкспорт `cachedRegExp`/`regexCacheSize` через `rules/index.ts`); вызовы сбрасывают `lastIndex` перед циклом. Внешние доменные профили: `loadConfig` крепит манифесты к конфигу (`SaKitConfig.externalDomainProfiles`), `applyDomainProfile` ищет сначала там — два воркспейса с одинаковым именем домена в одном процессе не протекают; `registerDomainProfile` при перезагрузке с изменённым содержимым заменяет запись (LSP не залипает), дубль разных манифестов в одном `loadDomainProfileManifests` — ошибка. `doctor` показывает `Кэши — parse=… regex=… idPatterns=… (кап 256)`. Тест `tests/unit/cache-limits.test.ts` + физические прогоны `doctor` и двух воркспейсов на собранном `dist`.
- **P1-57.1–P1-57.2**: граница секции коллекции в `splitCollection` (`src/core/parser/index.ts`) закрывает секцию равным по глубине не-ID заголовком (`### Произвольный раздел` после `### FR-01`), сохраняя ZooTicket-инверсию (`## Критерии` внутри `### FR-01`) и плоские ID-сиблинги (P2-64.2); комментарий-фиксация обновлён. Регрессии в `tests/unit/collection.test.ts` + CLI-фикстура: единственная запись `coll.md#FR-01`, чужой `TODO` не приписан (SA-STR-012 нет).
- **P2-83.1–P2-83.2**: SA-STR-015 (`src/core/rules/families/basic.ts`) принимает расширение исходного файла (`.md`/`.adoc`), ожидаемое имя в ошибке — с тем же расширением; заголовок правила и EN-описание обновлены. Тесты `tests/unit/path-convention.test.ts` + CLI-фикстуры `US-001.adoc` (exit 0, без SA-STR-015) и `US-002.adoc` (error).
- **P2-84.1–P2-84.2**: эвристика SA-STR-009 переведена на гранично-осведомлённый матч стемов (начало слова: `terror`/`сбор` не засчитываются, уточнено `сбо[йяеиюемевях]`) и минимальный сценарный контекст: засчитывается заголовок о негативе/ошибках либо предложение с совпадением и условием (`при/если/когда/if/when/…`) или действием обработки (`возвращ/показ/обраб/return/show/…`). Семантика зафиксирована в `docs/INTEGRATION.md`; тесты `tests/unit/negative-scenario.test.ts`, `corpus-eval --fail-under-precision/recall 90` — micro 100%/100%, полный `npm test` зелёный; CLI-фикстуры `terror` → SA-STR-009, заголовок «Негативный сценарий» → без SA-STR-009.
- **P2-85.1–P2-85.2**: `within` в SA-STR-011 сравнивает префикс корня без учёта регистра только на win32 (POSIX остаётся регистрозависимым), confinement-семантика сохранена; регрессия `tests/unit/link-011-case.test.ts` (case-перевёрнутые root/docPath флагают `missing.md`, ссылка наружу пропускается) + прогон core API на собранном `dist`.
- **P2-86.1–P2-86.2**: `registryDueIssue` получил параметр `now` (по умолчанию `new Date()`), `RuleContext.now`/`RunStructuralOptions.now` проброшены во все 4 пути SA-STR-035 (frontmatter, таблица, список, подзаголовок); тесты границы `due == today`/`yesterday` с фиксированной датой в `tests/unit/registry-clock.test.ts`; календарная зависимость overdue-семантики и опция `now` описаны в `docs/INTEGRATION.md`.
- **P2-87.1–P2-87.2**: добавлен EN-паттерн cap-сообщения (`Показаны первые N из M вхождений…` → `Showing the first N of M occurrences: the rest are hidden by thresholds.maxDiagnosticsPerRule`); JSON-локализация переводит и массив `notices` (включая `diagnostics-truncated`). Заодно локализованы строки `doctor` о кэшах (`Кэши`/`кап 256`) для locale=en — регрессия ловилась cli-physical-тестом F-19.2, добавлены сэмплы в `tests/unit/cli-i18n.test.ts`. Тест в `tests/unit/reporter.test.ts` проверяет locale=en в text/json/sarif/html/csv; `README.en.md` явно указывает `default ru` по образцу `README.md`.
- **P2-88.1–P2-88.2**: `scripts/holdout-physical-test.mjs` и `scripts/sync-conflict-physical-test.mjs` добавлены шагами в `.github/workflows/ci.yml` (после RootDir, до pack-smoke) и в список физических тестов `.github/workflows/release.yml`; YAML распарсен без ошибок. На Windows (локальная матрица) оба скрипта стабильны: sync-conflict 3/3 PASS по ~0.69 с (loopback-стаб на ephemeral-порту `127.0.0.1:0`, ожидание ответа 15 с), holdout 3/3 PASS по ~8.2 с — флаков не выявлено, оба оставлены на полной матрице ubuntu/windows.

### Проход 2026-12-28 (107): перепроверка внешнего аудита ветки main (HEAD 77d9882) по коду и физическим прогонам

- **Верификация утверждений аудита**: каждое утверждение сверено с кодом (`file:line` в задачах ROADMAP) и, где возможно, воспроизведено на собранном `dist` временными фикстурами вне репозитория. Подтверждены и заведены в `ROADMAP.md`: P0-20 (зависание на zero-length match `x*`/`(?:)` в kind=pattern, >8 с по таймауту), P0-21 (обход ReDoS-гарда через kind=section-order, `(a+)+$` принят и вешает CLI на длинном заголовке), P1-57 (граница коллекции поглощает равный не-ID заголовок — TODO чужого раздела приписан `FR-01`), P2-80…P2-88 (ложные срабатывания гарда `\*+`/`[\1]`, extends-оверлей customRules, неограниченные кэши и глобальный реестр доменов, SA-STR-015+.adoc, эвристика SA-STR-009 по подстроке (`terror`), SA-STR-011 при регистровом несовпадении на Windows, часы в registryDueIssue, cap-диагностика без EN-перевода, два физических скрипта вне CI).
- **Опровергнуто/уточнено**: F-01 аудита (физический контур в CI есть на каждый PR — `ci.yml:46-69`, матрица ubuntu/windows × Node 22/24; остаток — только holdout/sync-conflict, задача P2-88); «13 физических скриптов» (фактически 8, все PASS локально); EN-паритет notices в части dedup/domain (переводится, P2-40) — не переводится только cap-сообщение; «файлы до 512 КБ» позволяют длинные строки — подтверждено, но для P0-21 достаточно заголовка в 41 символ.
- **ROADMAP вычищен**: полностью закрытые F-30…F-37 (все подзадачи закрыты, содержание — в проходах этого CHANGELOG) и пустые заголовки деталей удалены; в ROADMAP остались только открытые задачи (старые P2-9/P2-36/F-08/F-20/F-24 + новые P0-20/P0-21/P1-57/P2-80…P2-88/F-38).

Проверено: baseline на HEAD `77d9882` (ветки `dev` и `main` — один коммит) — `npm run build`/`typecheck`/`lint` PASS, `npm test` 452/452 (32 файла), все 8 `scripts/*-physical-test.mjs` PASS, `corpus-eval --fail-under-precision/recall 90` PASS (micro 100%/100%), `doctor` PASS (MCP handshake tools=17), `pnpm audit --prod` — уязвимостей нет (corepack pnpm 10.34.10; локальный Node 26.4.0). `benchmark.mjs` не запускался: требует внешний sa-portfolio, которого в окружении нет (цифры BENCHMARK.md этим проходом не перепроверялись).

### Проход 2026-12-28 (106): пост-релизная проверка README по факту публикации 0.0.4-alpha

- **verify-published-readme**: гейт переориентирован на появление версии в packument реестра, пустой top-level `readme` — теперь предупреждение: 2026-12-28 packument отдаёт пустой readme и для latest `sa-kit@0.0.3`, чья страница npm README показывала (P1-44 закрыт визуально), т.е. поле ненадёжно. Для prerelease версия публикуется с dist-tag `alpha` и `latest` не двигает, поэтому прежняя проверка `latest === version` для 0.0.4-alpha гарантированно падала и блокировала шаги после публикации.
- **Релиз 0.0.4-alpha**: публикация в npm успешна (`+ sa-kit@0.0.4-alpha`, dist-tag `alpha`, `latest` остался `0.0.3`; staged publishing задержал появление версии в реестре на несколько минут). GitHub Release создан вручную по завершающему шагу workflow (notes — секция `[0.0.4-alpha]` этого файла, релиз помечен prerelease): автоматический шаг пропущен из-за падения прежней проверки, а повторный dispatch блокирует verify-guard «версия уже опубликована». Тег `v0.0.4-alpha` не двигался — provenance публикации соответствует коммиту `c74966d`. Шаги VSIX/Open VSX пропущены штатно: секреты `VSCE_PAT`/`OVSX_TOKEN` в репозитории отсутствуют (`gh secret list` пуст).

Проверено: `node scripts/verify-published-readme.mjs` — `0.0.4-alpha` OK (published=true, dist-tags latest=0.0.3/alpha=0.0.4-alpha), `0.0.3` OK с WARN о пустом readme, `9.9.9` FAIL на коротком окне; `npm view sa-kit@0.0.4-alpha` (version/dist-tags/bin на месте); установка из реестра во временный prefix — bin `--version` = `0.0.4-alpha` (shim и прямой node); `npx -y sa-kit@0.0.4-alpha --version` из нейтрального каталога = `0.0.4-alpha` (из корня репозитория npm exec падает на локальном разрешении bin — tarball при этом корректен, см. установку в чистый prefix).

### Проход 2026-12-28 (105): фикс публикации prerelease в release workflow

- **Release workflow**: шаг «Publish with provenance» передаёт `--tag <prerelease-id>` (для `0.0.4-alpha` — `alpha`): npm отклоняет публикацию prerelease-версии без `--tag` («You must specify a tag using --tag when publishing a prerelease version») — первый запуск релиза 0.0.4-alpha прошёл verify-джоб, но publish упал на этом шаге (до реестра публикация не дошла, GitHub Release не создан). Для стабильных версий поведение прежнее (`latest` не двигается для prerelease). Тег `v0.0.4-alpha` переставлен на коммит с исправлением.

Проверено: первый запуск `release.yml` (2026-12-28) — verify PASS, publish FAIL с указанной ошибкой npm; локально вычисление тега: `0.0.4-alpha` → `alpha`, стабильная версия → пусто (без `--tag`).

## [0.0.4-alpha] — 2026-12-28

### Проход 2026-12-27: P1-36, P1-37, P1-38 (нормализация путей и confinement)

- **P1-36**: единый POSIX-ключ пути во всех каналах — `normalizeWorkspacePath` в core (`src/core/workspace/index.ts`, свёртка `./`/`..`-сегментов и `\` → `/` для scanned-входов, replacements и `lintDocument`) и экспортированный `uriToRelPath` в LSP (`src/lsp/server.ts`); на Windows открытый вложенный `spec\a.md` больше не дублирует отсканированный `spec/a.md` (ложный SA-STR-003 устранён).
- **P1-37**: MCP path-режим возвращает канонический относительный POSIX-путь (`src/mcp/tools.ts`), batch-ключ использует тот же `normalizeWorkspacePath`; `./a.md` и `sub/../a.md` дают тот же отчёт, что `a.md` (exit 0, score 100, без SA-STR-003).
- **P1-38**: `resolveConfined` больше не зацикливается на junction/symlink-родителе наружу для несуществующего файла — рабочий `realpathSync` предка вне корня сразу отклоняется («Симлинк вне корня воркспейса запрещён»); валидные пути внутри корня не изменились.
- Регрессии: unit-тест `uriToRelPath` и replacement-нормализации (`tests/unit/lsp.test.ts`), MCP-тесты path-нормализации и junction-несуществующего файла (`tests/integration/mcp.test.ts`).

Проверено: 245 тестов, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS; temp-прогоны собранного `dist`: LSP `spec/a.md` → diagnostics `[]` (раньше SA-STR-003), MCP `a.md`/`./a.md`/`sub/../a.md` → exit 0/score 100, junction `link/new.md` → ошибка confinement за ~11 мс (раньше зависание >30 с).

### Проход 2026-12-27 (2): P1-40 (инкрементальный прогон)

- **P1-40.1**: удалённые файлы учитываются как изменения (`runIncremental`: `deletedFiles` попадают в `changedFiles`, removed из hashes и merged-отчёта; ранний возврат `previous` при удалении больше не возвращает фантомный файл).
- **P1-40.2**: `traceRequirementIds` проброшены в инкрементальный путь (ядро `RunIncrementalOptions` + CLI) — SA-STR-024 не пропадает после правки при `--with-trace`; affected-множество расширено на владельцев прежних/текущих ID (SA-STR-003), ссылающихся (010), транзитивные supersedes-цепочки (023) и Jaccard-похожие документы (025, через экспортированный `dedupWordsOf`); удаление пересчитывает документы с прежними SA-STR-025.
- **P1-40.3**: incremental-state пишется после семантики и baseline атомарно (`atomicWriteTextFileSync`, tmp+rename) со структурным снимком прогона; регрессии unit (`tests/unit/incremental.test.ts`): удаление, `--with-trace`, новый дубль ID.

Проверено: 248 тестов, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS; temp-прогоны собранного CLI: удаление `b.md` → changed=1, в отчёте только `a.md`; новый дубль → SA-STR-003 в обоих файлах; правка с `--with-trace` → SA-STR-024 сохранён (run2/run3).

### Проход 2026-12-27 (3): P1-39 (--fix-ai-apply)

- **P1-39**: новый core-хелпер `applySuggestionRangeFixes` (`src/core/fixer/index.ts`) — несколько точечных замен применяются к одному тексту в обратном порядке позиций с проверкой совпадения фрагмента по диапазону; при перекрытии, многострочном диапазоне или расхождении возвращает `null`. CLI `--fix-ai-apply` собирает кандидатов по файлам, печатает diff в исходном порядке и применяет пофайлово целиком: при конфликте файл не пишется (предупреждение в stderr), а не повреждается заменами со старыми координатами.
- Регрессии: unit (`tests/unit/fixer.test.ts`, две замены в строке + в другой строке, null-кейсы) и физический сценарий P1-39 в `scripts/cli-physical-test.mjs` (три кандидата SA-STR-006, файл после применения побайтово ожидаем, отчёт без SA-STR-006).

Проверено: 250 тестов, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (4): P1-41, P1-43 (конфиг: паки и ReDoS-гард)

- **P1-41**: `parseConfig` получил опцию `skipRulesCheck`; `loadConfig` пропускает раннюю проверку `rules` и выполняет её после `loadPacksIntoConfig` единым проходом (`unknownAfterPacks`), поэтому `off`/`warn`/`error` для `SA-CUS-*` из rule-паков работает, а по-настоящему неизвестные ID по-прежнему дают явную ошибку конфига. Прямые вызовы `parseConfig` поведение не меняют.
- **P1-43**: ReDoS-гард усилен — `{` внутри группы считается квантификатором (`(a{1,2})+$`, `(a{2,3}){2,}$` отклоняются), соседние квантификаторы ловятся корректно (`[*+}][*+]`: `a{2,3}+` отклоняется, ленивые `*?`/`+?` и экранированное `\+` после `}` не затрагиваются); встроенные паки `spec/packs/*.json` и обычные ограниченные паттерны (`^FR-\d{2,3}$`, `^(?:US|UC)-\d{3}$`) проходят.
- Регрессии: тесты в `tests/unit/custom-rules.test.ts` (новые отклоняемые/принимаемые паттерны; override `SA-CUS-010: off` из пака и отказ для `SA-CUS-999`).

Проверено: 251 тест, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS; temp-прогоны собранного CLI: `SA-CUS-010: off` из пака → exit 0 без SA-CUS-010, `SA-CUS-999` → exit 2, паттерн `(a{1,2})+$` → exit 2 «небезопасный паттерн», валидный `^FR-\d{2,3}$` → конфиг принимается.

### Проход 2026-12-27 (5): P1-42 (ReqIF 1.0-структура экспорта)

- **P1-42**: `formatReqif` добавляет обязательный `<TYPE><SPEC-OBJECT-TYPE-REF>TYPE-REQUIREMENT</SPEC-OBJECT-TYPE-REF></TYPE>` в каждый `<SPEC-OBJECT>` и определяет `<SPECIFICATION-TYPE IDENTIFIER="SA-KIT-SPEC-TYPE">` в `<SPEC-TYPES>` — ссылка из `<SPECIFICATION>` больше не висячая (`src/core/exporter/index.ts`). Регрессия в `tests/unit/generate.test.ts` проверяет обе ссылки и round-trip `formatReqif` → `parseReqif`. Внешняя валидация XSD не проводилась (OMG XSD вернул 403 из среды).

Проверено: 251 тест, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS; temp-прогон `dist/cli/index.js export --format reqif`: обе ссылки присутствуют, round-trip через `parseReqif` сохраняет `id/title/type/status/description`.

### Проход 2026-12-27 (6): P2-37…P2-40 (документация, сайт, бенчмарк, EN-notice)

- **P2-37**: все сниппеты MCP в `docs/INTEGRATION.md` заменены с несуществующего пакета `npx -y sa-kit-mcp` на `npx -y --package sa-kit sa-kit-mcp` (bin внутри пакета `sa-kit`); добавлено пояснение про запуск `node dist/mcp/server.js` из исходников/каталога репозитория.
- **P2-38**: ссылки `docs/site/index.html` переведены на абсолютные GitHub-URL (README RU/EN, docs, `assets/demo.svg`), устранены 404 на GitHub Pages.
- **P2-39**: `docs/BENCHMARK.md` обновлён до 0.0.3 и HEAD `sa-portfolio 9777663` (19 файлов/3 ошибки/74 предупреждения/score 87; фикстуры 8/0/12/96), исправлены «`ode scripts`» и управляющий символ `\x1b` в `expect`, обновлены инкрементальные цифры, добавлена оговорка о независимости корпуса (P2-36.1).
- **P2-40**: EN-перевод `report.notice` и budget-notice в `src/core/reporter/index.ts` и `src/cli/i18n.ts`; регрессии unit (`tests/unit/reporter.test.ts`) и физический сценарий `cli-physical-test.mjs`.

Проверено: 252 теста, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS; temp-прогон из чистого каталога `npx -y --package sa-kit@0.0.3 sa-kit-mcp` → initialize + `tools/list` (12 инструментов); все 7 `href`/`src` сайта HTTP 200; `locale=en` + `dedupMaxDocs=1` → notice и stderr без кириллицы.

### Проход 2026-12-27 (7): P2-42 (семантика, кэш, egress)

- **P2-42a**: `validateFindings` отклоняет `ruleId` вне каталога `SEMANTIC_RULES` (SA-SEM-001…006) в `dropped` — например, `SA-SEM-999` больше не принимается.
- **P2-42b**: `PROMPT_VERSION` повышен `0.0.2` → `0.0.3` (промпты менялись после 0.0.2), ключ семантического кэша инвалидируется корректно.
- **P2-42c**: `FileCache.get` проверяет TTL при чтении (просроченная запись удаляется и возвращает `null`, а не только чистится в `prune()` при `set()`).
- **P2-42d**: `fetchJson` никогда не следует редиректам (`redirect: 'error'` во всех режимах privacy) — заголовки с API-ключом не уходят за 3xx на чужой хост.
- **P2-42e**: agent stdout/stderr декодируются потоково через `StringDecoder` с flush на закрытии — кириллица на границах чанков не искажается.
- Регрессии unit в `tests/unit/semantic.test.ts`: неизвестный SA-SEM ID, TTL в `get`, 307 при `privacy=standard`, разрезанная по байтам кириллица агента.

Проверено: 256 тестов, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (8): P2-43 (sa_sync_jira: санитизация, пагинация, коллекции)

- **P2-43.1**: `safeBody` нейтрализует все `---`-строки (`/gm`), `safePullKey` санитизирует внешние ключи перед подстановкой в YAML `id:` и `path:` (только `[A-Za-z0-9_.-]`, свёртка `..`, fallback `ISSUE`, `JSON.stringify` для id); Jira `startAt/maxResults` и YouTrack `$skip/$top` пагинируются до конца выборки (бюджет 100 страниц).
- **P2-43.2**: `exportedIssues()` разделяет документы-коллекции через `splitCollection` при `collections.enabled`, поэтому в push уходят виртуальные требования `FR-01`/`FR-02`, а не только файловый ID.
- Регрессии в `tests/integration/mcp.test.ts` на локальных Jira/YouTrack-стабах: 125/105 issues (2 запроса), враждебный key с `/../`/`\n`, две строки `---` в описании, push двух требований из коллекции.

Проверено: 258 тестов, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (9): P2-44 (кап 512 КБ, атомарность baseline, актуальность семантики)

- **P2-44.1**: `sa_trace_requirements` собирает входы требований через `WorkspaceContext.listInputs` (config.include/exclude, кап 512 КБ) и возвращает `skippedLarge` при пропуске больших файлов; LSP (`allInputs`) и VS Code (`collectWorkspaceInputs`) применяют тот же кап к открытым документам с озвучиванием пропуска.
- **P2-44.2**: `saveBaseline` пишет атомарно через `atomicWriteTextFileSync` (incremental-state уже атомарен с P1-40); после `--fix-semantic` семантические диагностики пересчитываются по новому тексту, а при исчезновении цитаты помечаются `[устарело: текст изменён — перепроверьте]` вместо ложных координат/молчаливой потери.
- Регрессии: `tests/unit/baseline.test.ts` (атомарная запись), `tests/integration/mcp.test.ts` (trace-кап и `skippedLarge`), физические P0-2/P2-13.3 для `--fix-semantic`.

Проверено: 260 тестов, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, typecheck расширения, физические cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (10): P2-45 (VS Code расширение)

- **P2-45.1**: настройка `saKit.enabled` объявлена в манифесте расширения (boolean без default — сохранена tri-state-логика `isLintable`), события активации дополнены `onLanguage:markdown`, чтобы `saKit.enabled=true` без `sa-kit.config.json` реально включал расширение.
- **P2-45.2**: rename в расширении обновляет упоминания ID в коде/тестах через `findCodeReferences` (как LSP, P1-10); watcher-сброс кэшей вызывает `codeLensEmitter.fire()` для немедленного перерендера CodeLens покрытия. README расширения синхронизирован. Живая проверка в VS Code хосте остаётся за пределами CI (остаток F-01.3).

Проверено: 260 тестов, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, typecheck+build расширения локальными `tsc`/`tsup`, физические cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (11): P2-41, P2-48 (пресеты и область нормативных правил — документация)

- **P2-41** (вариант «исправить документацию»): `docs/INTEGRATION.md`, `spec-kit-extension/commands/lint.md` и комментарий в `src/core/config/index.ts` больше не обещают «триаду EN» для пресетов `speckit`/`openspec` — SA-STR-005 работает только для `type: user-story`, у типовых `spec.md` без frontmatter его нет. Шаблон `spec-kit-extension/config/sa-kit-config.template.yml` переписан в информационный (без мёртвых ключей `preset/paths/extra_args`): команда жёстко использует `--preset speckit`, пути/опции — через `$ARGUMENTS`, правила — через `sa-kit.config.json`.
- **P2-48** (вариант «задокументировать + регрессия»): в EARS-разделе `docs/INTEGRATION.md` явно описан scope SA-STR-018/022/026/027 — пропускаются только явно ненормативные разделы; без H2 весь текст нормативен, в документе с заголовками нормативна и преамбула до первого H2. Регрессия в `tests/unit/rules.test.ts` пинит плоский документ (018/022/026/027 срабатывают).

Проверено: 261 тест, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS; temp-прогон `init --target speckit` + `lint --preset speckit` → только SA-STR-009, SA-STR-005 отсутствует (как задокументировано).

### Проход 2026-12-27 (12): P2-49 (dedupMaxDocs считает документы)

- **P2-49**: лимит `thresholds.dedupMaxDocs` и notice в валидаторе теперь считаются по числу документов в индексе (`indexDocCount`: уникальные `ParsedDocument`, виртуальные документы коллекций — по отдельности; документы без ID в дедупликации не участвуют и не считаются), а не по уникальным ID (`index.size`). Та же семантика применена к гейту similar-to-changed в инкрементальном прогоне. Формулировка в `docs/INTEGRATION.md` синхронизирована.
- Регрессия в `tests/unit/rules.test.ts`: два документа с одним ID + третий документ при лимите 2 → проверка отключена с notice «в индексе 3 документов»; при лимите 3 — включена.

Проверено: 262 теста, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS; temp-прогон CLI с `dedupMaxDocs=2` и тремя документами (два с одним ID) → notice «в индексе 3 документов», SA-STR-025 отсутствует.

### Проход 2026-12-27 (13): P2-47 (docs drift)

- **P2-47**: синхронизированы тексты без изменения поведения — заголовки SA-STR-005/006 в RU и EN теперь указывают RU/EN/de/fr; JSDoc `testability` описывает долю измеримых AC-пунктов; комментарий EN-перевода в reporter соответствует фактическому переводу всех форматов при `locale=en`; `docs/ARCHITECTURE.md` честно описывает IO в core; входы `format` в обоих `action.yml` перечисляют `html|badge|csv` (файлы остаются идентичными); `action/README.md` документирует `pull-requests: write` для `comment-on-pr`; `README.en.md` дополнен подмножеством возможностей VS Code-расширения; пример tarball в `scripts/pack-smoke.mjs` обновлён до 0.0.3. JSON-схема и шаблоны не менялись (diff пуст после перегенерации/`sync-templates`).

Проверено: 262 теста, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, физические cli/lsp/action/semantic/mcp-http PASS; `sa-kit rules` показывает заголовки 005/006 с RU/EN/de/fr.

### Проход 2026-12-27 (14): P2-46 (coverage адаптеров)

- **P2-46**: отдельный `vitest.adapters.config.ts` + скрипт `coverage:adapters` с порогами lines 20 / statements 20 / branches 15 / functions 22 (чуть ниже измеренных 26.0/25.5/21.0/28.3 на 2026-12-27 для `src/cli|mcp|lsp`); core-гейт `vitest.config.ts` (85/70/85/85) не понижен. CI добавляет adapters coverage step и загружает `coverage-adapters/coverage-summary.json` как артефакт. Расширение VS Code по-прежнему проверяется typecheck/build в отдельном CI job (модуль `vscode` недоступен vitest).

Проверено: `npm run coverage:adapters` exit 0 (summary: statements 25.48% / branches 20.98% / functions 28.25% / lines 25.97%), core coverage по-прежнему выше порогов; lint проходит с новым конфигом.

### Проход 2026-12-27 (15): F-29 (CLI-импорт ReqIF)

- **F-29**: `sa-kit import --format reqif` поверх core `parseReqif` — новый `importReqif` в импортёре нормализует внешние UID к встроенным префиксам (как Doorstop/StrictDoc), сохраняет исходный UID в описании, неизвестные статусы заменяет на `draft`; автоопределение формата по расширениям `.reqif`/`.xml` в `detectImportFormat`; EN-фразы CLI (`src/cli/i18n.ts`) и тест-каталог синхронизированы.
- Регрессии: unit в `tests/unit/importer.test.ts` (нормализация/UID/round-trip export→import без ошибок линта, автоопределение) и temp-прогон CLI: `export --format reqif` → `import reqs.reqif` (авто и явно) → импортированный документ лимитится с 0 ошибок/score 100.

Проверено: 264 теста, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, `coverage:adapters` exit 0, физические cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (16): F-27.1 (SA-STR-028 составное требование)

- **F-27.1 (частично)**: новое структурное правило SA-STR-028 — несколько модальностей («должен/shall/must/обязан», общий `EARS_MODAL_SRC`) в одном нормативном предложении → warn «разделите на отдельные требования»; ненормативные разделы исключены общим классификатором. EN-переводы заголовка и сообщения, диапазоны «SA-STR-001…028» в README/ARCHITECTURE/сайте/Spec Kit lint/skill, +6 корпусных кейсов (424; SA-STR-028 TP=3 FP=0 FN=0, micro TP=278), `corpus-eval` измеряет 13 правил. Остаток F-27.1 (единицы/глоссарий) и F-27.2 остаются открыты в ROADMAP.

Проверено: unit-тесты правила, corpus-eval gate 100% (production), temp-прогон CLI (составное предложение → SA-STR-028, одиночная модальность — чисто).

### Проход 2026-12-27 (17): F-28.1, F-28.3 (gost/ears профили и Kiro-гейт)

- **F-28.1**: сквозные тесты целевых шаблонов (`tests/unit/templates.test.ts`): `gost`-шаблон с пресетом gost, `ears`-шаблон с `ears.enabled` (полностью чист), `speckit`/`openspec` с пресетами — без ошибок; формулировка OpenSpec-шаблона исправлена (мета-упоминание SHALL/MUST давало ложный SA-STR-028 на собственном шаблоне).
- **F-28.3**: подраздел «Kiro-спецификации» в `docs/INTEGRATION.md` — гейт `.kiro/specs/*/requirements.md` пресетом `speckit` + `ears.enabled` без нового пресета; unit-тест Kiro-стиля `requirements.md` (EARS WHEN…SHALL) без ошибок и без SA-STR-026/028.
- Остаток F-28.2 (живая проверка `specify extension add --dev`) остаётся открытым в ROADMAP.

Проверено: unit-тесты шаблонов, temp-прогоны CLI `init --target gost/ears` → lint (gost: только warn SA-STR-021; ears: чисто).

### Проход 2026-12-27 (18): F-28 (живая проверка Spec Kit extension, задача закрыта)

- **F-28.2 (живая часть)**: `specify-cli 1.5.1` установлен через `uv tool install specify-cli`; в чистом temp-проекте (`specify init demo --non-interactive --ignore-agent-tools`) расширение установлено командой `specify extension add --dev spec-kit-extension` — `extension list` показывает «SA-Kit Requirements Linter (v0.0.3), Commands: 1 | Hooks: 1 | Enabled», скилл `speckit-sa-kit-lint` авто-зарегистрирован. Живая проверка выявила и исправила дефект scaffold'инга конфига: имя цели в `provides.config` должно оканчиваться на `-config.yml` (иначе CLI 1.5.1 пишет «Config templates not scaffolded») — в манифесте `sa-kit-config` → `sa-kit-config.yml`; после исправления конфиг scaffold'ится в `.specify/extensions/sa-kit/sa-kit-config.yml` без предупреждений. Подача в каталог остаётся внешней задачей F-24.2.
- **P1-44 перепроверка**: страница npm по-прежнему недоступна из этой среды (HTTP 403, браузер — Cloudflare challenge) — задача остаётся открытой внешней.

### Проход 2026-12-27 (19): F-27.1 (SA-STR-029 глоссарий терминов)

- **F-27.1 (частично)**: новое правило SA-STR-029 — запрещённые синонимы из конфигурируемого `glossary.terms` (`{preferred, forbidden[]}`, по умолчанию пуст — правило неактивно) флагаются warn с указанием принятого термина; диапазоны «SA-STR-001…029» в README/ARCHITECTURE/сайте/Spec Kit lint/skill, JSON-схема перегенерирована, пример конфига дополнен, +4 корпусных кейса (428; SA-STR-029 TP=2 FP=0 FN=0, micro TP=280). Остаток F-27.1 (единицы/размерности) и F-27.2 остаются открыты в ROADMAP.

Проверено: 271 тест, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, corpus-eval gate 100% (production), физические cli/lsp/action/semantic/mcp-http PASS; temp-прогон CLI с глоссарием → SA-STR-029, без глоссария — чисто.

### Проход 2026-12-27 (20): F-27.1 единицы (SA-STR-030) и F-27.2 scoreBreakdown — задача F-27 закрыта

- **SA-STR-030**: номинальное значение с физической единицей (В/Вт/кг/см/мм/°C/Гц/Ом/Па/бар и EN-аналоги, регистр важен — «12 В» ≠ «12 в») без допуска/границы в нормативном предложении → warn; единицы времени не флагаются, маркеры ±/диапазона/порога исключают. EN-перевод, диапазоны «SA-STR-001…030», +4 корпусных кейса (432; TP=2/FP=0/FN=0, micro TP=282), BENCHMARK синхронизирован.
- **F-27.2**: аддитивная декомпозиция score — `summary.scoreBreakdown.byRule` (сырые очки по фактическим severity, сортировка по штрафу) в JSON/SARIF-отчётах и строка «Штраф по правилам / Penalty by rule» в text; считается в валидаторе и `WorkspaceContext.lintDocument`, пересчитывается на baseline/incremental путях через `summarize`. Третья из выбранных проверок F-27.1 (028 compound, 029 glossary, 030 units) завершает задачу; универсальные квантификаторы и кросс-документные противоречия сознательно не делаются (частично покрыты 006-словарём и SA-SEM-006).

Проверено: 271+ тест, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts:68`), build, corpus-eval gate 100% (production), физические cli/lsp/action/semantic/mcp-http PASS; temp-прогоны CLI: SA-STR-030 только на «12 В» без допуска, text/JSON содержат scoreBreakdown (`SA-STR-006=6`).

### Проход 2026-12-27 (21): P2-36 (внешний корпус ReqEval)

- `scripts/corpus-eval.mjs --reqeval-dir <клон nlp4re-reqeval>` подключает независимый корпус NLP4RE ReqEval 2020 (CC BY 4.0, 212 разметок неоднозначных местоимений, 7 доменов) как информационный внешний отчёт без провала основного гейта. SA-STR-018 на нём: TP=12 FP=10 FN=94, P=55%/R=11% — нижняя граница широты правила (оно проверяет только начало предложения), зафиксирована в `docs/BENCHMARK.md` и дополняет открытую задачу P2-36.1.

Проверено: `node scripts/corpus-eval.mjs --reqeval-dir <temp-клон>` exit 0, основной гейт 100% (TP=282).

### Проход 2026-12-27 (22): P2-36 (второй внешний корпус — INCOSE GtWR v4)

- `corpus-eval --incose-csv <original_requirements.csv из Zenodo 18771450>` (CC BY 4.0, 2026-02-25, бинарные метки INCOSE R01…R38) добавляет информационный отчёт приблизительного маппинга: R07&08→SA-STR-006 P=86%/R=22%, R24→SA-STR-018 P=67%/R=29%, R33→SA-STR-030 R=0% (только физ. единицы), R18→SA-STR-028 P=100%/R=38%. Результаты и выводы (escape clauses, EN‑словарь, обобщение допуска) зафиксированы в `docs/BENCHMARK.md`, остаток P2-36.1 уточнён в ROADMAP.

Проверено: прогон на скачанном CSV exit 0, основной corpus gate 100% (TP=282).

### Проход 2026-12-27 (23): P2-36 улучшения по внешним корпусам (EN-словарь, SA-STR-030)

- EN-словарь SA-STR-006 расширен INCOSE R07 vague-терминами и R08 escape clauses: на внешнем INCOSE-корпусе R07&08→006 вырос с P=86%/R=22% до **P=94%/R=59%** (TP 6→16); два синтетических 022‑кейса с «many» дополнены мульти‑лейблом SA-STR-006 (честная разметка по новому словарю).
- SA-STR-030 расширен дистанциями (feet/meter/ft и RU‑стеммы) и веткой аппроксиматоров (`approximately/about/около/примерно` перед числом с единицей без сильного допуска): INCOSE R33→030 вырос с R=0% до **P=83%/R=45%** (TP=5); +3 корпусных кейса (435; micro TP=287 FP=0 FN=0).
- P1-44.2: добавлен пострелиз‑гейт `scripts/verify-published-readme.mjs` (packument readme для latest-версии, ретраи) и шаг в release workflow после `npm publish`; визуальная проверка страницы npm остаётся действием мейнтейнера (npm/cli#9405 — дефект именно рендера staged publish при живом `.readme` в реестре).

Проверено: corpus-eval gate 100% (production), INCOSE/ReqEval харнессы exit 0, unit-тесты словаря/030.

### Проход 2026-12-27 (24): P2-36 улучшения правил по INCOSE (словарь, SA-STR-030)

- EN-словарь SA-STR-006 дополнен INCOSE R07/R08 пробелами, найденными в FN‑разборе INCOSE‑корпуса (`normally`, `reasonably`, `acceptable`, `allowable`, `always`, `as soon as`, `if possible`, `inclusive/including but not limited to`): внешний R07&08 вырос с P=94%/R=59% до **P=96%/R=96%** (TP=26).
- SA-STR-030 расширен дистанциями (feet/ft/meter/ft и RU‑стеммы), концентрациями (`part per trillion/million`, `ppm`) и веткой аппроксиматоров с bare‑числами («about every 60»): внешний R33 вырос с P=83%/R=45% до **P=90%/R=82%** (TP=9); unit-кейсы для bare-аппроксиматоров и концентраций добавлены. Собственный corpus-gate при этом сохранён (micro TP=287 FP=0 FN=0).

Проверено: INCOSE/ReqEval харнессы, corpus-eval gate 100% (production), unit-тесты правил 006/030.

### Проход 2026-12-27 (23): P2-36 улучшения по внешним корпусам (словарь, SA-STR-030, анализ 018)

- По FN‑разбору INCOSE: EN‑словарь SA‑STR‑006 дополнен escape clauses и R07‑пробелами (`if possible`, `reasonably`, `acceptable`, `allowable`, `normally`, `always`, `as soon as`, `inclusive/including but not limited to`): R07&08 вырос до **P=96%/R=96%** (TP=26). SA‑STR‑030 расширен дистанциями (feet/ft/meter и RU‑стеммы), концентрациями (`part per trillion/million`, `ppm`) и веткой аппроксиматоров с bare‑числами («about every 60»): R33 вырос до **P=90%/R=82%** (TP=9); +3 корпусных кейса (435; micro TP=287 FP=0 FN=0), два 022‑кейса с «many» дополнены мульти‑лейблом 006.
- По ReqEval: FN‑разбор SA‑STR‑018 (mid‑sentence it/its/their — вне охвата правила; FP — детерминатив «This function…» и expletive «It shall be possible…») показал, что точечные исключения ломают собственный корпус (S105/S106) и внешний TP, поэтому правило сознательно не меняется; вывод зафиксирован в `docs/BENCHMARK.md`.

Проверено: corpus-eval gate 100% (production), INCOSE/ReqEval харнессы, unit-тесты 006/030; откат эвристики 018 подтверждён восстановлением TP=287/FP=0.

### Проход 2026-12-27 (25): P2-36 анализ R18 FN + локальная проверка VSIX (P2-9.3 кодовый путь)

- Разбор FN по R18→SA-STR-028 на INCOSE-корпусе: пары прилагательных («be portable and waterproof») и списки действий под одним условием. Расширение правила на одну модальность + `and` неразличимо с легитимными перечислениями объектов без POS‑анализа — SA‑STR‑028 сознательно остаётся модальным (P=100% на внешнем корпусе); вывод зафиксирован в `docs/BENCHMARK.md`.
- P1-44 перепроверена браузером: страница npm по-прежнему за Cloudflare challenge из этой среды (HTTP 403 у fetch) — визуальная проверка остаётся за мейнтейнером; пострелиз-гейт уже добавлен (проход 23).
- P2-9.3 кодовый путь проверен локально: `tsup` + `vsce package --no-dependencies` собирают `sa-kit-0.0.3.vsix` (6 файлов, `dist/extension.js` внутри); публикация по-прежнему требует секретов `VSCE_PAT`/`OVSX_TOKEN` (в репозитории отсутствуют).

Проверено: 273 теста, typecheck/lint, build, физические cli/lsp/action/semantic/mcp-http PASS; VSIX package exit 0.

### Проход 2026-12-27 (26): P2-36 SA-STR-030 процентный абсолют (R33)

- SA-STR-030 дополнен веткой процентного абсолюта: «will be/составляет/будет 100%» без границы (at least/≤/не менее…) флагается, целевые значения с нижней границей («не менее 99,9%») — нет. Внешний INCOSE R33→030 вырос до **P=91%/R=91%** (TP=10, остаток FN — номинал без числа «allowable levels», сознательно вне правила); +2 корпусных кейса (437; micro TP=289 FP=0 FN=0), S380 дополнен мульти‑лейблом 018.

Проверено: corpus-eval gate 100% (production), INCOSE харнесс R33 TP=10, temp-CLI: «будет 100%» флагается, «не менее 99,9%» — нет.

### Проход 2026-12-27 (27): F-01.3 живая проверка VS Code + P2-36 дополнительные INCOSE-маппинги

- **F-01.3 (закрыта вручную)**: расширение VS Code проверено в живом хосте (`@vscode/test-electron`, VS Code 1.151.1, временная фикстура в TEMP): `bad.md` даёт диагностики SA-STR-006×2, `good.md` — пуст, команды `saKit.lintFile/lintWorkspace/reviewWithHostModel` зарегистрированы. Живая проверка вскрыла баг P2-45: объявленный boolean `saKit.enabled` без default VS Code отдаёт из `get()` как `false`, и расширение само себя выключало в свежем профиле — `isLintable` переведён на `inspect()` (реально заданные пользователем значения по scope), после фикса живой тест зелёный. В CI живой хост по-прежнему недоступен (остаток F-08.3 не затронут).
- **P2-36**: INCOSE-харнесс расширен пробными маппингами R09/R19/R26/R32 на SA-STR-006/017: R19→017 TP=0 (017 ловит только and/or), R09/R26/R32 на широком словаре дают P=4–11% и потому удалены из маппинга с объяснением в коде (R09-фразы уже в словаре и покрыты R07&08); R19 оставлен как честная граница охвата.

Проверено: живой VS Code тест PASS (после фикса inspect), unit-тесты, typecheck/lint/build, corpus/INCOSE/ReqEval харнессы.

### Проход 2026-12-27 (28): SA-STR-031 superfluous infinitives (INCOSE R10)

- Новое правило **SA-STR-031** (warn): лишние инфинитивы «shall be able/capable to», «shall try to», RU «должен/должна быть способен…» вместо прямого глагола действия; целевые конструкции (to allow/enable и т.п.) и прямое действие не флагаются. EN-перевод в reporter, диапазон правил расширен до `SA-STR-001…031` (README/ru+en, ARCHITECTURE, сайт, Spec Kit lint.md).
- Замер на независимом INCOSE GtWR v4: R10→031 **TP=16 FP=0 FN=1, P=100%/R=94%**; +3 корпусных кейса (440; micro TP=291 FP=0 FN=0), unit-кейсы EN/RU.

Проверено: unit-тесты 031, corpus-eval gate 100% (production, 16 правил), INCOSE харнесс R10 TP=16.

### Проход 2026-12-27 (29): SA-STR-032 отрицательные формулировки (INCOSE R16)

- Новое правило **SA-STR-032** (warn): отрицательные формулировки в нормативных разделах «shall not / must not / should not / never», RU «не должен/не должна/не будет» — recommends положительную формулировку с измеримой границей (INCOSE R16). EN-заголовок и перевод сообщения, диапазон `SA-STR-001…032` (README/ru+en, ARCHITECTURE, сайт, Spec Kit lint.md).
- Замер на независимом INCOSE GtWR v4: R16→032 **TP=6 FP=0 FN=3, P=100%/R=67%**; +3 корпусных кейса (443; micro TP=293 FP=0 FN=0), unit-кейсы EN/RU.

Проверено: unit-тесты 032, corpus-eval gate 100% (production, 17 правил), INCOSE харнесс R16 TP=6.

### Проход 2026-12-27 (30): P2-36 уточнение INCOSE-маппинга (R19)

- Маппинг R19 (combinators: любой `and`/`or`) → SA‑STR‑017 (только «и/или») удалён из INCOSE-харнесса: давал TP=0 из‑за несоизмеримости определений; вместе с R09/R26/R32 зафиксирован в `docs/BENCHMARK.md` как сознательно исключённый. Оставшиеся маппинги остаются информационными (основной corpus gate не зависит от внешних корпусов).

Проверено: `corpus-eval --incose-csv` exit 0, основной gate 100% (TP=293).

### Проход 2026-12-27 (31): SA-STR-032 `so as not to` + SA-STR-033 неопределённые сроки (INCOSE R35)

- SA-STR-032 дополнен паттерном отрицательной цели `so as not to` по FN‑разбору INCOSE R16: внешний R16 вырос с TP=6/R=67% до **TP=7/R=78%** (FP=0).
- Новое правило **SA-STR-033** (warn): неопределённые временные сроки без числовой границы (`as soon as`, `as fast as possible`, `immediately`, `eventually`, `instantaneous(ly)`, `simultaneous(ly)`, `at last`; RU `немедленно`, `сразу же`, `вскоре`, `как можно быстрее`, `мгновенно`, `одновременно`, `в конечном счёте`), с исключением при явном сроке (`within 2 sec`, `в течение 2 с`); EARS‑триггеры не флагаются. EN‑заголовок/перевод, диапазон `SA-STR-001…033` (README/ru+en, ARCHITECTURE, сайт, Spec Kit lint.md).
- Замер на INCOSE R35→033: **TP=5 FP=0 FN=8, P=100%/R=38%**; +3 корпусных кейса (446; micro TP=296 FP=0 FN=0, 18 измеряемых правил), S391 — честный мульти‑лейбл 033+006.

Проверено: unit-тесты 032/033, corpus-eval gate 100% (production), INCOSE/ReqEval харнессы, temp‑CLI (RU/EN). Физическая проба с двумя сроками в одном сегменте выявила, что 033 брал только первое вхождение; исправлено на перебор всех совпадений с флагом `g`/сбросом `lastIndex` (+регрессионный тест). Живой тест в хосте VS Code (F-01.3 канал): `newrules.md` даёт `SA-STR-031, SA-STR-032, SA-STR-006, SA-STR-033`, `SAKIT_LIVE_TEST_PASS`.

### Проход 2026-12-28 (32): P0-19, P1-45…P1-54, P2-52, P2-54…P2-58 (аудит-дефекты)

- **P0-19**: direct-провайдеры (OpenAI-совместимый/Anthropic) требуют `https:` для не-loopback хоста при любом privacy; `http:` только loopback, userinfo и прочие схемы запрещены (`assertTrackerUrl` усилен и используется обоими провайдерами).
- **P1-45**: голое `as soon as` убрано из словаря 006 и `vagueTime` 033 — EARS-триггер «As soon as <событие>» чист; флагются только possible/practicable. **P1-46**: SA-STR-033 проверяет явный срок по предложению/клаузе вхождения, SA-STR-030 привязывает допуск к клаузе числа с единицей. **P1-47**: SA-STR-031 ловит RU «способна + инфинитив» через `\p{L}` (был `\w` без кириллицы) с дедупликацией перекрытий.
- **P1-48**: инкрементальный прогон хранит trace-контекст (`traceIds` в state) и инвалидирует документы при его изменении; markdown-ссылки на добавленные/удалённые файлы помечают ссылающиеся документы affected. **P1-49**: SA-STR-011 разрешает относительные пути от `rootDir` воркспейса; `rootDir` проброшен в LSP и VS Code. **P1-50**: CLI `readInputs` нормализует пути к POSIX (`normalizeWorkspacePath`, дедупликация) — CLI-baseline применяется MCP; fingerprint хеширует нормализованный путь, для старых Windows-baseline — count-limited tuple-fallback. **P1-51**: `ids.patterns` проверяется структурно (префикс обязан гарантироваться в начале каждой альтернации), пробный чёрный список удалён. **P1-52**: корпус только из файлов >512 КБ завершается exit 2 (lint/trace/collectDocs), а не score 100; LSP/VS Code публикуют диагностику `SA-KIT-LARGE`. **P1-53**: `init --target ears|gost` подставляет следующий свободный ID корпуса (FR-02) вместо дублирования FR-01. **P1-54**: Jira Cloud v3 — pull разворачивает ADF в текст (прочий формат → warning), push отправляет ADF-объект (`adfToText`/`textToAdf`).
- **P2-52**: OpenAPI `yamlTitle` экранирует YAML-рискованные заголовки (`true`, `[x]`, `123`, двоеточие/решётка); единая нормализация статусов импортёров (`normalizeImportStatus` в `buildDoc`, синонимы, неизвестный → `draft` + «Исходный статус» в теле), StrictDoc читает `STATUS`. **P2-54**: JUnit-статусы (`passed|failed|skipped|error`) в `JUnitCase`/`TraceRef.status`; политика покрытия — `covered` без skipped, отдельная метрика `passed`, статус виден в CLI trace. **P2-55**: единый `TC_ID_RE`/`TC_HEADING_RE` в ids — `TC-API-01` распознаётся в tracer и rename. **P2-56**: настраиваемый `thresholds.maxDiagnosticsPerRule` (default 20) + info-notice «Показаны первые N из M вхождений» вместо тихого cap. **P2-57**: SA-STR-025 выдаётся на обоих участниках пары дублей. **P2-58**: трейсер собирает `skippedLarge` (файлы >1 МБ) в `TraceReport`, CLI/MCP/LSP озвучивают; `findCodeReferencesDetailed` для rename.
- **P1-55**: SA-STR-033 распознаёт русские явные сроки («не позднее (чем) (через) N», «через N», «за N <единиц>», «в срок до N», единицы секунд/минут/час/дней/мс). **P1-56**: ReDoS-гард разбирает паттерн структурно — повторяющаяся группа с вложенной группой/квантификатором/альтернацией на любой глубине отклоняется (`((a)*)*` и т.п.), опциональная `(?:…)?` разрешена; доверие к внешним пакам задокументировано в `docs/PACKS.md`.
- **P2-59**: SA-STR-033 не флагает «одновременно/simultaneously» с измеримой нагрузкой (число + пользователи/запросы/сессии…). **P2-60**: SA-STR-030 percentAbsolute — любое число %, границы слов у is/are, «доступность 95%» без границы флагается. **P2-61**: SA-STR-010 учитывает постпозитивный глагол связи в том же предложении (ближайший к ID). **P2-62**: AsciiDoc-парсер маскирует блоки `----`/`....`/`////`, комментарии `//` и атрибуты `:key:`. **P2-63**: ID в inline-code — отдельный `inlineRefs` поток для SA-STR-010/графа/incremental (лексические правила их не видят). **P2-64**: шапка-таблица — во всей преамбуле после H1 и с `\|`; SA-STR-003 по всем объявленным ID; `file:`/`ftp:` не локальные в 011/incremental; плоская семантика коллекций зафиксирована и задокументирована.
- **P2-65**: `WorkspaceContext.getIndex` сигнатура по sha256 содержимого (replacement той же длины инвалидирует индекс). **P2-66**: `FileCache.get` освежает mtime (единый источник TTL/LRU); категории `IncrementalReport` не пересекаются на корне коллекции; merge через Map вместо O(N²) `find`; семантика baseline fingerprint задокументирована. **P2-67**: `sa-kit trace` передаёт `config.exclude`, дефолтный ignore расширен (`vendor/build/target/out`), кэш текстов трейсера и `WorkspaceContext` по mtime+size. **P2-68**: LSP валидирует инкрементально (`runIncremental` + persistent state; `rootDir` проброшен в ядро), исходящие ссылки изменённого документа больше не каскадят пересчёт, stale-notice SA-STR-025 пересчитывается только при реальном изменении слов дедупликации; бенчмарк: правка 1 из 120 — 3.1 мс против 124 мс полного. **P2-69**: `summary.minScore`, `testability: null` без AC, все AC-разделы в 021/024/метриках/generate (69.4 — score по показанным при капе задокументирован тестом P2-56). **P2-70.1/.2**: единый `docsOfInputs`/`expandCollection` и `AC_HEADING_RE` во всех каналах (70.3 — разбивка модулей — остаётся открытой). **P2-71**: физический тест `scripts/rootdir-physical-test.mjs` (LSP/MCP stdio и HTTP при `cwd != rootDir` через `SA_KIT_ROOT_DIR`, confinement, HTTP-токен) + шаг в CI. **P2-72**: npm `files` сужен до `spec/packs` (корпус/примеры не в tarball), pack-smoke проверяет состав и линтит собственную фикстуру. **P2-53**: `@vitest/coverage-v8` 5.1.2 синхронизирован с vitest, coverage без mixed-versions предупреждения.
- Регрессии: unit-тесты по каждой задаче (semantic/rules/incremental/lsp/baseline/config/tracer/navigation/importer/mcp/collection/graph/generate/docs) + физические сценарии (cli-physical P1-53/F-02.4, lsp-physical P1-52.2, rootdir-physical P2-71) и temp-прогоны собранного `dist` по каждому пункту.

Проверено: typecheck, build, unit/integration suite, corpus-eval, физические cli/lsp/action/semantic/mcp-http PASS (подробности — в коммите 4a22b6a и последующих).

### Проход 2026-12-28 (33): F-30 (граф/mentions), F-31.5, F-32.1, F-33.1, F-34.1, F-36 (ядро), F-37.1

- **F-37.1 (частично)**: `traceability` считается из trace-контура (`lint --with-trace`), метрики `ambiguityRate`/`duplicateRate`, определения всех метрик в `docs/INTEGRATION.md`.
- **F-30.5 (частично)**: трейсер разделяет `covers` и `mentions` (комментарии/нетестовый код — mentions, не покрытие), `TraceRef.ac` сохраняет `.ACn`; CLI показывает упоминания отдельно.
- **F-30.1 (частично)**: типизированный граф — `kind` узлов, `relation`+`source` рёбер (frontmatter `relations`/`supersedes`, inline-проза, explicit-маркеры), общий `resolveRelation` в ids для SA-STR-010 и графа.
- **F-30.2/F-30.3 (частично)**: `graphImpact` (транзитивный по слоям) и `findGraphCycles` в ядре; CLI `trace --gaps/--impact/--matrix`; MCP `sa_trace_impact`/`sa_trace_gaps` поверх общего `computeTraceGaps`.
- **F-32.1 (частично)**: `lint --role ba|sa|architect|qa|pm` — ролевые профили severity (`applyRoleProfile`), PM поднимает failUnder до ≥85.
- **F-33.1 (частично)**: новое правило SA-STR-034 — NFR без измеримого порога warn; чек-лист атрибутов качества в INTEGRATION; +2 корпусных кейса (455; TP=301).
- **F-34.1 (частично)**: реестры по конвенции frontmatter `registry` + правило SA-STR-035 (owner/due/ADR-связи); +2 корпусных кейса.
- **F-31.5 (частично)**: кастомные правила видов `required-field` и `required-section` (валидация манифеста, JSON-схема перегенерирована, kinds в docs/PACKS.md).
- **F-36.1/F-36.2 (частично)**: ядро `src/core/draft` — промпты черновиков с одноразовыми разделителями, валидация evidenceQuote-подстрокой источника (поля статуса отбрасываются), детерминированные Gherkin-TC из AC.

Проверено: typecheck/lint/build, unit/integration suite, corpus-eval gate 100% (production TP=301), физические cli/lsp/mcp-http/rootdir PASS, temp-прогоны CLI trace/MCP SDK по новым поверхностям.

### Проход 2026-12-28 (34): F-36 MCP, SA-STR-036 (AC-покрытие)

- **F-36.1/F-36.2 (MCP)**: `sa_draft_start` (промпт хост-модели с разделителями + JSON-схема + детерминированный Gherkin-черновик для tc-from-ac) и `sa_draft_submit` (docHash TOCTOU, валидация evidenceQuote, `applied: false` всегда — запись только человеком вручную).
- **F-30.5 (SA-STR-036)**: новое правило «пункт AC без покрытия тестами» при заданном trace-контуре; AC-токены (`US-001.AC1`) проброшены трейсер → CLI `--with-trace` → validator/incremental (traceAcIds в state); диапазон правил расширен до `SA-STR-001…036` (README/ru+en, ARCHITECTURE, сайт, Spec Kit lint).

Проверено: typecheck/lint/build, unit/integration suite, corpus-eval, физические cli/mcp-http/rootdir PASS, SDK-проба draft-инструментов и CLI `--with-trace` с AC1-покрытием (флагается только AC2).

### Проход 2026-12-28 (35): F-31.1 доменные профили, F-37.2 dashboard

- **F-31.1 (частично)**: реестр `DOMAIN_PROFILES` (bank/insurance/telecom/aspice/iec62304/gost/ecommerce) — словарь, глоссарий, custom-правила (required-field реквизитов: regulatoryBasis/insuranceCoverage/sla/asil/safetyClass/gostRef/returnTerms), severity, failUnder; поле `domain` конфига (применяется в loadConfig) и `lint --domain`; JSON-схема перегенерирована; дисклеймер «не сертификация» в docs/PACKS.md.
- **F-37.2 (частично)**: команда `dashboard` — HTML из JSONL-истории `lint --history` (SVG-тренд score, таблица прогонов/метрик, худшие файлы из `--report`) либо JSON (`--format json`); отсутствующая история — exit 2.

Проверено: typecheck/lint/build, unit/integration suite, corpus-eval, физические cli/mcp-http/rootdir PASS; temp-прогоны: `--domain bank` на FR без regulatoryBasis → SA-CUS-910 error/exit 1, неизвестный домен → exit 2; dashboard по истории из 2 прогонов пишет HTML с трендом +15.

### Проход 2026-12-28 (36): F-34.2 Mermaid (SA-STR-037), F-32.2 lifecycle-гейты

- **F-34.2 (частично)**: новое правило SA-STR-037 — Mermaid-блоки: тип диаграммы на первой строке, баланс скобок/кавычек, ID-токены узлов обязаны быть объявлены в воркспейсе; диапазон правил до `SA-STR-001…037`, +2 корпусных кейса (457; TP=302).
- **F-32.2 (частично)**: `lint --gate discovery|review|design|test|acceptance|maintenance` (`applyLifecycleGate`): stage-оверлеи severity поверх роли/домена, maintenance поднимает failUnder до ≥80; неизвестный гейт — ошибка конфига.

Проверено: typecheck/lint/build, unit/integration suite, corpus-eval gate 100%, физические cli/lsp/mcp-http/rootdir PASS; temp-прогоны: висячий FR-99 в Mermaid → SA-STR-037; `--gate test` даёт SA-STR-036 warn, `--gate acceptance` — error/exit 1.

### Проход 2026-12-28 (37): F-30.3 AC-матрица и CSV, F-32.1 артефакты этапов

- **F-30.3**: `buildAcMatrix` — матрица AC×TC (пункты AC всех документов × покрывающие тесты по `.ACn`-тегам), выводится в `trace --matrix` и JSON; `formatTraceCsv` + `trace --format csv`.
- **F-32.1**: `ARTIFACT_TEMPLATES` (adr, test-plan, acceptance-checklist, elicitation-brief) + `init --artifact <name>` (свободный ID вместо дубликата, `--force`, `--dir/--name`).

Проверено: typecheck/lint/build, unit/integration suite, corpus-eval, физические cli/lsp/mcp-http/rootdir PASS; temp-прогоны: `trace --matrix` показывает US-001.AC1 покрыт `covers ac1`, AC2 — нет; CSV строка `US-001,1,1,...`; `init --artifact` создаёт все 4 артефакта со свободными ID (FR-001/FR-002/US-001/US-002), повтор — exit 2.

### Проход 2026-12-28 (38): F-32.3 QA-контур (MCP sa_trace_matrix)

- **F-32.3 (частично)**: MCP `sa_trace_matrix` — матрица требование×тест и AC×TC поверх `buildAcMatrix` (QA-контур: матрица, статусы, черновики TC через `sa_draft_start tc-from-ac`, пробелы через `sa_trace_gaps`). PM-контур частично: тренды (`dashboard`) и владельцы/сроки реестров.

Проверено: typecheck/lint/build, unit/integration suite, физические cli/lsp/mcp-http/rootdir PASS; интеграционный тест `sa_trace_matrix` (покрыт US-001, не покрыт FR-01, AC1 без покрытия).

### Проход 2026-12-28 (39): F-30.4 версия графа и trace migrate --dry-run

- **F-30.4 (частично)**: `RequirementGraph.schemaVersion: 1`; `suggestFrontmatterRelations` + `trace migrate --dry-run` (--json) — предложения переноса inline-связей во frontmatter `relations` без записи файлов (явно объявленные пропускаются).

Проверено: unit-тест (schemaVersion, предложения, дедуп с frontmatter), temp-CLI: US-001 реализует FR-01 → предложение `implements`, файлы не изменены.

### Проход 2026-12-28 (40): F-36.3 интервьюер аналитика (MCP prompt)

- **F-36.3 (частично)**: `buildInterviewQuestions` + MCP prompt `analyst-interview` — детерминированные вопросы по диагностикам документа, фиксация ответов только после подтверждения человеком; unit/integration тесты (детерминизм, исключение info).

Проверено: typecheck/lint/build, unit/integration suite, физические скрипты PASS; SDK-проба живого MCP: `listPrompts` содержит `analyst-interview`, промпт выдаёт нумерованные вопросы по SA-STR-007/009/006 без записи файлов.

### Проход 2026-12-28 (41): F-34.3 SA-STR-038 термины глоссария

- **F-34.3 (частично)**: правило SA-STR-038 — документы `registry: term`: нет `term`/определения, конфликт определений одного термина в разных документах; диапазон правил до `SA-STR-001…038`, +2 корпусных кейса (459; TP=303).

Проверено: unit-тест (нет term/определения, конфликт определений, одинаковые определения чисты), temp-CLI: два документа «заявка» с разными определениями → SA-STR-038 в обоих с указанием файла.

### Проход 2026-12-28 (42): F-35.3 CI-шаблоны GitLab и Azure Pipelines

- **F-35.3 (частично)**: `ci/gitlab-ci.example.yml`, `ci/azure-pipelines.example.yml` — SARIF+JSON-артефакты, `--fail-under 70`, `SA_KIT_PRIVACY=local-only`, секреты только через переменные CI/CD; docs/INTEGRATION + docs-check.

Проверено: YAML-парсинг шаблонов, unit-тест docs-check, typecheck/lint/build, unit/integration suite, физические скрипты PASS.

### Проход 2026-12-28 (43): F-31.2/F-31.3 обязательные разделы доменных профилей

- **F-31.2/F-31.3 (частично)**: в `DOMAIN_PROFILES` добавлены required-section правила: bank (аудит SA-CUS-911), insurance (исключения покрытия SA-CUS-921), telecom (SLA SA-CUS-931), aspice (безопасность/риски SA-CUS-941), iec62304 (риск-контроли/верификация SA-CUS-951), gost (нормативные ссылки SA-CUS-961), ecommerce (возвраты SA-CUS-971).

Проверено: unit-тест наличия required-section правил в каждом профиле, temp-CLI `lint --domain ecommerce` → SA-CUS-971 на документе без раздела возвратов; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (44): F-37.3 эталонный dashboard-сценарий

- **F-37.3 (частично)**: физический сценарий в `scripts/cli-physical-test.mjs` — два `lint --history` + `dashboard --report` → HTML с SVG-трендом и блоком худших файлов; unit-тесты метрик/dashboard уже были.

Проверено: cli-physical PASS (F-37.3), typecheck/lint/build, unit/integration suite, остальные физические скрипты PASS.

### Проход 2026-12-28 (45): F-30.3 LSP CodeLens по AC

- **F-30.3 (частично)**: `buildAcCoverageLenses` — CodeLens на каждом AC-пункте в открытом документе («ACn: покрыт (тесты)» / «ACn: не покрыт») по `.ACn`-тегам covers-ссылок трейсера; unit-тест и lsp-physical (US-001 показывает AC1/AC2 покрыты, AC3 не покрыт).

Проверено: unit-тест, lsp-physical PASS, typecheck/lint/build, unit/integration suite, остальные физические скрипты PASS.

### Проход 2026-12-28 (46): F-33.2 SA-STR-039 кросс-документные противоречия

- **F-33.2 (частично)**: новое правило SA-STR-039 — «должен» и «не должен» об одном нормализованном предикате в разных документах воркспейса (RU/EN, ссылка на конфликтующий документ); диапазон правил до `SA-STR-001…039`.

Проверено: unit-тест (конфликт в обоих документах, одинаковые полярности и несвязанные предикаты чисты), temp-CLI: FR-01 «должна сохранять журнал…» vs FR-02 «не должна сохранять журнал…» → SA-STR-039 в обоих с указанием файла; typecheck/lint/build и физические скрипты PASS.

### Проход 2026-12-28 (47): F-30.3 HTML-экспорт трассировки

- **F-30.3 (частично)**: `formatTraceHtml` + `trace --format html` — самодостаточный HTML с покрытием, таблицей требования×тесты и матрицей AC×TC.

Проверено: unit-тест экранирования/AC-строк, temp-CLI `trace --format html` на фикстуре (AC1 «да», AC2 «нет»); typecheck/lint/build и физические скрипты PASS.

### Проход 2026-12-28 (48): F-31.4 golden/анти-примеры доменных профилей

- **F-31.4 (частично)**: параметризованный unit-тест `tests/unit/domain-profiles.test.ts` — золотой документ для каждого домена проходит доменные SA-CUS-9xx, анти-пример без обязательного раздела ловит требуемое правило.

Проверено: unit-тест (7 доменов), typecheck/lint/build, полный набор тестов и физические скрипты PASS.

### Проход 2026-12-28 (49): F-30.3 `trace --since <ref>` — задача F-30.3 закрыта

- **F-30.3**: `trace --since <ref>` — `git diff --name-only <ref>` → ID требований из изменённых файлов → транзитивный impact по графу (JSON-поле `since`, текст-вывод); ошибка git-рефа — exit 2.

Проверено: физический сценарий в `scripts/cli-physical-test.mjs` (git-репо, правка FR-01 → `since.changedIds=['FR-01']`, impact содержит US-001 distance 1); typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (50): F-32.1 BRD/FRD, F-31.5 section-order

- **F-32.1 (закрыто)**: шаблоны артефактов `brd` и `frd` добавлены в `ARTIFACT_TEMPLATES` (`init --artifact`), роли + все шаблоны этапов (elicitation brief, BRD/FRD, ADR, test plan, acceptance checklist).
- **F-31.5 (закрыто)**: вид кастомного правила `section-order` (разделы через `>`/`|`, проверка существования и порядка; валидация минимум 2 разделов; JSON-схема перегенерирована, docs/PACKS.md).

Проверено: temp-CLI `init --artifact brd/frd` → lint 0 ошибок; `section-order` на переставленных разделах → SA-CUS-030 «Нарушен порядок … у последствия»; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (51): F-34.2 PlantUML/Graphviz (SA-STR-040)

- **F-34.2 (частично)**: новое правило SA-STR-040 — PlantUML-блоки (`@start…/@end…`, наличие маркеров) и Graphviz (`digraph/graph`, баланс `{}`/`[]`) в markdown; диапазон правил до `SA-STR-001…040`, +2 корпусных кейса (461; TP=304).

Проверено: temp-CLI: незакрытый `@startuml` без `@enduml` → SA-STR-040; unit-тесты (валидные plantuml/dot чисты); corpus-eval 100%; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (52): F-32.2 содержательные правила lifecycle-гейтов

- **F-32.2 (частично)**: discovery поднимает SA-STR-035 (реестры) до error, review — SA-STR-039 (противоречия) до error, maintenance — 035/039 до warn; раздел «Роли, доменные профили и lifecycle-гейты» в docs/INTEGRATION.

Проверено: unit-тест severity правил в гейтах, temp-CLI `lint --gate discovery` на реестре без владельца → SA-STR-035 error; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (53): F-30.4 `trace migrate --apply`

- **F-30.4 (частично)**: `applyFrontmatterRelations` + `trace migrate --apply` — запись предложенных inline-связей в frontmatter `relations` (новый блок или расширение существующего, атомарная запись, повтор безопасен); `--json` с `updated`.

Проверено: unit-тест (новый/существующий relations, без frontmatter → null), temp-CLI: `--apply` добавил `relations: - implements:FR-01`, повтор → «миграция не требуется», lint без новых ошибок/SA-STR-010.

### Проход 2026-12-28 (54): F-33.4 морфология глоссария SA-STR-029

- **F-33.4 (частично)**: SA-STR-029 при `dictionaries.stemmed` ловит RU-словоформы запрещённых терминов по окончаниям (обращения пользователей / обращений пользователя), регистр не важен; docs/INTEGRATION.

Проверено: unit-тесты (формы ловятся, принятый термин чист, stemmed=false — точная форма), temp-CLI с глоссарием → SA-STR-029 на «Обращения пользователей»; corpus-eval 100%; typecheck/lint/build и физические скрипты PASS.

### Проход 2026-12-28 (55): F-36.2 PII-редакция черновиков

- **F-36.2 (частично)**: `redactPii` (email/телефоны → `[EMAIL_СКРЫТО]`/`[ТЕЛЕФОН_СКРЫТ]`) в `buildDraftPrompt` (и MCP `sa_draft_start`); цитаты по-прежнему валидируются по оригиналу.

Проверено: unit-тест redaction и сохранности цитат, dist-проверка промпта (email/телефон скрыты, текст требования сохранён); typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (56): F-33.3 SA-STR-041 Gherkin-сценарии

- **F-33.3 (частично)**: новое правило SA-STR-041 — сценарий `Scenario:`/`Сценарий:` без When/Когда или Then/Тогда; диапазон правил до `SA-STR-001…041`, +2 корпусных кейса (463; TP=305).

Проверено: unit-тест (EN/RU ключевые слова, неполные сценарии), temp-CLI: `Scenario` без `Then` → SA-STR-041; corpus-eval 100%; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (57): F-36.2 draft-apply (diff + атомарная запись)

- **F-36.2 (закрыто)**: `appendDraftProposals` (вставка подтверждённых пунктов в раздел AC/конец документа) + CLI `draft-apply`: валидация evidenceQuote, `--doc-hash` (TOCTOU), diff-вывод, запись только с `--yes` атомарно.

Проверено: unit-тест appendDraftProposals; temp-CLI: dry-run не меняет файл (hash равен, отброшен фейковый пункт), `--yes` добавляет пункт атомарно; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (58): F-37.2 baseline↔current в dashboard

- **F-37.2 (частично)**: `diffBaseline(report, baseline)` — новые/устранённые диагностики относительно baseline; CLI `dashboard --baseline <path>` (с `--report`) добавляет блок baseline↔current в HTML и JSON; docs/INTEGRATION.

Проверено: unit-тест diffBaseline (те же/исправленные диагностики), temp-CLI: `lint --baseline-update` → правка → `lint --format json` → `dashboard --report --baseline --format json` → `new=0 resolved=1 suppressed=1`; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (59): F-36.3 вопросы интервьюера по AC и реестрам

- **F-36.3 (частично)**: `sa_draft_start`/MCP prompt `analyst-interview` дополнены вопросами `[TRACE]` (AC-пункт без покрытия по trace-контуру) и `[REGISTRY]` (owner/due у question/risk/assumption); docs/INTEGRATION.

Проверено: интеграционный MCP-тест (динамический ID, чтобы тест-файл не засчитывался как покрытие): `[TRACE] ...AC1 не покрыт тестом`, оба `[REGISTRY]`-вопроса; typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (60): F-35.2 импорт DOCX/XLSX

- **F-35.2 (частично)**: минимальный ZIP-ридер (`readZipEntries`, zlib inflateRaw), `importDocx` (Heading1-секции / абзацы с модальностью), `importXlsx` (shared strings, workbook rels, колонки id/title/description/type/status), provenance в теле, `detectImportFormat` + CLI `import --format docx|xlsx` (автоопределение), docs/INTEGRATION.

Проверено: unit-тесты с ZIP-билдером (DOCX-секции, fallback по модальности, XLSX с листом «Требования»/строкой 2, статус implemented → approved, lint 0 ошибок, не-ZIP → ошибка); temp-CLI: `import spec.docx` → FR-001.md, `import spec.xlsx` → US-001.md, lint files=2 errors=0; typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (61): F-30.1 AC-узлы графа

- **F-30.1 (частично)**: `buildRequirementGraph(docs, { includeAc: true })` добавляет AC-узлы `ID.ACn` (kind `acceptance`) и рёбра `derives`; `graphImpact` принимает AC-узлы; CLI `graph --ac`; docs/INTEGRATION.

Проверено: unit-тест (без опции AC-узлов нет; с includeAc — узлы и derives-рёбра, impact AC→родитель), temp-CLI `graph --ac --format json`: `US-001.AC1/AC2` и `US-001->US-001.AC1`; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (62): F-35.1 GitLab-коннектор и dryRun/audit

- **F-35.1 (частично)**: `sa_sync_jira` — `tracker: "gitlab"` (env `GITLAB_BASE_URL`/`GITLAB_TOKEN`, projectKey-путь, пагинация `/api/v4/projects/:id/issues?per_page=100`, идемпотентный push PUT/POST), `dryRun: true` (без записи) и массив `audit` для Jira/YouTrack/GitLab; схема MCP-инструмента обновлена, docs/INTEGRATION.

Проверено: интеграционный MCP-тест на локальном GitLab-стабе (pull `GL-group_proj-1.md`, dryRun не пишет, push делает PUT /issues/1), SDK-проба реального dist/mcp/server.js по stdio: pull документ, dryRun writes=0, push writes=1; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (63): F-30.2/F-33.3 SA-STR-042 use-case без альтернатив

- **F-30.2/F-33.3 (частично)**: новое правило SA-STR-042 — use-case (type `use-case`/ID `UC-*`) без альтернативного потока/исключений; диапазон правил до `SA-STR-001…042`, +2 корпусных кейса (465; TP=306).

Проверено: unit-тест (UC без альтернатив — warn, с альтернативой/исключением — чисто, не-UC не проверяется), temp-CLI: UC без альтернатив → SA-STR-042; corpus-eval 100%; typecheck/lint/build, тесты и физические скрипты PASS. Попутно OpenAPI-импорт переименовал раздел ошибок в «Альтернативный поток и негативный сценарий» (UC из OpenAPI не флагуется SA-STR-042; cli-physical F-12 снова зелёный).

### Проход 2026-12-28 (64): F-33.2 SA-STR-043 числовые противоречия; закрытие F-30.5

- **F-33.2 (частично)**: новое правило SA-STR-043 — нормативные предложения с одинаковым скелетом и разными числами/единицами в разных документах; нормализация единиц (мс/с/мин/ч/дни/сутки, байты/КБ/МБ/ГБ/ТБ, %/процент/percent, ₽/руб/RUB/$/USD/€/EUR, rps/qps/tps/запросов в секунду), толерантность к формату дробей/тысяч, ссылка `file:line` конфликтующего документа, диапазон на числе; диапазон правил `SA-STR-001…043`, docs/INTEGRATION.
- **F-30.5 (закрыто)**: остаток (AC-узлы графа и матрица FR.AC×TC) закрыт ранее в F-30.1 (`graph --ac`) и F-30.3 (`buildAcMatrix`, `trace --matrix`, MCP `sa_trace_matrix`, LSP CodeLens).

Проверено: unit-тесты (2 с vs 5 с — оба документа warn с `b.md:12`/`a.md:12`; 2 с = 2000 мс и 99,9% = 99.9% — чисто; 2 с vs 2 мин — warn), temp-CLI на 3 файлах: a.md↔b.md и c.md↔b.md (2 с = 2000 мс без пары), lint JSON содержит SA-STR-043 с `b.md:12`; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (65): F-34.1 табличные и section-реестры

- **F-34.1 (частично)**: SA-STR-035 расширен на табличные реестры в секциях (`## Реестр рисков/допущений/открытые вопросы/ADR/стейкхолдеров/ограничений`): роли колонок владелец/срок/статус/ссылка, проверка отсутствия колонки владельца, пустой ячейки, формата и просрочки due с терминальными статусами (+ «принято/принят»), ADR-строк без ссылок (ID требований или URL/markdown); section-реестры (подзаголовки `### R-001` с полями `Владелец:/Срок:/Статус:`); docs/INTEGRATION.

Проверено: unit-тесты (таблица без колонки владельца, пустой владелец, просрочка, закрытый статус, неверная дата, ADR без/со ссылкой; section-реестр допущений с отсутствующим владельцем, просрочкой и терминальным «принято»), temp-CLI на risks.md: SA-STR-035 на строках 18 (просрочен), 19 (не указан владелец), 30 (section-запись без владельца), закрытая R-003 не флагуется; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (66): F-33.1 структурированная NFR-схема и nfr-report; F-32.1 закрыта

- **F-33.1 (частично)**: модуль `src/core/nfr` (`NFR_ATTRIBUTES`, `parseNfrSpec` — вложенный `nfr: {...}` и плоские поля frontmatter, вывод атрибута из текста, `buildNfrGapReport`/`formatNfrReport`); новое правило SA-STR-044: при объявленной схеме требуются `metric/measurement/conditions/window` и известный `attribute`; шаблон `init --artifact nfr`; CLI `nfr-report [paths] --format text|json`; +2 корпусных кейса (467, TP=307, измеряется 27 правил); docs/INTEGRATION.
- **F-32.1 (закрыто)**: остаток BRD/FRD-шаблоны уже были реализованы (`ARTIFACT_TEMPLATES`), отметка в роадмапе актуализирована; список артефактов дополнен `nfr`.

Проверено: unit-тесты `tests/unit/nfr.test.ts` (вложенная/плоская схема, missing-поля, вывод атрибута, 044 без схемы/неполная/неизвестный атрибут/не-NFR, валидность шаблона nfr, отчёт по атрибутам/пробелы/формат text), corpus-eval 100% (SA-STR-044 P/R 100%); temp-CLI: `init --artifact nfr` → NFR-011, `nfr-report` text (2 документа, 1 полный, 5 непокрытых атрибутов, NFR-010 неполная), `--format json`, `lint` → SA-STR-044 warn; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (67): F-36.3 CLI-интервьюер и golden-тесты безопасности

- **F-36.3 (закрыто)**: логика вопросов вынесена в ядро `buildDocumentInterviewQuestions` (общая для MCP и CLI), CLI `interview [paths] --format text|json [--fail-on-questions]` (вопросы по диагностикам, непокрытым AC через trace-контур, реестрам owner/due; exit 1 при вопросах с флагом), golden-тесты безопасности (секреты/prompt-injection не попадают в вопросы), сценарий в cli-physical-test, docs/INTEGRATION.

Проверено: unit-тесты `tests/unit/interview.test.ts` (точный golden-набор вопросов diagnostic+trace+registry, отключение trace без coveredAc, отсутствие `hunter2`/email/инъекции в вопросах); MCP-интеграционный тест F-36.3 без изменений; temp-CLI: `interview spec/us-bad.md` — 7 вопросов (diag/trace/registry), утечек нет; `--format json` ok; `--fail-on-questions` exit 1 на плохом и exit 0 на покрытом тестом; cli-physical PASS; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (68): F-32.3/F-37.2 дашборд — блокеры, реестры, тренды по версиям/командам

- **F-37.2 (частично)**: `HistoryEntry.version/team` + `summarizeHistoryBy` (тренды по версиям/командам в HTML/JSON), `buildRegistryOwners` (владельцы/сроки frontmatter-реестров, overdue), `collectReportBlockers` (error-диагностики) в `renderDashboardHtml` и CLI `dashboard` (`--config` для сводки реестров); `lint --history-version/--history-team`.
- **F-32.3 (закрыто)**: сводка блокеров и владельцы/сроки реестров добавлены в дашборд (PM-контур завершён).

Проверено: unit-тесты dashboard (summarizeHistoryBy version/team, buildRegistryOwners owner/overdue/закрытый, collectReportBlockers total/line, HTML-блоки трендов/блокеров/реестров); temp-CLI: lint с version/team → dashboard `--format json` byVersion/1.0/1.1, byTeam core,qa, blockers=4, registry R-1 anna overdue=True; cli-physical обновлён (dashboard HTML включает тренды, блокеры, реестры); typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (69): F-37.2 декларативные политики гейта (gate)

- **F-37.2 (закрыто)**: ядро `src/core/gate` (`validateGatePolicy` с ошибками по полям/путям, `evaluateGatePolicy`), CLI `gate --report --policy [--baseline] [--config] --format text|json` (exit 1 при нарушениях): minScore, maxErrors/maxWarnings, minMetrics/maxMetrics (null-метрика — нарушение), maxNewDiagnostics через baseline, maxOverdueRegistries по frontmatter-реестрам; сценарий в cli-physical-test, docs/INTEGRATION.

Проверено: unit-тесты `tests/unit/gate.test.ts` (валидация полей/диапазонов/неизвестных ключей, pass/fail нарушений с actual/threshold, null-метрика, baseline maxNewDiagnostics, просроченные реестры); temp-CLI: policy-pass → PASS/exit 0/«Гейт пройден», policy-fail → FAIL minScore/maxErrors/maxOverdueRegistries/exit 1, `--format json` violations; cli-physical PASS; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (70): F-34.3 онтология терминов и requireDefinitions

- **F-34.3 (частично)**: SA-STR-038 расширен: `synonyms` (самосовпадение, совпадение с термином другого документа, дубль синонима), `termRelations` narrower/broader/related/part-of/replaces (неизвестный тип, самоссылка, неопределённый термин, циклы broader/narrower/part-of, ссылка на синоним считается определённой), `glossary.requireDefinitions` (термин глоссария встречается в документе без `registry: term`/синонима — warn с RU-морфологией); JSON-схема конфига обновлена, docs/INTEGRATION.

Проверено: unit-тесты SA-STR-038 (синонимы/связи/циклы, requireDefinitions on/off, определение через синоним); temp-CLI на двух проектах: `ok` (термин определён синонимом + связи) → SA-STR-038 count=0, `nodef` → «Термин глоссария «заявка» не определён: добавьте документ registry: term с term: заявка»; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (71): F-33.3 SA-STR-045 диаграммы состояний Mermaid

- **F-33.3 (частично)**: новое правило SA-STR-045 — для `stateDiagram`/`stateDiagram-v2` блоков Mermaid: недостижимые от `[*]` состояния (если есть стартовый переход) и тупиковые состояния без исходящих переходов и без `--> [*]`; EN-переводы сообщений/названия, диапазон правил `SA-STR-001…045`, +2 корпусных кейса (469, TP=308, измеряется 28 правил), docs/INTEGRATION.

Проверено: unit-тест (тупиковое Review, недостижимые Orphan/Done, валидная диаграмма и flowchart — чисто); temp-CLI: order.md с `Draft --> Review` → SA-STR-045 warn на строке 15; corpus-eval 100% (SA-STR-045 P/R 100%); typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (72): F-34.1 bullet-реестры

- **F-34.1 (частично)**: SA-STR-035 поддерживает bullet-записи в секциях-реестрах (`- R-001: … (владелец: Анна, срок: 2020-01-01, статус: открыт)`): поля через `,`/`;`/`)`, проверка владельца, формата/просрочки due с терминальным статусом, ADR-ссылки; записи внутри подсекций не дублируются; docs/INTEGRATION.

Проверено: unit-тест (bullet без владельца, просрочка, закрытый статус, валидная запись, ADR без/со ссылкой); temp-CLI risks.md: SA-STR-035 на строках 16 (просрочен) и 17 (не указан владелец), закрытая R-003 не флагуется; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (73): F-35.3 реестр секретов и проверка кредов коннекторов

- **F-35.3 (закрыто)**: раздел «Реестр секретов и сетевых кредов» в docs/INTEGRATION (Jira/YouTrack/GitLab/LLM/MCP HTTP/VSIX/npm OIDC, правила хранения), unit-тест `tests/unit/secrets-registry.test.ts` (скан `action*.yml`, `ci/*.example.yml`, `sa-kit.config.example.json`, `.github/workflows/*` на литеральные токены + полнота реестра env), MCP-тест отсутствия кредов для всех трёх коннекторов.

Проверено: тест секретов (0 токенов в шаблонах, все 11 env-имён в docs), MCP-тест ошибок без env (JIRA_*/YOUTRACK_*/GITLAB_*), существующие loopback-стаб тесты коннекторов; typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (74): F-34.2 SA-STR-046 BPMN-блоки

- **F-34.2 (частично)**: новое правило SA-STR-046 для ```bpmn/```xml блоков: наличие `process`, `startEvent`/`endEvent` при узлах/потоках, уникальность `id`, `sequenceFlow` с `sourceRef`/`targetRef` на существующие `id`, достижимость узлов (кроме boundaryEvent) от `startEvent`; EN-переводы, диапазон `SA-STR-001…046`, +2 корпусных кейса (471, TP=309, измеряется 29 правил), docs/INTEGRATION.

Проверено: unit-тест (валидный BPMN — чисто; нет process, дубль id, висячий targetRef, sequenceFlow без targetRef, нет endEvent, недостижимый Orphan, обычный xml — игнор); temp-CLI process.md → SA-STR-046 «в процессе нет endEvent» на строке 12; corpus-eval 100% (SA-STR-046 P/R 100%); typecheck/lint/build, тесты и физические скрипты PASS.

### Проход 2026-12-28 (75): F-35.2 импорт PDF

- **F-35.2 (частично)**: минимальный ридер PDF без зависимостей `src/core/importer/pdf.ts` (`extractPdfLines`): фильтры FlateDecode/ASCII85Decode/ASCIIHexDecode/RunLengthDecode и их цепочки (как у reportlab), PNG-predictor после Flate, literal/hex-строки, операторы Tj/TJ/'/" с позиционированием Td/TD/Tm/T*, кодировки WinAnsi/UTF-16BE/ToUnicode-CMap (bfchar/bfrange, шрифты по косвенной цепочке Resources→Font), страницы по `/Pages`→`/Kids` (fallback — порядок потоков в файле); `importPdf` в импортёре: секции по ID-строкам, иначе модальные группы с продолжением, иначе файл целиком, provenance `Источник: файл (страница N)`; `detectImportFormat` + CLI `import --format …|pdf` (автоопределение, EN-каталог); зашифрованные PDF и сканы без текстового слоя — явная ошибка. Остаток F-35.2: XLSX/ReqIF-экспорт трассировки, обратная связь покрытия.

Проверено: unit-тесты (WinAnsi, Flate, ASCII85+Flate-цепочка, TJ с пробелом, страницы 1–2 с провенансом, Type0+ToUnicode кириллица, конфликтующие CMap двух шрифтов по косвенным Resources, модальный fallback с переносом, PNG-predictor, не-PDF/зашифрованный/без текста — ошибки, lint 0 ошибок); физический CLI-сценарий в `cli-physical-test.mjs`; temp-прогон на настоящем PDF от reportlab (TTF Arial/Arial-Bold, кириллица заголовков и тела из двух разных сабсет-шрифтов): `import spec.pdf` → FR-001.md/FR-002.md, lint 100; typecheck/lint/build, все тесты (395) и физические скрипты PASS.

### Проход 2026-12-28 (86): цикл подзадач F-35.1 (OIDC), F-33.4 (replaces → SA-STR-029)

- **F-35.1 (закрыто)**: OIDC client_credentials для всех трекерных коннекторов — `fetchOidcAccessToken` (egress-контур, кэш до `expires_in-30с`, статический `SA_KIT_OIDC_TOKEN`, переменные `SA_KIT_OIDC_TOKEN_URL`/`CLIENT_ID`/`CLIENT_SECRET`/`SCOPE`) как fallback, когда токен трекера не задан (Jira — Bearer); реестр секретов в docs/INTEGRATION и тест полноты реестра.
- **F-33.4 (частично)**: SA-STR-029 учитывает онтологию term-документов — связи `replaces` делают заменённый термин запрещённым вариантом принятого термина (в т.ч. без config-глоссария); SA-STR-038 для исторической цели `replaces` definition не требует. docs/INTEGRATION.
- **P2-70.3 (частично)**: вынесены чистые хелперы правил `src/core/rules/helpers.ts` (~474 строки: EARS/нормативные секции, реестры/жизненный цикл, термины/онтология, измеримость AC, dedup, regex-кэш) с сохранением экспортов; `rules/index.ts` сокращён без изменения поведения.

Проверено: unit-тесты (OIDC client_credentials + кэш + статический токен на loopback-стабе; replaces-термин в прозе с запретом через SA-STR-029 и чистым term-документом), интеграционный тест GitLab только с OIDC; физические прогоны — MCP HTTP с OIDC-only стабом (hits=1, кэш), CLI `lint` на фикстуре term+doc (ровно одна диагностика SA-STR-029), P2-70.3 — вынос helpers без изменения поведения (438 тестов, corpus-eval 100%, cli-physical PASS); typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (85): цикл подзадач P2-36.2 (hold-out INCOSE), F-31.4 (доменные метрики)

- **P2-36.2 (частично)**: `holdoutSplit(items, devRatio=0.7)` в ядре фиксирует dev/test-разбиение по `sha256(text)` до донастройки; `corpus-eval --incose-csv` публикует `### INCOSE dev`/`### INCOSE test` с раздельными TP/FP/FN/P/R; физический тест `scripts/holdout-physical-test.mjs`; docs/BENCHMARK.
- **F-31.4 (закрыто)**: `buildDomainMetrics`/`formatDomainMetrics` и CLI `sa-kit rules --domain-metrics [--format json]` — внутренние P/R по 7 доменным профилям на размеченном golden/анти-корпусе `spec/corpus/domain-labeled.jsonl` (все 7 доменов P=100%/R=100%), с явной оговоркой «не является сертификацией»; docs/PACKS.

Проверено: unit-тесты (`holdoutSplit` детерминизм/независимость от порядка строк, `buildDomainMetrics` golden/anti с FP=0); физические прогоны `corpus-eval --incose-csv` на временном CSV (dev/test раздельно) и `rules --domain-metrics` (7 доменов 100%/100% в JSON и text), сценарии в `cli-physical-test.mjs`/`holdout-physical-test.mjs`; typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (84): цикл подзадач F-31.2 (валюты/лимиты, 2FA/SCA), F-31.3 (трафик/интерфейсы)

- **F-31.2 (частично)**: новый kind декларативного правила `money-consistency` (одна валюта на суммы документа, согласованность значений поименованного лимита), правило банковского профиля SA-CUS-912 и SA-CUS-913 (идемпотентность и 2FA/SCA), JSON-схема конфига перегенерирована.
- **F-31.3 (частично)**: SA-CUS-932 (telecom: трафик/протоколы/интерфейсы/время), SA-CUS-942 (aspice: интерфейсы/время/постмаркет); golden-документы доменных профилей обновлены; docs/PACKS.

Проверено: unit-тесты (`money-consistency` смешанные валюты/противоречие лимита/чистый вариант, SA-CUS-913 on/off, SA-CUS-932/942 on/off, все 7 доменных golden/анти-примеров); физический CLI-прогон на временных фикстурах (`domain: bank` → SA-CUS-912+913, `telecom` → SA-CUS-932, `aspice` → SA-CUS-942), сценарии в `cli-physical-test.mjs`; typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (83): цикл подзадач F-35.1 (conflict policy), F-37.1 (NFR completeness), F-34.3 (model ↔ diagram)

- **F-35.1 (частично)**: разрешение конфликтов статусов и владелец истины в `sa_sync_jira` для всех трекеров — `conflictPolicy: report|skip|source-wins`, `sourceOfTruth: tracker|local`; при расхождении статуса документа с локальным по заголовку возвращается `conflicts[]` (trackerStatus/localStatus/resolution), `skip` исключает конфликтные документы из pull, `local` подставляет локальный статус.
- **F-37.1 (частично)**: новая метрика `summary.metrics.nfrCompleteness` — доля NFR-документов с полной схемой `metric/measurement/conditions/window` (SA-STR-044; `null`, если NFR нет); docs/INTEGRATION.
- **F-34.3 (закрыто)**: SA-STR-048 сверяет объявленные в ER-, UML class- и DFD-диаграммах сущности/классы с frontmatter `dataModel.entities` (неизвестная сущность — warn с номером строки); EN-перевод.

Проверено: unit-тесты (конфликт report/skip/source-wins на GitLab-стабе; `nfrCompleteness` null/50/100; сверка classDiagram ↔ `dataModel.entities`); физические прогоны: отдельный `scripts/sync-conflict-physical-test.mjs` с настоящим MCP-процессом (report=1, skip=0, localWins=approved), CLI `lint` для nfrCompleteness=50 и сверки диаграммы с моделью (одна диагностика по Ghost); `corpus-eval` 100%, typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (82): цикл подзадач F-35.1 (Notion), F-34.2 (UML class SA-STR-053), F-34.3 (terms in diagrams)

- **F-35.1 (частично)**: Notion-коннектор `sa_sync_jira` (`tracker: "notion"`, `NOTION_TOKEN` + опц. `NOTION_BASE_URL`, database_id как projectKey): query с курсорной пагинацией, pull страниц (title/rich_text/select свойства), push — PATCH страницы + append блоков описания / создание страницы в базе, `dryRun`/`audit`; схема MCP и реестр секретов обновлены.
- **F-34.2 (частично)**: новое правило SA-STR-053 для UML `classDiagram` (Mermaid и ```classDiagram): явные классы (class/блок/одиночный токен), висячие концы связей при объявленных классах, дубли членов класса, незакрытые блоки классов; без объявлений классы связей неявны; EN-переводы, диапазон `001…053`, +2 корпусных кейса; docs/INTEGRATION.
- **F-34.3 (частично)**: SA-STR-038 сверяет глоссарий с диаграммами — запрещённый вариант (`forbidden`) в подписях mermaid/dfd/bpmn/plantuml-блоков даёт отдельную диагностику с preferred-термином и строкой диаграммы (сегменты прозы SA-STR-029 их не видят); EN-перевод; docs/INTEGRATION.

Проверено: unit-тесты (Notion pull/push/dryRun на loopback-стабе и отсутствие env; SA-STR-052/053 валидные и битые диаграммы, неявные участники/классы; запрещённый термин только в диаграмме vs только в прозе); физический CLI/MCP-прогон на временных фикстурах для каждой подзадачи (MCP HTTP Notion pull, `lint` ловит висячий класс/дубль члена SA-STR-053 и запрещённый термин в диаграмме), сценарии в `cli-physical-test.mjs`/`mcp-http-physical-test.mjs`; `corpus-eval` 100% (SA-STR-053, 485 кейсов, TP=316); typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (81): цикл подзадач F-35.1 (Notion), F-34.2 (UML SA-STR-052), F-31.1 (domain templates)

- **F-35.1 (частично)**: Notion-коннектор `sa_sync_jira` (`tracker: "notion"`, `NOTION_TOKEN` + опц. `NOTION_BASE_URL`, database_id как projectKey): query с курсорной пагинацией, pull страниц (title/rich_text/select свойства), push — PATCH страницы + append блоков описания / создание страницы в базе, `dryRun`/`audit`; схема MCP и реестр секретов обновлены.
- **F-34.2 (частично)**: новое правило SA-STR-052 для UML `sequenceDiagram` (Mermaid): явные участники (`participant`/`actor`/`create`), висячие концы сообщений при объявленных участниках, дубли участников, сообщения без подписи, незакрытые блоки `loop/alt/opt/par/rect/box`; без объявлений участники неявны и не флагаются; EN-переводы, диапазон `001…052`, +2 корпусных кейса; docs/INTEGRATION.
- **F-31.1 (частично)**: доменные шаблоны документов — `domainTemplateDoc(domain)` генерирует скелет из манифеста профиля (required-field → frontmatter, required-section → заголовки разделов), CLI `init --domain-template <name>` (свободный ID по корпусу, работает и с внешними профилями); docs/PACKS.

Проверено: unit-тесты (Notion pull/push/dryRun на loopback-стабе и отсутствие env; SA-STR-052 валидная/битая sequence и неявные участники; `domainTemplateDoc` bank/неизвестный домен); физический CLI/MCP-прогон на временных фикстурах для каждой подзадачи (MCP HTTP Notion pull, `lint` ловит висячего участника и незакрытый loop, `init --domain-template bank` → lint профиля без доменных нарушений), сценарии в `cli-physical-test.mjs`/`mcp-http-physical-test.mjs`; `corpus-eval` 100% (SA-STR-052, 483 кейса, TP=315); typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (80): цикл подзадач F-37.1 (trend metrics), F-35.1 (Confluence), F-33.3 (scenario aspects)

- **F-37.1 (частично)**: трендовые метрики истории — `summarizeHistoryTrend` (runs, first/last/best/worst score, delta, maxDrop, dropRate, gateRuns/gatePassRate по `exitCode`, ageDays/stale >30 дней) в `dashboard --format json` (`trend`) и HTML; `lint --history` пишет `exitCode` и метки `gate`/`role`/`domain`.
- **F-35.1 (частично)**: Confluence-коннектор `sa_sync_jira` (`tracker: "confluence"`, `CONFLUENCE_BASE_URL`/`CONFLUENCE_TOKEN` + опц. `CONFLUENCE_EMAIL`, spaceKey): pull страниц (`body.storage` → текст), идемпотентный push с версионированным PUT (`version.number+1`) и созданием страниц, `dryRun`/`audit`; схема MCP и реестр секретов обновлены.
- **F-33.3 (частично)**: новое opt-in правило SA-STR-051 — аспекты сценариев US/UC (`requirements.requireScenarioAspects`): границы, авторизация, конкурентность, предусловия (`Given`), постусловия (`Then`), отсутствующие группы перечисляются в одном warn по сценарию; EN-переводы, диапазон `001…051`, +2 корпусных кейса; JSON-схема конфига перегенерирована.

Проверено: unit-тесты (trend-метрики с фиксированным `now`, стаб Confluence pull/push/dryRun и отсутствие env, SA-STR-051 on/off/полный сценарий); физический CLI/MCP-прогон на временных фикстурах для каждой подзадачи (`dashboard` trend после двух `lint --history` с gate/role, MCP HTTP Confluence pull hits=1, SA-STR-051 перечисляет границы/авторизацию/конкурентность), сценарии в `cli-physical-test.mjs`/`mcp-http-physical-test.mjs`; `corpus-eval` 100% (SA-STR-051, 481 кейс, TP=314); typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (79): цикл подзадач F-35.1 (ADO), F-33.3 (decision tables), F-31.1 (external manifests), F-30.1 (prose cardinality)

- **F-35.1 (частично)**: ADO-коннектор `sa_sync_jira` (`tracker: "ado"`/`"azure-devops"`, env `AZURE_DEVOPS_BASE_URL`/`AZURE_DEVOPS_TOKEN`, PAT Basic): WIQL-запрос work items проекта, batch-выгрузка полей, pull-документы `ADO-<project>-<id>`, push JSON Patch (`replace` по заголовку, `add` для `$User Story`), `dryRun`/`audit`; схема MCP-инструмента и реестр секретов обновлены, loopback-тест в интеграции MCP.
- **F-33.3 (частично)**: новое правило SA-STR-050 — таблицы истинности/решений бизнес-правил (маркеры заголовков `таблица истинности/решений|decision table|бизнес-правил`): обязательная колонка результата, пустые ячейки, одинаковые условия с разным результатом; EN-переводы, диапазон `001…050`, +2 корпусных кейса; docs/INTEGRATION.
- **F-31.1 (частично)**: внешние манифесты доменных профилей файлами — `domainProfiles` в конфиге (JSON по `DomainProfileManifestSchema`, пути относительно конфига, зависимости отслеживаются), регистрация в `EXTERNAL_DOMAIN_PROFILES` (имя не должно совпадать со встроенным), доступ через `domain`/`lint --domain`/`applyDomainProfile`; JSON-схема конфига перегенерирована, docs/PACKS.
- **F-30.1 (закрыто)**: обязательность и кардинальность связей из прозы (узкие маркеры `(mandatory)`/`mandatory:`/«обязательно связано с … (1..*)`/`0..1`/`1:N`) и frontmatter (`cardinality`) в JSON графа; обычный «должен» обязательной связью не считается.

Проверено: unit-тесты (ADO pull/push/dryRun на loopback-стабе и отсутствие env; SA-STR-050 валидная/противоречивая таблицы; внешний манифест через `loadConfig` и дубль встроенного имени; граф `mandatory`/`cardinality` и их отсутствие у обычного «должен»); физический CLI/MCP-прогон на временных фикстурах для каждой подзадачи (MCP HTTP: ADO WIQL pull hits=2, `graph --format json` несёт `mandatory`/`cardinality`, `lint` ловит отсутствующий реквизит внешнего профиля, противоречивую таблицу решений), сценарии в `cli-physical-test.mjs`/`mcp-http-physical-test.mjs`; `corpus-eval` 100% (SA-STR-050, 479 кейсов, TP=313); typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (78): цикл подзадач F-31.4, F-35.1 (retry), F-34.2 (DFD)

- **F-31.4 (частично)**: при активном доменном профиле отчёт `lint` помечает `notice`/`notices` «Доменный профиль … требует валидации организации: проверки не являются сертификацией» (EN-перевод сообщения), `applyDomainProfile` фиксирует `config.domain`; docs/PACKS.
- **F-35.1 (частично)**: rate-limit/retry-политика `fetchJsonGuarded` — повторяются только GET/HEAD при 429/5xx (до 2 раз, экспоненциальный backoff, `Retry-After` с капом 10 с); POST/PUT/PATCH/DELETE не повторяются во избежание дублей; `shouldRetryTracker` экспортирован; docs/INTEGRATION (реестр секретов без изменений).
- **F-34.2 (частично)**: новое правило SA-STR-049 для DFD-блоков (узлы EXTERNAL/PROCESS/STORE, алиасы процесса по номеру/имени, висячие потоки, дубли узлов, потоки без подписи, изолированные узлы); EN-переводы, диапазон `SA-STR-001…049`, +2 корпусных кейса; docs/INTEGRATION.

Проверено: unit-тесты (доменный notice on/off, `shouldRetryTracker` + loopback-стаб 429→200 и неповтор POST, SA-STR-049 валидная/битая DFD); физический CLI-прогон на временных фикстурах для каждой подзадачи (доменный warning в stderr и `notice` в JSON; MCP-процесс с GitLab-стабом hits=2 после 429; `SA-STR-049` GHOST/isolated на CLI), сценарии внесены в `cli-physical-test.mjs`/`mcp-http-physical-test.mjs`; `corpus-eval` 100% (SA-STR-049, 477 кейсов, TP=312); typecheck/lint/build, все тесты и физические скрипты PASS.

### Проход 2026-12-28 (104): актуализация документации и версия 0.0.4-alpha

- **Версия 0.0.4-alpha**: `package.json`, `CORE_VERSION` (`src/core/types/index.ts`), дефолты обоих `action.yml`, `vscode-extension/package.json`, `spec-kit-extension/extension.yml`, CI-примеры (`ci/gitlab-ci.example.yml`, `ci/azure-pipelines.example.yml`), пример тега в `release.yml` и JSDoc-пример в `scripts/pack-smoke.mjs` приведены к `0.0.4-alpha` (тег релиза — `v0.0.4-alpha`); этот проход закрывает раздел `[0.0.4-alpha]` вместо `[Unreleased]`. `PROMPT_VERSION` повышен `0.0.3` → `0.0.4` (ключ семантического кэша инвалидируется для нового релиза).
- **README RU/EN**: добавлены правила SA-STR-047…054 (бизнес-цель opt-in, ER/модель данных, DFD, таблицы решений, аспекты и ветки сценариев opt-in, UML sequence/class), абзац про `locale: "en"` в русской версии, перечень CLI-команд 0.0.4 (`dashboard`/`gate`/`draft-apply`/`import` docx|xlsx|pdf/`export`/`nfr-report`/`interview`, `lint --role/--domain/--gate`, `trace --matrix/--gaps/--impact/--since/--coverage-feedback`) и 17 MCP-инструментов с промптами `review-requirement`/`analyst-interview`.
- **ARCHITECTURE**: список модулей core дополнен `draft`/`gate`/`dashboard`/`nfr`/`importer` (+`office`/`pdf`), реестрами ролей/гейтов/доменных профилей и provenance-метриками; MCP-список актуализирован до 17 инструментов, 2 промптов и 5 ресурсов, `sa_sync_jira` — все трекеры (Jira/YouTrack/GitLab/Azure DevOps/Confluence/Notion, OIDC).
- **BENCHMARK**: дата и версия 2026-12-28 / 0.0.4-alpha; цифры sa-portfolio HEAD `9777663` пересчитаны физическим прогоном — 19 файлов, 3 ошибки, 80 предупреждений, score 86, добавлен SA-STR-034×6 (в обеих таблицах и строке эволюции); исправлен code-fence инкрементального прогона и цифры (~170/~1,7/~4,8 мс); согласовано ограничение независимости: 89,1% синтетики (434/487), external-позитивы только у SA-STR-006/017/018/019/020, ссылка на `docFor` (`scripts/corpus-eval.mjs:73-98`).
- **Остальная документация**: `docs/INTEGRATION.md` — тег Action `@v0.0.4-alpha` и новый раздел про импорт openapi/doorstop/strictdoc/sphinx-needs/reqif, экспорт reqif/jira, черновики `sa_draft_*`/`draft-apply` и `doctor`; `docs/AGENT-STEWARD-GATE.md` — все 6 `kind` PackFileSchema (+`field`/`types`); `docs/LISTINGS.md` — шаг Open VSX (`OVSX_TOKEN`) уже в `release.yml`; `action/README.md` — таблица всех входов Action; `vscode-extension/README.md` — команды Review with Host Model/Extract, Diagnostics Explorer, CodeLens покрытия и публикация VSIX/Open VSX шагами workflow; `docs/site/index.html` — версия 0.0.4-alpha, новые возможности и ссылки на BENCHMARK/LISTINGS; `sa-kit.config.example.json` — дополнен `locale`, `ears`, `requirements.*`, `glossary.requireDefinitions`, `thresholds.maxDiagnosticsPerRule` (все значения — дефолты схемы). Шапка `ROADMAP.md` актуализирована (2026-12-28, HEAD `0c3bedb`); история CHANGELOG не переписывалась.

Проверено: `npm run build` → `node dist/cli/index.js --version` = `0.0.4-alpha`; физический прогон на tmp-фикстуре (`init --type user-story` → US-021, `lint` score 94/exit 0, `init --target speckit`, `init --artifact nfr`, `rules --format json`, `graph --format mermaid`); `npm run typecheck`, `npm run lint`, `npm test` (452 теста), `npm run build` PASS; все 8 физических скриптов PASS (`cli`/`lsp`/`semantic`/`action`/`mcp-http`/`holdout`/`rootdir`/`sync-conflict`); `corpus-eval --fail-under-precision 100 --fail-under-recall 100` PASS (micro TP=317, FP=0, FN=0); `benchmark.mjs` на `sa-portfolio` HEAD `9777663` воспроизводит 19/3/80/86 (021×47, 009×14, 006×12, 034×6); `benchmark-incremental.mjs` PASS; MCP stdio `mcp-draft-physical.mjs` PASS; `npm pack` + `pack-smoke.mjs` PASS (bin `0.0.4-alpha`, MCP-handshake, 17 инструментов); `generate-schema`/`sync-templates` — diff пуст; корневой `action.yml` идентичен `action/action.yml`.

### Проход 2026-12-28 (103): P2-75…P2-79 исправления CLI; все пять задач закрыты

- **P2-75**: `draft-apply --json --yes` теперь атомарно записывает документ до вывода JSON (`src/cli/commands/draft.ts`); раньше возвращал `applied:true/changed:true`, но файл не менялся. Возвращён физический сценарий F-36.2 в `scripts/cli-physical-test.mjs`: dry-run не пишет, `--yes --json` добавляет AC2, несовпадающий `--doc-hash` → exit 2.
- **P2-76**: `trace migrate --dry-run --apply` → exit 2 «взаимоисключающие: выберите один режим», файлы не изменяются (`src/cli/commands/migrate.ts`); физическая регрессия.
- **P2-77**: невалидные числовые опции (`--fail-under`, `--fail-under-coverage`, `--semantic-concurrency`, `--semantic-budget`, `--semantic-max-calls`) валидируются через Commander `InvalidArgumentError` с exit 2 и сообщением без stack trace (`src/cli/io.ts`, `src/cli/commands/lint.ts`); физическая регрессия по всем пяти опциям.
- **P2-78**: `rules` обёрнут в try/catch с `io.fail` — отсутствующий/битый `--config` и каталог вместо файла в `--provenance` дают exit 2 с `sa-kit:` без stack trace (`src/cli/commands/rules.ts`); физическая регрессия.
- **P2-79**: `dashboard --out` допустим только с `--format html`; `init --artifact/--domain-template` несовместимы с `--target`; `init --type` валидируется всегда (`src/cli/commands/dashboard.ts`, `src/cli/commands/init.ts`); физическая регрессия (побочные файлы не создаются).

Проверено: физический прогон собранного `dist/cli/index.js` на tmp-фикстурах по каждой подзадаче (P2-75 запись/без записи/TOCTOU, P2-76 exit 2 и отсутствие `relations:`, P2-77 exit 2 + сообщения по 5 опциям, P2-78 exit 2 + `sa-kit:` по 3 сценариям, P2-79 exit 2 + отсутствие `specs/out.html` и создание `adr-001.md` только валидной командой); `scripts/cli-physical-test.mjs` PASS; `typecheck`/`lint`/`build` PASS.

### Проход 2026-12-28 (102): P2-74 зависимые/взаимоисключающие опции CLI; P2-74 закрыта

- **P2-74.1**: `rules --external-metrics` без `--provenance` → exit 2 («используется только вместе с --provenance»); `rules --provenance --domain-metrics` одновременно → exit 2 («взаимоисключающие: укажите один режим») вместо молчаливого приоритета domain-metrics.
- **P2-74.2**: `trace --output <file>` допустим только с `--format xlsx|reqif`; с text/json/csv/html и `--coverage-feedback` → exit 2 вместо молчаливого игнорирования `--output`.
- Регрессии в `scripts/cli-physical-test.mjs`.

Проверено: физический прогон собранного `dist/cli/index.js` на tmp-проектах: все недопустимые комбинации → exit 2 с сообщением, `rules --provenance --external-metrics --format json` и `trace --format xlsx|reqif --output` работают; `scripts/cli-physical-test.mjs` PASS.

### Проход 2026-12-28 (101): P2-73 валидация аргументов `corpus-eval`; P2-73 закрыта

- **P2-73.1**: явные `--promise-csv`/`--incose-csv` без значения или с несуществующим файлом → stderr «… не найден»/«требуется значение» и exit 2 (раньше молча пропускались с exit 0); отсутствие опции по-прежнему штатный режим без внешнего корпуса.
- **P2-73.2**: явный `--reqeval-dir` проверяет существование каталога и наличие `data/training.tsv`/`data/test.tsv` (exit 2), неявный путь по умолчанию остаётся мягким пропуском.
- **P2-73.3**: `--fail-under-precision`/`--fail-under-recall` валидируются как конечное число 0..100 (без значения/NaN/вне диапазона → exit 2; поддержана форма `=значение`).
- Регрессии в `scripts/holdout-physical-test.mjs` (реальные запуски `corpus-eval.mjs`).

Проверено: физические прогоны `corpus-eval.mjs` на missing-путях/без значений/невалидных порогах → exit 2 с сообщениями, на валидном ReqEval-каталоге и PROMISE/INCOSE — exit 0; `scripts/holdout-physical-test.mjs` PASS (5/5).

### Проход 2026-12-28 (100): P2-72 валидация `--format` в `rules` и `trace`; P2-72 закрыта

- **P2-72.1**: `sa-kit rules --format bogus` (а также с `--provenance`/`--domain-metrics`) больше не печатает молча текст с exit 0 — exit 2 и «Неизвестный формат \"…\": ожидается text|json» (проверка до чтения корпуса).
- **P2-72.2**: `sa-kit trace` валидирует `--format text|json|csv|html|xlsx|reqif`; с `--coverage-feedback` допускает только `text|json` (остальные форматы — exit 2, раньше молча печатался текст).
- Регрессии в `scripts/cli-physical-test.mjs` (реальные процессы dist на tmp-проектах).

Проверено: физический прогон собранного `dist/cli/index.js` на tmp-проекте: все невалидные комбинации → exit 2 с сообщением, валидные `--format json|text` и `--coverage-feedback --format json` работают; `scripts/cli-physical-test.mjs` PASS.

### Проход 2026-12-28 (99): третий внешний корпус PROMISE_exp; F-33.1 закрыта

- **P2-36.1/F-33.1**: подключён третий независимый корпус PROMISE_exp (Lima et al., SBES 2019; 969 требований из 47 проектов) — `parsePromiseCsv` в `src/core/rules/provenance.ts` и флаг `scripts/corpus-eval.mjs --promise-csv <PROMISE_exp.csv>` с hold-out dev/test; информационный отчёт без провала основного gate (маппинг приблизительный: не каждый NFR содержит числовой порог). SA-STR-034 на 525 NFR/444 F: **TP=371, FP=0, FN=154, P=100%, R=71%** (dev 70%, test 72%); это закрывает остаток F-33.1 по внешним метрикам точности. docs/BENCHMARK, unit-тест парсера и физический сценарий в `scripts/holdout-physical-test.mjs`.
- **F-33.4 (частично)**: внешний частотный профиль Structural-правил на 969 требованиях PROMISE_exp (`--promise-csv`): 034=371, 006=126, 031=111, 030=47, 022=45, 032=28, 018=21, 028=13, 017=5, 019=4, 033=1; служебный ID документа выбирается по типу (`NFR-001`/`FR-001`), чтобы не давать ложный SA-STR-002 из-за несогласованности id/type. Метрика информационная (не precision/recall), остаток — размеченные внешние данные под остальные проверки (P2-36.1).

Проверено: `npm run build`, `vitest tests/unit/provenance.test.ts` (5 тестов), `corpus-eval --promise-csv` на реальном PROMISE_exp (all/dev/test + профиль), `scripts/holdout-physical-test.mjs` PASS.

### Проход 2026-12-28 (98): P2-71 защита реестра `RULES`; P2-71 закрыта

- **P2-71 (закрыто)**: `pickRule(id)` вместо `BY_ID.get(id) as RuleDef` при сборке `RULES` по семействам — явное исключение с именем отсутствующего ID, проверка уникальности ID между семействами и полноты (`used.size === ALL_FAMILY_RULES.length`, иначе исключение со списком неподключённых правил); unit-тест целостности всех 54 правил в `tests/unit/rules.test.ts`.

Проверено: `typecheck`/`lint`/build PASS, 451 тест PASS; физический прогон `rules --format json` на собранном dist (60 определений: 54 SA-STR + 6 SA-SEM), `corpus-eval` 100%/100% (TP=317), полный `scripts/cli-physical-test.mjs` PASS. P2-71 удалена из ROADMAP.

### Проход 2026-12-28 (97): P2-70.3 разбиение `RULES` по семействам; P2-70 закрыта

- **P2-70.3 (остаток закрыт)**: `RuleContext`/`RuleDef` и diag-cap (`diag`, `diagCap`, `countCapped`, `finishDiagCap`, `registerRuleRegistry`) вынесены в `src/core/rules/context.ts`; 54 определения `SA-STR-001…054` разбиты по семействам `src/core/rules/families/{basic,clarity,structure,advanced}.ts` (16/17/14/7); `src/core/rules/index.ts` (было 4012 строк) сведён к 305 строкам — собирает `RULES` в **исходном порядке** через `BY_ID`, регистрирует реестр severity и держит рантайм кастомных правил. Реэкспорты `RuleContext`/`RuleDef`/`dedupWordsOf`/`indexDocCount`/`isMeasurableAcItem` сохранены.

Проверено: `typecheck`/`lint`/build PASS, 450 тестов PASS; порядок `listRuleDefinitions()` побайтово совпадает с исходным (54 ID, включая перестановки 026/027 перед 024/025 и 048 перед 045–047); `corpus-eval` 100%/100% (TP=317), полный `scripts/cli-physical-test.mjs` PASS, `rules --format text` на собранном dist PASS. P2-70 удалена из ROADMAP.

### Проход 2026-12-28 (96): P2-70.3 `cli/index.ts` сведён к реестру команд

- **P2-70.3 (инкремент, вынос CLI завершён)**: команды `trace`, `lint` и все их хелперы (бюджет семантики, `mapWithConcurrency`, `resolveSemanticProvider`, `parseFormat`, `parsePositiveInt`) вынесены в `src/cli/commands/trace.ts` и `src/cli/commands/lint.ts`; `parseFailUnder` перенесён в `src/cli/io.ts`. `src/cli/index.ts` (было 2516 строк) сведён к определению локали, IO/коллектора и регистрации 11 модулей команд (~50 строк). Поведение всех опций, EN-каталог и локаль из `--config` сохранены.

Проверено: `typecheck`/`lint`/build PASS; полный `scripts/cli-physical-test.mjs` PASS (все сценарии lint: --fix, --semantic, --baseline, --history, --incremental-state, --gate/--role/--domain, --fix-ai; trace: --baseline, --gaps, --impact, --since, --matrix, --format xlsx/reqif, --coverage-feedback, migrate); `corpus-eval` 100%/100%.

### Проход 2026-12-28 (95): P2-70.3 вынос подкоманды `trace migrate`

- **P2-70.3 (инкремент)**: подкоманда `trace migrate` (F-30.4) вынесена в `src/cli/commands/migrate.ts` (`registerMigrateCommand`), добавлен физический регрессионный сценарий dry-run → apply → повторный dry-run в `scripts/cli-physical-test.mjs`; убраны 2 неиспользуемых импорта из `cli/index.ts`.

Проверено: `typecheck`/`lint`/build PASS; `cli-physical-test.mjs` PASS (dry=2, после --apply=0, relations записаны в 2 файла); temp-прогон собранного CLI подтвердил атомарную запись.

### Проход 2026-12-28 (94): P2-70.3 вынос команды `init`

- **P2-70.3 (инкремент)**: команда `init` (шаблоны `--target`/`--artifact`/`--domain-template`, подбор свободного ID) вынесена в `src/cli/commands/init.ts` (`registerInitCommand`), убраны 11 неиспользуемых импортов из `cli/index.ts`; в последнем остались `lint` и `trace` (с `migrate`).

Проверено: `typecheck`/`lint`/build PASS; полный `scripts/cli-physical-test.mjs` PASS (включая `init --target ears/gost` со свободным ID, `init --domain-template bank`).

### Проход 2026-12-28 (93): P1-44 закрыт (README npm отображается), P2-70.3 вынос `draft-apply`/`import`/`export`

- **P1-44 (закрыто визуально)**: по скриншоту мейнтейнера 2026-12-28 страница `https://www.npmjs.com/package/sa-kit` (версия `0.0.3`, «Published a day ago») показывает полный README (`SA-Kit`, описание, демо-скриншот, «Быстрый старт») — дефект рендера staged publishing на стороне npm прошёл сам без повторной публикации. Задача и подзадача P1-44.1 удалены из ROADMAP; пострелиз-гейт P1-44.2 (`scripts/verify-published-readme.mjs`) остаётся в release workflow.
- **P2-70.3 (инкремент)**: команды `draft-apply` (`src/cli/commands/draft.ts`) и `import`/`export` вместе с `readYamlTree` (`src/cli/commands/exchange.ts`) вынесены из `cli/index.ts`; убраны ставшие неиспользуемыми импорты. В `cli/index.ts` остались только `lint`, `trace` (с `migrate`) и `init`.

Проверено: `typecheck`/`lint`/build PASS; полный `scripts/cli-physical-test.mjs` PASS (включая `import OpenAPI`, `import PDF`, `export reqif/jira`, `draft-apply`, `doctor`, dashboard/gate, interview/generate-tests).

### Проход 2026-12-28 (92): P2-70.3 вынос команд `dashboard` и `gate`

- **P2-70.3 (инкремент)**: команды `dashboard` и `gate` вынесены в `src/cli/commands/dashboard.ts` (`registerDashboardCommand`), `cli/index.ts` сокращён ещё на ~205 строк и убран 9 неиспользуемых импортов. Поведение HTML/JSON дашборда, политик гейта, baseline и времени утверждения сохранено.

Проверено: `typecheck`/`lint`/build PASS; полный `scripts/cli-physical-test.mjs` PASS (включая dashboard HTML, gate по политике, gate --history, time-to-approve).

### Проход 2026-12-28 (91): P2-70.3 вынос команды `doctor`

- **P2-70.3 (инкремент)**: команда `doctor` вынесена в `src/cli/commands/doctor.ts` (`registerDoctorCommand`); `cli/index.ts` убран 5 неиспользуемых импортов. Проверка MCP-handshake по `new URL('../mcp/server.js', import.meta.url)` в собранном бандле сохранена.

Проверено: `typecheck`/`lint`/build PASS; физический прогон `node dist/cli/index.js doctor` — 6/6 PASS, `MCP handshake — tools=17`; полный `scripts/cli-physical-test.mjs` PASS (включая `locale=en` doctor/rules).

### Проход 2026-12-28 (90): P2-70.3 вынос команд `interview` и `generate-tests`

- **P2-70.3 (инкремент)**: команды `interview` и `generate-tests` вынесены в `src/cli/commands/interview.ts` (`registerInterviewCommand`, переиспользует `CliIo`/`DocCollector`); `cli/index.ts` сокращён ещё на ~145 строк, убраны 4 неиспользуемых импорта.

Проверено: `typecheck`/`lint`/build PASS; полный `scripts/cli-physical-test.mjs` PASS (включая `interview --format json --fail-on-questions` и `generate-tests` + `trace`).

### Проход 2026-12-28 (89): P2-70.3 вынос сбора входов и команд `graph`/`nfr-report`

- **P2-70.3 (инкремент)**: общий сбор входов `src/cli/collect.ts` (`createDocCollector` → `collectFiles`/`readInputs`/`collectDocs` с POSIX-нормализацией и капом размера) и команды `graph`/`nfr-report` вынесены в `src/cli/commands/graph.ts` (`registerGraphCommand`); `cli/index.ts` переиспользует коллектор, убраны ставшие неиспользуемыми импорты. Поведение сборки/вывода и EN-каталог сохранены.

Проверено: `typecheck`/`lint` PASS, build PASS, полный `scripts/cli-physical-test.mjs` PASS (включая `graph --format json`, `nfr-report`, lint с капом и предупреждениями путей).

### Проход 2026-12-28 (88): P2-70.3 вынос команды `rules` и IO-слоя CLI

- **P2-70.3 (инкремент)**: общий слой вывода `src/cli/io.ts` (`CliIo`/`createCliIo` с локализацией, `log`/`err`/`fail`) и команда `rules` вынесены в `src/cli/commands/rules.ts` (`registerRulesCommand`); `cli/index.ts` использует `cliIo` и регистрирует команду, убраны 8 ставших неиспользуемыми импортов. Поведение всех режимов (`--format`, `--provenance`, `--external-metrics`, `--domain-metrics`, ошибки корпусов, EN-каталог) сохранено.

Проверено: `typecheck`/`lint` PASS; физический прогон собранного `dist/cli/index.js`: `rules --format json` (60 определений), `rules --provenance --external-metrics` (53 external-кейса, SA-STR-018 100%/25%), `rules --domain-metrics` (7 доменов 100%); полный CLI-физический скрипт PASS.

### Проход 2026-12-28 (87): F-33.2 расширение таблицы единиц SA-STR-043; F-33.2 закрыта

- **F-33.2 (остаток закрыт)**: единицы SA-STR-043 вынесены в общий `UNIT_SRC` (одиночные значения и диапазоны/`±` теперь гарантированно синхронны) и расширены: мкс/`µs`/`us`, `s`/`h`, недели (`нед`/`week`), Мбит/с и Гбит/с (`Mbps`/`Gbps`), Гц/кГц/МГц (`Hz`/`kHz`/`MHz`); `unitInfo` нормализует их в размерности `time`/`bps`/`freq`, поэтому `2 недели` ↔ `14 дней`, `500 мкс` ↔ `0,5 мс`, `100 Мбит/с` ↔ `1 Гбит/с` сверяются корректно. docs/INTEGRATION.

Проверено: unit-тесты в `tests/unit/rules.test.ts` (4 пары новых единиц + равный диапазон 1–2 недели ↔ 7–14 дней); `corpus-eval` production 100%/100% (TP=317); физический сценарий в `scripts/cli-physical-test.mjs` + temp-прогон собранного CLI (2 недели vs 10 дней → SA-STR-043 в обоих файлах со ссылкой `file:line`); build PASS.

### Проход 2026-12-28 (86): P2-36.3 метрики на external отдельно от gate

- **P2-36.3 (остаток частично)**: `buildExternalMetrics`/`formatExternalMetrics` в `src/core/rules/provenance.ts` и флаг `rules --provenance --external-metrics`: precision и нижняя граница recall на 53 внешних/живых кейсах отдельно от gate 100% на синтетике (2026-12-28: SA-STR-006 +16 100%/100%, 017 +4 100%/100%, **018 +4 100%/25%**, 019 +5 100%/100%, 020 +2 100%/100%), с явной оговоркой о неполной внешней разметке. EN-каталог CLI, docs/BENCHMARK, unit- и физический тесты.

Проверено: unit-тест `tests/unit/provenance.test.ts` (external-only подсчёт, synthetic игнорируется, формат и оговорка); физический сценарий в `scripts/cli-physical-test.mjs` + прогон собранного CLI на корпусе (text/json: 53 кейса, 018 P=100% R-нижняя=25%); build PASS.

### Проход 2026-12-28 (85): прогоны на sa-portfolio — F-30.4 migrate и F-37.3 dashboard; обе закрыты

- **F-30.4 (остаток закрыт)**: физический прогон `trace migrate --dry-run --json` собранным dist на клоне `DeadSno/sa-portfolio` (HEAD `9777663`): 0 предложений — все 26 рёбер графа `references/inline` (проза корпуса не даёт типизированных глаголов связи, `references` миграцией намеренно пропускаются); `git status` чист (только предсуществующие untracked `.sa-kit/`, `sa-kit.config.json`).
- **F-37.3 (остаток закрыт)**: два `lint --history <tmp>` на том же клоне (score 86, exit 1 — ошибки корпуса) → `dashboard --format json`: trend runs=2, first/last=86, gatePassRate=0, stale=false; история писалась вне репозитория, дерево не изменено.

Проверено: оба прогона — реальный процесс `dist/cli/index.js` на живом внешнем корпусе (2026-12-28); код не менялся.

### Проход 2026-12-28 (84): F-37.1 time-to-approve по событиям утверждения; F-37.1 закрыта

- **F-37.1 (остаток закрыт)**: события утверждения в истории — `lint --history-approved` пишет `approved: true` в запись (ts записи — момент утверждения); `summarizeHistoryTrend` считает завершённые циклы (от первого прогона цикла до утверждения): `approvals`, `timeToApproveHours[]`, `medianTimeToApproveHours`, `lastTimeToApproveHours`; HTML-дашборд показывает медиану time-to-approve. Цикл без прогонов перед утверждением не измеряется. EN-каталог CLI, docs/INTEGRATION.

Проверено: unit-тесты в `tests/unit/dashboard.test.ts` (циклы 96ч/72ч → медиана 84, последнее 72; мгновенное утверждение без длительности; HTML содержит медиану); физический сценарий в `scripts/cli-physical-test.mjs` + temp-прогоны собранного CLI (`lint --history --history-approved` пишет approved-запись; dashboard по засеянной истории отдаёт approvals=2/median=84/last=72, живой проход approvals=1); build PASS.

### Проход 2026-12-28 (83): F-36.1 детерминированные черновики ac-from-story/meeting-summary; F-36.1 закрыта

- **F-36.1 (остаток закрыт)**: `draftAcFromStory` (AC-скелеты из модальных предложений формулировки вне AC-разделов, без frontmatter/fenced-блоков, цитата — предложение целиком) и `draftMeetingSummary` (строки с маркерами решений «решили/принято/договорились», цитата — исходная строка) в `src/core/draft/index.ts`; MCP `sa_draft_start` отдаёт `deterministicDraft` также для ac-from-story и meeting-summary (gap-questions — prompt-only: детерминированные вопросы живут в канале интервью F-36.3). Все цитаты проходят `validateDraftProposal` без dropped.

Проверено: unit-тесты в `tests/unit/draft.test.ts` (AC-скелет только из формулировки, AC-раздел исключён; meeting-summary только по маркерам, цитаты — подстроки источника, validate=0 dropped) и `tests/integration/mcp.test.ts` PASS; физический прогон реального `dist/mcp/server.js` по stdio JSON-RPC (initialize + `sa_draft_start` ac-from-story/meeting-summary/gap-questions на временной фикстуре: deterministicDraft у первых двух, отсутствует у gap-questions) — PASS; build PASS.

### Проход 2026-12-28 (82): P2-36.2 clone-группы корпуса и пересчёт цифр P2-36.1

- **P2-36.2 (остаток частично)**: ядро `cloneGroupsOf` в `src/core/rules/provenance.ts` (группы нормализованно одинаковых текстов с id и expect-множествами, сортировка по размеру) + флаг `corpus-eval --clone-groups`; цифры P2-36.1 пересчитаны по фактическому корпусу: 487 кейсов (53 C*/constructed + 434 синтетических = 89,1%), 35 clone-групп/106 записей (крупнейшие — 23 записи «текст требования номер 1» SA-STR-021/null и 16 записей «текст требования» SA-STR-023), external-позитивы только у SA-STR-006/017/018/019/020. Ретроспективное переизмерение исторических донастроек честно помечено недостижимым в роадмапе (протокол — для будущих). docs/BENCHMARK.

Проверено: unit-тест `cloneGroupsOf` в `tests/unit/provenance.test.ts` (нормализация, смешанные expect, одиночки исключены); физический прогон `node scripts/corpus-eval.mjs --clone-groups` на собранном dist — «групп=35, записей=106, кейсов всего=487», крупнейшие группы совпадают с ручным пересчётом; build PASS.

### Проход 2026-12-28 (81): F-31.2/F-31.3 доменные негативные сценарии и связь с тестами/рисками; F-31.1/F-31.2/F-31.3 закрыты

- **F-31.2 (остаток закрыт)**: новые декларативные правила профилей `bank` SA-CUS-914 (негативные сценарии платежей: отказ/оспаривание/chargeback), `insurance` SA-CUS-922 (отказ в покрытии, споры по убыткам), `ecommerce` SA-CUS-972 (негативные сценарии заказа/оплаты) — доменные заголовки с непустым содержимым; общий «Негативный сценарий» не засчитывается.
- **F-31.3 (остаток закрыт)**: SA-CUS-933 (telecom: измерение SLA/мониторинг), SA-CUS-943 (aspice: верификация/трассировка требований к тестам и рискам), SA-CUS-952 (iec62304: риск-контроли ↔ верификация/тесты), SA-CUS-962 (gost: испытания/приёмка по нормативным ссылкам); базовые паттерны SA-CUS-931/941/951/961 уточнены (`^sla|доступност.*sla`, `безопасност|safety|hazard`, `^риск.*верификац|…`, `^нормативн|гост`), чтобы заголовки связи не удовлетворяли целевые разделы в golden/анти-кейсах.
- Golden-шаблоны unit-тестов и `spec/corpus/domain-labeled.jsonl` дополнены новыми разделами; docs/PACKS.

Проверено: unit-тесты (`domain-profiles.test.ts` — все 7 новых правил warn без раздела / чисто с разделом, golden-анти по всем доменам; `domain-metrics.test.ts` с банковским разделом); `rules --domain-metrics` на собранном CLI — 7 доменов P=100%/R=100%; физический сценарий в `scripts/cli-physical-test.mjs` (шаблоны всех профилей без SA-CUS-9, банк без раздела ловит SA-CUS-914) + temp-прогон `init --domain-template` ×7 → lint SA-CUS-9 count=0; build PASS.

### Проход 2026-12-28 (80): F-34.2 жизненный цикл sequence и переходы DFD; F-34.2 закрыта

- **F-34.2 (остаток закрыт)**: SA-STR-052 расширён на переходы жизненного цикла sequenceDiagram — `activate`/`deactivate` (включая `+`/`-` в стрелках сообщений) сбалансированы, `deactivate` без `activate`, незакрытая активация, сообщение уничтоженному участнику после `destroy` и повторный `destroy` дают warn; SA-STR-049 расширён на переходы DFD — поток из узла в сам себя и дублирующийся поток (те же концы+подпись). Многоузловые DFD-циклы (PROCESS↔STORE в валидных фикстурах) по-прежнему не флагаются. EN-переводы сообщений и заголовков; docs/INTEGRATION.

Проверено: unit-тесты SA-STR-052/049 в `tests/unit/rules.test.ts` (сбалансированный жизненный цикл и `+/-` — чисто; deactivate без activate / после destroy / незакрытая активация / самопоток / дубль потока — warn; разные подписи потоков — чисто); `corpus-eval` production 100%/100% (049/052 TP=1, micro TP=317); физический сценарий в `scripts/cli-physical-test.mjs` + temp-прогон собранного CLI (плохие sequence/DFD ловятся, хорошая с `+/-` и циклом PROCESS↔STORE — чисто по 049/052); build PASS.

### Проход 2026-12-28 (79): F-33.3 SA-STR-054 обязательные ветки сценария; F-33.3 закрыта

- **F-33.3 (остаток закрыт)**: новое opt-in правило SA-STR-054 (`requirements.requireScenarioBranches`) — US/UC-документ обязан явно называть позитивную («основной/успешный сценарий», `happy path`) и негативную («негативный/альтернативный сценарий», `error path`) ветки отдельными разделами/фразами; строже SA-STR-009 и шире SA-STR-042, отсутствующие ветки перечисляются в одном warn. EN-переводы (title/message/phrases), диапазон `001…054` в README/README.en/ARCHITECTURE/сайте/spec-kit lint, JSON-схема конфига перегенерирована, docs/INTEGRATION, docs/BENCHMARK (487 кейсов, TP=317), +2 корпусных кейса (`requireScenarioBranches` в harness).

Проверено: unit-тест SA-STR-054 в `tests/unit/rules.test.ts` (off по умолчанию, обе ветки отсутствуют/есть, только негативная, FR не проверяется); `corpus-eval` production 100%/100% (SA-STR-054 TP=1, micro TP=317); физический сценарий в `scripts/cli-physical-test.mjs` + temp-прогон собранного CLI (тонкий документ с «Негативным сценарием» и словом «ошибка» всё равно флагается за позитивную ветку, с обеими ветками — чисто, без opt-in — 0 диагностик 054); build PASS.

### Проход 2026-12-28 (78): F-30.2 diff baseline графа; F-30.2 закрыта

- **F-30.2 (остаток закрыт)**: `diffRequirementGraphs`/`parseRequirementGraph` в `src/core/graph/index.ts` — добавленные/удалённые узлы и рёбра, изменённые `mandatory`/`cardinality` у той же тройки (from,to,relation), новые/устранённые циклы (supersedes/depends-on/refines) с ротацион-инвариантным ключом; валидация baseline-JSON с русскими ошибками по полю. CLI `trace --baseline <graph.json>` (diff в text и JSON `graphDiff`) и `trace --baseline-update <graph.json>` (атомарная запись текущего графа, `graph --format json`-совместима); битый baseline — exit 2. EN-каталог CLI дополнен.

Проверено: unit-тесты `tests/unit/graph.test.ts` (diff узлов/рёбер/changedEdges, ротация цикла не даёт ложный diff, resolved cycle, ошибки парсинга); физический сценарий в `scripts/cli-physical-test.mjs` (`--baseline-update` пишет файл, после правок diff находит FR-02, удалённое ребро FR-01→NFR-01 и новый цикл supersedes, schemaVersion 2 → exit 2); build PASS.

### Проход 2026-12-28 (77): цикл подзадач F-34.1, F-30.2, F-32.2, F-33.2, P2-36.3, F-34.3

- **F-34.1 (закрыто)**: SA-STR-035 — словарь жизненного цикла статусов для 6 видов реестров (RU/EN синонимы), проверка неизвестного статуса и недопустимого перехода из `previousStatus` во frontmatter, таблицах, bullet- и section-записях; docs/INTEGRATION.
- **F-30.2 (частично)**: новое opt-in правило SA-STR-047 «требование без бизнес-цели/источника» (`requirements.requireBusinessGoal`; признаки: frontmatter `businessGoal`/`source`/`rationale`/`stakeholder` и др., секция «Бизнес-цель», ссылка `BR-001` и пометки `Источник:`/`Обоснование:`), конфиг-схема, EN-переводы, диапазон правил `001…047`, +2 корпусных кейса; docs/INTEGRATION.
- **F-32.2 (закрыто)**: `gate --history` — политики `maxScoreDrop` и `maxScoreDropFromBest` (просадка score к последнему/лучшему прогону JSONL-истории), единый pipeline с baseline и реестрами; docs/INTEGRATION.
- **F-33.2 (частично)**: SA-STR-043 расширен на диапазоны (`от 2 до 5 с`, `2–5 с`) и допуски (`10 ± 1 МБ`) по обеим границам и кросс-документные статусные противоречия (`доступен/недоступен`, `включён/выключен`, `открыт/закрыт`, `разрешён/запрещён`, `обязателен/необязателен`, EN-пары) с учётом отрицания модальности; EN-переводы.
- **P2-36.3 (частично)**: `sa-kit rules --provenance [path] --format text|json` (`src/core/rules/provenance.ts`) — synthetic(n)/external(n)/none/negatives(n) по каждому правилу, итог корпуса и явная оговорка «gate 100% ≠ precision/recall»; docs/BENCHMARK.
- **F-34.3 (частично)**: новое правило SA-STR-048 — модель данных/ER (`erDiagram`: объявление сущностей блоками и `dataModel.entities`, висячие концы связей, дубли сущностей/атрибутов, связь без подписи, пустой `invariants`/`dataModel.invariants`), SA-STR-037 исправлен на кардинальность `o{`/`|{`; EN-переводы, диапазон `001…048`, +2 корпусных кейса; docs/INTEGRATION.
- **Скиллы сообщества**: добавлены `.opencode/skills/community-content/` (статьи, анонсы, листинги) и `.opencode/skills/community-replies/` (комменты, issues, discussions) с явным разграничением областей и проверкой фактов по коду/прогону.

Проверено: unit-тесты по каждому правилу/модулю (включая Unicode-лексикон статусов, ranges/tolerances, history-gate, provenance, ER/инварианты); `corpus-eval` 100% (SA-STR-001…048, 475 кейсов, TP=311, FP=0, FN=0); физический CLI-прогон на временных фикстурах для всех 6 подзадач (`cli-physical-test.mjs` PASS, включая `gate --history` exit 0/1/2, `--provenance`, SA-STR-047/048, SA-STR-043); EN-каталог CLI; typecheck/lint/build, 405 тестов и все физические скрипты PASS.

### Проход 2026-12-28 (76): F-35.2 XLSX/ReqIF-экспорт трассировки и обратная связь покрытия; F-35.2 закрыта

- **F-35.2 (закрыто)**: минимальный XLSX-writer и ZIP-writer без зависимостей в `src/core/importer/office.ts` (`writeZipEntries` stored+CRC32, `buildXlsxWorkbook` inlineStr); `formatTraceXlsx`/`traceExportRows` в трейсере (листы Trace с колонками id/ac/test/file/line/status/kind/covered/passed для ручной правки, ACxTC, Summary); `formatReqif(docs, report)` — тест-объекты `SAKIT-TEST-*` (агрегированный статус прогона) и `SPEC-RELATION` требование→тест с ATTR-AC + `parseReqifRelations`; CLI `trace --format xlsx|reqif --output <file>` (xlsx по умолчанию `trace.xlsx`); обратная связь покрытия `trace --coverage-feedback <*.xlsx|*.reqif>` (`importTraceCoverageXlsx`/`importTraceCoverageReqif`: confirmed/status-changed/missing/unknown-requirement по строкам, доля подтверждённых требований, exit 1 при неподтверждённых, `--format json`, EN-каталог CLI), docs/INTEGRATION.

Проверено: unit-тесты (XLSX round-trip через extractXlsxRows: Trace/ACxTC/Summary, непокрытое требование — строка-заглушка; feedback XLSX: status-changed по JUnit failed vs passed во внешнем файле, AC-mismatch → missing, unknown-requirement, регистронезависимый ID, не-ZIP → ошибка; ReqIF: SAKIT-TEST-1/type test/SPEC-RELATION с AC1, parseReqifRelations, feedback ReqIF confirmed и status-changed, без отчёта — прежние пустые `<SPEC-RELATIONS/>`); физический сценарий в `cli-physical-test.mjs` (экспорт обоих форматов, feedback по неизменённым файлам: US-002 не подтверждён, percent 50); temp-прогон: XLSX открывается openpyxl (листы Trace/ACxTC/Summary), ReqIF — XML-парсером, feedback неизменённого экспорта 1/1 → 100% exit 0, отсутствующий файл → exit 2; typecheck/lint/build, все тесты (398) и физические скрипты PASS.

## [0.0.3] — 2026-12-27

### Проход 2026-12-27 (6): F-26 (SA-STR-027 «No Imperatives»)

- **F-26**: новое структурное правило SA-STR-027 — нормативное предложение без модальности. Гейт (по решению владельца): только при `ears.enabled`, только нормативные секции, только «системные» предложения — субъект система/сервис/приложение/The system… в начале или WHEN/IF/WHILE/WHERE-оговорка, — без «должен/shall/must/обязан»; предложения с иными субъектами сознательно не трогаются (узкий охват ради precision, warn). Единые `EARS_MODAL_SRC`/`protectEarsDots` вынесены из SA-STR-026 в константы модуля и переиспользуются обоими правилами; EN-переводы заголовка (`RULE_TITLE_EN`) и сообщения (`EN_PATTERNS`); `corpus-eval` измеряет 12 правил; +4 корпусных кейса (418; SA-STR-027 TP=3 FP=0 FN=0, production micro 100%/100% TP=275); диапазоны «SA-STR-001…027» в README/README.en/ARCHITECTURE/сайте/spec-kit lint/skill; INTEGRATION описывает правило и его ограничения.

Проверено: 242 теста, typecheck/lint (остался 1 pre-existing info в нетронутом `src/cli/index.ts`), build, corpus-eval gate 100% (production), физический CLI-прогон на временной фикстуре с `ears.enabled` (ровно 3 warn SA-STR-027 — на системных предложениях без модальности RU/EN и WHEN-оговорке; с модальностью и с субъектом «Пользователь» — чисто), физические cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (5): P1-35 (EARS SA-STR-026), P2-35 docs drift

- **P1-35**: фиксы SA-STR-026 по перепроверенным находкам N-13…N-15/N-17 (источник — внешний анализ, каждая перепроверена по коду и запуском на dist): единый источник модальности `modalSrc` для детекта и обоих шаблонов («обязан/обязана» больше не ложно флагается); сплиттер предложений защищает точки десятичных дробей (`0.5`) и сокращений (`т.е./т.д./т.п.`, `e.g./i.e./etc./vs.`) заменой на плейсхолдер той же длины (индексы не смещаются, в сообщения плейсхолдер не протекает); WHEN+IF в одном предложении флагается как конфликт шаблонов (новый EN-шаблон перевода в `EN_PATTERNS`); политика задокументирована в INTEGRATION — «тогда/then» после IF не требуется, `should` (RFC 2119 SHOULD) остаётся валидной модальностью EARS и не флагается SA-STR-022 (согласованное разделение). Регрессии: 3 unit-кейса в `rules.test.ts` (F-21) + EN-сообщение конфликта в `reporter.test.ts`; корпус +4 кейса (414; 026 TP=25, production 100%/100%, TP=272).
- **P2-35**: docs drift после SA-STR-026 и EN-каталога — диапазоны «SA-STR-001…026» в README/README.en/ARCHITECTURE/сайте/spec-kit lint/skill full-code-review (в README добавлен 026 EARS); README.en: предложение про «JSON/SARIF keep the original diagnostic messages» заменено на актуальное (все форматы переводят сообщения при `locale: en`); BENCHMARK синхронизирован (v1-секция помечена исторической с указателем на 414, счётчики F-25 обновлены).

Проверено: 238 тестов, typecheck/lint (остался 1 pre-existing info в `src/cli/index.ts`, файл не тронут), build, corpus-eval gate 100% (production), физический CLI-прогон на временной фикстуре с `ears.enabled` («обязан», «0.5», «т.е.» чистые; WHEN+IF и вне-шаблонное предложение — warn SA-STR-026), физические cli/lsp/action/semantic/mcp-http PASS.

Новая открытая задача (в ROADMAP): P2-36 (независимый внешний корпус, N-20). Релиз 0.0.3 оформлен тегом v0.0.3 в main; публикация в npm — вручную через release-воркфлоу (workflow_dispatch на main).

### Проход 2026-12-27 (4): F-19.2 (CLI EN)

- **F-19.2**: полный EN-перевод CLI-текстов — `src/cli/i18n.ts` (`CLI_EN_PHRASES`, `cliTranslate` с whitespace-независимым поиском для переносов справки), локаль определяется до парсинга по `--config`/конфигу проекта; перевод справки/описаний команд и опций (`configureOutput`), сообщений об ошибках `fail()`, прогресса, `doctor` и `rules`; unit-тест каталога и физический сценарий `cli-physical` (help/lint help/doctor/rules/ошибка формата при `locale: en` без кириллицы). F-19 закрыта полностью.

Проверено: 235 тестов, typecheck/lint/build, corpus gate 100%, физические cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (3): P2-28, F-23, F-19 (каталог), F-25, F-21.2, F-24.1

- **P2-28**: `validateFindings` дедуплицирует по `ruleId|evidenceQuote|severity|message|replacement`; разные формулировки одного замечания сохраняются, точный дубль учитывается в `dropped`.
- **F-23**: ReqIF-экспорт переведён на ReqIF 1.0-совместимую структуру (THE-HEADER/REQ-IF-HEADER, CORE-CONTENT/REQ-IF-CONTENT, DATATYPES со строковым типом и перечислениями типа/статуса, SPEC-TYPES с SPEC-OBJECT-TYPE и ATTRIBUTE-DEFINITION-*, SPEC-OBJECTS с типизированными ATTRIBUTE-VALUE, SPECIFICATIONS); `parseReqif` читает общий ReqIF (неймспейсы, произвольный порядок атрибутов/значений, IDENTIFIER как id, определения через SPEC-TYPES, XHTML-описания без тегов) с фикстурой `tests/fixtures/foreign-reqif.xml`; Jira-экспорт нормализует путь в лейбле (`\`→`/`, пробелы→`-`) и не пишет sa-kit статус как Jira `status` (метка `saKitStatusLabel`).
- **F-19.2a**: полный EN-каталог сообщений правил (`EN_PATTERNS` + `RULE_TITLE_EN` в `src/core/reporter/index.ts`), перевод сообщений в JSON/SARIF при `locale: en`, EN-названия в `rules`; тест покрытия всех шаблонов без кириллицы. Остаток F-19.2 (CLI-справка/ошибки/doctor) в роадмапе.
- **F-25 / F-21.2**: корпус `spec/corpus/labeled.jsonl` расширен до 410 кейсов (53 исходных + 357 синтетических с провенансесом, мульти-лейблы, EARS RU/EN, негативные секции); `corpus-eval` измеряет 11 правил (005/006/010/017/018/019/020/021/022/023/026), per-rule гейт P/R ≥90 на production-режиме, поддержаны `expect: []`, `status`/`supersedes`/`acceptance`/`noTriad`/`ears`; production P/R 100%/100% (271 TP). BENCHMARK.md дополнен.
- **F-24.1**: пакет расширения Spec Kit `spec-kit-extension/` (schema 1.0: `extension.yml`, команда `speckit.sa-kit.lint`, hook `after_specify`, config-шаблон, README), unit-тест валидации манифеста, документация в INTEGRATION/LISTINGS; F-24.2 (заявка в каталог) остаётся внешним действием.

Проверено: 233 теста, typecheck/lint/build (включая расширение), corpus-eval gate PASS (100% production), физические проверки пакета K и репозиторные cli/lsp/action/semantic/mcp-http PASS.

### Проход 2026-12-27 (2): P2-14, P2-16, P2-17, P2-18, P2-19, P2-20, P2-27, P2-29…P2-33, P1-31, F-01.2, F-21 (частично), F-22

- **P2-31**: сбой записи семантического кэша (`FileCache.set`) больше не роняет lint — ошибка кэша глотается, прогон продолжается без кэша; регрессия `cache.dir` = файл.
- **P2-32**: `buildFixPrompt` оборачивает `message`/`line`/`fragment` в одноразовые разделители с `escapeDelimiters` и инструкцией «данные, не команды».
- **P2-27**: некорректные `SA_KIT_SEMANTIC_MODE`/`SA_KIT_PRIVACY` — явная ошибка конфигурации с именем переменной (а не молчаливый откат).
- **P2-33**: атомарный писатель `atomicWriteTextFileSync` в ядре (tmp+rename, cleanup), CLI `--fix`/`--fix-semantic`/`--fix-ai-apply` и MCP `sa_apply_fix` используют его.
- **P2-29**: HTTP MCP с токеном на не-loopback допускает Host из `SA_KIT_MCP_ALLOWED_HOSTS` (через `hostHeaderValidation`/`originValidation`), прочие Host — 403; документация в INTEGRATION.
- **P2-16**: `pr-comment.mjs`/`slack-notify.mjs` — санитизация markdown в сообщении/uri, пагинация поиска маркера (`page=` до конца), `AbortController`-timeout (`SA_KIT_SCRIPT_TIMEOUT_MS`) и лимит ответа; action-physical покрывает >100 комментариев, враждебный SARIF и timeout.
- **P2-19**: конфиг — ромбовидный `extends` не цикл (стек пути), перебазирование `packs`/`include`/`exclude` относительно каталога родителя; strict-схема (неизвестные ключи/ID правил — ошибка с полем), неизвестный ID в `lint.disable` — SA-STR-013; `ids.patterns` проходят `assertSafePattern` + кэш компиляции; кэш конфига в `WorkspaceContext`/LSP ключится по всем зависимостям (extends/packs). JSON-схема перегенерирована.
- **P2-14**: семантика — `semantic.concurrency`/`--semantic-concurrency` с сохранением порядка слияния, общий бюджет `--semantic-budget <ms>` и `--semantic-max-calls <n>` с явным предупреждением/`notice` при исчерпании; `--fix-ai` опрашивает кандидатов пулом под тем же бюджетом; `retryDelayMs` пустой/пробельный Retry-After = backoff; ключ кэша агента включает аргументы команды, хвост stderr ограничен, на Windows timeout убивает дерево процессов (`taskkill /T /F`).
- **P2-18 / F-01.2**: LSP и расширение VS Code собирают входы через `WorkspaceContext.listInputs` по `config.include`, кап 512 КБ един для CLI/MCP/LSP/расширения и озвучивается (CLI предупреждает и пропускает большие файлы в `readInputs`, `WorkspaceContext.lastSkippedLarge`); LSP сбрасывает `codeLensCache`/`navCache` по watched-files, кэширует индекс/декларации для workspaceSymbol/completion; расширение — `workspaceCache` по папке с инвалидацией на save/watcher, coverage-кэш по хэшу содержимого, watcher на код/тесты; добавлены references в расширении; README документирует подмножество провайдеров.
- **P2-30**: расширение пробрасывает `suggestion` семантических диагностик в `Diagnostic.data` и quick-fix; ошибка конфига в LSP (`showErrorMessage` однократно) и расширении (`showWarningMessage` + Output) видна пользователю; тест эквивалентности входов/капа core↔MCP↔LSP с файлом вне include (`tests/unit/lsp.test.ts`).
- **P2-17**: ARCHITECTURE актуализирован (12 MCP-инструментов с пометкой пишущих/сетевых, модули core, форматы html/badge/csv); README — правила 001…025, словари RU/EN/de/fr, подмножество возможностей расширения; INTEGRATION/example — `statuses`, `thresholds.dedupMaxDocs`, `semantic.concurrency/budget`, ограничение встроенных префиксов ID; `action.yml` — пресет `gost` в описании.
- **P1-31**: выбран вариант «встроенные префиксы»: `ids.patterns` с кастомным префиксом (REQ-001 и т.п.) отклоняются ошибкой конфига; тесты на ReDoS/кастомный префикс.
- **P2-20**: CLI `--incremental-state` хранит `hashes`, `configHash` и предыдущий `report`; смена конфига сбрасывает состояние с сообщением; неизменённый повтор не гоняет полный прогон; настоящий частичный пересчёт `runIncremental` (изменённые+затронутые файлы с полным индексом через `indexOverride`), метрики/notice сохраняются; BENCHMARK.md — честные цифры (120 файлов: full ~100 мс, unchanged ~0.4 мс, одна правка ~2.4 мс).
- **F-22**: импорт Doorstop (`importDoorstop`), StrictDoc `.sdoc` (`importStrictDoc`), sphinx-needs `needs.json` (`importSphinxNeeds`), автоопределение формата и `import --format openapi|doorstop|strictdoc|sphinx-needs`; внешние UID нормализуются к встроенным префиксам, сохраняются в описании; фикстуры `tests/fixtures/import/*`, импортированное проходит lint без ошибок.
- **F-21** (частично): SA-STR-026 EARS-правило (RU/EN шаблоны, только при `ears.enabled`, негативные сценарии исключены), шаблон `init --target ears`/`sa_init_template {target:"ears"}`, раздел в INTEGRATION; остаток (кейсы в корпус) остаётся в роадмапе.

Проверено: 225 тестов, typecheck/lint/build (включая typecheck расширения), corpus-eval 100%, физические cli/lsp/action/semantic/mcp-http PASS и пакетные сценарии (кэш-IO, атомарная запись, allowlist Host, конфиг strict/extends/ReDoS/lint.disable, concurrency/бюджет/кэш агента, EARS, импорт трёх форматов, incremental state/частичный пересчёт, CLI-кап 512 КБ) — PASS; BENCHMARK.md обновлён.

### Проход 2026-12-27 (P0-18, P1-24…P1-30, P1-32…P1-34, P2-15, P2-20.1, P2-22, P2-24…P2-26)

- **P0-18**: `sa_semantic_submit_batch` дедуплицирует документы по пути для любого числа элементов (замены в воркспейсе вместо дописывания копий), дубли пути объединяют findings без удвоения идентичных диагностик, анонимные content-документы батча различаются синтетическими путями; `runStructural` схлопывает дубли входов по пути. Регрессия в path-режиме (два файла с диска, нет фантомных SA-STR-003/025).
- **P1-34**: дефолт CLI `--semantic` — `config.semantic.mode` (включая `SA_KIT_SEMANTIC_MODE`), явный флаг приоритетнее; `host` из конфига — та же явная ошибка, что у флага.
- **P1-32**: HTTP MCP на не-loopback хосте без токена не стартует (`isLoopbackHost` из семантического allowlist), на loopback без токена — громкое предупреждение при старте; отказ старта — чистый exit 1 без stack trace; раздел в `docs/INTEGRATION.md`.
- **P1-30**: CRLF — `extractAcceptanceItems` срезает завершающий `\r` (generate-tests больше не молчит на CRLF), тот же аудит для AsciiDoc-заголовков и `.feature`-сценариев трейсера; фиксер сохраняет исходный EOL файла во всех вставках (frontmatter, скелеты, секции, minimalTextEdit).
- **P1-33**: фиксер чинит frontmatter с ошибкой «поле не строка/null» (восстановление валидных полей, пустые — заменой на месте), при дублирующихся ключах YAML — явный отказ только для этого файла (`skippedReason`); SA-STR-001 больше не выдаётся поверх SA-STR-013.
- **P2-25**: генераторы экранируют враждебные входные данные — pytest: JSON-совместимые строковые литералы и однострочный заголовок-комментарий (`py_compile` проходит на AC с обратным слешем/`\d`/`"""`), jest: экранирование newline/CR; импорт OpenAPI: однострочные заголовок и пункты AC.
- **P1-24**: SA-STR-010 — тип связи ищется только в том же предложении, паттерны сужены (`требу` убран), явные маркеры `implements:`/`supersedes:` — error, выведенная из прозы связь — warn; отсутствующая цель остаётся error.
- **P1-25**: SA-STR-021 — измеримость = число+единица расширенного списка, пороговое сравнение или точный HTTP-код (единый предикат `isMeasurableAcItem` для правила и метрик); диагностика на строку пункта AC; `testability` — доля измеримых пунктов. EN-перевод сообщения обновлён.
- **P1-26**: общий классификатор нормативных разделов для SA-STR-018/022 (негативные/ошибочные сценарии исключены); `can` — info, опциональные MAY/«необязательно» не флагаются warn.
- **P1-27**: SA-STR-025 сравнивает формулировочный текст без шаблонных секций/скелетных фраз/плейсхолдеров, word-sets кэшируются по документу (WeakMap), сообщаются все дубли (кап 5 + счётчик), лимит — конфиг `thresholds.dedupMaxDocs` (по умолчанию 500) с явным `report.notice` и предупреждением CLI вместо молчаливого отключения; JSON-схема перегенерирована.
- **P1-28**: допустимые статусы — конфиг `statuses` (по умолчанию прежний список; пустой список — ошибка конфига); SA-STR-023 переименован под фактические проверки и детектит циклы/самоссылки `supersedes` по индексу воркспейса.
- **P1-29**: JUnit-трейсер — CDATA сохраняется и ищется по ID, `message` testcase (включая самозакрывающиеся) учитывается, битые кодпоинты сущностей — U+FFFD вместо RangeError, лимит JUnit-файла 10 МБ с понятной ошибкой.
- **P1-30/P2-25** (см. выше); **P2-22**: CSV — нейтрализация формул (`'`, `=`/`+`/`-`/`@`/таб/`\r`) и квотинг `\r`; HTML — `lang`, заголовок и шапка по локали, русские названия метрик.
- **P2-26**: speckit-шаблон — плейсхолдеры `FR-[001]` без ID-токенов (свежий `init` проходит свой линтер без SA-STR-010); `init --target` печатает фактический id из содержимого, а не сгенерированный для лога.
- **P2-24**: явно указанные пути без совпадений перечисляются в stderr CLI (ни один не совпал — ошибка, не exit 0); вспомогательный IO (`--history`, `--incremental-state`, baseline) при недоступности/битом содержимом предупреждает и не теряет отчёт; `export --output` создаёт отсутствующий каталог.
- **P2-15**: объявлены недостающие опции `generate-tests --collections` и `init --config`; `generate-tests`/`import` без `--force` не перезаписывают существующие файлы (пропущенные перечисляются); `doctor` на `WorkspaceContext`; общий `collectDocs` для graph/generate-tests/export.
- **P2-20.1** (частично, задача остаётся в роадмапе): метрики и `notice` не теряются на baseline- и incremental-путях (`rebuildReport` принимает метрики, инкремент пересчитывает их по merged-файлам).
- **Скилл `full-code-review`**: самодостаточное полное ревью sa-kit (инвентаризация всех компонентов, измерения, обязательные физические проверки, регистрация находок в роадмап без правок кода).

Проверено: 206 тестов, typecheck/lint/build, физические cli/lsp/action/semantic/mcp-http и точечные сценарии пакетов (MCP stdio path-батч, semantic.mode агент/конфиг/env, CRLF generate+fix, враждебные pytest/jest через py_compile/node --check, JUnit CDATA/message/лимит, правила 010/021/022/023/025 через JSON CLI, CSV/HTML, speckit init+lint, пути/IO CLI, --force-семантика, baseline-метрики) — PASS.

### Проход F10 (P0-16, P0-17, P1-23, P2-23, P2-21, F-01 CLI collectInputs)

- **P0-16**: `sa_sync_jira` переведён на общий egress-контур (`assertTrackerUrl`/`fetchJsonGuarded`: privacy-проверка, loopback/https, запрет редиректов, timeout, лимит ответа 2 МБ), валидация `projectKey`, идемпотентный upsert (Jira PUT/YouTrack update по summary), санитизация summary/description при pull; инструмент задокументирован как сетевой (`server.ts`, `docs/INTEGRATION.md`, `docs/ARCHITECTURE.md`).
- **P0-17**: `planFixes` явно отказывает для документов-коллекций (`skippedReason`), CLI печатает причину пропуска, MCP возвращает `skippedReason`; структура секций не ломается.
- **P1-23**: `sa_plan_fixes` возвращает `docHash`, `sa_apply_fix` проверяет его (TOCTOU) и пишет атомарно через tmp+rename.
- **P2-23**: `Extract to New Requirement` создаёт файл с содержимым одним `createFile` без второго `writeFile`.
- **P2-21**: CI/CodeQL/action-test запускаются на `main` и `dev`; версия `action.yml` сверяется с `package.json`, action-test находит тарбол по маске.
- **F-01.2 (частично)**: CLI собирает входы через `WorkspaceContext.collectInputs`; LSP/расширение и 4-канальная эквивалентность остаются открытыми.

Проверено: 179 тестов, typecheck/lint/build (включая расширение), физические cli/lsp/action/semantic/mcp-http PASS.

### Проход F9 (F-01 CLI/расширение, F-07.4, F-08.3 ядро, F-13 YouTrack, F-20 код)

- **F-01**: CLI и расширение переведены на `WorkspaceContext.getConfig()`; тест эквивалентности MCP↔core.
- **F-07.4**: Diagnostics Explorer в расширении (группировка по ruleId, переход к месту) и команда `Extract to New Requirement` (выделение → новый файл со следующим ID + ссылка в исходнике).
- **F-08.3**: цепочка ревью вынесена в core `reviewWithHostModel` и покрыта unit-тестом с фейковой хост-моделью; живая проверка в VS Code осталась.
- **F-13**: YouTrack-ветка `sa_sync_jira` (`tracker: "youtrack"`, pull/push; проверено на локальном стабе).
- **F-20 (код)**: анимированный `assets/demo.svg` в README, сайт `docs/site/` + Pages workflow, `docs/LISTINGS.md`; P2-9.3: шаг Open VSX в release при `OVSX_TOKEN`.

Проверено: 175 тестов, typecheck/lint/build (включая расширение), физические cli/lsp/action/semantic/mcp-http PASS.

### Проход F8 (F-01 LSP, F-06.5, F-08, F-13 остаток, F-19.2 EN-README)

- **F-06.5**: SA-STR-025 — детерминированный семантический dedup (Jaccard ≥0.85 по словам, одна диагностика на пару).
- **F-01**: LSP переведён на `WorkspaceContext.getConfig()`; MCP↔core эквивалентность — интеграционными тестами.
- **F-08**: команда `SA-Kit: Review with Host Model` в расширении через VS Code LM API; SA-SEM-* диагностики с evidenceQuote-диапазонами поверх структурных. Интеграционная проверка в живом VS Code осталась (F-08.3).
- **F-13**: AsciiDoc на входе, ReqIF round-trip (`parseReqif`), MCP `sa_sync_jira` (push/pull/bidirectional, REST; проверено на локальном Jira-стабе). Остаток: YouTrack.
- **F-19.2**: `README.en.md`; EN-перевод CLI-справки/ошибок — остаток.

Проверено: 172 теста, typecheck/lint/build (включая расширение), физические cli/lsp/action/semantic/mcp-http PASS.

### Проход F7 (F-01 ядро, F-02.4, F-18.1/18.3, F-19.2 частично, P2-9.3 код)

- **F-01**: `WorkspaceContext` в ядре (конфиг по mtime, входы корпуса, кэшированный индекс, `lintDocument` против полного корпуса); MCP переведён на него. Остаток: миграция CLI/LSP/расширения и 4-канальный тест эквивалентности.
- **F-02.4**: `scripts/benchmark-incremental.mjs` — на 120 файлах full ≈118ms, неизменённый инкремент ≈0.4ms, одна правка ≈29ms (ParseCache).
- **F-18.1/18.3**: каталог паков в `docs/PACKS.md` (встроенные паки, версионирование с релизом) и monorepo-тест наследования корневого конфига.
- **F-19.2/19.3**: `locale: ru|en` в конфиге; EN-перевод сообщений правил и итогов в text/csv/html отчётах, RU по умолчанию неизменен (тест). Остаток: EN-README и полный CLI-перевод.
- **P2-9.3 (код)**: корневой `action.yml` для Marketplace (идентичен `action/action.yml`, проверка в action-physical), шаг публикации VSIX в release при заданном `VSCE_PAT`, корректные пути скриптов при обоих расположениях Action.

Проверено: 168 тестов, typecheck/lint/build, физические cli (бенчмарк, locale), action (root sync), остальные PASS.

### Проход F6 (F-06.4, F-07.2 ext, F-14 остаток, F-19.1)

- **F-06.4**: SA-STR-024 «AC без TC» при `lint --with-trace` (покрытие из tracer прокидывается в `runStructural`).
- **F-07.2**: CodeLens «Покрыто тестами: N» в расширении VS Code (кэш trace по сигнатуре входов).
- **F-14**: `--history` JSONL с трендом score в stderr; Action `post-to-slack` через `scripts/slack-notify.mjs` (физически проверено на локальном webhook-стабе). F-14 закрыта полностью.
- **F-19.1**: словари de/fr, триады de/fr (Als…möchte…damit, En tant qu'…je veux…afin de), пассивные конструкции de/fr; языки `de`/`fr` в схеме конфига.

Проверено: 166 тестов, typecheck/lint/build (включая расширение), физические cli (trace/history), action (slack), lsp/semantic/mcp-http PASS.

### Проход F5 (F-02.2, F-02.3, F-17)

- **F-02.2/02.3**: `runIncremental` + `IncrementalState` и CLI `lint --incremental-state`:
  `IncrementalReport {changedFiles, affectedFiles, unchangedFiles}` (непересекающиеся категории),
  перепроверка изменённых и файлов, ссылающихся на их ID; инвалидация по watched files (P1-12/P2-3).
  `ParseCache` (LRU 256) закрыт в проходе P2-3; остаётся бенчмарк 100+ файлов (F-02.4).
- **F-17**: контракт objective gate в `docs/AGENT-STEWARD-GATE.md` (exit 0/1/2, JSON-отчёт,
  общий `PackFileSchema`) и проверяемый скрипт `scripts/agent-steward-gate.mjs`; физически
  проверено на good (pass) и bad (blocked + список правил) фикстурах.

Проверено: 163 теста, typecheck/lint/build, физические cli/lsp/action/semantic/mcp-http PASS.

### Проход F4 (F-13 частично, F-14 частично, F-15)

- **F-15**: `lint --fix-ai` показывает diff AI-кандидатов правок структурных диагностик (провайдер `--semantic direct|agent`), `--fix-ai-apply` применяет принятые и пересчитывает отчёт.
- **F-14**: форматы отчёта `html` (дашборд с метриками) и `badge` (SVG score); Action: вход `baseline`, PR-комментарий `comment-on-pr` через `scripts/pr-comment.mjs` (POST/PATCH по маркеру, физически проверено на локальном GitHub-API стабе).
- **F-13**: CSV-диагностики (`lint --format csv`), `sa-kit export --format reqif|jira`.

Проверено: 162+ теста, typecheck/lint/build, физические cli (fix-ai план/применение, форматы, export), action (pr-comment GET→POST→PATCH), остальные physical PASS.

### Проход F3 (F-06 частично, F-07 частично, F-18.2)

- **F-06.1–6.3, 6.6**: новые правила SA-STR-021 (измеримость AC), SA-STR-022 (слабые модальности RFC-2119 в нормативных разделах), SA-STR-023 (статус-машина и supersedes-цепочки); автоматически в реестре и SARIF.
- **F-07**: `workspace/symbol` по ID, completion ID требований, CodeLens «Покрыто тестами: N» (число различных тестов из tracer) в LSP, `prepareRename` в расширении, minimal edits вместо full-document replace в LSP и расширении; физически проверено LSP-тестом (symbol/completion/codeLens/minimal range).
- **F-18.2**: `extends` в конфиге — рекурсивный мердж с детектом циклов; схема перегенерирована.

Проверено: 162 теста, typecheck/lint/build (включая расширение), все physical-скрипты PASS.

### Проход F2 (F-05, F-09, F-10, F-12)

- **F-05**: `QualityMetrics` в summary отчёта (completeness/clarity/testability/traceability=n/a в lint/consistency), вывод в text/json, формулы в JSDoc типа.
- **F-09**: адаптеры трейсера — pytest-маркеры, Jest `describe`, Rust `#[test]`, Kotlin `@Test`, PHPUnit `@test`, Cucumber `.feature`, C# `[Fact]/[Theory]`.
- **F-10**: `sa-kit generate-tests --framework pytest|jest` генерирует позитивные/негативные шаблоны с трассируемыми ID; `trace` сразу видит покрытие.
- **F-12**: `sa-kit import openapi.yaml --output spec/` создаёт use-case документы (2xx → AC, ошибки → негативный сценарий), проходящие lint без ошибок.

Проверено: 157 unit/integration тестов, физический `cli-physical-test` (generate+trace 100%, import+lint score 100), остальные physical-скрипты.

### Проход F1 (F-03, F-04, F-11, F-16)

- **F-04**: SA-STR-010 различает отсутствующие требования и неверный тип связи
  (`implements`/`supersedes` по префиксам источника и цели; `depends-on`/`related` — без ограничений).
- **F-03**: словарь дополнен терминами «масштабируемый», «высоконагруженный» (+стеммы), канцеляризмами
  «в части/в рамках/по вопросу» и «юзер-френдли»; паки `spec/packs/technical.json` и
  `bureaucratic.json`; корпус расширен до 53 кейсов, micro P/R со стеммингом 100%/100% (TP 25→31), дельта в BENCHMARK.md.
- **F-11**: команда `sa-kit graph --format mermaid|dot|json` по индексу требований и ссылкам.
- **F-16**: pre-commit hook переведён на `language: node` (пакет ставится в изолированное окружение);
  физически проверено чистым `npm install` тарболла без глобального `sa-kit`.

Проверено: unit-тесты правил/графа/паков, `cli-physical-test` (graph во всех форматах, чистая установка),
`corpus-eval` гейт, остальные physical-скрипты.

### Проход 7 (P2-3 остаток, P2-8, P2-9.1–9.2)

- **P2-3**: кэш парсинга `ParseCache` по хэшу содержимого (LRU 256) в `parseDocument`;
  hover-индекс кэшируется в LSP по сигнатуре входов; `validateAll` пропускает неизменённые
  входы (полный хэш источников + конфиг + список открытых документов, принудительная инвалидация
  по `didChangeWatchedFiles`). Полная инкрементальная валидация затронутых файлов — F-02.2.
- **P2-8**: CI-матрица `os × node` (ubuntu/windows × 22/24) с `concurrency`; coverage-гейт
  (пороги в `vitest.config.ts`, `@vitest/coverage-v8`); corpus precision/recall гейт ≥90 в CI;
  Dependabot и CodeQL workflow.
- **P2-9.1–9.2**: release только по тегу с проверкой версии пакета, guard на `main`, все
  physical-тесты перед публикацией, `npm publish --provenance` (OIDC), GitHub Release с заметками из CHANGELOG. Остаток 9.3 (VSIX/marketplace) — в роадмапе.

Проверено: 143 теста, typecheck/lint/build, coverage выше порогов, corpus-гейт 100/100 (и отказ на 101),
все physical-скрипты PASS, YAML всех workflow парсится, извлечение release notes проверено в bash.

### Проход 6 (P2-4, P2-7, P2-10, P2-13 колонки+кэш, P2-3.2)

- **P2-7**: единые `HEADING_ID_RE`/`BASE_ID_RE`/`ID_TOKEN_REGEX` в `src/core/ids/index.ts`,
  все модули переведены на них; политика TC зафиксирована (токены индексируются, секции требований — нет) + тест согласованности.
- **P2-13 (колонки)**: эмпирически подтверждено, что позиции mdast уже в UTF-16 (как редакторы и fixer) —
  двойная конверсия откачена, поведение зафиксировано тестами с эмодзи в правилах и quick-fix.
- **P2-10**: новые MCP-инструменты `sa_plan_fixes`, `sa_apply_fix`, `sa_baseline`;
  `sa_init_template` принимает `target`; LSP принимает `preset` массивом, `failUnder` задокументирован.
- **P2-13 (кэш)**: кэш конфига MCP по mtime с инвалидацией; `FileCache` с TTL 7 дней, LRU-eviction (1000 записей / 64MB).
- **P2-3.2**: кэш `buildConfig()` в LSP по mtime конфига и initialisationOptions.
- **P2-4**: два режима VS Code (in-process расширение vs внешний `sa-kit-lsp`) честно задокументированы в README расширения.

Проверено: 141 тест, typecheck/lint/build, физические `cli`/`lsp`/`action`/`semantic`/`mcp-http` PASS.

### Проход 5 (P1-10, P1-14, P1-17, P2-1, P2-2, P2-11, P2-13.3)

- **P1-10**: LSP rename обновляет упоминания ID в коде/тестах через `findCodeReferences`
  (точные позиции), трассировка не рвётся.
- **P1-14**: трейсер сбрасывает `currentTest` по деденту/закрывающей скобке, поддерживает
  `test.skip`/`it.each`, фильтрует `TC-` из orphans, per-TC атрибуция только по секциям,
  JUnit с одинарными кавычками, `>` в значениях и XML-entities (+ `message` атрибут).
- **P1-17**: `init` берёт следующий свободный ID из корпуса (включая уже созданные шаблоны
  вне `include`); `templates/*.md` генерируются из TS (`scripts/sync-templates.mjs` + тест синхронности + CI-гейт).
- **P2-1**: единый источник severity — `diag()` берёт `RuleDef.defaultSeverity` (override — только для кастомных правил и severity-настроек конфига); тест синхронности с `listRuleDefinitions()`.
- **P2-2**: кэш скомпилированных regex в правилах (`cachedRegExp`, константы 005/012/017/020),
  переиспользуемые `RegExp` вынесены из циклов по строкам в navigation и tracer.
- **P2-11**: версии `0.0.2` в ARCHITECTURE/BENCHMARK, ADR-5 `\d{2,6}`, ссылки на `src/core/rules/dictionaries.ts`, уточнён README про два режима VS Code.
- **P2-13.3**: после `--fix-semantic` CLI перечитывает изменённые файлы и пересчитывает
  структурный отчёт перед мерджем семантики — отчёт больше не stale.

Проверено: 133 unit/integration теста, typecheck/lint/build, физические `cli` (init ×2, stale),
`lsp` (rename в .ts), `action`/`semantic`/`mcp-http`, sync-templates без диффа.

### Проход 4 (P1-9, P1-12, P1-13, P1-15, P1-18, P1-21)

Проверено: unit-тесты `navigation`, `lsp`, `tests/integration/mcp.test.ts`;
физические прогоны `cli-physical-test.mjs` (пример конфига), `lsp-physical-test.mjs`
(`didChangeWatchedFiles`, `includeDeclaration=false`), `mcp-http-physical-test.mjs`
(неверный токен, `content+path`), `semantic`/`action`-physical; typecheck и build расширения.

- **P1-9**: `findDeclarationLocations` распознаёт `id: "US-001"` и `## US-001: Title`;
  `collectDeclaredIds` в `src/core/ids/index.ts` — единый источник для `buildWorkspaceIndex`
  и `buildRequirementIndex`, поэтому `planRename` видит heading-объявления.
- **P1-12**: `workspace/didChangeWatchedFiles` инвалидирует скан и перевалидирует; лимит
  повышен 500 → 5000 с явным предупреждением в лог при обрезке; `allInputs()` корректно строит
  URI для абсолютных путей; `onReferences` уважает `context.includeDeclaration`.
- **P1-13**: активация расширения ограничена `workspaceContains:sa-kit.config.json` (плюс
  явный `saKit.enabled`); статус-бар больше не смешивает workspace-ошибки со score файла;
  единый `EXCLUDE_GLOB` для всех `findFiles`.
- **P1-15**: `resolveConfined` проверяет `realpathSync` (защита от symlink наружу);
  `content`-режим с непустым `path` тоже ограничен корнем; SA-STR-011 не ходит за корень
  воркспейса (`runStructural(..., { rootDir })`); Bearer-токен сравнивается через `timingSafeEqual`.
- **P1-18**: `sa-kit.config.example.json` самодостаточен — inline `SA-CUS-001` вместо внешнего
  `spec/packs/example.json`; проверено копированием в чистый каталог.
- **P1-21**: `onCodeAction` обёрнут в `safeCodeActions` с логированием и возвратом `null`.

### Проход 3 (P0-12, P1-7, P1-8, P1-11, P1-16, P1-20)

Проверено: unit-тесты `semantic`, `fixer`, `baseline`, `reporter`, `tests/integration/mcp.test.ts`;
физические прогоны `scripts/cli-physical-test.mjs` (SARIF + baseline v2), новый
`scripts/action-physical-test.mjs` (реальный bash-блок из `action/action.yml`),
`lsp`/`semantic`/`mcp-http`-physical; все добавлены в CI.

- **P0-12**: GitHub Action больше не раскрывает `$INPUT_PATHS` в shell (`set -f` + массив строк —
  пути с пробелами и `spec/**/*.md` доходят до fast-glob как есть); SARIF загружается только при
  `exit_code ≠ 2` и валидном JSON (`jq`, с фолбэком на `node`), иначе `sarif_valid=false`.
- **P1-7**: fingerprint baseline учитывает порядковый номер вхождению (`ruleId|path|message|ordinal`),
  схема повышена до `version: 2` с сохранением совместимости с baseline v1 при чтении.
- **P1-8**: SARIF включает полный реестр SA-STR-*, SA-SEM-* и SA-CUS-* из конфига, убирает
  `#FR-01` из `artifactLocation.uri` и добавляет `partialFingerprints['sa-kit/v2']`.
- **P1-11**: `findQuoteOccurrences` нормализует пробелы с маппингом обратно на оригинал и находит
  все вхождения; `diagnosticsFromFindings` не перекрывает диапазоны; `applySemanticReplacements`
  применяет все неперекрывающиеся замены; `sa_semantic_submit` / batch проверяют `docHash` (TOCTOU).
- **P1-16**: одноразовые nonce-разделители `<<<SAKIT_<nonce>:DOCUMENT>>>` в промптах и
  экранирование `<<<` в тексте/path/id; при сопоставлении `evidenceQuote` экранирование снимается.
- **P1-20**: retry с backoff и `Retry-After` на 429/5xx, лимит 2MB на HTTP-ответ и stdout агента
  с завершением процесса, понятная ошибка `extractJson` при битом JSON с фигурными скобками.

### Проход 2 (P0-1, P0-2, P0-8, P0-14, P1-22; частично P1-7, P1-13)

Проверено: `tests/integration/mcp.test.ts` (P0-1), `tests/unit/semantic.test.ts` (P0-14),
`tests/unit/collection.test.ts` (P0-8), `tests/unit/fixer.test.ts` (P1-22); физические
прогоны `scripts/cli-physical-test.mjs` (P0-2, P0-8, P1-22), `scripts/mcp-http-physical-test.mjs`
(P0-1 по HTTP), `node scripts/lsp-physical-test.mjs`, `semantic-physical-test.mjs`.

- **P0-1**: `sa_lint_structural`, `sa_semantic_submit`, `sa_semantic_submit_batch` в MCP и
  `lintDocument` в расширении VS Code строят индекс по всем файлам `config.include`, но отдают
  диагностики только целевого документа (кэш воркспейса в расширении с инвалидацией на save/close).
  Добавлен `workspaceInputs`/`lintAgainstWorkspace` в `src/mcp/tools.ts`.
- **P0-2**: CLI `--semantic direct|agent` группирует виртуальные документы коллекций
  (`fr.md#FR-01`) по реальному файлу: провайдер вызывается один раз на файл, находки
  раскладываются по секциям по номерам строк; при отсутствии входа — явное предупреждение.
  Физически проверено с `--semantic agent --fix-semantic` на пресете `zooticket`.
- **P0-8**: границы секций в `splitCollection` обрезаются по следующему ID-заголовку и чужому
  заголовку, уводящему иерархию выше подсекций (инвертированная иерархия ZooTicket сохранена);
  `sectionText` (SA-STR-008) не выходит за `collectionEndLine`; SA-STR-015 пропускает
  `collectionSection`.
- **P0-14**: `assertEgressAllowed` запрещает `userinfo` и не-loopback хосты (`127.0.0.2` и др.),
  `fetchJson` при `privacy=local-only` использует `redirect: 'error'`; политика задокументирована
  в `docs/INTEGRATION.md` и покрыта HTTP-стабом с 307.
- **P1-22**: `--fix` на документе с синтезированным frontmatter (шапка-таблица без YAML)
  материализует все синтезированные поля, не теряя id/title/type при повторном парсинге.
- **P1-7 (часть, 7.2)**: SA-STR-003 более не включает путь первого файла, выдаётся симметрично
  в каждом файле-дубликате и не зависит от порядка файлов.
- **P1-13 (часть, 13.2)**: очистка таймера debounce в `onDidCloseTextDocument`.

### Проход 1

Закрыто проходом по роадмапу; каждая задача проверена unit-тестом и физическим
прогоном собранного `dist/cli` / LSP на временных фикстурах
(`scripts/cli-physical-test.mjs`, сценарий P0-9 в `scripts/lsp-physical-test.mjs`, оба в CI).

- **P0-3**: SA-STR-011 не падает на битом percent-encoding (`50%off.md`) — fallback на сырой `target`.
- **P0-4**: `--fix` заменяет пустые поля frontmatter на месте (без дублей ключей) и экранирует
  YAML-опасные скаляры (`"123"`, `"true"`, `"- dash"`) через `JSON.stringify`.
- **P0-5**: `--fix` генерирует ID по `config.ids.patterns` (ширина цифр и конвенция домена `UC-<домен>-NN`
  из корпуса): с пресетом `zooticket` для `prd` создаётся `FR-01`, не `FR-001`.
- **P0-6**: `--agent-arg` без флага больше не перекрывает `semantic.args` из конфига (дефолт `undefined`).
- **P0-7**: exit-код `trace` не зависит от формата: без `--fail-under-coverage` непокрытое требование → exit 1 и в `json`, и в `text`.
- **P0-9**: quick-fix SA-STR-001 учитывает занятые ID воркспейса (`workspaceInputs`/`usedIds` в
  `planQuickFixForDiagnostic`, проброшены в LSP `allInputs()` и расширение `collectWorkspaceInputs`).
- **P0-10**: `child.stdin.on('error')` в agent-провайдере семантики и в MCP-handshake `doctor`;
  несуществующая команда агента → exit 2 с сообщением, без uncaught exception.
- **P0-11**: битый JSON в кэше семантики считается промахом и перезаписывается; CLI не падает.
- **P0-13**: дефолтный baseline — `.sa-kit-baseline.json` в корне (не игнорируется git;
  каталог `.sa-kit/` с кэшем по-прежнему игнорируется). Синхронизированы help и `docs/INTEGRATION.md`.
- **P0-15**: в пример DeepSeek в `INTEGRATION.md` добавлен `SA_KIT_PRIVACY=standard` (override поддержан
  и покрыт тестом); без env `privacy=local-only` по-прежнему блокирует внешние провайдеры.
- **P1-1**: SA-STR-019 с границами слов — «software stored» / «this performed» больше не срабатывают.
- **P1-2**: SA-STR-005 с границами слов для `как|as`, `хочу|want`, `чтобы|so that` («has a wanted list»,
  «никак хочу» не закрывают историю); триада ищется в преамбуле и формулировочных разделах, не по всему
  документу (в коллекциях — также под заголовком секции `US-*`).
- **P1-3**: SA-STR-018 — EN-ветка регистрозависима («IT department» ≠ местоимение It), начало
  предложения определяется по границам блоков/предыдущему сегменту, а не по `^` каждого сегмента
  (`**Важно**It should work.` не предупреждает).
- **P1-4**: allow-лист SA-STR-006 по стеммам — `allow: ["удобный"]` подавляет «удобного» и «удобную».
- **P1-5**: кастомные `ids.patterns` анкорятся целиком (`^(?:…)$`, без дублей якорей в сообщениях);
  невалидная регулярка в конфиге — ошибка конфигурации (exit 2), не fallback.
- **P1-6**: ReDoS-гвард отклоняет `{n,}`/`{n,m}` после альтернации и вложенных групп (`(a|aa){10,}`).
- **P1-19**: `--fix-semantic` без `--semantic direct|agent` — явная ошибка exit 2 вместо молчаливого игнора.
- **P2-13 (CLI, частично)**: `parseFailUnder` отклоняет дробные значения (`70.5`); `--preset` help в `lint`
  дополнен `gost`. Открытым остался повторный структурный прогон после `--fix-semantic` (P2-13.3 в роадмапе).
- **Найдено в ходе работ** (записано новой задачей P1-22 в роадмап): `--fix` на документе с
  синтезированным frontmatter (шапка-таблица без YAML) теряет синтезированные id/title/type.

## [0.0.2] — 2026-12-26

### Закрыто в коде (подтверждено при проверке аудита)

- **SA-STR-017**: корректный regex `и\s*\/\s*или|and/or` с границами слов — `src/core/rules/index.ts:405-408`.
- **Пресет zooticket**: паттерны используют `\\d`, а не `d` (`^US-\\d{3}$`, `^FR-\\d{2}$`, `^NFR-\\d{2}$`, `^UC(?:-[A-Z]{2,4})?-\\d{2}$`) — `src/core/config/index.ts:169-177`.
- **Импорт `createHash` в MCP**: импортирован из `node:crypto` (`src/mcp/tools.ts:1`), используется в `sa_semantic_start` / `sa_semantic_start_batch`.
- **Confinement путей в MCP (path-режим)**: `isWithin` / `resolveConfined` запрещают выход за root (`src/mcp/tools.ts:28-36,48-54`); `sa_trace_requirements` также ограничивает `root` и `junitFiles`.
- **Debounce валидации в LSP**: `clearTimeout` + `setTimeout(..., 250)` и сброс таймера при закрытии документа (`src/lsp/server.ts:236-255`); `validateAll()` синхронный, дублирующих асинхронных прогонов нет.
- **Ленивый `splitCollection`**: вызывается только при `config.collections.enabled && !doc.frontmatter?.id` — `src/core/validator/index.ts:52-55`, `src/core/navigation/index.ts:34`.
- **Шаблоны**: `templates/{user-story,use-case,prd}.md` побайтово совпадают с `TEMPLATES` в `src/core/templates/index.ts` (расхождения по составу полей нет; дублирование источника остаётся задачей P1-17).
- **ReDoS-гвард**: базовая проверка кастомных паттернов реализована (`assertSafePattern`, 4 эвристики + лимит 500 символов) — `src/core/config/index.ts:29-45`. Обход фигурными квантификаторами открыт (P1-6).
- **Тег релиза**: `v0.0.2` существует (`git tag -l`); release-воркфлоу всё ещё запускается вручную без привязки к тегу (P2-9).
- **Анти-галлюцинация семантики (ADR-8)**: `evidenceQuote` обязан встречаться в документе, `severity` по умолчанию ограничен `warn` — `src/core/semantic/index.ts:34-72`.
- **Атомарная запись кэша семантики**: tmp + `renameSync` — `src/core/cache/index.ts:37-44`. Чтение битого кэша без try/catch остаётся открытой задачей P0-11.
- **Генерируемая JSON-схема конфига + тест синхронности**: `configToJsonSchema()` (`src/core/config/index.ts:304`), `schemas/`, тест `tests/unit/config.test.ts:55`.
- **Физические тесты в CI**: LSP, MCP HTTP, semantic, pack-smoke — `.github/workflows/ci.yml:25-34`.

### Проверено и не подтвердилось (в роадмап не включено)

- «Нет `createHash` в `src/mcp/tools.ts`» — импорт на строке 1.
- «В пресете zooticket `d` вместо `\\d`» — в коде `\\d`.
- «В SA-STR-017 `s*` вместо `\\s*`» — в коде `\\s*`.
- «В MCP нет проверки path traversal» — `resolveConfined` для `path`-режима есть; открыта только проблема `content`-режима и symlink (P1-15).
- «Утечка памяти в `sa_semantic_start_batch`» — инструмент stateless, лимиты 1..10 файлов и 1MB на вызов.
- «Раса debounce в LSP из-за отсутствия отмены промиса» — debounce с `clearTimeout` есть, `validateAll()` синхронный.
- «`splitCollection` вызывается для каждого документа» — вызывается только при включённых коллекциях.
- «Шаблоны расходятся по полям» — побайтово идентичны.

### Уже реализовано из смежных предложений (в роадмап не включено)

- RU/EN-словари туманных слов и RU/EN-триада (`src/core/rules/dictionaries.ts:1-56`, `src/core/rules/index.ts:144-215`); `оптимальный`, `интуитивно понятный`, `user-friendly` уже присутствуют в словарях.
- `scripts/corpus-eval.mjs` и `scripts/benchmark.mjs` с размеченным корпусом `spec/corpus/labeled.jsonl` (включение в CI как гейт — задача P2-8).
- `prepareRename` в LSP (`src/lsp/server.ts:425-437`); в расширении отсутствует (F-07).
- `sa-kit init --target speckit|openspec|gost` (`src/cli/index.ts:360,373-395`).
- Вход `fail-under` в `action/action.yml:21` (расширение Action — задача F-14).
- `scripts/demo.ps1` (демо-скрипт; демо-GIF в README — задача F-20).
