# SA-Kit — Roadmap

Открытые задачи ветки `dev`: только то, что фактически не реализовано в коде или
не проверено живым прогоном. История проходов — в [`CHANGELOG.md`](CHANGELOG.md); ближайший релиз — `0.0.6`.

Актуальность проверена по коду и прогонам собранного `dist` (2026-12-30, `4a592cd`):
`npm test` 626/626, `npm run typecheck`, `npm run lint` (0 ошибок), `npm run build`,
11 `scripts/*-physical-test.mjs` PASS, `corpus-eval` 100%/100%. Каталог правил:
`docs/RULES.md` (63 правила), `sa-kit explain <rule>`, per-rule `helpUri` в SARIF,
`docs/STABILITY.md`, перформанс-гейт CI `scripts/perf-gate.mjs`.

**Формат:** Деталь → Задача → Подзадача. **Приоритеты:** `P0` — ломает основные
сценарии/безопасность; `P1` — точность/надёжность; `P2` — архитектура/CI/инструменты;
`F-NN` — новые функции.

## Сводка

| Область | Открытые задачи |
|---|---|
| CLI и отчёты | P2-127.1, F-84, F-85, F-88, F-90, F-91, F-92 |
| Ядро: точность и формальные модели | F-63, F-66, F-67 |
| Семантика, MCP/LSP | F-68, F-69, F-70 |
| Паки, граф, процесс | F-73, F-74, F-75, F-76, F-79, F-80, F-81, F-93 |
| Внешние данные и инструменты | P2-121, P2-122, P2-129, P2-131, F-42.2 |
| Действия мейнтейнера / live-прогоны | P2-9.3, F-08.3, F-20.3, F-20.4, F-24.2, F-56.1b, F-57.3, F-61.2 |

---

# Реализуемые задачи

## Деталь: CLI и отчёты

### Задача P2-127 (P2): keyed-каталог l10n CLI
В `src/cli/i18n.ts` 454 фразы ищут RU-подстроки whitespace-независимыми регулярками:
правка русской фразы молча ломает EN-матчинг. В 26 файлах `src/cli` вне `i18n.ts` —
537 кириллических строковых/шаблонных вхождений (462 уникальных), 87 уникальных не
покрыты фразовым слоем (trace, semantic-diff, dashboard, draft, migrate, packs, kata,
rules, init, exchange, volatility и др.); часть литералов — sample-контент (`corpus.ts`,
`ears-compile.ts`) и не переводится.
- **P2-127.1**: ключи `t('lint.err.format', {…})` для пользовательских CLI-строк
  (runtime-вывод и ошибки), каталоги `ru`/`en` с интерполяцией, фразовый слой —
  fallback на переходный период; тест паритета «каждый ключ есть в ru/en» и
  физический EN-прогон по строкам, ранее не покрытым фразовым слоем.

### Задача F-84 (F): `lint --changed` и `lint --watch`
В `src/cli/commands/lint.ts` нет ни `--changed`, ни `--watch`; `--incremental-state`
(F-02.2) и `--baseline` есть.
- **F-84.1**: `--changed [<ref>]` — отбор файлов от merge-base с `<ref>` (по умолчанию
  `main`/`origin/main`), пересечение с `config.include`; без git — понятная ошибка
  exit 2; комбинация с `--incremental-state`.
- **F-84.2**: `--watch [ms]` — debounce, пересчёт через `runIncremental`, стабильный
  вывод, чистый Ctrl+C; физический сценарий на tmp-git-репозитории и scripted watch
  с таймаутом.

### Задача F-85 (F): режим скоринга на требование
`scoreFor` (`src/core/validator/index.ts:24-27`) штрафуется на файл, `summarize`
(`:232-243`) гейтит средний score и `minFileScore`; метрики
`penaltyPerRequirement`/`penaltyPerThousandWords` (P2-114.2) в score/gate не влияют.
- **F-85.1**: `scoring.mode: "file" | "per-requirement"` (дефолт `file`): во втором
  режиме штраф нормируется на число требований в коллекции, режим помечается в
  отчёте; юнит «коллекция 30 требований с 3 нарушениями: file проваливает,
  per-requirement проходит» + оба режима в `docs/BENCHMARK.md` на ZooTicket.

