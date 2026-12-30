# SA-Kit

**System Analysis as Code** — линтер требований на Markdown: детерминированно проверяет
структуру требований (ID, триаду истории, критерии приёмки, слова-туманы RU/EN/de/fr), а семантику
делегирует LLM хоста (Cursor / OpenCode / DeepSeek-harness через MCP) или внешнему провайдеру
(OpenAI-совместимые API, Anthropic, локальный Ollama, CLI-агенты). Строит трассировку
требование → тест по ID.

Версия прототипа: **0.0.5**. Node ≥ 22.12.

![SA-Kit demo](assets/demo.svg)

## Быстрый старт

```bash
npx sa-kit lint spec/**/*.md        # структурная проверка, без сети и ключей
npx sa-kit init --type user-story   # шаблон в spec/user-story.md
npx sa-kit trace .                  # требование → тесты по ID
```

Exit-коды: `0` — чисто, `1` — ошибки или score ниже порога, `2` — конфиг/IO/внутренняя ошибка.

## MCP: семантика через модель хоста

SA-Kit не требует API-ключей: MCP-инструменты `sa_semantic_start` / `sa_semantic_submit`
дают модели вашего Cursor/OpenCode промпт и JSON-схему, а результат валидируют и проверяют
по тексту документа (анти-галлюцинация по `evidenceQuote`). Всего 17 MCP-инструментов:
структурный линтинг и пакетная семантика, черновики (`sa_draft_start`/`sa_draft_submit`),
трассировка (`sa_trace_requirements`/`sa_trace_impact`/`sa_trace_gaps`/`sa_trace_matrix`),
планы фиксов и baseline, синхронизация с трекерами (`sa_sync_jira`) и шаблоны (`sa_init_template`);
промпты `review-requirement` и `analyst-interview`. Готовые сниппеты конфигов —
в [`docs/INTEGRATION.md`](docs/INTEGRATION.md).

Структурные проверки (`sa_lint_structural`) работают полностью локально и офлайн; дефолт
`privacy: "local-only"` запрещает сетевые вызовы из самого sa-kit.

## Что проверяется

Правила `SA-STR-001…056`: наличие и формат ID (`US-042`), дубли ID в воркспейсе, обязательные
поля frontmatter, триада «роль → цель → ценность» (RU/EN/de/fr), слова-туманы по словарям
RU/EN/de/fr, критерии приёмки и их измеримость (021), негативный сценарий, битые ссылки на другие
требования, TODO/TBD, типы связей (010), модальность (022), статусы и циклы `supersedes` (023),
AC без TC (024 — только с трассировкой `--with-trace`), семантические дубликаты (025),
EARS-синтаксис (026) и отсутствие модальности (027) — только при `ears.enabled`,
составные требования с несколькими императивами в предложении (028),
термины по глоссарию проекта (029, при заданном `glossary` в конфиге),
значения с единицами без допуска или границы (030),
лишние инфинитивы «be able to / try to» вместо прямого действия (031),
отрицательные формулировки вместо положительной измеримой границы (032),
неопределённые временные сроки без числовой границы (033),
неизмеримые NFR без порога/метрики (034, только документы типа `nfr`),
реестровые записи без владельца/просроченные/ADR без связей (035, только документы с `registry`),
пункты AC без покрытия тестами (036, только с трассировкой `--with-trace`),
диаграммы Mermaid с висячими ID или небалансом скобок (037),
термины глоссария без определения или с конфликтом определений (038),
кросс-документные противоречия «должен/не должен» об одном предикате (039),
диаграммы PlantUML/Graphviz с незакрытым блоком или небалансом скобок (040),
неполные Gherkin-сценарии без When/Then (041),
use-case без альтернативного потока или исключений (042),
кросс-документные числовые противоречия одного параметра (043, единицы нормализуются),
неполная структурированная NFR-схема metric/measurement/conditions/window (044, при объявленных полях),
диаграммы состояний Mermaid с недостижимым или тупиковым состоянием (045),
BPMN-блоки без process/startEvent/endEvent, с дублями ID или висячими sequenceFlow (046),
бизнес-цель или источник требования (047, только при `requirements.requireBusinessGoal`),
модель данных/ER с инвариантами (048), DFD-диаграммы (049), таблицы истинности/решений (050),
аспекты сценариев — границы/авторизация/конкурентность/пред- и постусловия (051, opt-in
`requirements.requireScenarioAspects`), UML sequence-диаграммы (052), UML class-диаграммы (053),
явные позитивная и негативная ветки сценария (054, opt-in `requirements.requireScenarioBranches`).
Семантические правила `SA-SEM-*`: двусмысленность, противоречия, неизмеримость, неполнота —
никогда не `error` по умолчанию.

