<div align="center">

<img src="assets/logo.svg" alt="Логотип SA-Kit" width="112" height="112">

# SA-Kit

**System Analysis as Code**

Детерминированный линтер требований на Markdown: проверяет структуру, измеримость и полноту
спецификаций (RU / EN / DE / FR), строит трассировку «требование → тест» и подключает семантику
через LLM вашего редактора или внешнего провайдера. Структурные проверки работают **полностью
офлайн и без API-ключей**, а в CI результат отдаётся в SARIF, JSON и HTML.

[![npm version](https://img.shields.io/npm/v/sa-kit?logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/sa-kit)
[![CI](https://img.shields.io/github/actions/workflow/status/DeadSno/sa-kit/ci.yml?label=CI&logo=github)](https://github.com/DeadSno/sa-kit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/DeadSno/sa-kit?color=3fb950)](LICENSE)
[![Node >= 22.12](https://img.shields.io/badge/node-%3E%3D22.12-5FA04E?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Rules: 58 + 7](https://img.shields.io/badge/rules-58%20SA--STR%20%2B%207%20SA--SEM-1f6feb)](docs/RULES.md)
[![MCP: 18 tools](https://img.shields.io/badge/MCP-18%20tools-8957e5)](docs/INTEGRATION.md)

**[Быстрый старт](#быстрый-старт)** ·
**[Возможности](#возможности)** ·
**[Правила](#что-проверяется)** ·
**[MCP](#семантика-и-mcp)** ·
**[Команды](#команды-cli)** ·
**[CI/CD](#непрерывная-интеграция)** ·
**[Документация](#документация)**

[Русский](README.md) · [English](README.en.md) · [Сайт и playground](https://deadsno.github.io/sa-kit/)

</div>

![Демонстрация SA-Kit: линт требования, AI-правка и трассировка](assets/demo.svg)

> [!NOTE]
> **О версиях.** Этот README описывает ветку `dev` — готовящийся релиз **0.0.6**: в ней
> **58 структурных** и **7 семантических** правил (65 всего) и **18 MCP-инструментов**.
> Стабильный релиз в npm — **0.0.5** (ветка `main`, тег [`v0.0.5`](https://github.com/DeadSno/sa-kit/releases/tag/v0.0.5)):
> 54 правила и 17 инструментов. Базовые `lint` / `init` / `trace` работают в 0.0.5; часть новых
> команд и правил доступна только при сборке из `dev`.

## Быстрый старт

Нужен [Node.js](https://nodejs.org/) ≥ 22.12 (проверьте: `node -v`). Установка не обязательна —
достаточно `npx`.

```bash
# 1. Создайте шаблон требования: spec/user-story.md (ID US-001)
npx sa-kit init --type user-story

# 2. Проверьте требования структурно — офлайн, без сети и ключей
npx sa-kit lint "spec/**/*.md"

# 3. Постройте трассировку «требование → тесты по ID»
npx sa-kit trace .
```

Уже есть спецификации? Начните сразу с `npx sa-kit lint "spec/**/*.md"`, а `npx sa-kit doctor`
проверит Node, конфиг, паки и MCP-рукопожатие.

Шаблон — это заготовка: плейсхолдеры критериев приёмки осознанно неизмеримы, поэтому первый же
прогон показывает, что именно исправить:

```text
$ npx sa-kit lint spec/user-story.md
spec/user-story.md [US-001] — score 94
  spec/user-story.md:15:1 warn SA-STR-021 AC без измеримого критерия (нужны число с единицей или пороговое сравнение)
  spec/user-story.md:16:1 warn SA-STR-021 AC без измеримого критерия (нужны число с единицей или пороговое сравнение)
Метрики: completeness=100 clarity=100 testability=0 traceability=n/a consistency=100

Итого: errors=0 warnings=2 infos=0 score=94 exit=0
```

Замените `…` в AC на проверяемые значения — предупреждения уйдут. Реальный вывод выше получен
физическим прогоном текущей сборки; имена файлов в [демо-анимации](assets/demo.svg) иллюстративны.

Постоянная установка в проект:

```bash
npm install --save-dev sa-kit   # или: pnpm add -D sa-kit
```

| Код выхода | Значение |
|---|---|
| `0` | Проверки пройдены: нет `error`-нарушений и score не ниже порога |
| `1` | Есть `error`-диагностики, score ниже `--fail-under` (по умолчанию `70`), не пройден `gate` или порог покрытия `trace` |
| `2` | Ошибка конфигурации, ввода-вывода или внутренняя ошибка |

> [!TIP]
> Глобальный `--fail-under 90` или `thresholds.failUnder` в `sa-kit.config.json` превращает
> линт в объективный CI-гейт. Трассировка `trace .` по умолчанию тоже возвращает `1`, если есть
> непокрытые требования; порог покрытия настраивается через `--fail-under-coverage`.

## Как это работает

```mermaid
flowchart LR
  A["Требования: Markdown / AsciiDoc"] --> C["SA-Kit core<br/>58 SA-STR + 7 SA-SEM · граф · трассировка"]
  T["Код и тесты: ID, @covers, JUnit"] --> C
  C -->|"структурно, офлайн"| R["CLI · CI · LSP · редакторы"]
  C -.->|"опционально: SA-SEM"| S["Семантика: модель хоста через MCP или провайдер"]
  S -.->|"ответ с evidenceQuote"| C
```

1. **Структурный слой (детерминированный).** Правила `SA-STR-*` работают без LLM и сети:
   ID и frontmatter, триада истории, критерии приёмки, слова-туманы, диаграммы, кросс-документные
   противоречия и многое другое.
2. **Семантический слой (опциональный).** Правила `SA-SEM-*` (двусмысленность, противоречия,
   неизмеримость, неполнота) может вычислить модель вашего редактора через MCP — без API-ключа —
   либо внешний провайдер / CLI-агент. Ответ модели валидируется по цитате из документа
   (`evidenceQuote`), что снижает галлюцинации; семантические находки по умолчанию не бывают
   уровня `error` (только `warn` / `info`).
3. **Слой трассировки.** SA-Kit находит упоминания ID в коде и тестах, строит матрицу
   требование×тест и AC×TC, считает покрытие, пробелы и транзитивный impact изменений.

> [!IMPORTANT]
> SA-Kit — объективный гейт структуры и качества формулировок, а не замена аналитику и не
> сертификация соответствия ГОСТ / ASPICE / IEC 62304. Инструмент помогает найти дефекты
> формулировок до разработки, но решение о достаточности требований остаётся за человеком.

Приватность по умолчанию: `privacy: "local-only"` в конфиге запрещает сетевые вызовы из самого
sa-kit; переопределить можно переменной `SA_KIT_PRIVACY=standard`. Ключ внешнего провайдера
передаётся только через `SA_KIT_LLM_API_KEY` (или другой `apiKeyEnv` из конфига), но не хранится
в файле. Язык отчётов: `locale: "ru"` по умолчанию, `locale: "en"` переводит сообщения в форматах
`text` / `csv` / `html` / `json` / `sarif`. Словари слов-тумана собраны для 8 языков
(RU/EN/DE/FR/ES/PT/UK/PL), но активный набор задаёт `dictionaries.languages` (по умолчанию
`ru` и `en`; добавьте `de`, `fr`, … при необходимости); триада истории и часть эвристик
поддерживают RU/EN/DE/FR.

## Возможности

| Область | Что умеет SA-Kit | Подробнее |
|---|---|---|
| 🧱 **Структурный линт** | 58 правил `SA-STR-*`: ID, frontmatter, триада, AC, туманные слова RU/EN/DE/FR, диаграммы, противоречия | [Каталог правил](docs/RULES.md) |
| 🧠 **Семантика без ключей** | Ревью моделью хоста через MCP, пакетная семантика, черновики требований, проверка цитат | [MCP](#семантика-и-mcp) · [INTEGRATION](docs/INTEGRATION.md) |
| 🔗 **Трассировка** | Матрица требование×тест и AC×TC, пробелы покрытия, impact-анализ, JUnit, строгий режим связей | [Трассировка](#трассировка) |
| 📐 **Диаграммы и нотации** | Mermaid, PlantUML/Graphviz, BPMN, UML sequence/class, ER, DFD, Gherkin, use-case, таблицы решений | [Правила 037–053](docs/RULES.md) |
| 📥 **Импорт и экспорт** | Импорт OpenAPI, Doorstop, StrictDoc, Sphinx-needs, ReqIF, DOCX, XLSX, PDF, HTML, RST, Org, Typst, RTF, ODT, Obsidian; экспорт ReqIF/Jira/DOCX, тест-кейсов в TestIT/Allure | [INTEGRATION](docs/INTEGRATION.md#импорт-docxxlsxpdf-f-352) |
| 🤖 **AI-агенты** | MCP-сервер (stdio + HTTP), CLI-агент как провайдер, Spec Kit и конвенции для BMAD / Agent OS / Claude Code / Continue / Aider | [spec-driven](spec-driven/README.md) |
| 🧩 **Расширяемость** | Декларативные rule-паки `SA-CUS-NNN` без кода, пресеты `zooticket` / `speckit` / `openspec` / `gost`, пользовательские профили и префиксы ID | [PACKS](docs/PACKS.md) |
| 🛠️ **Автофиксы** | Скелеты frontmatter / AC / негативного сценария (`--fix`), AI-кандидаты правок (`--fix-ai`), применение семантических замен (`--fix-semantic`), черновики | [Baseline и автофиксы](docs/INTEGRATION.md#baseline-и-автофиксы-cli) |
| 📊 **Метрики и отчёты** | Score и тренды из истории прогонов, HTML-дашборд, NFR-отчёт, SVG-бейджи для Confluence/Notion, декларативные политики `gate` | [Дашборд](docs/INTEGRATION.md#дашборд-качества) · [BENCHMARK](docs/BENCHMARK.md) |
| ⚙️ **CI/CD и редакторы** | GitHub Action с SARIF, Check Runs, PR-комментариями и Slack, компонент GitLab CI, таск Azure, LSP для любых редакторов, расширение VS Code | [CI](#непрерывная-интеграция) · [Редакторы](#редакторы-и-ide) |

## Что проверяется

Встроенный каталог — это правила `SA-STR-001…058` (структурные) и 7 семантических правил
`SA-SEM-001…007`. У каждого правила есть описание, конфиг-ключ и проверенные примеры Bad/Good
в [docs/RULES.md](docs/RULES.md); в терминале — `sa-kit rules` и
`sa-kit explain SA-STR-021`.

| Семейство | Правила | Что проверяют |
|---|---|---|
| Идентификаторы и метаданные | `001–004`, `013–016` | Наличие и формат ID (`US-042`), дубли ID, обязательные поля и валидность frontmatter, H1, имя файла по конвенции, допустимый `type` |
| История и критерии приёмки | `005`, `007–009`, `021`, `056` | Триада «роль → цель → ценность», раздел и пункты AC, негативный сценарий, измеримость AC, граничные AC в формате given/when/then |
| Ясность и формулировки (RU/EN/DE/FR) | `006`, `017–020`, `022`, `028`, `031–033`, `055` | Слова-туманы, «и/или», местоимения без антецедента, пассив и канцелярит, пустые отсылки, RFC-2119 модальность, составные императивы, лишние инфинитивы, негативные формулировки, размытые сроки, решение под видом требования |
| Связи, ссылки и жизненный цикл | `010–012`, `023` | Типы связей и битые ссылки на требования, битые локальные ссылки, TODO/TBD/XXX/FIXME, допустимые статусы и циклы `supersedes` |
| Дубликаты, глоссарий и противоречия | `025`, `029`, `038`, `039`, `043` | Семантические дубли, термины вне глоссария, отсутствие/конфликт определений, кросс-документные «должен / не должен» и числовые противоречия |
| Измеримость, NFR и реестры | `030`, `034`, `035`, `044`, `047` | Единицы без допуска/границы, NFR без порога, владелец/просрочка/связи реестра и ADR, структурированная схема NFR, бизнес-цель или источник |
| Трассировка и покрытие | `024`, `036` | AC без тестов и пункты AC без покрытия (только с `--with-trace`) |
| Диаграммы и нотации | `037`, `040–042`, `045`, `046`, `048–050`, `052`, `053` | Mermaid, PlantUML/Graphviz, Gherkin, use-case, диаграммы состояний, BPMN, ER-модель, DFD, таблицы решений, UML sequence и class |
| Сценарии | `051`, `054` | Аспекты границ / авторизации / конкурентности / пред- и постусловий, явные позитивная и негативная ветки |
| EARS (opt-in) | `026`, `027` | Соответствие нормативных предложений шаблонам EARS и наличие модальности (при `ears.enabled`) |

Например, линтер находит лишние инфинитивы «be able to / try to» вместо прямого действия `(031)`,
отрицательные формулировки вместо положительной измеримой границы `(032)` и неопределённые
временные сроки без числовой границы `(033)`.

Часть правил включается только явно:

- `024` / `036` — с `--with-trace` (нужна трассировка);
- `026` / `027` — при `ears.enabled: true`;
- `047` — при `requirements.requireBusinessGoal`;
- `051` — при `requirements.requireScenarioAspects`;
- `054` — при `requirements.requireScenarioBranches`.

Семантические правила `SA-SEM-001…007` (двусмысленность, внутренние противоречия, неизмеримость,
неполнота, невыполнимость, кросс-документные противоречия, решение вместо требования) по
умолчанию имеют уровень не выше `warn`. Контракт стабильности ID, отчётов, конфига, паков,
exit-кодов, MCP и LSP зафиксирован в [docs/STABILITY.md](docs/STABILITY.md).

## Семантика и MCP

SA-Kit не требует API-ключей для семантического ревью: MCP-инструменты
`sa_semantic_start` / `sa_semantic_submit` отдают модели вашего Cursor, OpenCode или другого
MCP-клиента промпт и JSON-схему, а ответ валидируется и сверяется с текстом документа через
`evidenceQuote`. Есть и пакетные версии `sa_semantic_start_batch` / `sa_semantic_submit_batch`.

Всего в MCP-сервере **18 инструментов** (`sa_*`), плюс промпты `review-requirement` и
`analyst-interview`, доменные промпты (elicitation / review / interview для 7 профилей) и ресурсы
`sa-kit://rules`, `sa-kit://templates/{type}`, `sa-kit://config/schema`, `sa-kit://domains`.
Транспорт — stdio (`sa-kit-mcp`) и Streamable HTTP (`sa-kit-mcp --http`).

| Группа | Инструменты |
|---|---|
| Линт и семантика | `sa_lint_structural`, `sa_semantic_start`, `sa_semantic_submit`, `sa_semantic_start_batch`, `sa_semantic_submit_batch` |
| Черновики | `sa_draft_start`, `sa_draft_submit` |
| Правила | `sa_list_rules` |
| Трассировка и граф | `sa_trace_requirements`, `sa_trace_impact`, `sa_trace_gaps`, `sa_trace_matrix`, `sa_graph_query` |
| Исправления и baseline | `sa_plan_fixes`, `sa_apply_fix`, `sa_baseline` |
| Трекеры и шаблоны | `sa_sync_jira` (Jira, YouTrack, GitLab, Azure DevOps, Confluence, Notion, Yandex Tracker, Kaiten), `sa_init_template` |

Готовые конфиги для Cursor, OpenCode, Claude Desktop и других клиентов — в
[docs/INTEGRATION.md](docs/INTEGRATION.md). Внешний провайдер настраивается через
`--semantic direct` (OpenAI-совместимый API, Anthropic, локальный Ollama), а `--semantic agent`
позволяет использовать CLI-агента.

## Команды CLI

Ежедневный минимум:

```bash
npx sa-kit lint "spec/**/*.md"     # структурная (+ опционально семантическая) проверка
npx sa-kit trace .                 # трассировка требование → тесты
npx sa-kit review                  # единый review: диагностики + вопросы + правки + покрытие
npx sa-kit doctor                  # проверка окружения и конфига
```

| Команда | Назначение |
|---|---|
| `lint` | Проверка требований: форматы `text/json/sarif/html/badge/csv` и CI-отчёты `gitlab-codequality/codeclimate/sonar`; профили `--role/--domain`, гейты `--gate`, пресеты, baseline, `--fix`, `--with-trace`, `--changed`, `--watch` |
| `trace` | Матрица требование×тест и AC×TC, `--gaps`, `--impact`, `--since`, `--matrix`, `--strict-trace`, `--junit`, `--coverage-feedback` |
| `review` | Единый прогон аналитика: диагностики, вопросы, кандидаты правок, пробелы покрытия |
| `explain <rule>` | Справка по правилу: описание, конфиг-ключи, примеры Bad/Good (RU/EN) |
| `rules` | Список правил и генератор rule-паков (`--pack-init`) |
| `graph` | Граф зависимостей требований в `mermaid` / `dot` / `json` с импортом диаграмм |
| `init` | Шаблоны `user-story` / `use-case` / `prd`, цели `--target speckit|openspec|gost|ears`, артефакты этапов |
| `import` / `export` | Импорт из внешних форматов и экспорт в ReqIF / Jira |
| `dashboard` / `gate` | HTML/JSON-дашборд трендов и проверка отчёта декларативной политикой |
| `interview` / `elicitation` | Вопросы аналитика по диагностикам и полные elicitation-киты (воркшоп, RACI, журнал конфликтов) |

<details>
<summary><b>Полный список из 28 команд dev-ветки</b></summary>

- **Проверка и ревью:** `lint`, `review`, `explain`, `rules`, `doctor`, `gate`.
- **Трассировка и тесты:** `trace` (и подкоманда `trace migrate`), `generate-tests`, `export-tests`, `graph`.
- **Семантика и аналитик:** `interview`, `elicitation`, `semantic-diff`, `kata`.
- **Документы и обмен:** `init`, `import`, `export`, `draft-apply`, `ears-compile`.
- **Метрики и отчёты:** `dashboard`, `nfr-report`, `volatility`, `showcase`, `openapi-drift`, `fp-fn-report`.
- **Процесс ревью и уведомления:** `review-status`, `review-notify`.
- **Rule-паки:** `packs`.

Справка по любой команде: `npx sa-kit <command> --help`.

</details>

## Трассировка

SA-Kit находит ID требований в коде и тестах и строит граф покрытия без отдельной тест-менеджмент
системы:

```bash
npx sa-kit trace . --matrix          # матрица требование × тест (и AC × TC)
npx sa-kit trace . --gaps            # без тестов, AC без TC, orphan-тесты, циклы связей
npx sa-kit trace . --impact US-042   # транзитивный impact изменения требования
npx sa-kit trace . --since main      # impact для требований, изменённых с рефа
npx sa-kit trace . --strict-trace    # только явные связи: @covers, verifies:, frontmatter, JUnit
npx sa-kit trace . --junit report.xml  # учесть реальный прогон тестов (можно несколько --junit)
```

Неструктурированные упоминания ID в комментариях по умолчанию считаются слабыми связями;
`--strict-trace` (или `trace.strict: true`) признаёт покрытием только явные аннотации и JUnit.
Подробности и форматы `csv/html/xlsx/reqif` — в [docs/INTEGRATION.md](docs/INTEGRATION.md).

## Пресеты, коллекции и rule-паки

Репозитории с конвенциями ZooTicket (`FR-NN`, `US-NNN`, `UC-<домен>-NN`, несколько требований
в одном файле, метаданные таблицей в шапке) поддерживаются из коробки:

```bash
npx sa-kit lint zooticket/docs/01-requirements --preset zooticket
# или в sa-kit.config.json: { "presets": ["zooticket"] }
```

Доступны пресеты `zooticket`, `speckit`, `openspec`, `gost` (флаг `--preset` повторяем).
Режим коллекций (`collections.enabled` / `--collections`) разрезает файл на требования по
заголовкам `### FR-01 …`; адаптер шапки-таблицы синтезирует frontmatter из таблицы
«Статус / Приоритет» и ID в H1, если YAML-frontmatter отсутствует.

Baseline фиксирует текущие нарушения, чтобы в CI падали только новые:

```bash
npx sa-kit lint --baseline-update  # записать .sa-kit-baseline.json
npx sa-kit lint --baseline         # подавить уже зафиксированные нарушения
npx sa-kit lint --fix              # добавить скелеты frontmatter, AC и негативного сценария
```

Свои правила — без кода: декларативные rule-паки `SA-CUS-NNN` в `customRules` конфига или в
JSON-файлах (`packs`, пример — [`spec/packs/example.json`](spec/packs/example.json)); это
regex-паттерны по тексту, обязательные разделы, `field-pattern`, `value-range`,
`required-relation`, severity и переопределения через обычный блок `rules`. Каталог готовых
паков — в [docs/PACKS.md](docs/PACKS.md).

## Непрерывная интеграция

### GitHub Action

```yaml
name: Requirements gate
on:
  pull_request:
  push:
    branches: [main]

jobs:
  sa-kit:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write   # для загрузки SARIF
      checks: write            # для checks: 'true' (Check Run с аннотациями)
      pull-requests: write     # для comment-on-pr
    steps:
      - uses: actions/checkout@v4
      - uses: DeadSno/sa-kit/action@v0.0.5
        with:
          paths: 'spec/**/*.md'
          preset: zooticket     # необязательно
          fail-under: '80'
          # comment-on-pr: 'true'
```

Action генерирует SARIF и загружает его в code scanning, создаёт GitHub Check Run с аннотациями
(вход `checks: 'true'`, права `checks: write`), умеет комментарий с итогом в PR и
Slack-уведомление. Вход `version` задаёт версию npm-пакета `sa-kit` (по умолчанию `0.0.5`)
независимо от тега самого action. Все входы и примеры — в [action/README.md](action/README.md).

### GitLab CI и Azure Pipelines

- **GitLab CI/CD component** — [`ci/gitlab-component/`](ci/gitlab-component/README.md):
  артефакты `sa-kit.sarif` и `sa-kit-report.json`, гейт по `--fail-under`.
- **Azure DevOps task** — [`ci/azure-task/`](ci/azure-task/README.md): SARIF в
  `$(Build.ArtifactStagingDirectory)` и quality gate.
- Готовые job-ы: [`ci/gitlab-ci.example.yml`](ci/gitlab-ci.example.yml) и
  [`ci/azure-pipelines.example.yml`](ci/azure-pipelines.example.yml); также есть примеры
  reviewdog и Danger.

Политики гейтов без GitHub Actions — команда `sa-kit gate` по JSON-отчёту.

Помимо SARIF, `lint --format` отдаёт нативные issue-форматы `gitlab-codequality`, `codeclimate`
и `sonar` для GitLab Code Quality, CodeClimate и SonarQube (см.
[INTEGRATION](docs/INTEGRATION.md#форматы-issue-отчётов-для-ci-f-901)); в репозитории также есть
примеры дескрипторов [MegaLinter](ci/megalinter-sa-kit.example.yml) и [trunk](ci/trunk-sa-kit.example.yaml).

## Редакторы и IDE

| Редактор | Канал | Возможности | Инструкция |
|---|---|---|---|
| **VS Code** | Встроенное расширение (in-process) или внешний `sa-kit-lsp` | Диагностики, QuickFix, семантическое ревью через модель хоста, CodeLens покрытия, Diagnostics Explorer, definition/hover/references/rename, извлечение требования | [vscode-extension/README.md](vscode-extension/README.md) |
| **Neovim** | `sa-kit-lsp` через `vim.lsp.start` | Диагностики, code actions, hover, навигация, `:SAKitSemanticReview` | [editors/neovim/README.md](editors/neovim/README.md) |
| **Zed** | LSP + нативное расширение (WASM) | Диагностики, навигация, quick-fix | [editors/zed/README.md](editors/zed/README.md) |
| **JetBrains** | LSP4IJ (`plugin.xml`) | Диагностика, hover, definition/references, quick-fix, семантическое ревью | [editors/jetbrains-lsp4ij/README.md](editors/jetbrains-lsp4ij/README.md) |
| **Obsidian** | Плагин vault → CLI | Проверка текущей заметки и всего vault, статус через Notice | [editors/obsidian/README.md](editors/obsidian/README.md) |
| **Helix и любой LSP-клиент** | `sa-kit-lsp` по stdio | Полный набор LSP-возможностей | [INTEGRATION](docs/INTEGRATION.md#lsp-клиенты-neovim-helix-zed-) |

LSP отдаёт диагностики `SA-STR-*`, QuickFix, definition, hover-карточки, references и
переименование ID по всему корпусу (включая упоминания в коде и тестах), folding, document/workspace
symbols, completion и CodeLens. Расширение VS Code даёт подмножество (без `documentSymbol`,
`foldingRange`, `completion`, `workspaceSymbol` — они только через полноценный `sa-kit-lsp`).
Конфиг — `sa-kit.config.json`; для LSP пресет и коллекции можно передать в `initializationOptions`
(`preset`, `collections`). Файлы `.md`/`.adoc` больше 512 КБ нарезаются на части `#chunk-N` во всех
каналах; подробности — в [ARCHITECTURE](docs/ARCHITECTURE.md) и [INTEGRATION](docs/INTEGRATION.md).

## AI-агенты и spec-driven

- MCP-клиенты: Cursor, OpenCode, Claude Desktop, DeepSeek-harness и любые другие — см.
  [INTEGRATION](docs/INTEGRATION.md).
- [Spec Kit](https://github.com/github/spec-kit): расширение
  [`spec-kit-extension/`](spec-kit-extension/README.md) вешает гейт
  `speckit.sa-kit.lint` на хук `after_specify`.
- Конвенции для **BMAD-METHOD, Agent OS, Claude Code skills, Continue и Aider** — в
  [spec-driven/](spec-driven/README.md): одинаковый объективный гейт `sa-kit lint` с
  интерпретацией exit-кодов 0/1/2.

## Документация

| Документ | О чём |
|---|---|
| [docs/README.md](docs/README.md) | **Индекс и карта всей документации** (аудитории, ссылки, соглашения) |
| [docs/RULES.md](docs/RULES.md) | Полный каталог 65 правил с примерами Bad/Good и конфиг-ключами |
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | MCP, LSP, редакторы, CI, импорт/экспорт, трекеры, конфиг |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Устройство core / CLI / MCP / LSP и архитектурные решения (ADR) |
| [docs/PACKS.md](docs/PACKS.md) | Декларативные rule-паки и каталог готовых паков |
| [docs/BENCHMARK.md](docs/BENCHMARK.md) | Прогоны на живых корпусах, precision/recall и перформанс |
| [docs/STABILITY.md](docs/STABILITY.md) | Контракт стабильности: ID правил, отчёты, конфиг, exit-коды, MCP/LSP |
| [docs/LISTINGS.md](docs/LISTINGS.md) | Чеклист публикации в npm, Marketplaces и каталоги |
| [CHANGELOG.md](CHANGELOG.md) | Что менялось в релизах и проходах разработки |
| [ROADMAP.md](ROADMAP.md) | Открытые задачи и известные ограничения |
| [CONTRIBUTING.md](CONTRIBUTING.md) · [MAINTAINERS.md](MAINTAINERS.md) | Как внести вклад и кто ведёт проект |

## Разработка

Нужны Node.js ≥ 22.12 и [pnpm](https://pnpm.io/) 10 (версия зафиксирована в `packageManager`).
Полный контрибьюторский чеклист и правила добавления правил — в [CONTRIBUTING.md](CONTRIBUTING.md).

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm test && pnpm build
node dist/cli/index.js lint spec/examples/good/auth-login.md
```

Перед PR прогоните также физические тесты (`node scripts/cli-physical-test.mjs` и остальные
`scripts/*-physical-test.mjs`); они проверяют CLI, MCP, LSP, Action и парность каналов на
временных фикстурах.

Проекту нужны мейнтейнеры и помощники по всем направлениям — core/правила, MCP/LSP, VS Code,
трассировка, документация и демо: см. [MAINTAINERS.md](MAINTAINERS.md).

## Лицензия

[MIT](LICENSE) © Владислав «DeadSno» и контрибьюторы. Если SA-Kit полезен вам — поставьте ⭐
[на GitHub](https://github.com/DeadSno/sa-kit) и расскажите о нём команде.