### Задача F-88 (F): `sa-kit site` — статичный портал корпуса
`docs/site/` содержит маркетинговую страницу, kata и playground; генератора портала
по корпусу нет, хотя граф (mermaid/dot/json), dashboard-тренды, trace-матрица и
HTML-репортёр уже есть.
- **F-88.1**: генератор статичного сайта корпуса: навигация по ID, страница
  требования (поля, связи, покрытие, история), trace-матрица, граф, тренды,
  клиентский поиск по JSON-индексу; без сети, один каталог на выходе.
- **F-88.2**: физически проверить сборку портала для `spec/examples`, валидность
  всех внутренних ссылок и работу через `file://`; живое демо в `docs/site` —
  по решению мейнтейнера.

### Задача F-90 (F): конвертеры отчётов в форматы CI
`--format` поддерживает `text|json|sarif|html|badge|csv`
(`src/cli/commands/lint.ts`); конвертеров в чужие схемы нет, SARIF генерируется.
- **F-90.1**: `lint --format gitlab-codequality|sonar|codeclimate`, описатели
  MegaLinter/trunk.io в `ci/`; юнит-валидация каждой схемы + физический CLI-прогон
  всех форматов.

### Задача F-91 (F): GitHub Checks API в GitHub Action
`action.yml`, `scripts/pr-comment.mjs`, `scripts/action-physical-test.mjs` есть;
`check-run` нигде не создаётся, `GITHUB_TOKEN` доступен.
- **F-91.1**: вход `checks: true` в `action.yml`: создавать/обновлять check-run с
  аннотациями из SARIF через штатный `GITHUB_TOKEN` (батчинг ≤50 аннотаций),
  fallback на pr-comment; секреты только из env.
- **F-91.2**: расширить `action-physical-test.mjs` API-стабом (create/update
  check-run, батчинг, markdown-экранирование) до PASS.

### Задача F-92 (F): DOCX export round-trip
Импорт DOCX есть (`src/core/importer/office.ts`, `import --format docx`),
`export` (`src/cli/commands/exchange.ts`) поддерживает только `reqif|jira`.
- **F-92.1**: `export --format docx`: заголовки, ID, поля frontmatter и таблицы AC,
  минимальные OOXML-стили без новых тяжёлых зависимостей (по образцу собственного
  office-парсера).
- **F-92.2**: физический round-trip `export→import→lint` на комплекте из 5 типов
  требований (ID/поля/AC сохранены, exit 0) + юнит на враждебных строках
  (`<>&"`, кавычки, кириллица).

## Деталь: Ядро — точность и формальные модели

### Задача F-63 (P1): числовая консистентность
Общий слой единиц `src/core/rules/units.ts` и диапазоны/допуски в SA-STR-043
(`src/core/rules/families/structure.ts`) есть; «не менее 100 мс» vs «не более 50 мс»
и перцентильная чушь `p50 ≤ 500 мс, p95 ≤ 100 мс, p99 ≤ 50 мс` профильного
нарушения не дают. Требуется интервальная алгебра, а не расширение 043 без гейта.
- **F-63.1**: парсинг «≥/≤/от/до/не менее/не более/±допуск» через `units.ts`,
  пересечение/несовместимость диапазонов одного параметра кросс-документно →
  SA-STR-057 (warn), без дублей с 043/F-45.1.
- **F-63.2**: SA-STR-058 перцентильная консистентность (`p50≤p90≤p95≤p99`,
  «среднее ≤ p95» в одном окне/операции) + по 6 кейсов на каждое правило
  (позитив/негатив/граница).
- **F-63.3** (opt-in): SA-STR-059 размерностный анализ составных единиц NFR
  («МБ/с», «мс/с»); маппинг INCOSE R33 расширять только после P2-129.

