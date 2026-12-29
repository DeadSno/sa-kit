# SA-Kit — Roadmap (открытые задачи)

Структура: **деталь** (компонент) → **задача** → **подзадача**.
В этом файле только открытые задачи, подтверждённые по коду ветки `dev` и, где
возможно, воспроизведённые запуском на собранном `dist` (2026-12-29). Уже закрытые
пункты — в [`CHANGELOG.md`](CHANGELOG.md).

Приоритеты: **P0** — ломает основные сценарии или безопасность; **P1** — ложные
срабатывания, точность, надёжность; **P2** — архитектура, производительность, CI/CD, docs.

---

# Подтверждённые дефекты (аудит ветки dev 2026-12-29, HEAD `a0d0099`; ранее — перепроверка 2026-12-28, HEAD `77d9882`)

## Деталь: Fixer и автофиксы

### Задача P1-58: Детект исправляемости в фиксере разошёлся с правилами SA-STR-005/009
Подтверждено на собранном `dist` временными фикстурами (`planFixes`/`runStructural`): документ с фразой «Сборка проекта выполняется каждое утро» и без негативного сценария получает SA-STR-009, но `planFixes` возвращает `appliedRules=[]`, `changed=false`; документ с триадой только в разделе «Приложение» получает SA-STR-005, но фиксер также ничего не применяет. Причина — дублирующаяся эвристика в `src/core/fixer/index.ts:356-391` вместо правил: для SA-STR-009 там подстрочный regex с `сбо|ошибк|…` (`src/core/fixer/index.ts:379-383`), тогда как правило с P2-84 требует граничный стем плюс условие/действие обработки или заголовок (`src/core/rules/families/basic.ts:41-61`); для SA-STR-005 фиксер ищет триаду по всему тексту сегментов (`src/core/fixer/index.ts:356-365`), а правило — только в `triadScopeText` (преамбула и формулировочные разделы, `src/core/rules/helpers.ts:13-29`, `ROLE_GOAL_RE`/`BENEFIT_RE` там же:497-504).
- Подзадача P1-58.1: SA-STR-009 — вынести/переиспользовать `hasNegativeScenario` правила в фиксере (один источник правды); фикстура со «Сборкой…» обязана получать раздел «Негативный сценарий», а предложение с условием/действием обработки — не получать дубля.
- Подзадача P1-58.2: SA-STR-005 — детект триады в фиксере считать по `triadScopeText` + `ROLE_GOAL_RE`/`BENEFIT_RE`; триада только в приложении не должна блокировать вставку скелета после H1.
- Подзадача P1-58.3: регрессии unit (`planFixes`) и CLI `--fix` (повторный прогон идемпотентен: второй `--fix` не дублирует разделы/скелет); тот же путь используется editor quick-fix (`planQuickFixForDiagnostic`, только применимость).

## Деталь: GitHub Action, CI и Release

### Задача P2-9 (остаток): Выполнить публикацию VSIX
Закрыто кодом: корневой `action.yml` для Marketplace (идентичен `action/action.yml`, проверка в action-physical), шаг публикации VSIX в release при заданном `VSCE_PAT`, пути скриптов через `GITHUB_ACTION_PATH`.
- Подзадача P2-9.3 (исполнение): завести секреты `VSCE_PAT`/`OVSX_TOKEN` и выполнить первую публикацию VSIX/Action в Marketplace (действие мейнтейнера вне репозитория).