Подробно: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Конфиг: `sa-kit.config.json`
(пример — `sa-kit.config.example.json`), секреты — только через env `SA_KIT_LLM_API_KEY`.
Язык отчётов: `locale: "en"` в конфиге (по умолчанию `ru`) — сообщения встроенных правил
переводятся во всех форматах (text/csv/html/json/sarif).

## Пресеты и документы-коллекции

Репозитории с конвенциями ZooTicket (`FR-NN`, `US-NNN`, `UC-<домен>-NN`, требования
коллекциями в одном файле, шапка метаданных таблицей) поддерживаются из коробки:

```bash
npx sa-kit lint zooticket/docs/01-requirements --preset zooticket
# или в sa-kit.config.json: { "presets": ["zooticket"] }
```

Режим коллекций (`collections.enabled` / `--collections`) режет файл на требования
по заголовкам секций `### FR-01 …` (ID-секции — плоские сиблинги независимо от глубины
заголовка: вложенный `#### FR-02` начинает собственную секцию); адаптер шапки-таблицы
синтезирует frontmatter из таблицы «Статус/Приоритет» в преамбуле после H1 и ID в H1, если YAML-frontmatter нет.

Baseline (`--baseline-update` / `--baseline`) фиксирует текущие нарушения, чтобы
падали только новые; `--fix` добавляет скелеты frontmatter, критериев и негативного
сценария. GitHub Action с SARIF-аннотациями — в [`action/`](action/README.md);
пресеты `speckit`/`openspec` и `init --target` — для spec-driven пайплайнов
(см. [`docs/INTEGRATION.md`](docs/INTEGRATION.md)).
Цифры прогонов на живых корпусах ZooTicket и теории — [`docs/BENCHMARK.md`](docs/BENCHMARK.md).
Контракт стабильности (ID правил, отчёты, конфиг, паки, exit-коды, MCP/LSP) — [`docs/STABILITY.md`](docs/STABILITY.md).

Свои правила без кода: декларативные rule-паки (`SA-CUS-NNN`) в конфиге
(`customRules`) или JSON-файлах (`packs`, пример — `spec/packs/example.json`):
regex-паттерны по тексту и обязательные разделы, severity и перекрытие
обычными `rules`-настройками.

CLI, помимо `lint`/`trace`/`init`/`generate-tests`/`graph`/`doctor`/`rules`, включает
команды `dashboard` (тренды по истории прогонов), `gate` (декларативные политики CI),
`draft-apply` (применение подтверждённых черновиков), `import` (openapi/doorstop/
strictdoc/sphinx-needs/reqif/docx/xlsx/pdf), `export` (reqif/jira), `nfr-report`
(пробелы NFR по атрибутам качества) и `interview` (вопросы аналитика по диагностикам).
`lint` принимает ролевые и доменные профили и lifecycle-гейты (`--role`, `--domain`,
`--gate`); `trace` — матрицу требование×тест и AC×TC (`--matrix`), пробелы покрытия
(`--gaps`), транзитивный impact (`--impact`, `--since`), baseline графа и обратную
связь покрытия (`--coverage-feedback`). Подробности и примеры — в
[`docs/INTEGRATION.md`](docs/INTEGRATION.md).

## LSP

`sa-kit-lsp` — language server для любых LSP-клиентов (Neovim, Helix, Zed и др.):
diagnostics SA-STR-*, QuickFix-исправления, definition, hover-карточки, folding по разделам,
references и rename ID по всему корпусу (включая упоминания в коде и тестах). Конфиг —
`sa-kit.config.json` папки проекта; пресет/режим коллекций можно передать в
`initializationOptions` (`preset`, `collections`; `failUnder` в LSP не влияет на exit-код).
Для VS Code доступны два независимых режима: встроенное расширение `vscode-extension/`
(работает in-process при наличии `sa-kit.config.json`) и подключение `sa-kit-lsp` через
LSP-клиент. Оба канала собирают входы по `config.include` через единый `WorkspaceContext`
(.md/.adoc >512 КБ режутся на части `#chunk-N`; прочие файлы >512 КБ пропускаются с предупреждением в Output/логе); расширение даёт подмножество
возможностей LSP: diagnostics/quick-fix (включая `suggestion` семантики), definition,
hover, references, rename, CodeLens покрытия, Diagnostics Explorer и извлечение требования;
`documentSymbol`/`foldingRange`/`completion`/`workspaceSymbol` доступны только через `sa-kit-lsp`.

## Разработка

Нужны мейнтейнеры и помощники по всем направлениям — см. [`MAINTAINERS.md`](MAINTAINERS.md).

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm test && pnpm build
node dist/cli/index.js lint spec/examples/good/auth-login.md
```