### Задача F-66 (F): mutation score требований
Детерминированный мутатор есть (`generateKataExercises`/`applyMutation`,
`src/core/kata/index.ts:87-189`), метрики адекватности тестов по требованиям нет;
зависит от честного strict-trace (P1-68).
- **F-66.1**: выделить мутации (число→число±, единица→другая, модальность→отрицание,
  порог→граница) с сидом в отдельный API.
- **F-66.2**: CLI `sa-kit mutation-score` — мутировать требования, считать «убита»
  ли мутация связанным TC/AC-ассертом, отчёт killed/survived/equivalent;
  физический сценарий на `init --domain-template bank --full` (score <100 →
  после добора TC = 100).

### Задача F-67 (P1): глубокий анализ диаграмм состояний
SA-STR-045 (`src/core/rules/families/structure.ts:1396-1484`) строит граф Mermaid
`stateDiagram(-v2)` и проверяет только недостижимость из `[*]` и тупиковые состояния;
livelock-цикл с выходом в terminal профильной диагностики не даёт.
- **F-67.1**: в том же графе — livelock-циклы без выхода в terminal (SCC без выхода),
  опциональный `diagrams.requireErrorExit` (каждое terminal-состояние имеет
  переход по ошибке), bounded-достижимость «все состояния достижимы из start
  за ≤N шагов»; без новых зависимостей.
- **F-67.2**: по 3 золотые диаграммы на каждый дефект + физический CLI-прогон
  с проверкой, что корректная диаграмма не даёт ложных срабатываний.

## Деталь: Семантика, MCP и LSP

### Задача F-68 (P1): self-consistency и калибровка семантики
`validateFindings` (`src/core/semantic/index.ts:99-146`) — один проход, без поля
`confidence` и голосования; бюджет `semantic.budget`/`maxCalls` и локальная очередь
FP/FN (`sa-kit fp-fn-report`) есть.
- **F-68.1**: opt-in `semantic.samples: 2|3` в рамках существующего бюджета:
  находка принимается при ≥2 голосах, поле `confidence` в finding (bump
  `schemaVersion`, SARIF property), детерминированный порядок слияния.
- **F-68.2**: `sa-kit semantic-calibrate` против `fp-fn-queue.jsonl` —
  confidence-бакеты vs фактические FP/FN, informational; unit с фейковой моделью
  + расширение `semantic-physical-test.mjs`.

### Задача F-69 (F): MCP sampling и elicitation API
В `src/mcp/` нет вызовов `sampling/createMessage` и `elicitation/create`
(существуют только доменные промпты с именем `elicitation`), start/submit —
двухшаговый.
- **F-69.1**: `sa_semantic_review` в один вызов через sampling при наличии
  capability; без capability — честный ответ «используйте start/submit»,
  контракт не ломается; валидация тем же `validateFindings`.
- **F-69.2**: `sa_interview` через elicitation API (вопросы из диагностик →
  черновик через draft-контракт); `mcp-http-physical-test.mjs` с mock-клиентом
  для обеих веток capability.

### Задача F-70 (P1): контекстное host-ревью и diff-aware семантика
`buildSemanticPrompt` (`src/core/semantic/prompts.ts:130-153`) передаёт только
правила и текст документа — без глоссария, граф-соседей и связанных NFR;
`semantic-diff` существует отдельно и в ревью не участвует.
- **F-70.1**: расширить промпт глоссарием принятых терминов, граф-соседями
  (`derives/refines/supersedes`) и связанными NFR с токен-бюджетом и
  детерминированным отбором; `evidenceQuote`-контракт и `validateFindings`
  не меняются.
- **F-70.2**: `review --since <ref>` / семантика только по изменённым требованиям
  (снапшоты `semantic-diff` + инкрементальный каркас), остальное — из кэша;
  unit «сосед попал в промпт, бюджет соблюдён» + физический прогон на двух
  ревизиях фикстуры.

## Деталь: Паки, граф и процесс