### Задача P2-89: Action помечает `sarif_valid=true` для не-SARIF форматов и зовёт PR-comment/Slack без файла
Подтверждено чтением `action.yml:105-117` и прогонами скриптов на отсутствующем SARIF: при `format != sarif` условие `INPUT_FORMAT = sarif && …` ложно, поэтому ветка `else` пишет `sarif_valid=true`, хотя `sa-kit.sarif` не создавался. Шаг загрузки SARIF дополнительно гейтится по формату (`action.yml:120`), а шаги PR-комментария и Slack (`action.yml:126-146`) — нет; они запускают `scripts/pr-comment.mjs`/`scripts/slack-notify.mjs`, которые на отсутствующем файле завершаются exit 1 («не читается SARIF … ENOENT», проверено локально с dummy-env). Итог: `comment-on-pr=true`/`post-to-slack=true` в связке с `format=text|json|…` роняет джобу Action по вторичной причине вместо полезного предупреждения.
- Подзадача P2-89.1: не-SARIF формат → `sarif_valid=false` (или отдельный output), а шаги comment-on-pr/post-to-slack дополнительно гейтить `inputs.format == 'sarif'` по образцу upload-sarif.
- Подзадача P2-89.2: физическое покрытие в `scripts/action-physical-test.mjs` — сценарии `format=text` с включёнными comment/slack (скрипты не вызываются, джоба не падает из-за SARIF) и `format=sarif` валидный (стабы вызываются, как сейчас).

### Задача P2-90: release-верификация не гоняет rootdir-physical-тест
Проверено чтением workflows (2026-12-29): в репозитории 8 `scripts/*-physical-test.mjs`; `ci.yml:52-69` гоняет все восемь, а `release.yml:48-56` — семь: отсутствует `scripts/rootdir-physical-test.mjs` (cwd != rootDir, LSP/MCP), хотя именно release обязан ловить регрессии перед публикацией. P2-88 закрыла holdout/sync-conflict в обоих контурах, rootdir в release остался пропущен.
- Подзадача P2-90.1: добавить `node scripts/rootdir-physical-test.mjs` в шаг физических тестов `release.yml` (и в имя шага), YAML-парсинг как в P2-88.

## Деталь: Локализация CLI и отчётов

### Задача P2-91: EN-перевод неполон — справка trace, ошибка dashboard и шаблоны сообщений части правил
Подтверждено на собранном `dist` в воркспейсе с `locale: "en"`: `trace --help` оставляет кириллицу в описаниях `--gaps`/`--impact`/`--matrix` (`src/cli/commands/trace.ts:62-75`; в `src/cli/i18n.ts` нет соответствующих фраз, интеграционный охват F-19.2 в cli-physical проверяет только root/lint help, doctor/rules и `lint --format bad`); `dashboard --format bogus` печатает «Unknown format "bogus": ожидается html|json» (`src/cli/commands/dashboard.ts:42`). Отдельно прогон `translateMessage(msg,'en')` по всем диагностикам корпуса `spec/corpus/labeled.jsonl` показал полностью непереведённые шаблоны (в отличие от легитимных цитат исходного текста в кавычках): SA-STR-035 «Реестр …: не указан владелец / в таблице нет колонки владельца / строка|запись без связи» и due-сообщения из `registryDueIssue` (`src/core/rules/helpers.ts:120-130`; генерация — `src/core/rules/families/structure.ts:102,160-284`, в reporter переведены только unknown-status/transition:252-258); SA-STR-037 Mermaid («первая строка не задаёт тип», небаланс, двойная кавычка, ID не объявлен — `structure.ts:377-411`); SA-STR-038 термин-документ (нет поля term, нет определения, конфликты/синонимы/связи/циклы — `structure.ts:558-695`); SA-STR-040 PlantUML/Graphviz (маркеры/первая строка/небаланс — `structure.ts:807-826`) и BPMN «не найден элемент process»/дублирующийся id (`structure.ts:1470-1476`); SA-STR-041 «Сценарий … неполный» (`structure.ts:879`) и SA-STR-042 без альтернативного потока (`structure.ts:915`); у SA-STR-051 префикс переводится, а список аспектов остаётся русским («границы, авторизация, конкурентность…» — `src/core/rules/families/advanced.ts:402-437`, паттерн `src/core/reporter/index.ts:300`).
- Подзадача P2-91.1: CLI-i18n — фразы опций trace (`--gaps`/`--impact`/`--matrix`) и «ожидается html|json»; расширить физический EN-обход (все команды `--help` + невалидные форматы каждой команды, не только lint) и сэмплы в `tests/unit/cli-i18n.test.ts`.
- Подзадача P2-91.2: reporter — EN-паттерны для перечисленных шаблонов SA-STR-035/037/038/040/041/042 (+ BPMN process/duplicate id) и перевод списка аспектов SA-STR-051 (`EN_PHRASES` по лейблам) без перевода цитируемых фрагментов исходника.
- Подзадача P2-91.3: регрессия — генерация сообщений по фикстурам каждого затронутого правила и проверка, что в EN-выводе шаблонная часть без кириллицы во всех форматах (text/json/sarif/html/csv), по образцу P2-87.

