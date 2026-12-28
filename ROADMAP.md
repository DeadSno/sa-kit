# SA-Kit — Roadmap (открытые задачи)

Структура: **деталь** (компонент) → **задача** → **подзадача**.
В этом файле только открытые задачи, подтверждённые по коду ветки `dev` и, где
возможно, воспроизведённые запуском на собранном `dist` (2026-12-27). Уже закрытые
пункты — в [`CHANGELOG.md`](CHANGELOG.md).

Приоритеты: **P0** — ломает основные сценарии или безопасность; **P1** — ложные
срабатывания, точность, надёжность; **P2** — архитектура, производительность, CI/CD, docs.

---

# Подтверждённые дефекты (аудит 2026-12-27, ветка `dev`, HEAD `2d9f948`)

## Деталь: Публикация в npm (staged publishing / OIDC provenance)

### Задача P1-44: Страница npm не отображает README пакета `sa-kit@0.0.3`
Подтверждено визуально 2026-12-27 на `https://www.npmjs.com/package/sa-kit?activeTab=readme`: текст «This package does not have a README. Add a README to your package…», хотя пакет корректно упакован: `npm view sa-kit@0.0.3 dist.tarball` содержит `README.md` (6909 байт) и `README.en.md`, packument `https://registry.npmjs.org/sa-kit` содержит `readmeFilename: "README.md"` и `readme` 4804 символа, побайтово равный `README.md` (sha256 `a820817b...`); файл версии `/sa-kit/0.0.3` не содержит `readme` — так же, как у `textlint@16.2.2`. Публикация выполнялась OIDC Trusted Publishing с `npm publish --provenance` (`.github/workflows/release.yml`, run `52099624723`, `npm@latest` 11.x) — вероятно, дефект рендера/CDN staged publishing на стороне npm, а не содержимого пакета. Ранее в аудите дефект был ошибочно помечен «опровергнут на уровне registry»: метаданные корректны, но пользовательская страница не показывает README.
- Подзадача P1-44.1: проверить страницу в чистой сессии/через 24 ч (исключить кэш CDN); при сохранении — выполнить повторную публикацию следующей версии (`0.0.4`) с проверкой `activeTab=readme` сразу после publish (при необходимости без staged/provenance или с обращением в поддержку npm), либо явно привязать README к публикации. Перепроверено 2026-12-27: HTTP-запрос npmjs.com → 403, браузерная проверка → Cloudflare challenge; скриншот мейнтейнера остаётся единственным визуальным доказательством, программно страницу не прочитать.
- Подзадача P1-44.2 (закрыто кодом): пострелиз-гейт `scripts/verify-published-readme.mjs` (packument readme для latest, ретраи) + шаг в release workflow после `npm publish`. Визуальная проверка страницы остаётся частью P1-44.1 (npm/cli#9405: packument может быть заполнен при сломанном рендере staged-версии).
- Связь: исправление требует публикации/внешнего действия, не решается правкой файлов репозитория; F-20 (видимость) не дублируется.

## Деталь: Безопасность кастомных правил и паков

## Деталь: Кэши, инкрементальный прогон и baseline

## Деталь: Архитектура и рефакторинг

### Задача P2-70 (остаток): Крупные модули rules/index.ts и cli/index.ts
Закрыто кодом: P2-70.1 — единый `docsOfInputs`/`expandCollection` в parser, используется validator/workspace/incremental/cli/mcp/navigation (fixer оставлен с прямым `splitCollection` — только проверка наличия секций); P2-70.2 — единый `AC_HEADING_RE` (расширенный вариант SA-STR-007) в rules/validator/generate/fixer.
- Подзадача P2-70.3 (частично закрыто): из `rules/index.ts` вынесены вспомогательные модули в `src/core/rules/helpers.ts` (~474 строки: EARS/нормативные секции, реестры и статусы жизненного цикла, термины/онтология, измеримость AC, dedup/индекс, regex-кэш) с реэкспортом `dedupWordsOf`/`indexDocCount`/`isMeasurableAcItem`; `rules/index.ts` сокращён до реестра RULES и рантайма. Остаток: разбиение `RULES` по семействам и вынос команд `cli/index.ts` в модули.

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

## Деталь: Экосистема, локализация и видимость

### Задача F-24 (остаток): Spec Kit extension и каталог расширений
Закрыто: пакет расширения `spec-kit-extension/` (schema 1.0: `extension.yml`, команда `speckit.sa-kit.lint`, hook `after_specify`, шаблон конфига, README), unit-тест валидации манифеста, запись в `docs/INTEGRATION.md` и `docs/LISTINGS.md`.
- Подзадача F-24.2 (исполнение): Подать заявку в каталог расширений Spec Kit (действие мейнтейнера; строка в LISTINGS.md).

### Задача F-20 (остаток): Видимость проекта
Закрыто кодом: анимированный демо-SVG в README (`assets/demo.svg`, генератор `scripts/generate-demo-svg.mjs`), статичный сайт `docs/site/` + workflow Pages, чеклист листингов `docs/LISTINGS.md`, публикация VSIX/OpenVSX шагами release при секретах.
- Подзадача F-20.3 (исполнение): подать заявки в каталоги MCP/LSP и выполнить публикации (действие мейнтейнера вне репозитория; связано с P2-9.3).

---

## Деталь: Корпус и бенчмарк

### Задача P2-36: Независимый внешний корпус вместо преимущественно синтетики (N-20)
- Подзадача P2-36.1 (частично закрыто): корпус 487 = 53 живых/constructed (C*) + 434 синтетических (89,1%, пересчитано 2026-12-28 по `rules --provenance`); production 100%/100% (TP=317) на самосгенерированных кейсах не является независимым доказательством. Подключены два независимых внешних корпуса: ReqEval 2020 (CC BY 4.0, 212 разметок, `--reqeval-dir`: SA-STR-018 P=55%/R=11%) и INCOSE GtWR v4 (Zenodo 18771450, CC BY 4.0, `--incose-csv`: после расширения EN‑словаря, аппроксиматоров и процентного абсолюта в SA-STR-030 — R07&08→006 P=96%/R=96%, R10→031 P=100%/R=94%, R16→032 P=100%/R=78%, R35→033 P=100%/R=38%, R24→018 P=67%/R=29%, R33→030 P=91%/R=91%, R18→028 P=100%/R=38%) — см. `docs/BENCHMARK.md`. Остаток: внешние разметки под остальные правила (external-позитивы в собственном корпусе есть только у SA-STR-006/017/018/019/020; номиналы без числа в SA-STR-030 сознательно не флагаются); 35 групп одинаковых текстов (106 записей, `corpus-eval --clone-groups`), включая группу из 23 записей «текст требования номер 1» со смешанной разметкой SA-STR-021/null (S173–S193, S250, S317) и 16 записей «текст требования» все с SA-STR-023 (S230–S245); harness подставляет общий шаблон (`scripts/corpus-eval.mjs`, docFor).
- Подзадача P2-36.2 (частично закрыто): `holdoutSplit` (sha256(text), devRatio=0.7) фиксирует dev/test-разбиение INCOSE до донастройки; `corpus-eval --incose-csv` печатает `### INCOSE dev` и `### INCOSE test` раздельно, физический тест `scripts/holdout-physical-test.mjs`; цифры P2-36.1 пересчитаны по `labeled.jsonl` (487 кейсов, 35 clone-групп/106 записей через ядро `cloneGroupsOf` в `src/core/rules/provenance.ts` + `corpus-eval --clone-groups`, external-позитивы только у 5 правил). Остаток: переизмерить исторические донастройки (проходы 23/24/26/31 в CHANGELOG) на новом протоколе — ретроспективно недостижимо (кода тех проходов в репозитории нет), протокол применим только к будущим донастройкам.
- Подзадача P2-36.3 (частично закрыто): `sa-kit rules --provenance [path] --format text|json` (`buildRuleProvenance`/`formatRuleProvenance` в `src/core/rules/provenance.ts`): источник валидации по каждому правилу synthetic(n)/external(n)/none/negatives(n), итог по корпусу и явная оговорка «gate 100% не является оценкой precision/recall на независимых требованиях»; docs/BENCHMARK. Остаток: precision на external и recall-нижняя-граница отдельно от gate; третий независимый корпус (PROMISE/PURE/ГОСТ SRS) — расширение P2-36.1.

---

## Деталь: Правила и словари (SA-STR-*)

## Деталь: MCP-синк, trace и кап размера

## Деталь: Импортёры

## Деталь: Тесты и coverage

## Деталь: Документация, локализация, сайт и примеры

---

## Деталь: Трассировка и граф требований

### Задача F-30: Граф трассировки v3: типизированные сущности, рёбра, impact-analysis и проверки покрытия
Сейчас tracer — текстовый поиск ID-токенов (`src/core/tracer/index.ts:290-409`, ADR-6 `docs/ARCHITECTURE.md:19`): поддерживаются только `US/UC/FR/NFR/TC`-токены, markdown TC-секции (`:202-235`), фрагменты кода и JUnit XML (`:79-111,351-380`); типы связей из SA-STR-010 (`src/core/rules/index.ts:511-529`) только валидируются и не сохраняются, `graph` строит нетипизированные рёбра от любого объявленного ID к любому упоминанию в том же документе (`src/core/graph/index.ts:22-57`), AC/TC/дефекты/релизы/ADR/термины — не узлы. Это ограничивает impact-analysis, проверку AC→TC, осиротевшие тесты и миграцию без поломки baseline.
- Подзадача F-30.1 (закрыто): типизированные узлы (`kind` по типу/префиксу) и рёбра (`relation`+`source`: frontmatter `relations`/`supersedes`, inline-проза, explicit-маркеры; `mandatory` и `cardinality` из frontmatter и из прозы по узким маркерам `(mandatory)`, `mandatory:`, «обязательно связано с … (1..*)», `0..1`/`1:N`), общий резолвер связей в `ids` (SA-STR-010 и граф); AC/Gherkin-узлы `ID.ACn` (kind `acceptance`, рёбра `derives`, опция `buildRequirementGraph(docs,{includeAc})` / `graph --ac`, impact по AC-узлу).
- Подзадача F-30.2 (закрыто): `findGraphCycles` (циклы supersedes/depends-on/refines) и `graphImpact` (транзитивный impact по слоям) в ядре графа, используются CLI `trace --gaps/--impact`; AC-узлы графа (`graph --ac`); правило SA-STR-042 (UC без альтернативного потока/исключений); opt-in правило SA-STR-047 «требование без бизнес-цели/источника» (`requirements.requireBusinessGoal`, EN-переводы, +2 корпусных кейса); diff baseline — `diffRequirementGraphs`/`parseRequirementGraph` в ядре графа (добавленные/удалённые узлы и рёбра, изменённые mandatory/cardinality, новые/устранённые циклы с ротацион-инвариантным ключом), CLI `trace --baseline <graph.json>` / `--baseline-update <graph.json>` (text/JSON, битый baseline — exit 2), unit- и физический тесты.
- Подзадача F-30.3 (закрыто): CLI `trace --gaps` (без покрытия / AC без TC / orphan-тесты / циклы), `--impact <ID>`, `--since <ref>` (git diff изменённых требований → транзитивный impact), `--matrix` (требование×тест + AC×TC по `.ACn`-тегам, `buildAcMatrix`), `--format text|json|csv|html` (`formatTraceCsv`/`formatTraceHtml`); MCP `sa_trace_impact`/`sa_trace_gaps`/`sa_trace_matrix`; LSP CodeLens по AC (`buildAcCoverageLenses`).
- Подзадача F-30.4 (закрыто): `schemaVersion: 1` в JSON графа; `trace migrate --dry-run`/`--apply` (`suggestFrontmatterRelations` + `applyFrontmatterRelations`, атомарная запись, расширение существующего `relations`, `--json`), уже объявленные пропускаются; прогон на sa-portfolio (HEAD `9777663`, 2026-12-28): dry-run — 0 предложений, все 26 рёбер графа `references/inline` без типизированных глаголов связи, файлы не тронуты.
- Подзадача F-30.5 (закрыто): `mentions` отделены от `covers`; `.ACn`-суффикс в `TraceRef.ac`; SA-STR-036; AC-узлы графа `ID.ACn` (`graph --ac`, F-30.1); матрица AC×TC/FR.AC×TC (`buildAcMatrix`, `trace --matrix`, MCP `sa_trace_matrix`, LSP CodeLens).

## Деталь: Доменные профили и отраслевые паки

### Задача F-31: Отраслевые профили правил, шаблонов и чек-листов (bank/fintech, insurance, telecom, embedded/ASPICE, medical/IEC 62304, gov/GOST, e-commerce)
Сейчас есть только 4 общих пресета (`src/core/config/index.ts:322-383`) и regex-паки; доменной семантики, шаблонов и обязательных проверок нет. Нужны профили как версионируемые манифесты (preset + dictionary + glossary + rules + templates + checklist + severity), а не только regex.
- Подзадача F-31.1 (закрыто): реестр `DOMAIN_PROFILES` в ядре, поле `domain` конфига + `lint --domain`, внешние манифесты-профили файлами (`domainProfiles` → `DomainProfileManifestSchema`, `EXTERNAL_DOMAIN_PROFILES`), доменные шаблоны документов (`init --domain-template <name>` / `domainTemplateDoc` генерирует реквизиты и разделы из профиля, свободный ID по корпусу); наследование — оверлей поверх базового конфига (явные настройки сильнее); содержательные проверки по отраслям закрыты в F-31.2/F-31.3 (включая негативные сценарии и связь с тестами/рисками), шаблоны всех 7 профилей проходят их правила без SA-CUS-9.
- Подзадача F-31.2 (закрыто): bank/insurance/ecommerce — реквизиты (regulatoryBasis/insuranceCoverage/returnTerms) и обязательные разделы (аудит, исключения покрытия, возвраты: SA-CUS-911/921/971); kind `money-consistency` и SA-CUS-912 (согласованность валют/лимитов), SA-CUS-913 (идемпотентность/2FA/SCA); негативные доменные сценарии — SA-CUS-914 (отказ/оспаривание платежа, chargeback), SA-CUS-922 (отказ в покрытии, споры по убыткам), SA-CUS-972 (недоступность товара, неуспешная оплата/возврат): доменные заголовки с непустым содержимым, общий «Негативный сценарий» не засчитывается.
- Подзадача F-31.3 (закрыто): telecom/aspice/iec62304/gost — реквизиты (sla/asil/safetyClass/gostRef) и обязательные разделы (SLA, безопасность/риски, риск-контроли/верификация, нормативные ссылки: SA-CUS-931/941/951/961); SA-CUS-932 (трафик/протоколы/интерфейсы/время), SA-CUS-942 (интерфейсы/время/постмаркет); связь с тестами/рисками — SA-CUS-933 (измерение SLA/мониторинг), SA-CUS-943 (верификация/трассировка требований к тестам и рискам), SA-CUS-952 (риск-контроли ↔ верификация/тесты), SA-CUS-962 (испытания/приёмка по нормативным ссылкам); базовые паттерны 931/941/951/961 уточнены, чтобы заголовки связи не засчитывались вместо целевых разделов.
- Подзадача F-31.4 (закрыто): golden/анти-примеры для каждого домена (`tests/unit/domain-profiles.test.ts`), docs/PACKS с границей «не сертификация»; при активном `domain` отчёт помечает «Доменный профиль … требует валидации организации: проверки не являются сертификацией»; `sa-kit rules --domain-metrics` (`buildDomainMetrics` по `spec/corpus/domain-labeled.jsonl`) — внутренние P/R по 7 доменам отдельно от сертификации.
- Подзадача F-31.5 (закрыто): kind `required-field`, `required-section`, `section-order` в декларативных паках (валидация манифеста, docs/PACKS.md, JSON-схема); 4 типа документов и встроенные префиксы ID сохранены.

## Деталь: Роли и жизненный цикл

### Задача F-32: Ролевые сценарии и гейты жизненного цикла (BA/SA/архитектор/QA/PM)
Сейчас один CLI/MCP/LSP-профиль и общие правила; роли не различаются, этапы (выявление → согласование → проектирование → тестирование → приёмка → сопровождение) не оформлены, кроме `--baseline`, `--with-trace`, `generate-tests` и `history`. BA не получает вопросов/пробелов, архитектор — проверки NFR/ADR/диаграмм, QA — AC/TC-матрицы, PM — дашборда/статусов.
- Подзадача F-32.1 (закрыто): `lint --role ba|sa|architect|qa|pm` — ролевые профили severity поверх конфига/пресетов (`applyRoleProfile`, PM поднимает failUnder до ≥85; явные `rules` конфига и `--fail-under` сильнее профиля); `init --artifact adr|test-plan|acceptance-checklist|elicitation-brief|brd|frd|nfr` — шаблоны артефактов этапов (свободный ID, `--force`, docs).
- Подзадача F-32.2 (закрыто): `lint --gate discovery|review|design|test|acceptance|maintenance` — stage-оверлеи severity; единый pipeline `gate --report --policy [--baseline] [--history] [--config]`: `maxNewDiagnostics` через baseline, `maxScoreDrop`/`maxScoreDropFromBest` через `parseHistory` (просадка к последнему/лучшему прогону), `maxOverdueRegistries` через воркспейс; docs/INTEGRATION.
- Подзадача F-32.3 (закрыто): QA-контур — матрица AC×TC (`buildAcMatrix`, `trace --matrix`, MCP `sa_trace_matrix`), статусы JUnit в refs, `sa_draft_start tc-from-ac`, `sa_trace_gaps`/`trace --gaps`; PM-контур — тренды/versions/teams через `dashboard`, блокеры (`collectReportBlockers`), владельцы и сроки реестров (`buildRegistryOwners`) в HTML/JSON дашборда.

## Деталь: Углублённый анализ требований

### Задача F-33: Детерминированная глубина: NFR-чек-листы, противоречия, полнота сценариев, состояния, бизнес-правила, инварианты
Сейчас: 006/018/017/021/028/029/030/031/032/033 и 6 LLM-правил SA-SEM; NFR не структурированы, противоречия только через LLM SA-SEM-006, сценарии проверяются заголовками/списком (`SA-STR-007/008/009`), состояний/переходов/таблиц решений/инвариантов данных нет; глоссарий только точное совпадение forbidden (`src/core/rules/index.ts:1242-1275`), 20-кап скрывает остаток.
- Подзадача F-33.1 (частично закрыто): SA-STR-034 — нормативные предложения NFR-документов обязаны иметь измеримый порог; чек-лист атрибутов качества в docs/INTEGRATION.md; структурированная NFR-схема `metric/measurement/conditions/window` (+ `target`/`attribute`) в frontmatter и правило SA-STR-044 при объявленной схеме; шаблон `init --artifact nfr`; отчёт пробелов по 7 атрибутам `nfr-report text|json` (`buildNfrGapReport`/`formatNfrReport`: без схемы, неполные, непокрытые атрибуты, unclassified). Остаток: метрики точности правила на внешнем корпусе.
- Подзадача F-33.2 (частично закрыто): SA-STR-039 — кросс-документное противоречие «должен / не должен» об одном предикате (RU/EN); SA-STR-043 — числовые противоречия одного параметра (2 с vs 5 с, 99,9% vs 99,5%, единицы мс/с/мин/ч/дни, байты/КБ/МБ/ГБ/ТБ, %, валюты, rps нормализуются; диапазоны «от 2 до 5 с» и допуски «10 ± 1 МБ» сверяются по обеим границам; кросс-документные статусные противоречия RU/EN с учётом отрицания; ссылка `file:line` конфликтующего документа). Остаток: расширение таблицы единиц и точность.
- Подзадача F-33.3 (закрыто): SA-STR-041 — Gherkin-сценарий без When/Когда или Then/Тогда; SA-STR-042 — UC без альтернативного потока/исключений; SA-STR-045 — диаграммы состояний Mermaid; SA-STR-050 — таблицы истинности/решений; SA-STR-051 (opt-in `requirements.requireScenarioAspects`) — сценарии US/UC по аспектам: границы/авторизация/конкурентность/предусловия/постусловия; SA-STR-054 (opt-in `requirements.requireScenarioBranches`) — позитивная и негативная ветки как отдельные обязательные ветки сверх SA-STR-009/042 (явно названные «основной/успешный» и «негативный/альтернативный» сценарии; EN-переводы, диапазон `001…054`, +2 корпусных кейса, JSON-схема перегенерирована).
- Подзадача F-33.4 (частично закрыто): RU-морфология запрещённых терминов SA-STR-029 (окончания при `dictionaries.stemmed`, `giu`-регистр), лимит диагностик `thresholds.maxDiagnosticsPerRule` с явным notice (P2-56), онтология term-документов в SA-STR-029 (`replaces` → запрещённый вариант принятого термина документа; SA-STR-038 для исторического названия definition не требует), термины в диаграммах — в F-34.3. Остаток: метрики precision/recall новых проверок на внешнем корпусе.

## Деталь: Артефакты аналитика и реестры

### Задача F-34: Соседние артефакты: диаграммы, глоссарий/онтология, модель данных, стейкхолдеры/ADR/риски/допущения
Сейчас `graph` умеет только mermaid/dot/json из ID-ссылок (`src/core/graph/index.ts:63-77`), глоссарий — только `glossary.terms` для SA-STR-029 (`src/core/config/index.ts:244-255`), нет парсинга BPMN/DFD/UML/Mermaid/ER, реестров ADR/рисков/допущений/стейкхолдеров и проверки «висячих» сущностей.
- Подзадача F-34.1 (закрыто): реестровые документы по конвенции frontmatter `registry` + SA-STR-035 (нет владельца, просроченный due, ADR без связей, словарь жизненного цикла статусов для всех 6 видов реестров с RU/EN синонимами, неизвестный статус и недопустимый переход из `previousStatus`); вид узла графа по registry; табличные, section- и bullet-реестры.
- Подзадача F-34.2 (закрыто): Mermaid-блоки — SA-STR-037; диаграммы состояний — SA-STR-045; PlantUML/Graphviz — SA-STR-040; BPMN — SA-STR-046; DFD — SA-STR-049; UML sequenceDiagram — SA-STR-052; UML classDiagram — SA-STR-053 (явные классы, висячие концы связей, дубли членов, незакрытые блоки классов); переходы/жизненный цикл: sequence — сбалансированные `activate`/`deactivate` (включая `+`/`-` в стрелках), сообщения после `destroy` и повторный `destroy` (SA-STR-052), DFD — поток из узла в сам себя и дублирующийся поток (SA-STR-049; многоузловые циклы вида PROCESS↔STORE легитимны и не флагаются).
- Подзадача F-34.3 (закрыто): термины как документы (`registry: term`, `term`, `definition`/абзац после H1), SA-STR-038 (определения, онтология `synonyms`/`termRelations`, `glossary.requireDefinitions`, запрещённые варианты глоссария в подписях диаграмм); SA-STR-048 — модель данных/ER, инварианты и сверка сущностей ER/class/DFD-диаграмм с `dataModel.entities`.

## Деталь: Интеграции и импорт/экспорт

### Задача F-35: Интеграции Jira/Azure DevOps/GitLab/Confluence/Notion, импорт docx/pdf/xlsx, экспорт трассировки и синхронизация статусов
Сейчас есть OpenAPI/Doorstop/StrictDoc/sphinx-needs/ReqIF-импорт (`src/core/importer/index.ts:124-344`), ReqIF/Jira-экспорт (`src/core/exporter/index.ts:200-330`), MCP `sa_sync_jira` Jira/YouTrack (`src/mcp/tools.ts:368-610`), GitHub Action/PR-комментарий; нет ADO/GitLab/Confluence/Notion, docx/pdf/xlsx, двустороннего разрешения конфликтов, синхронизации статусов/владельцев/связей и аудита. Jira ADF — отдельный подтверждённый дефект P1-54.
- Подзадача F-35.1 (закрыто): `sa_sync_jira` получил GitLab-, ADO-, Confluence- и Notion-коннекторы, `dryRun` + `audit` для всех трекеров, общий `fetchJsonGuarded` (egress, пагинация, rate-limit/retry GET/HEAD при 429/5xx); OIDC client_credentials (`fetchOidcAccessToken`, кэш, статический `SA_KIT_OIDC_TOKEN`) как fallback-аутентификация всех коннекторов; разрешение конфликтов статусов `conflictPolicy`/`sourceOfTruth` с `conflicts[]` в ответе.
- Подзадача F-35.2 (закрыто): импорт DOCX (секции по Heading1 или абзацы с модальностью) и XLSX (лист, колонки id/title/description/type/status) через минимальный ZIP-ридер без зависимостей, provenance `Источник: файл › лист/строка` в теле, `import --format docx|xlsx`/автоопределение; импорт PDF через минимальный текстовый ридер без зависимостей (`src/core/importer/pdf.ts`: FlateDecode/ASCII85Decode/ASCIIHexDecode/RunLengthDecode и цепочки, Tj/TJ, WinAnsi/UTF-16BE/ToUnicode по цепочке Resources→Font, страницы по `/Pages`→`/Kids`; секции по ID-строкам/модальности, provenance по страницам, зашифрованные и сканы без текстового слоя — явная ошибка), `import --format …|pdf`/автоопределение; экспорт трассировки CSV/HTML/XLSX (`trace --format xlsx`, минимальный XLSX-writer в `office.ts`: листы Trace/ACxTC/Summary) и ReqIF (`formatReqif(docs, report)`: тест-объекты `SAKIT-TEST-*`, `SPEC-RELATION` требование→тест с ATTR-AC, вывод `--output`); обратная связь покрытия `trace --coverage-feedback <xlsx|reqif>` (`importTraceCoverageXlsx`/`importTraceCoverageReqif`: сверка с текущим отчётом — confirmed/status-changed/missing/unknown-requirement, доля подтверждённых, exit 1 при неподтверждённых, `--format json`).
- Подзадача F-35.3 (закрыто): шаблоны CI `ci/gitlab-ci.example.yml` и `ci/azure-pipelines.example.yml` (SARIF+JSON-артефакты, `--fail-under`, `SA_KIT_PRIVACY=local-only`), composite-action; тесты коннекторов на loopback-стабах (Jira P0-16, YouTrack F-13.2, GitLab F-35.1, отсутствие env-кредов F-35.3); реестр секретов в docs/INTEGRATION и тест `tests/unit/secrets-registry.test.ts` (скан шаблонов/workflow на литеральные токены + полнота реестра).

## Деталь: Генеративные сценарии и guardrails

### Задача F-36: Черновики AC/TC, диалоговое выявление и резюме встреч — только под guardrails детерминированного ядра
Сейчас MCP host-semantics даёт промпт/схему и валидирует `evidenceQuote`/ruleId (`src/core/semantic/index.ts:35-146`, `src/core/semantic/prompts.ts:100-149`), `--fix-ai` показывает diff и применяет атомарно (`src/cli/index.ts:670-787`), `generate-tests` делает детерминированные скелеты (`src/core/generate/index.ts:58-98`); генерации AC/TC из AC, диалога выявления и транскриптов встреч нет.
- Подзадача F-36.1 (закрыто): ядро черновиков `src/core/draft` — `buildDraftPrompt` для видов ac-from-story/tc-from-ac/gap-questions/meeting-summary (одноразовые разделители, JSON-схема без status/severity) и детерминированные черновики без LLM: `draftTcFromAc` (Gherkin из AC), `draftAcFromStory` (AC-скелеты из модальных предложений формулировки вне AC-разделов), `draftMeetingSummary` (строки с маркерами решений); MCP `sa_draft_start` возвращает промпт + `deterministicDraft` для этих трёх видов (gap-questions остаётся prompt-only: детерминированные вопросы по диагностикам — канал интервью F-36.3).
- Подзадача F-36.2 (закрыто): `validateDraftProposal` (evidenceQuote-подстрока, отбрасывание status/severity/id, лимиты), MCP `sa_draft_submit` (docHash TOCTOU, `applied: false`), PII-редакция `redactPii` в `buildDraftPrompt`, CLI `draft-apply` (diff, `--doc-hash`, запись только с `--yes` атомарно, `--json`).
- Подзадача F-36.3 (закрыто): MCP prompt `analyst-interview` + `buildDocumentInterviewQuestions` — детерминированные вопросы по диагностикам (005/006/007/008/009/021/024/029/034/036), непокрытым AC (`[TRACE]`) и реестрам (`[REGISTRY]` owner/due), без текста источника/секретов; CLI `interview [paths] --format text|json [--fail-on-questions]`; golden-тесты безопасности (секреты/prompt-injection не попадают в вопросы).

## Деталь: Метрики, дашборды и гейты

### Задача F-37: Метрики качества требований, тренды, дашборд команды/менеджмента и CI/CD-гейты
Сейчас есть `summary.metrics` (`completeness/clarity/testability/traceability/consistency`, `src/core/validator/index.ts:30-77`), `scoreBreakdown` (`:79-108`), JSONL `--history` (`src/cli/index.ts:843-877`), форматы text/json/sarif/html/badge/csv; `traceability` в lint-отчёте всегда `null`, а `testability=0` при отсутствии AC; нет дашборда, трендов по версиям/командам, baseline-diff, владельцев и объяснимых гейтов. P2-36.1 уже ведёт независимый бенчмарк — не дублировать.
- Подзадача F-37.1 (закрыто): метрики задокументированы в `docs/INTEGRATION.md`; `traceability` считается при `--with-trace`, без него — `null`; `testability=null` без AC; `nfrCompleteness` — доля NFR с полной схемой `metric/measurement/conditions/window` (null без NFR); трендовые метрики истории `summarizeHistoryTrend` (best/worst/delta, maxDrop/dropRate, gatePassRate по `exitCode`, stale age >30 дней; `lint --history` пишет `exitCode`/`gate`/`role`/`domain`, dashboard отдаёт `trend`); time-to-approve — `lint --history-approved` помечает запись `approved: true`, тренд считает циклы утверждения (`approvals`, `timeToApproveHours[]`, медиана/последний, строка в HTML-дашборде).
- Подзадача F-37.2 (закрыто): `dashboard` — самодостаточный HTML/JSON (тренд score, таблица прогонов, худшие файлы, `--report`, `--baseline`+`diffBaseline`), тренды по версиям/командам (`lint --history-version/--history-team`, `summarizeHistoryBy`), блокеры (`collectReportBlockers`) и владельцы/сроки реестров (`buildRegistryOwners`); декларативные политики гейтов `gate --report --policy` (`validateGatePolicy`/`evaluateGatePolicy`: minScore, maxErrors/maxWarnings, minMetrics/maxMetrics, maxNewDiagnostics с baseline, maxOverdueRegistries).
- Подзадача F-37.3 (закрыто): unit-тесты метрик/отчётов (F-37.1, dashboard), эталонный dashboard-сценарий в `scripts/cli-physical-test.mjs` (lint --history ×2 → dashboard --report → HTML с SVG/худшими файлами); пропущенные входы P1-52 → exit 2, skipped JUnit не покрытие (P2-54); прогон на sa-portfolio (HEAD `9777663`, 2026-12-28): два `lint --history` (score 86, exit 1) → `dashboard --format json` trend runs=2 (gatePassRate=0 — ошибки корпуса), дерево не изменено.