### Задача F-73 (F): Risk Radar
`computeVolatility` (F-48), граф/impact (F-30.3), coverage gaps (`trace --gaps`),
`semantic-diff` (F-52) существуют по отдельности, интегратора нет.
- **F-73.1**: детерминированная centrality графа (power-iteration PageRank,
  фиксированные итерации/затухание) + индекс риска = нормированные volatility ×
  centrality × (1−coverage) × semantic-change-flag (веса в конфиге, формула в JSDoc).
- **F-73.2**: CLI `sa-kit risk [--since] [--top] [--format text|json|html]` +
  секция в dashboard; физический прогон на git-фикстуре с churn+gaps+центральностью,
  детерминизм при равных входах.

### Задача F-74 (F): Requirements BOM и breaking-change детектор
`semantic-diff` умеет снапшоты и сравнение, `buildRequirementGraph` и
`supersedes`-цепочки есть; экспорта «спецификации релиза» и классификации
разрушающих изменений нет.
- **F-74.1**: `sa-kit release-notes --since <ref>` — added/removed/superseded/
  AC-changed по снапшотам `semantic-diff`, вывод md/json.
- **F-74.2**: эвристики breaking: удалён AC, усилена модальность (`should→shall`),
  удалено требование без `supersedes`; ужесточён числовой порог — после F-63.1.
  Предложение `supersedes`/бампа версии через draft-контракт, без автоправки.
- **F-74.3**: BOM-экспорт «спецификация релиза» (требования + версии + статусы +
  покрытие, json/md); физический сценарий на двух ревизиях фикстуры, ложных
  на косметике нет.

### Задача F-75 (P1): compliance evidence bundle
Трассировка, approvals/DoR/DoD (`review-status`), baseline и provenance правил
есть; упаковщика для аудитора нет.
- **F-75.1**: CLI `sa-kit evidence --domain gost|aspice|iec62304 [--since]
  [--out bundle.zip]`: матрица трассировки, approval-состояния, baseline-diff,
  DoR/DoD, provenance правил, manifest с SHA256 каждого артефакта и HTML-оглавление.
- **F-75.2**: физический прогон на `init --domain-template aspice --full`:
  все ссылки манифеста валидны, комплект проходит доменный lint.

### Задача F-76 (P1): целостность approvals и effective dating
`computeApprovalState` / `evaluateWorkflowGates` (`src/core/review-workflow/index.ts`)
работают по тексту комментариев без привязки к версии документа;
`registryKindFromHeading` (`src/core/rules/helpers.ts:135-151`) знает 8 видов
реестров; `validFrom`/`validTo` и `--as-of` в коде отсутствуют.
- **F-76.1**: approval привязывается к `docHash` (TOCTOU-контур фиксера):
  правка после approve → `pending` с пометкой «одобрена другая версия»;
  опционально git-подпись автора; физический сценарий «approve → правка → pending».
- **F-76.2**: `registryKind cr` (change-request) со статусной машиной
  `proposed→approved→implemented→verified` поверх `review-workflow`; SA-STR-035
  проверяет владельца/срок; unit статус-машины + расширение registry-clock-теста.
- **F-76.3**: `validFrom`/`validTo` во frontmatter и `lint --as-of <date>`
  (срез корпуса на дату, просроченные исключены с notice); связано с F-75.

### Задача F-79 (P1): реестры threat/FMEA (STRIDE, FMEA)
`## Реестр STRIDE` с таблицей без владельца/срока не даёт SA-STR-035;
`registryKindFromHeading` (`src/core/rules/helpers.ts:135-151`) и whitelist в
SA-STR-035 (`src/core/rules/families/structure.ts:119-131`) не знают
`stride`/`fmea`.
- **F-79.1**: `registryKind stride|fmea`, SA-STR-035 (владелец/срок + связь
  с требованием), привязка STRIDE-угроз к элементам DFD (049) и FMEA-строк
  к NFR; шаблоны в `src/core/elicitation/`.
- **F-79.2**: золотой/анти-кейс реестра в `spec/corpus/labeled.jsonl` +
  физический CLI-прогон (без владельца → SA-STR-035, с владельцем и связью → чисто).