## Деталь: Отчёты, notices и пропущенные входы

### Задача P2-92: Run-level notices и пропущенные по размеру файлы видны не во всех каналах/форматах
Подтверждено на собранном `dist`: для отчёта с отключённой проверкой дубликатов и доменным профилем (`report.notice`/`notices` заполнены в core) подстроки notice есть только в JSON; в text/csv/html/sarif/badge их нет — `formatText` (`src/core/reporter/index.ts:479-513`), `formatHtml` (:631-670), `formatSarif` (:515-621) и `formatCsv` (:695-712) notices не печатают, JSON-ветка (:714-729) — печатает; CLI при этом пишет `report.notice` только в stderr (`src/cli/commands/lint.ts:403`), поэтому SARIF-потребители (GitHub code scanning) не видят ни «проверка отключена», ни доменной оговорки «не сертификация». Отдельно: CLI-линт JSON по воркспейсу с файлом >512 КБ даёт `files=[a.md]`, `notice/notices=null`, exit 0 — пропуск виден лишь в stderr (`src/cli/collect.ts:41-49`); в MCP trace пропуски уже структурированы (`skippedLarge`, `src/mcp/tools.ts:506-507`, тип — `src/core/types/index.ts:195`), а в lint-отчёте поля нет (`src/core/types/index.ts:118-123`), `WorkspaceContext.lintDocument` сбрасывает `lastSkippedLarge` (`src/core/workspace/index.ts:198,226-245`).
- Подзадача P2-92.1: notices в форматах — text/html печатают `notice`/`notices` (с переводом при `locale=en`), SARIF несёт run-level notifications/properties, CSV-решение зафиксировать (строки-notices отдельным префиксом либо явный отказ с тестом); JSON-семантика не меняется.
- Подзадача P2-92.2: пропущенные по размеру входы — пробросить `skippedLarge` в lint-отчёт CLI/MCP/LSP (аддитивное поле по образцу trace) и/или notices уровня прогона, чтобы JSON/SARIF-потребитель видел пропуск без stderr; «все файлы пропущены» остаётся жёсткой ошибкой.
- Подзадача P2-92.3: регрессии — core-format-тесты на отчёте с notices во всех форматах + физический CLI/MCP сценарий с файлом >512 КБ (JSON содержит пропуск, exit по score без изменений).

### Задача P2-93: Provenance/domain-metrics молча пропускают битые строки JSONL
Подтверждено на собранном `dist`: `rules --provenance <file>` по файлу из 2 валидных строк + 1 битой печатает «кейсов 2» и exit 0 без указания пропуска; отсутствующий файл при этом корректно даёт exit 2. Источник: `buildRuleProvenance`/`buildExternalMetrics` делают `continue` при ошибке `JSON.parse` (`src/core/rules/provenance.ts:104-118,185-198`), аналогично `buildDomainMetrics` (`src/core/rules/domain-metrics.ts:35-43`); прецедент явного учёта есть в `parseHistory` с возвратом `skipped` (`src/core/dashboard/index.ts:255-272`) и предупреждением CLI дашборда.
- Подзадача P2-93.1: вернуть счётчик пропущенных строк в отчёты provenance/external/domain metrics (JSON-поле + строка в text) и предупреждение CLI при `skipped > 0`.
- Подзадача P2-93.2: регрессии unit на JSONL с битой строкой (totals не завышаются молча) и физический `rules --provenance` по временной фикстуре.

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