### Задача F-80 (F): expression-DSL паков
`CustomRuleSchema` (`src/core/config/schemas.ts:12-75`) — 12 `kind`, все условия
на regex/графе/диапазоне; произвольных сравнений frontmatter-полей, дат и
логических комбинаций нет.
- **F-80.1**: безопасный mini-expression язык (`priority >= 3 and due < today() + 30d`):
  без циклов/рекурсии/IO, лимиты длины/узлов по образцу `pattern-guard.ts`,
  новый `kind` в `PackFileSchema` и `validateCustomRules`.
- **F-80.2**: 3 миграционных примера из regex-правил доменов, `docs/PACKS.md`,
  fuzz-тест гарда на враждебных выражениях + физический CLI на банке.

### Задача F-81 (F): pack authoring kit
`src/cli/commands/packs.ts` содержит только `list` и `install`; `corpus-eval`
(labeled.jsonl, dev/test, P/R) может быть обобщён на мини-корпус пака.
- **F-81.1**: golden/anti-кейсы пака в формате `labeled.jsonl` рядом с файлом пака,
  `packs test <file>` — P/R-гейт по этому корпусу, `packs new` — скаффолд пака
  и минимального корпуса.
- **F-81.2**: CI-smoke для встроенных паков/доменов, метаданные
  `corpus`/`minCoreVersion` в community-index (`docs/PACKS.md`); физический
  прогон «пак с битой regex валит свой гейт → исправленный проходит».

### Задача F-93 (P2): пакеты agent-конвенций и repair-loop
`spec-driven/claude-code/` уже есть; контракт `docs/AGENT-STEWARD-GATE.md` и
`scripts/agent-steward-gate.mjs` есть; не хватает остальных агентов и
документированного цикла починки.
- **F-93.1**: конвенции для AGENTS.md, Cursor rules, Copilot instructions,
  Windsurf, Cline, Gemini CLI по образцу `spec-driven/*` (manifest.yml, команды
  вызывают `sa-kit lint/gate`), unit-валидация манифестов.
- **F-93.2**: эталонный цикл `lint → sa_plan_fixes → sa_apply_fix → re-lint`
  с бюджетом и objective-gate: физический прогон на bad-фикстуре до exit 0
  за ≤3 итерации.

---

# Внешние данные, инструменты и действия мейнтейнера

## Деталь: Доказательность и инструменты разработки

### Задача P2-121 (P2): property-based тесты парсера и фиксера
`fast-check` отсутствует в `package.json`, property-сьютов нет.
- **P2-121.1**: devDependency `fast-check`, фиксированный сид; инварианты —
  `--fix` сохраняет EOL/BOM и текст вне вставок, `parse∘serialize` идемпотентен,
  позиции UTF-16 в границах текста на случайных md (эмодзи, CRLF, вложенные
  секции); 3 property-сьютa в `tests/unit`.

### Задача P2-122 (P2): mutation adequacy ядра
Stryker-конфигурации и прогонов нет.
- **P2-122.1**: `scripts/stryker-run.mjs` + конфиг на `src/core/rules/**` и parser;
  запуск ручной/ежемесячный, не блокирует CI; mutation score и top-10 выживших
  мутаций → в `docs/BENCHMARK.md` и отдельные задачи на добор тестов.

### Задача P2-129 (P1): вендоринг внешних корпусов и CI-harness
`spec/corpus/` содержит только внутренние размеченные файлы; ReqEval/INCOSE/PROMISE
отсутствуют, а опции `corpus-eval --reqeval-dir/--incose-csv/--promise-csv`
проверены на синтетических мини-фикстурах, поэтому цифры в `docs/BENCHMARK.md`
не воспроизводятся из клона (лицензии CC BY 4.0 позволяют вендоринг).
- **P2-129.1**: `spec/corpus/external/` — вендоренные ReqEval (212 разметок),
  INCOSE GtWR v4 CSV (Zenodo 18771450), PROMISE_exp CSV + `ATTRIBUTION.md`
  (источник, лицензия, дата, SHA256).
- **P2-129.2**: informational CI-job `external-eval` с holdout-протоколом и
  артефактом; регрессия >5 п.п. на стабильном подмножестве blocking только
  по явному решению мейнтейнера.

### Задача P2-131 (P2): ADR-9 — дистрибуция и engines
`engines.node >=22.12.0` (`package.json`, ADR-1) из-за MCP SDK и отсутствие
standalone/Docker для аналитика без Node; ADR-9 отсутствует.
- **P2-131.1**: измеримый spike: (a) tsup-бандл CLI с runtime-зависимостями
  внутрь + engines ≥20 для CLI-бинаря, MCP-bin проверяет Node при старте;
  (b) Node SEA / bun compile; (c) таблица «цена/риск/что ломает» → ADR-9 (draft)
  в `docs/ARCHITECTURE.md`; прототип бандла физически запускается на Node 20.

### Задача F-42 (P1): перемер POS-адаптера на внешних корпусах
Ограничения точности SA-STR-018/028 задокументированы в `docs/BENCHMARK.md`;
внутренний `external-labeled` (263 кейса) даёт по 018 100%/100%, но внешние
ReqEval/INCOSE в репозитории отсутствуют.
- **F-42.2**: перемер на ReqEval/INCOSE при подключении корпусов
  (`corpus-eval --reqeval-dir/--incose-csv`), числа — в `docs/BENCHMARK.md`;
  расширение 018/028 без POS-гейта P/R не делать (зависит от P2-129).

## Деталь: Публикации и живые интеграции

### Задача P2-9 (P2): публикация VSIX в Marketplace
Корневой `action.yml` и шаг публикации VSIX при `VSCE_PAT` есть в репозитории.
- **P2-9.3**: завести секреты `VSCE_PAT`/`OVSX_TOKEN` и выполнить первую
  публикацию VSIX/Action (действие мейнтейнера вне репозитория).

### Задача F-08 (F): Semantic review из редактора через host-модель
Логика `saKit.reviewWithHostModel` (LM API) в ядре и unit-тест есть.
- **F-08.3**: живая интеграционная проверка в VS Code хосте с LM-провайдером
  (в CI недоступна).

### Задача F-20 (P2): видимость проекта
Сайт, демо-SVG, чеклист листингов `docs/LISTINGS.md` и шаги публикации в
release при секретах есть в репозитории.
- **F-20.3**: подать заявки в каталоги MCP/LSP и выполнить публикации
  (мейнтейнер; связано с P2-9.3).
- **F-20.4**: публикации в awesome-* (analysis-tools.dev, awesome-mcp-servers,
  awesome-requirements-engineering — `docs/LISTINGS.md`), статья на Habr
  («System Analysis as Code») и 2–3 публичных кейса на реальных требованиях.

### Задача F-24 (P2): Spec Kit extension
Пакет `spec-kit-extension/` (schema 1.0) с командой `speckit.sa-kit.lint`,
hook `after_specify`, шаблоном конфига и unit-тестом манифеста есть.
- **F-24.2**: подать заявку в каталог расширений Spec Kit (мейнтейнер;
  строка в `docs/LISTINGS.md`).

### Задача F-56 (P2): живые прогоны редакторских клиентов
Плагины/конфиги для Neovim, Zed, Obsidian, JetBrains LSP4IJ и VS Code поверх
одного LSP-контракта есть; бэкенд физически проверен.
- **F-56.1b**: живой прогон плагинов в Neovim/Zed/Obsidian/JetBrains и сборка
  Zed WASM при наличии toolchain (в CI недоступны).

### Задача F-57 (P2): self-hosted team server
Браузерное ядро, playground и ADR-7 есть (F-57.1/F-57.2).
- **F-57.3**: только после первых живых пользователей — history storage +
  командный дашборд; local-first сохранить как дефолт.

### Задача F-61 (P2): открытый RU-корпус требований
Локальная очередь FP/FN (`sa-kit fp-fn-report`), double-sided контракт F-60 и
связка со steward-гейтом есть.
- **F-61.2**: публикация открытого RU-корпуса (с согласия источников) и
  active-learning петля поверх него.
