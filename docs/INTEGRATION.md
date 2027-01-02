# Подключение SA-Kit к AI-клиентам

> [← README](../README.md) · [Индекс документации](README.md) · [Каталог правил](RULES.md) · [Конфиг и паки](PACKS.md)

Общее: MCP-сервер запускается как bin `sa-kit-mcp` внутри пакета `sa-kit` (stdio).
После публикации в npm — `npx -y --package sa-kit sa-kit-mcp` (отдельного пакета
`sa-kit-mcp` в npm нет); из исходников и из каталога самого репозитория `sa-kit` —
`node dist/mcp/server.js` (в каталоге с локальным `package.json` с именем `sa-kit`
`npm exec` может не резолвить внешний bin).

### HTTP-транспорт MCP

`node dist/mcp/server.js --http` поднимает Streamable HTTP MCP на
`SA_KIT_MCP_HOST` (по умолчанию `127.0.0.1`) и `SA_KIT_MCP_PORT` (по умолчанию 3000).
На loopback-хосте (`127.0.0.1`/`localhost`/`::1`) токен необязателен, но настоятельно
рекомендуется задать `SA_KIT_MCP_TOKEN` (Bearer): без него любой локальный процесс
может вызывать инструменты, включая пишущие. На не-loopback хосте (например,
`0.0.0.0`) старт без токена запрещён и завершается ошибкой — все инструменты,
включая сетевой `sa_sync_jira` с кредами процесса, оказались бы доступны сети.
Host/Origin-валидация транспорта защищает только от DNS-rebinding из браузера,
а не заменяет аутентификацию. Для удалённого доступа с токеном перечислите
доверенные имена хостов (без портов) в `SA_KIT_MCP_ALLOWED_HOSTS` через запятую,
например `SA_KIT_MCP_ALLOWED_HOSTS=mcp.example.com,192.0.2.10`: запросы с Host
вне loopback и этого списка получат 403, даже с верным токеном.

### Инструменты, промпты и ресурсы MCP

Сервер регистрирует **18 инструментов `sa_*`** (полная таблица с описаниями — в
[README → Семантика и MCP](../README.md#семантика-и-mcp) и в [STABILITY](STABILITY.md)):

- линт и семантика: `sa_lint_structural`, `sa_semantic_start`, `sa_semantic_submit`, `sa_semantic_start_batch`, `sa_semantic_submit_batch`, `sa_semantic_review` (F-69.1: один вызов через `sampling/createMessage` при capability, иначе честный ответ про start/submit); `sa_interview` (F-69.2: один вызов через `elicitation/create`, вопросы из диагностик → черновик по draft-контракту);
- черновики: `sa_draft_start`, `sa_draft_submit`; правила: `sa_list_rules`;
- трассировка и граф: `sa_trace_requirements`, `sa_trace_impact`, `sa_trace_gaps`, `sa_trace_matrix`, `sa_graph_query`;
- исправления и baseline: `sa_plan_fixes`, `sa_apply_fix`, `sa_baseline`;
- трекеры и шаблоны: `sa_sync_jira`, `sa_init_template`.

Промпты: `review-requirement`, `analyst-interview` и 21 доменный (`<domain>-{elicitation|review|interview}`
для 7 профилей). Ресурсы: `sa-kit://rules`, `sa-kit://templates/{user-story,use-case,prd}`,
`sa-kit://config/schema`, `sa-kit://domains`, `sa-kit://domains/{name}`.

## OpenCode (`opencode.json` в корне вашего проекта)

```json
{
  "mcp": {
    "sa-kit": { "type": "local", "command": ["npx", "-y", "--package", "sa-kit", "sa-kit-mcp"], "enabled": true }
  }
}
```

## Cursor (`.cursor/mcp.json`)

```json
{ "mcpServers": { "sa-kit": { "command": "npx", "args": ["-y", "--package", "sa-kit", "sa-kit-mcp"] } } }
```

Рекомендуемое правило `.cursor/rules/sa-kit.mdc`:

```markdown
Перед завершением пользовательской истории вызови sa_lint_structural,
затем sa_semantic_start и проверь результат через sa_semantic_submit.
Не выдумывай ID требований: формат US-042, как в существующих файлах.
```

## Claude Desktop / DeepSeek-harness / любой MCP-клиент

```json
{ "mcpServers": { "sa-kit": { "command": "npx", "args": ["-y", "--package", "sa-kit", "sa-kit-mcp"] } } }
```

## Пакетная семантика хоста (MCP)

До 10 документов за один проход: `sa_semantic_start_batch {paths}` →
промпт по всем документам → `sa_semantic_submit_batch {documents: [{path, findings}]}`
(валидация цитат по каждому документу, общий отчёт). Поле `replacement` в finding
сохраняется как `suggestion` и попадает в SARIF как `fixes[]`.

## Elicitation kits, RACI и журнал конфликтов (F-51.1)

`sa-kit elicitation --domain <name> [--stage workshop|interview|raci|conflict] [--format text|json]`
формирует доменный комплект (шаги, вопросы, правила профиля) без записи файлов.
Реестры `registry: raci` и `registry: conflict` проверяются SA-STR-035: RACI требует
`owner`, роли `responsible/accountable/consulted/informed` и `activity`/`role`; конфликт —
`owner`, срок/статус и ссылку на конфликтующие требования в прозе. Заголовки
«Матрица RACI» и «Журнал конфликтов» распознаются как вид реестра.

## Review workflow: approval и DoR/DoD (F-51.2)

Комментарии ревьюеров в Markdown (`- [APPROVE|CHANGES|BLOCK] @reviewer: текст` или
`<!-- review: @reviewer [approve|changes|block] -->`) разбираются `parseReviewComments`;
`computeApprovalState` строит статус `blocked > changes-requested > approved > pending`
(последнее решение ревьюера перекрывает предыдущее). CLI
`sa-kit review-status <review.md> [paths...] [--reviewers N] [--policy policy.json] [--fail-on-pending]`
показывает статус approval и гейты:
- **DoR** — нет `error`, `completeness=100`, AC измеримы, есть бизнес-цель;
- **DoD** — lint gate пройден и approval подтверждён нужным числом ревьюеров.
В gate-политике доступны поля `minApprovals`, `requireReady`, `requireDone`.

### Привязка approval к версии документа (F-76.1)

Решение можно привязать к `docHash` конкретного файла требования:
`sa-kit review-approve <review.md> <requirement.md> --reviewer alice [--decision approve|changes|block] [--note …]`
добавляет комментарий с маркером `<!-- sa-kit:review path="…" hash="<sha256>" -->`.
`review-status` сверяет хэш с текущим файлом: правка после approve делает решение
устаревшим, исключает его из подсчёта и переводит approval в `pending` с пометкой
«одобрена другая версия» (поля `staleComments`/`notes` в `--format json`); повторный
`review-approve` фиксирует новую версию. Комментарии без hash остаются legacy-решениями.

## RU-трекеры и экспорт тест-кейсов (F-54.1/F-54.2)

`sa_sync_jira` (MCP) поддерживает `tracker: yandex|yandex-tracker|kaiten`:
Яндекс Tracker REST v2 (`YANDEX_TRACKER_TOKEN`, queue=`projectKey`,
маппинг полей `YANDEX_TRACKER_FIELD_MAPPING` JSON), Kaiten REST
(`KAITEN_TOKEN`, board=`projectKey`, `KAITEN_FIELD_MAPPING`); pull/push/bidirectional/dryRun
и conflict-policy — как у остальных трекеров, сеть только loopback при `privacy=local-only`.
Экспорт AC в тестовые системы: `sa-kit export-tests --target testit|allure-testops
[--project-id] [--suite-id] [--out]` формирует REST-payload c `externalId` вида `FR-001.AC1`.

## Embeddings-дедуп поверх Jaccard (F-45.2, opt-in)

`thresholds.embeddingDedup: "hash"` включает для SA-STR-025 дополнительно
детерминированные hash-эмбеддинги (`src/core/embeddings/index.ts`): кандидаты — документы
с общими словами из инвертированного индекса, сходство — косинус по hashed word/trigram
векторам (порог 0.5 в hash-режиме). Внешний провайдер можно подать через
`findEmbeddingDuplicates(index, doc, provider)` (локальная или хост-модель);
при отсутствии провайдера используется тот же детерминированный fallback
(`source: 'jaccard-fallback'`). По умолчанию режим выключен (`off`).

## Baseline и автофиксы (CLI)

```bash
npx sa-kit lint spec/**/*.md --baseline-update   # зафиксировать текущие нарушения
npx sa-kit lint spec/**/*.md --baseline          # падают только новые нарушения
npx sa-kit lint spec/**/*.md --fix               # скелеты frontmatter/критериев/негатива
npx sa-kit semantic-diff --save snap.json        # снимок смысла воркспейса (F-52)
npx sa-kit semantic-diff --against snap.json     # AC/пороги/NFR-цели/переписывания с тех пор
```

Baseline по умолчанию — `.sa-kit-baseline.json` в корне (fingerprints нарушений), коммитится в репозиторий; каталог `.sa-kit/` при этом остаётся игнорируемым (кэш семантики).

Поддерживаемые входные форматы документов: Markdown (`.md`) и AsciiDoc (`.adoc`, преобразуется в Markdown-подобный вид с сохранением номеров строк). Дефолтный `include` в конфиге и развёртывание каталога при `lint <каталог>` собирают оба расширения (`**/*.{md,adoc}`); явный `include` пользователя полностью заменяет дефолт, поэтому для AsciiDoc-корпуса в свой `include` нужно добавить `*.adoc`-паттерн.

Семантика fingerprint (P2-66.3): `sha256(ruleId | нормализованный путь | сообщение диагностики | ordinal)`,
ordinals нумеруют одинаковые (ruleId, путь, сообщение) вхождения в порядке отчёта. Следствия: правка
формулировки сообщения (цитата/ID/URL внутри) снимает подавление; вставка ещё одного такого же
вхождения не сдвигает подавление прежних (ordinal сохраняется за позицией в отчёте), а новое
вхождение падает как новое нарушение.

## Импорт DOCX/XLSX/PDF (F-35.2)

`sa-kit import spec.docx --output spec` (формат определяется по расширению или `--format docx|xlsx|pdf`):
- DOCX — разделы по стилю Heading1 превращаются в документы (подзаголовки → `##`), без заголовков
  требования выделяются из абзацев с модальностью (`должен/shall/must`), иначе файл целиком;
- XLSX — первый лист: заголовок колонок `id/title/description/type/status` (иначе колонки 0/1/2),
  каждая строка — требование; статусы нормализуются, ID — к встроенным префиксами;
- PDF — минимальный текстовый слой без внешних зависимостей: потоки без фильтра и
  FlateDecode/ASCII85Decode/ASCIIHexDecode/RunLengthDecode (в т.ч. цепочки и PNG-predictor),
  операторы `Tj/TJ/'/"`, кодировки WinAnsi, UTF-16BE и ToUnicode-CMap (`bfchar`/`bfrange`,
  шрифты по цепочке Resources → Font), порядок страниц по `/Pages` → `/Kids`. Секции режутся
  по строкам со встроенным ID (`FR-001 …`), иначе — по модальным группам строк, иначе файл целиком.
  Не поддерживаются зашифрованные PDF (явная ошибка) и сканы без текстового слоя;
  шрифты без ToUnicode с произвольной кодировкой декодируются как WinAnsi.
Все форматы сохраняют провенанс в теле (`Источник: spec.xlsx › лист «Требования», строка 2`,
`Источник: spec.pdf (страница 1)`) —
импорт не превращает шум в требования молча: проверяйте результат перед коммитом.

## Импорт/экспорт остальных форматов, черновики и doctor

`sa-kit import <file|dir> [--format openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian] [--ocr-cmd <cmd>] [--output <dir>] [--force]`:
формат определяется по `--format` или расширению; OpenAPI-операции становятся use-case
документами, Doorstop/StrictDoc/sphinx-needs/ReqIF — markdown-требованиями с сохранением
ID/статусов и провенанса в теле. Экспорт: `sa-kit export [paths...] --format reqif|jira|docx
[--output <file>] [--collections]` (CSV — через `lint --format csv`); ReqIF-экспорт
трассировки с тест-объектами и обратная связь покрытия описаны ниже в разделе трассировки.
DOCX-экспорт (F-92) — без внешних зависимостей: один Heading1 на требование (`ID Заголовок`),
таблица полей frontmatter и таблица критериев приёмки (списки AC и markdown-таблицы AC
преобразуются в строки Word-таблицы), минимальные OOXML-стили; без `--output` пишется
`requirements.docx`. Обратный `import --format docx` сохраняет ID, значения полей и тексты
AC (ячейки таблиц извлекаются в порядке документа), а round-trip `export docx → import docx
→ lint` физически проверяется `scripts/docx-export-physical-test.mjs`.

Черновики (F-36): MCP `sa_draft_start {kind: ac-from-story|tc-from-ac|gap-questions|meeting-summary}`
возвращает промпт + JSON-схему (для трёх видов без gap-questions — также детерминированный
черновик), `sa_draft_submit` валидирует `evidenceQuote` по источнику и возвращает только
проверенные кандидаты, файлы не пишутся; CLI `sa-kit draft-apply <path> --proposal <file>`
показывает diff и записывает атомарно только с `--yes` (`--doc-hash` защищает от TOCTOU,
`--json` — машинный результат).

`sa-kit doctor [--config <path>]` проверяет окружение: версию Node, конфиг и паки,
доступность файлов и MCP-handshake установленного сервера. Метрики происхождения правил
и доменных профилей: `sa-kit rules --provenance [--external-metrics]` и
`sa-kit rules --domain-metrics` (см. `docs/BENCHMARK.md` и `docs/PACKS.md`).

### Прочие команды и флаги CLI

Помимо основных `lint` / `trace` / `init` / `review` / `doctor` / `graph` / `dashboard` /
`gate` / `import` / `export`, в CLI есть:

| Команда | Назначение |
|---|---|
| `explain <rule>` | Справка по правилу: описание, конфиг-ключи, примеры Bad/Good (RU/EN) |
| `packs` | Управление rule-паками (`install` / `list` / `new`; см. `sa-kit packs --help` и [PACKS](PACKS.md)) |
| `generate-tests` | Скелеты тест-кейсов из AC (`--framework pytest\|jest`) |
| `export-tests` | Экспорт AC/TC в TestIT / Allure TestOps |
| `interview` / `elicitation` | Вопросы аналитика и elicitation-киты (воркшоп / RACI / журнал конфликтов) |
| `semantic-diff` | Снимок семантики и сравнение (`--save` / `--against`) |
| `semantic-calibrate` | Калибровка confidence (`semantic.samples: 2\|3`, F-68.1) против FP/FN-очереди: бакеты vs фактические FP/FN, informational (F-68.2) |
| `draft-apply` | Применить подтверждённые черновики (`--yes`) |
| `nfr-report` | Пробелы NFR по атрибутам качества |
| `volatility` | Churn/volatility требований из git и дефекты на требование |
| `showcase` | Страница Confluence/Notion или SVG-бейдж со score |
| `openapi-drift` | Расхождение OpenAPI-спецификации и требований |
| `review-status` / `review-approve` / `review-notify` | Approval/DoR/DoD, привязка решения к docHash (F-76.1), тексты уведомлений Telegram / GitHub PR / SARIF |
| `release-notes` | Release notes по снапшотам `semantic-diff` между git-ревизией `--since` и воркспейсом: added/removed/superseded/AC-changed, breaking-эвристики (удалённый AC, should→shall, удаление без supersedes, ужесточённый порог) с draft-предложениями без автоправки, md/json (F-74.1/F-74.2) |
| `release-bom` | BOM «спецификация релиза» (F-74.3): требования + версии + статусы + приоритеты + покрытие AC (`includeDocs` trace), json/md, `--output` |
| `mutation-score` | Mutation score требований (F-66): детерминированные мутации (`number-delta`, `unit-swap`, `modality-negation`, `threshold-boundary`, `--seed`), адекватность TC/AC-ассертов — killed/survived/equivalent, text/json; требования не изменяются |
| `site` | Статичный портал корпуса (F-88): `sa-kit site [paths...] [--out <dir>]` — навигация по ID, страницы требований (поля/связи/покрытие), trace-матрица, граф и клиентский поиск по `search-index.json`; один каталог, без сети, работает через `file://` |
| `risk` | Risk Radar (F-73): `sa-kit risk [--since <ref>] [--top <n>] [--format text\|json\|html]` — индекс риска = churn × центральность PageRank × (1−покрытие) × семантические изменения; секция в `dashboard --risk <risk.json>` |
| `evidence` | Compliance evidence bundle (F-75): `sa-kit evidence --domain gost\|aspice\|iec62304 [--since <ref>] [--out bundle.zip] [--baseline …] [--review …] [--provenance …]` — ZIP с матрицей трассировки CSV, approvals/DoR/DoD, baseline-diff, provenance правил, manifest с SHA256 и HTML-оглавлением |
| `kata` | Тренажёр требований: испорченные документы для поиска нарушений |
| `fp-fn-report` | Локальная очередь FP/FN для разметки корпуса |
| `ears-compile` | Компиляция EARS-формулировок в таблицу решений и тест-кейсы |

Полезные флаги `lint` для CI и локальной работы: `--watch [ms]` (инкрементальный перезапуск),
`--changed [ref]` (только файлы, изменённые относительно merge-base), `--since <ref>` (семантика только по изменённым документам, остальные — из кэша без вызовов провайдера, F-70.2), `--as-of ГГГГ-ММ-ДД`
(срез корпуса на дату: документы вне окна `validFrom`/`validTo` во frontmatter исключаются
с notice в отчёте; обе границы включительны, F-76.3), `--incremental-state <file>`,
`--no-cache`, `--fix-semantic` с `--dry-run`, `--fix-ai` / `--fix-ai-apply`,
`--agent-command <cmd>` и повторяемый `--agent-arg <arg>`. У `trace`: повторяемый
`--junit <report.xml>` (реальный прогон тестов), `--fail-under-coverage <n>`, `--include-docs`,
графовый diff `--baseline` / `--baseline-update <graph.json>` и `--preset`.
Полный список — `sa-kit --help` и `sa-kit <command> --help`.

## Дашборд качества

`sa-kit lint --history history.jsonl` пишет JSONL-историю прогонов; метки прогона
`--history-version <v>` / `--history-team <t>` включают тренды по версиям и командам.
`sa-kit dashboard history.jsonl` строит самодостаточный HTML (`--out dashboard.html`) или JSON
(`--format json`): тренд score, таблица прогонов с метриками, тренды по версиям/командам,
блокеры (`error`-диагностики из `--report`), владельцы и сроки реестров из воркспейса
(`--config`, frontmatter `registry`: owner/due/status, просроченные), худшие файлы из
`--report report.json` и блок baseline↔current при `--baseline .sa-kit-baseline.json`
(новые/устранённые/подавленные диагностики). У `dashboard` опция `--baseline` работает только
вместе с `--report` (без него команда завершается ошибкой).

MCP prompt `analyst-interview` (path/content) возвращает детерминированные вопросы владельцу
требования: по диагностикам (`SA-STR-*`), по непокрытым AC (`[TRACE] ID.ACn`) и по реестровым
реквизитам (`[REGISTRY]` owner/due для `registry: question|risk|assumption`); ничего не пишет.
Дополнительно зарегистрированы 21 доменный промпт `<domain>-{elicitation|review|interview}` для
семи встроенных профилей (`bank`, `insurance`, `telecom`, `aspice`, `iec62304`, `gost`, `ecommerce`)
и ресурсы `sa-kit://domains`, `sa-kit://domains/<name>` (F-62.1): промпты переиспользуют
`DOMAIN_PROFILES` (контрольные точки, глоссарий, custom-правила), ничего не пишут и не являются
сертификацией соответствия стандарту.

CLI-режим (F-36.3): `sa-kit interview [paths...] --format text|json [--fail-on-questions]` —
те же детерминированные вопросы по всем документам (диагностики, непокрытые AC по trace-контуру,
реестры) без текста источника/секретов; `--fail-on-questions` возвращает exit 1, если вопросы
есть (гейт готовности к интервью). Ответы по-прежнему фиксируются только человеком.

## Трендовые метрики истории (F-37.1)

`summarizeHistoryTrend(entries)` (и поле `trend` в `dashboard --format json`) считает по JSONL-истории:
`best/worst/first/last` score и `delta`, `maxDrop` — наибольшее снижение между соседними прогонами,
`dropRate` — долю переходов со снижением, `gateRuns`/`gatePassRate` — долю прогонов с `exitCode === 0`
среди записей с известным exitCode, `ageDays`/`stale` — возраст последнего прогона (>30 дней — stale).
`lint --history` пишет в запись `exitCode`, а при флагах — `gate`, `role`, `domain`
(наряду с прежними `version`/`team`). Время до утверждения (time-to-approve): прогон на гейте
приёмки помечается `--history-approved` (запись получает `approved: true`, её `ts` — момент
утверждения); тренд считает завершённые циклы от первого прогона цикла до утверждения —
`approvals`, `timeToApproveHours[]`, `medianTimeToApproveHours`, `lastTimeToApproveHours`
(в HTML — строкой «медиана time-to-approve»). Цикл без прогонов перед утверждением не измеряется.

## Политики гейтов (F-37.2)

Декларативный CI-гейт по JSON-отчёту: `sa-kit gate --report report.json --policy gate.json
[--baseline b.json] [--history history.jsonl] [--config sa-kit.config.json] [--format text|json]` (exit 0 — пройден,
1 — нарушение). Политика — JSON-объект, неизвестные поля отклоняются с указанием пути:

```json
{
  "minScore": 80,
  "maxErrors": 0,
  "maxWarnings": 20,
  "minMetrics": { "testability": 70, "traceability": 50 },
  "maxMetrics": { "ambiguityRate": 10, "duplicateRate": 5 },
  "maxNewDiagnostics": 0,
  "maxOverdueRegistries": 0,
  "maxScoreDrop": 5,
  "maxScoreDropFromBest": 15
}
```

`minMetrics` принимает `completeness|clarity|testability|traceability|consistency`,
`maxMetrics` — `ambiguityRate|duplicateRate`; отсутствующая метрика (null) считается
нарушением. `maxNewDiagnostics` требует `--baseline`, `maxOverdueRegistries` считает
просроченные записи реестров (`registry`, due) из воркспейса (`--config`/include),
`maxScoreDrop`/`maxScoreDropFromBest` (F-32.2) требуют `--history` (JSONL `lint --history`)
и ограничивают просадку score текущего отчёта относительно последнего/лучшего прогона.
Ядро: `validateGatePolicy`, `evaluateGatePolicy`.

## GitHub Action

Готовый composite-action лежит в каталоге `action/` этого репозитория:

```yaml
permissions:
  contents: read
  security-events: write
steps:
  - uses: DeadSno/sa-kit/action@v0.0.5
    with:
      paths: 'spec/**/*.md'
      preset: zooticket
```

SARIF по умолчанию загружается в code scanning, нарушения видны аннотациями в PR.
Дополнительные каналы Action: `checks: 'true'` создаёт GitHub Check Run с аннотациями из SARIF
(батчи ≤50; нужны права `checks: write`; сбой Checks API не валит lint-гейт),
`comment-on-pr: 'true'` обновляет комментарий с итогом в PR (нужны `pull-requests: write`),
`post-to-slack: 'true'` с `slack-webhook-url` шлёт итог в Slack; входы `baseline`, `format`,
`collections`, `fail-under`, `version`, `tarball` описаны в
[`action/README.md`](../action/README.md).

### GitLab CI и Azure Pipelines (F-35.3)

Готовые примеры job-ов — `ci/gitlab-ci.example.yml` (артефакты `sa-kit.sarif` +
`sa-kit-report.json`, гейт по `--fail-under 70`) и `ci/azure-pipelines.example.yml`
(аналогично, публикация артефактов). Оба запускают `sa-kit lint` с `SA_KIT_PRIVACY=local-only`
(сетевые вызовы из линтера запрещены); секреты в файлы не записываются — задаются
переменными CI/CD. SARIF-артефакт можно подать в Code Scanning/внешний анализатор.

**Нативные артефакты (F-58.1):** GitLab CI/CD component
`ci/gitlab-component/template.yml` (`spec.inputs`: paths/fail-under/privacy/image/version),
Azure DevOps task `ci/azure-task/{task.json,index.cjs}` (генерирует `sa-kit.sarif` и
гейтит `failUnder`; `SA_KIT_CLI` — переопределение команды для on-prem/тестов),
а также примеры `ci/reviewdog.example.yml` (`-f=sarif`) и
`ci/dangerfile.sa-kit.cjs` (fail по error-уровню SARIF).

### Форматы issue-отчётов для CI (F-90.1)

Помимо SARIF, `sa-kit lint` отдаёт форматы, которые CI-платформы читают напрямую:

```bash
sa-kit lint spec --format gitlab-codequality > gl-code-quality-report.json
sa-kit lint spec --format codeclimate       > codeclimate.json
sa-kit lint spec --format sonar             > sonar-issues.json
```

- `gitlab-codequality` — GitLab Code Quality (массив issue с `fingerprint`, `severity`, `location.lines`); подключите файл как артефакт `codequality` в `.gitlab-ci.yml`.
- `codeclimate` — CodeClimate Issues (поля `type: "issue"`, `categories`).
- `sonar` — SonarQube Generic Issue Import (`issues[]` с `engineId: "sa-kit"` и `primaryLocation.textRange`); путь к файлу передаётся через `sonar.externalIssuesReportPaths`.

Severity маппится из уровней sa-kit: `error → major/critical`, `warn → minor/MAJOR`, `info → info/INFO`; виртуальные пути коллекций (`file.md#FR-01`) в `location.path`/`filePath` не попадают. Примеры описателей кастомного линтера: `ci/trunk-sa-kit.example.yaml` (trunk.io) и `ci/megalinter-sa-kit.example.yml` (MegaLinter).

> **Версия:** форматы `gitlab-codequality` / `codeclimate` / `sonar`, флаги `--watch` / `--changed`
> и вход Action `checks` появились в ветке `dev` после релиза `0.0.5` и войдут в `0.0.6`.
> В npm `latest` сейчас `0.0.5`: для этих возможностей соберите CLI из `dev` (`pnpm build`
> и `node dist/cli/index.js …`) или дождитесь `0.0.6`; остальные примеры раздела работают на `0.0.5`.

## Spec Kit и OpenSpec

SA-Kit ставится quality-гейтом перед генерацией: `/speckit.specify` сначала поедает
требования — прогоните `sa-kit lint` по входным FR/US до этого шага.
Пресеты `speckit`/`openspec` отключают ID/AC-правила под их форматы артефактов
(остаются словарь и проверка ссылок; триада SA-STR-005 при этом работает только
для документов с `type: user-story`, которых у типовых `spec.md` без frontmatter
нет), шаблоны создаются так:

```bash
npx sa-kit init --target speckit --dir specs/my-feature
npx sa-kit init --target openspec --dir openspec/specs/my-capability
npx sa-kit lint specs/my-feature --preset speckit
```

Готовое расширение Spec Kit (schema 1.0) лежит в каталоге `spec-kit-extension/`:
команда `speckit.sa-kit.lint` и hook `after_specify` вызывают `sa-kit lint --preset speckit`.
Локальная установка: `specify extension add --from ./spec-kit-extension`; затем
`/speckit.sa-kit.lint specs/001-feature`.

### Kiro-спецификации

Отдельного пресета `kiro` в sa-kit нет (enum пресетов: `zooticket|speckit|openspec|gost`).
Файлы `.kiro/specs/<name>/requirements.md` (без frontmatter, с EARS-критериями)
линтуйте пресетом `speckit` (отключает ID/AC-правила под бесfrontmatterный формат)
и включённым `ears.enabled` для проверки EARS-шаблонов предложений:

```bash
npx sa-kit lint .kiro/specs/my-feature/requirements.md --preset speckit
```

```json
{ "ears": { "enabled": true } }
```

## LSP-клиенты (Neovim, Helix, Zed, …)

Бинарь `sa-kit-lsp` говорит по stdio с любым LSP-клиентом. Примеры минимальных конфигов:

Helix (`languages.toml`):

```toml
[[language]]
name = "markdown"
language-servers = ["sa-kit"]

[language-server.sa-kit]
command = "sa-kit-lsp"
```

Neovim (набросок под `vim.lsp.config`):

```lua
vim.lsp.config["sa-kit"] = {
  cmd = { "sa-kit-lsp" },
  filetypes = { "markdown", "asciidoc" },
  root_markers = { "sa-kit.config.json", ".git" },
  init_options = { preset = "zooticket" }, -- опционально
}
vim.lsp.enable("sa-kit")
```

## Единый review-прогон аналитика (F-39)

`sa-kit review [paths...] [--format text|json] [--fail-on-questions]` собирает в один отчёт:
`summary` (score/errors/warnings), вопросы аналитика по каждому документу
(`buildDocumentInterviewQuestions`), кандидаты автофиксов в dry-run (`planFixes`, без записи файлов)
и непокрытые требования по trace-контуру. С `--fail-on-questions` возвращает exit 1 при наличии
вопросов или непокрытых требований — пригодно как гейт готовности истории к ревью.

## CLI-агент как семантический провайдер (без MCP)

В `sa-kit.config.json`:

```json
{ "semantic": { "mode": "agent", "command": "opencode", "args": ["run"] } }
```

Промпт подаётся в stdin, из stdout ожидается JSON со схемой findings; таймаут — `semantic.timeoutMs`.
Параллелизм и общий бюджет: `semantic.concurrency` (или `--semantic-concurrency <n>`),
`--semantic-budget <ms>` (суммарное время) и `--semantic-max-calls <n>` (число вызовов
провайдера); при исчерпании бюджета оставшиеся документы не обрабатываются, в stderr и
`report.notice` выводится явное предупреждение.

## EARS-режим (SA-STR-026/027)

EARS (Easy Approach to Requirements Syntax) включается явно: `{ "ears": { "enabled": true } }`
в `sa-kit.config.json` (по умолчанию выключен, существующие корпуса не меняются). Правило
`SA-STR-026` распознаёт шаблоны RU/EN «Когда/Если/Пока/Там, где … система должна …»,
«When/If/While/Where … the system shall/must …» и безусловное «Система должна …» и
флагает нормативные предложения с должен/shall/must вне этих шаблонов (негативные сценарии
исключены). Скелет: `sa-kit init --target ears` (или `sa_init_template {target:"ears"}`).
Отличие от триады/021/022: 005 проверяет пользовательскую историю, 021 — измеримость AC,
022 — слабую модальность; 026 проверяет синтаксис EARS и совместим с ними.

Политика модальности (P1-35): `обязан/обязана` — полноценная модальность шаблонов наравне
с «должен»; `should` (RFC 2119 SHOULD) в шаблонах EARS допустим, а SA-STR-022 его не флагает
(слабые модальности там только `may/might/can`) — это согласованное разделение, а не пробел.
Одновременные WHEN и IF в одном предложении 026 флагает как конфликт шаблонов; «тогда/then»
после IF не требуется (русская норма опускает «тогда», EN-форма без него — валидный IF-шаблон).

Отсутствие модальности (F-26, SA-STR-027, тот же `ears.enabled`): нормативное предложение
без должен/shall/must флагается только если начинается с субъекта-системы («Система …»,
«The system …») или с WHEN/IF/WHILE/WHERE-оговорки; предложения с иными субъектами
(«Пользователь сохраняет …») сознательно не трогаются — узкий охват ради precision.

Область нормативных правил без заголовков (P2-48): SA-STR-018/022/026/027 пропускают
только явно ненормативные разделы (негативные/ошибочные сценарии). Если в документе
нет заголовков уровня 2+, весь текст считается нормативным, а в документе с
заголовками преамбула до первого H2 тоже проверяется как нормативная область.

## Реестры аналитика (SA-STR-035)

Документ реестра помечается frontmatter-полем `registry: assumption|risk|question|adr|stakeholder|constraint|cr`
(а также `raci|conflict|stride|fmea`; необязательные поля: `owner` — владелец, `due` — срок ГГГГ-ММ-ДД для пересмотра).
SA-STR-035 предупреждает: нет `owner` у вопроса/риска/допущения/CR (и у raci/conflict/stride/fmea); `due` просрочен при
незакрытом статусе (resolved/closed/accepted/rejected/done/verified/принят/отклонён/закрыт/решён/проверен —
терминальные); ADR без единой ссылки на требования и без frontmatter `relations`.
Статус записи должен быть из словаря жизненного цикла вида реестра (RU/EN синонимы:
вопрос — open/answered/deferred/closed, риск — open/mitigating/accepted/occurred/closed,
допущение — open/under-review/accepted/rejected, ADR — proposed/accepted/rejected/deprecated/superseded,
стейкхолдер — identified/engaged/blocked/satisfied, ограничение — proposed/active/waived/lifted/rejected,
CR (запрос на изменение) — proposed/approved/implemented/verified с переходами
proposed→approved→implemented→verified и возвратом на доработку);
неизвестный статус — warn. Опциональное поле `previousStatus` (frontmatter) задаёт предыдущий статус:
недопустимый переход (например, ADR rejected → accepted вместо нового ADR или CR proposed → implemented без approved) — warn.

Реестры также поддерживаются **секциями** в обычном документе:
- таблица под заголовком «Реестр рисков / Реестр допущений / Открытые вопросы / Реестр ADR /
  Реестр стейкхолдеров / Реестр ограничений / Реестр запросов на изменение (CR)»: колонки `Владелец/Owner`, `Срок/Due/Дата`,
  `Статус/Status`, `Ссылка/Требование`; предупреждаются отсутствующая колонка владельца или
  пустая ячейка, неверный формат/просрочка срока при незакрытом статусе, строка ADR без ссылки;
- section-записи: подзаголовки (`### R-001 …`) с полями `Владелец:`, `Срок:`, `Статус:`
  (bold-разметка допускается) — те же проверки по строке заголовка записи;
- bullet-записи: `- R-001: Описание (владелец: Анна, срок: 2020-01-01, статус: открыт)` —
  поля через `,`/`;`/`)`, проверки те же (владелец, формат/просрочка due, ADR-ссылка).

Обычные документы без `registry` и без таких секций правило не затрагивает. Ссылка на
требование — известный ID (`US/UC/FR/NFR/TC-…`) или markdown/URL-ссылка.

Статусы записей проверяются по словарю жизненного цикла вида реестра (RU/EN синонимы);
неизвестный статус — warn. Поле `previousStatus` (во frontmatter) задаёт предыдущий статус —
недопустимый переход (например, `rejected → accepted` у ADR) также даёт warn.
Проверка просрочки `due` календарно-зависима по замыслу: `due == сегодня` ещё не просрочено,
`due < сегодня` при незакрытом статусе — warn. Для детерминированных прогонов и граничных
тестов `runStructural`/`runStructuralRules` принимают фиксированные часы `now`
(`RunStructuralOptions.now`, `RuleContext.now`), которые пробрасываются в `registryDueIssue`.

## Бизнес-цель или источник требования (SA-STR-047, F-30.2)

При `requirements.requireBusinessGoal: true` (по умолчанию выключено) SA-STR-047 предупреждает,
если у требования нет бизнес-цели или источника. Признаки наличия: frontmatter-поля
`businessGoal`/`goal`/`source`/`origin`/`rationale`/`businessCase`/`stakeholder`,
секция «Бизнес-цель / Источник / Обоснование / Business goal / Source», ссылка на цель
(`BR-001`, `BG-001`) или явная пометка `Источник:` / `Обоснование:` / `Заказчик:` в тексте.

## Термины глоссария как документы (SA-STR-038)

Термин-документ помечается frontmatter-полями `registry: term` и `term: <название>`;
определение задаётся полем `definition` либо первым абзацем после H1. SA-STR-038
предупреждает, если `term` не указан, определения нет, или определение того же термина
в другом документе воркспейса отличается (ссылка на конфликтующий файл).

**Онтология термина (F-34.3)**: необязательные поля frontmatter
`synonyms: [синоним, …]` (строка через `,`/`;` тоже принимается) и
`termRelations: [{ broader: документ }, { narrower: обращение }, { related: договор },
{ "part-of": заказ }, { replaces: старое_название }]` (строки `type: термин` или объекты
`{ type, term }`). SA-STR-038 предупреждает о синониме, совпадающем с собственным термином,
термином другого документа или уже объявленном у другого термина; о неизвестном типе связи,
связи с самим собой или неопределённым термином; о циклах `broader/narrower/part-of`.
Синоним term-документа считается определением термина. Связь вида `replaces: старое название`
делает старое название запрещённым вариантом принятого термина: употребление его в прозе ловит
SA-STR-029 (F-33.4), а definition для исторического названия SA-STR-038 не требует.

При `glossary.requireDefinitions: true` SA-STR-038 также предупреждает, если термин
глоссария встречается в документе, но ни один `registry: term` (по `term` или `synonyms`)
его не определяет. При объявленном frontmatter `dataModel.entities` SA-STR-048 также сверяет
имена сущностей в ER-, class- и DFD-диаграммах документа с моделью данных (неизвестная
сущность — warn). Запрещённые варианты глоссария (`forbidden`), встретившиеся в подписях
диаграмм (mermaid/dfd/bpmn/plantuml-блоки; сегменты прозы их не видят), SA-STR-038
отмечает отдельной диагностикой с preferred-термином и строкой диаграммы.

## NFR: измеримость, структурированная схема и чек-лист (SA-STR-034/044)

Нормативные предложения документов типа `nfr` (или с ID `NFR-…`) должны содержать
измеримый порог: число с единицей, пороговое сравнение (`не менее`, `≤`, `at least`…)
или процент — иначе warn SA-STR-034. Латентность средним значением без перцентиля
(«среднее время отклика 200 мс» без p95/p99) флагается отдельно тем же правилом (F-44.3).
Чек-лист атрибутов качества для ревью:
performance (отклик/пропускная способность с единицей и окном измерения),
security (требуемый уровень/протокол/число попыток), reliability (доступность %,
MTBF/RTO), usability (время задачи, доля успешных сценариев), maintainability
(сроки/лимиты изменений), portability (окружения/версии), compliance (норматив и
проверяемый критерий), compatibility (совместимость с внешними системами/интеграции).

**QAS и ISO/IEC 25010 (F-44.1)** — `nfr-report` дополнительно показывает покрытие 8
характеристик ISO/IEC 25010 (функциональная пригодность покрывается функциональными
документами, остальные отображаются на атрибуты выше) и полноту шестичастного
QAS-сценария из полей `qas: {stimulus, environment, artifact, response, responseMeasure}`
(или плоских полей): неполные QAS перечисляются с недостающими частями.

**Структурированная схема (F-33.1)** — необязательные поля frontmatter (вложенный объект
`nfr: { ... }` или плоские поля верхнего уровня):

```yaml
nfr:
  attribute: performance      # performance|security|reliability|usability|maintainability|portability|compatibility|compliance
  metric: p95 времени ответа API
  target: "не более 200 ms"
  measurement: нагрузочный тест JMeter, 100 RPS, профиль production
  conditions: датасет 10 000 заказов, один узел БД
  window: 5 минут непрерывной нагрузки
```

Правило включается, если задан объект `nfr:` (хотя бы с одним полем, включая `attribute`/`target`)
или одно из полей `metric/measurement/conditions/window`; тогда SA-STR-044 требует все четыре
поля (`metric`, `measurement`, `conditions`, `window`) и известный атрибут (или выводит атрибут
из текста). Без блока `nfr` и этих полей правило молчит.
`sa-kit init --artifact nfr` создаёт готовый NFR-документ с этой схемой.

Отчёт пробелов: `sa-kit nfr-report [paths...] [--format text|json]` — сводка по каждому
атрибуту чек-листа (документов / с объявленной схемой / полных), непокрытые атрибуты,
NFR-документы без схемы и с неполной схемой. Ядро: `parseNfrSpec`, `buildNfrGapReport`,
`formatNfrReport`.

## Противоречия между документами (SA-STR-043)

Нормативные предложения (`должен`/`обязан`/`shall`/`must`) с одинаковой формулировкой, но
разными числовыми значениями параметра в разных документах воркспейса дают warn SA-STR-043
со ссылкой на конфликтующий документ и строку (`other.md:12`) и диапазоном значения в текущем.
Единицы нормализуются: время (`мкс`/`µs`/`мс`/`с`/`мин`/`ч`/`недели`/`дни`, `us`/`ms`/`s`/`h`/`weeks`/`days`),
объём (`байты`/`КБ`/`МБ`/`ГБ`/`ТБ`, `bytes`/`KB`/`MB`/`GB`/`TB`), проценты (`%`/`процент`),
валюты (`₽`/`руб`/`RUB`, `$`/`USD`, `€`/`EUR`), интенсивность (`запросов в секунду`/`rps`/`qps`/`tps`),
скорость передачи (`Мбит/с`/`Гбит/с`, `Mbps`/`Gbps`) и частота (`Гц`/`кГц`/`МГц`, `Hz`/`kHz`/`MHz`),
поэтому `2 секунды` и `2000 мс`, `2 недели` и `14 дней` не конфликтуют.
Диапазоны (`от 2 до 5 с`, `2–5 с`) и допуски (`10 ± 1 МБ`) сверяются по обеим границам.
Также проверяются кросс-документные статусные противоречия одного предиката
(доступен/недоступен, включён/выключен, активен/неактивен, открыт/закрыт,
разрешён/запрещён, обязателен/необязателен и EN-пары) с учётом отрицания модальности.
Полярность (`должен`/`не должен`) различается — такие пары проверяет SA-STR-039.

## Модель данных ER и инварианты (SA-STR-048)

Для блоков ```erDiagram (или ```mermaid с `erDiagram`) проверяются: объявление сущностей
блоками `Имя { … }` и/или frontmatter `dataModel.entities`, висячие концы связей при
объявленных сущностях, дубли сущностей и атрибутов, связи без подписи. Инварианты данных
задаются frontmatter-полем `invariants` или `dataModel.invariants` (массив строк); пустой
список или пустая строка дают warn.

## UML class-диаграммы (SA-STR-053)

Для блоков ```mermaid с `classDiagram`: если классы объявлены явно, концы связей обязаны быть
объявлены; дубли членов класса и незакрытые блоки классов дают warn. Без явных объявлений
классы связей неявны (валидный Mermaid) и не флагаются.

## UML sequence-диаграммы (SA-STR-052)

Для блоков ```mermaid с `sequenceDiagram`: если участники объявлены явно (`participant`/`actor`/`create`),
концы сообщений обязаны быть объявлены; дубли участников, сообщения без подписи и незакрытые блоки
(`loop`/`alt`/`opt`/`par`/`rect`/`box` без `end`) дают warn. Без явных объявлений участники неявны
(валидный Mermaid) и висячими не считаются. Жизненный цикл: `deactivate` без предшествующего
`activate` (включая `+`/`-` в стрелках сообщений), незакрытая в конце диаграммы активация,
сообщение уничтоженному участнику после `destroy` и повторный `destroy` — warn.

## Аспекты сценариев (SA-STR-051, opt-in)

При `requirements.requireScenarioAspects: true` SA-STR-051 проверяет разделы «Сценарий…/Scenario…»
в US/UC-документах на группы аспектов: границы, авторизация, конкурентность, предусловия
(`Given`/`Предусловие`) и постусловия (`Then`/`постусловие`). Отсутствующие группы перечисляются
в одном warn по сценарию; без opt-in правило выключено.

## EARS-компилятор и таблица решений (F-43.1)

`sa-kit ears-compile [paths...] [--format text|json] [--write-tests <dir>] [--fail-on-gaps]`
компилирует EARS-формулировки (ubiquitous/event/state/unwanted/optional, RU/EN)
в таблицу решений с детерминированной проверкой полноты комбинаций условий
и генерирует TC (`Given/When/Then`, `type: test-case`, связь `verifies:` на исходное требование).

## Граничные AC и given/when/then (SA-STR-056, opt-in)

При `requirements.requireAcBoundaries: true` SA-STR-056 проверяет каждый пункт AC:
для порогового/граничного условия («не более», «до N», `≤`, `at most`…) требует описания
поведения при выходе за границу (отказ/превышение/ошибка), а для Gherkin-подобного
пункта с «дано/когда/given/when» — наличия «тогда/then». По умолчанию отключено.

## Решение под видом требования (SA-STR-055)

SA-STR-055 флагает именование готовой технологии (Redis, PostgreSQL, Kafka, React, Kubernetes и др.)
в нормативном предложении с модальностью и глаголом использования («система должна использовать
Redis…») — вместо наблюдаемого поведения. Разделы проектных ограничений/архитектуры и непустое
frontmatter-поле `designConstraints` подавляют правило (allowlist). Тот же запах и требование без
актора-исполнителя ловит семантическое правило SA-SEM-007.

## Ветки сценария: позитив/негатив (SA-STR-054, opt-in)

При `requirements.requireScenarioBranches: true` SA-STR-054 требует, чтобы US/UC-документ явно
называл обе ветки отдельными разделами или фразами: позитивную («основной/успешный/позитивный
сценарий», `main scenario`, `happy path`) и негативную («негативный/альтернативный сценарий»,
«сценарий ошибки», `alternative flow`, `error path`). Это строже SA-STR-009 (базовый негатив в целом
по документу: засчитывается заголовок о негативном сценарии/ошибках либо предложение, где стем
ошибки/сбоя/исключения стоит с условием «при/если/когда» или действием обработки — возвращает,
показывает, обрабатывает и т.п.; случайное упоминание слова и подстроки вроде `terror`/`сбор`
не засчитываются, P2-84) и шире SA-STR-042 (только UC): отсутствующие
ветки перечисляются в одном warn; без opt-in правило выключено.

## Таблицы истинности/решений (SA-STR-050)

Под заголовками «Таблица истинности/решений», «decision table» или «бизнес-правил» markdown-таблица
рассматривается как таблица решений: нужна колонка результата (`Результат|Outcome|Решение`),
все ячейки строк данных непусты, одинаковые условия с разным результатом — warn с обеими строками.

## DFD-диаграммы (SA-STR-049)

Блок ```dfd: узлы объявляются строками `EXTERNAL …` / `PROCESS …` / `STORE …`
(процесс можно адресовать полным именем, именем без номера или номером),
потоки — `Источник -> Приёмник : подпись`. SA-STR-049 предупреждает о дублях узлов,
необъявленных концах потоков, потоках без подписи и изолированных узлах, а также о потоке
из узла в сам себя и дублирующемся потоке (те же концы и та же подпись). Многоузловые циклы
потоков (например `PROCESS ↔ STORE`) легитимны и не флагаются.

## Диаграммы состояний Mermaid (SA-STR-045)

Блоки ` ```mermaid ` с `stateDiagram`/`stateDiagram-v2` проверяются на достижимость и
завершаемость: состояние без единого входящего пути от `[*]` даёт warn «недостижимо»
(если в диаграмме есть стартовый переход `[*] --> …`), состояние без исходящих переходов
и без перехода в `[*]` — warn «тупиковое состояние». Цикл `A --> B`, `B --> A` без выхода
не считается тупиковым по исходящим рёбрам — явно указывайте конечные состояния `--> [*]`.
Тип/скобки/висячие ID диаграмм проверяет SA-STR-037.

## BPMN-блоки (SA-STR-046)

Блоки ` ```bpmn ` или ` ```xml ` с BPMN-разметкой (`<bpmn:definitions>`/`<bpmn:process>`
или `xmlns:bpmn`) проверяются без внешних зависимостей: обязателен `<process>`, при
наличии узлов/потоков — `startEvent` и `endEvent`; `id` уникальны; `sequenceFlow`
содержит `sourceRef`/`targetRef`, ссылающиеся на существующие `id`; узлы процесса
(задачи, шлюзы, события, кроме `boundaryEvent`) достижимы от `startEvent` по
`sequenceFlow`. Обычный `xml` без BPMN не затрагивается.

## Роли, доменные профили и lifecycle-гейты (F-31/F-32)

Оверлеи конфига накладываются по порядку: конфиг → пресеты → `--role` → `lint --domain` → `--gate`;
явные `rules` конфига и `--fail-under` сильнее профиля.

**Профиль проекта (P2-96):** поле `"profile": "spec/profiles/analyst.json"` в `sa-kit.config.json`
подключает один базовый JSON-файл (роль `role`, гейт `gate`, `presets`, `packs`, словари, `thresholds`,
`requirements`, `rules` и др.) поверх которого действует основной конфиг, а затем флаги CLI.
Файл профиля и его зависимости отслеживаются для инвалидации кэшей; пример —
`spec/profiles/analyst.json`.
- `lint --role ba|sa|architect|qa|pm` — ролевые профили severity (PM: failUnder ≥ 85).
- `lint --domain bank|insurance|telecom|aspice|iec62304|gost|ecommerce` (или поле `domain` в
  `sa-kit.config.json`) — словарь, глоссарий, реквизиты (`regulatoryBasis`, `asil`, `safetyClass`…)
  и обязательные разделы (аудит, SLA, риски, нормативные ссылки, возвраты).
- `lint --gate discovery|review|design|test|acceptance|maintenance` — гейты этапов: discovery
  поднимает реестры 035 до error, review — кросс-документные противоречия 039, test/acceptance —
  покрытие AC/TC (036: warn/error), maintenance — failUnder ≥ 80.

## Настройки конфига, о которых стоит знать

- `statuses` — допустимые статусы документа для SA-STR-023 (по умолчанию
  `draft/in-review/approved/deprecated/superseded`); кастомный проект задаёт свой список.
- `glossary.terms` — принятые термины и их запрещённые синонимы для SA-STR-029
  (`[{ "preferred": "заявка", "forbidden": ["обращение пользователя"] }]`); без заданного
  глоссария правило неактивно. При `dictionaries.stemmed: true` (дефолт) запрещённые
  RU-термины ловятся в словоформах (окончания: «Обращения пользователей»); регистр не важен.
  `glossary.requireDefinitions: true` требует документ `registry: term` для используемого
  термина глоссария (SA-STR-038, по умолчанию выключено).
- `heuristics.mode` (`standard` по умолчанию | `advisory`) — P1-61.2: в режиме `advisory`
  эвристические правила SA-STR-006/018/019/028/029/030/031/032/033 выдаются как `info`-рекомендации
  (если явно не переопределены в `rules`), а жёсткие проверки (ID, дубли, ссылки, AC) сохраняют
  `error/warn`.
- `thresholds.maxDiagnosticsPerRule` — лимит показанных диагностик одного правила в документе
  (по умолчанию 20; применяется ко всем структурированным правилам и custom-rules через общий
  `countCapped`). Вхождения сверх лимита
  не теряются молча: в конец добавляется info-диагностика «Показаны первые N из M вхождений» с
  полным счётчиком; score и `scoreBreakdown` считаются по показанным диагностикам (скрытые
  вхождения не увеличивают штраф, чтобы score не зависел от произвольного капа).
- `summary.score` — среднее арифметическое score по файлам; `summary.minScore` — минимальный
  score по файлам (показывает отдельные плохие документы, которые среднее скрывает).
- `summary.metrics.testability` — доля измеримых пунктов AC по всем разделам критериев приёмки
  документа; `null`, если AC-пунктов нет (как `traceability`).
- Метрики `summary.metrics` (F-37.1; шкала 0–100, `null` = метрика неприменима, не 0):
  `completeness` — доля заполненных обязательных полей frontmatter;
  `clarity` — 100 минус 2 балла за каждое слово-туман SA-STR-006 в среднем по документам;
  `testability` — доля измеримых AC-пунктов (предикат SA-STR-021) по всем AC-разделам;
  `traceability` — доля объявленных ID требований, покрытых тестами: считается, когда
  задан trace-контур (`lint --with-trace`), иначе `null`;
  `consistency` — доля документов без ошибок;
  `ambiguityRate` — доля документов с хотя бы одной диагностикой семейства ясности
  (SA-STR-006/018/019/028/029/031/032/033, P2-113.2); `clarity` — 100 минус 2 балла
  за каждую такую диагностику; `completeness` учитывает тип документа (P2-113.1:
  US — триада, UC — акторы/цель/потоки, NFR — поля схемы);
  `duplicateRate` — доля документов с хотя бы одной диагностикой SA-STR-025;
  `nfrCompleteness` — доля NFR-документов с полной схемой `metric/measurement/conditions/window`
  (SA-STR-044; `null`, если NFR-документов нет).
  `summary.score` — среднее по файлам (не «качество» само по себе): штраф error=10/warn=3/info=1
  по показанным диагностикам; разложение — `summary.scoreBreakdown`. Рядом лежат
  `metrics.penaltyPerRequirement`/`penaltyPerThousandWords` — сырой штраф на документ
  и на 1000 слов (P2-114.2): нормированная плотность для длинных документов.
  Опциональный `thresholds.minFileScore` (P2-114.1) гейтит худший файл: exit 1, если
  `summary.minScore` ниже порога, даже при проходящем среднем score; в gate-политике
  то же поле `minFileScore` сравнивается именно с minScore, не со средним score.
- `thresholds.dedupMaxDocs` — устаревшее (deprecated в JSON-схеме) поле совместимости, ни на что
  не влияет: SA-STR-025 ищет дубликаты через инвертированный индекс слов и не отключается при
  любом размере корпуса (P2-112), документы без ID в дедупликации не участвуют. Новым конфигам
  поле не нужно; старое значение принимается без ошибки.
  Run-level `notice`/`notices` (доменная оговорка, пропуски) доступны не только
  в JSON и stderr: они печатаются в `text`/`html`, выносятся в SARIF `runs[].properties.notices` и
  в CSV info-строками; при `locale: "en"` переводятся (`P2-92`).
- Файлы `.md`/`.adoc` больше капа (`MAX_DOC_BYTES=512000` или `thresholds.maxDocBytes`,
  P2-116/P1-69) не пропускаются целиком и разрезаются одинаково во всех каналах
  (CLI, MCP, LSP, `WorkspaceContext`): по заголовкам на части до капа, frontmatter
  сохраняется в каждой, путь части получает суффикс `#chunk-N`; `sa_lint_structural` в
  MCP и `didOpen` в LSP проверяют тот же набор частей, что и `sa-kit lint` (паритет
  ruleId подтверждён `scripts/parity-physical-test.mjs`). Прочие форматы сверх капа
  по-прежнему пропускаются с предупреждением; в lint-отчёте они перечислены в поле
  `skippedLarge` и в `notices` (CLI/MCP/LSP), а для неоткрытых в редакторе файлов LSP публикует
  диагностику `SA-KIT-LARGE` (`P2-92`); открытый `.md`/`.adoc` сверх капа тоже получает
  `SA-KIT-LARGE` с пометкой «проверен по частям». Команда `rules --provenance`/`--domain-metrics` считает
  битые строки JSONL в поле `skippedLines` и предупреждает в stderr (`P2-93`).
- `ids.prefixes` (P2-94) — карта кастомных префиксов ID → тип документа, например
  `{"REQ":"prd","STORY":"user-story"}`. Префикс: 2–6 заглавных латинских букв, не должен
  совпадать со встроенными `US|UC|FR|NFR|TC`. Префиксы передаются через конфиг воркспейса
  (без глобального состояния — два воркспейса с разными наборами не протекают) и используются
  парсером, правилами (SA-STR-002/010/035/037), графом, трассировкой, навигацией, fixer'ом,
  LSP и MCP; `ids.patterns` для кастомного префикса разрешён только при объявлении в `ids.prefixes`.
- `frontmatterFieldMap` (P2-94) — карта «семантическое поле → ключ шапки-таблицы»:
  `{"id":"Код","status":"Состояние","title":"Наименование","type":"Вид"}`. Применяется адаптером
  шапки-таблицы (ZooTicket-формат без YAML-frontmatter), включая коллекции и `--fix`; дефолтные
  ключи (`id`, `статус`/`status`, `приоритет`, `тип`/`type`, `название`/`title`) продолжают работать.
- **Матрица языков правил (P2-97/F-42.3):** `dictionaries.languages` (RU/EN/de/fr/es/pt/uk/pl)
  полностью покрывает SA-STR-006 (словари туманных слов, включая es/pt/uk/pl — F-42.3);
  SA-STR-005 (триада) и SA-STR-009 (негативный сценарий), подписи полей реестров SA-STR-035
  понимают RU/EN/de/fr; SA-STR-018/019, EARS (026/027/028),
  глоссарий с морфологией (029/038), реестровые статусы и диаграммы — RU/EN. Для де/f/r-NFR
  пороговые проверки (030/034) используют числовые/символьные шаблоны без привязки к языку.
- `ids.patterns` — дополнительные regex-форматы ID: наряду со встроенными префиксами `US|UC|FR|NFR|TC`
  допускаются префиксы, объявленные в `ids.prefixes` (P2-94; иначе ссылки, граф, трейсер и навигация не видят такой ID — конфиг отклоняется с ошибкой).
- Неизвестные ключи конфига, неизвестные ID правил в `rules` и в `lint.disable` документа —
  ошибка конфига/документа, а не молчаливый игнор.

## Прямой API (CI)

Ключ — только через env и уходит только на заданный `baseUrl` доверенного endpoint.
По умолчанию действует `privacy: "local-only"`: разрешены только
`localhost`, `127.0.0.1` и `::1` без `userinfo`, а HTTP-редиректы (`3xx`) отклоняются, чтобы
запрос не ушёл на внешний хост; для облачных API задайте `privacy: "standard"` или
`SA_KIT_PRIVACY=standard`. При `privacy: "standard"` внешний хост обязан быть по `https:`
(иначе API-ключ уйдёт открытым текстом) — `http:` допустим только для loopback (Ollama);
`userinfo` и прочие схемы запрещены в любом режиме. Совместимо с OpenAI, DeepSeek, OpenRouter, Ollama (локально):

```bash
SA_KIT_PRIVACY=standard SA_KIT_LLM_API_KEY=... SA_KIT_LLM_BASE_URL=https://api.deepseek.com SA_KIT_LLM_MODEL=deepseek-chat \
  npx sa-kit lint --semantic direct
```

## Трассировка и статусы JUnit

Граф: `sa-kit graph --ac` включает AC-узлы `ID.ACn` (kind `acceptance`) с рёбрами `derives` от
требования (без флага граф совместим с прежним набором узлов). Обязательность/кардинальность связи
берутся из frontmatter `relations` (`mandatory`, `cardinality`) и из узких прозаических маркеров
(`(mandatory)`, `mandatory:`, «обязательно связано с … (1..*)», `0..1`/`1:N`); обычный глагол
«должен» обязательной связью не считается (F-30.1).

CLI: `sa-kit trace migrate --dry-run` (предложения переноса inline-связей в frontmatter `relations`, файлы не меняются),
`trace --matrix` (требование×тест и матрица AC×TC по ссылкам `ID.ACn` в тест-контексте),
`--gaps` (без покрытия/AC без TC/orphan-тесты/циклы связей), `--impact <ID>` (транзитивный impact по
типизированному графу), `--since <ref>` (требования из файлов, изменённых `git diff` с рефа, и их
транзитивный impact), `--format text|json|csv|html|xlsx|reqif` (HTML — самодостаточный отчёт с AC×TC;
XLSX — книга Trace/ACxTC/Summary, ReqIF — требования и тесты с `SPEC-RELATION`, вывод — `--output`,
для XLSX по умолчанию `trace.xlsx`).

Обратная связь покрытия (F-35.2): `sa-kit trace --coverage-feedback trace.xlsx|trace.reqif` сверяет
внешний файл (таблицу можно править в редакторе: колонки `id/ac/test/file/line/status/kind/covered/passed`,
статусы — `passed/failed/error/skipped` и синонимы) с текущим отчётом и печатает вердикты по строкам:
`confirmed` — связь есть, `status-changed` — связь есть, но статус разошёлся с JUnit-прогоном,
`missing` — связи в отчёте нет, `unknown-requirement` — ID нет в требованиях; итого — доля подтверждённых
требований. Exit 1, пока есть неподтверждённые строки или требования; `--format json` — машинный отчёт.
Это только сверка: исходники требований и тестов не изменяются.

Политика покрытия (`sa-kit trace`, `sa_trace_requirements`): `coverage.covered` — требование
имеет ссылку из кода/тест-документов или JUnit-прогона, **кроме** `skipped` (тест не запускался —
покрытием не считается); `coverage.passed` — есть «зелёная» ссылка: JUnit `passed` или ссылка из
сканирования кода. `failed`/`error` считаются покрытием, но не пройденными; статус каждой
JUnit-ссылки сохраняется в `refs[].status` и виден в текстовом выводе `trace` (`[failed]`, `[skipped]` и т.д.).

Strict-режим трассировки (P1-68, opt-in): флаг `trace --strict-trace` или `"trace": { "strict": true }` в
`sa-kit.config.json` (действует во всех каналах: CLI/`--with-trace`, MCP, LSP, review/interview).
Покрытием признаются только структурированные связи: `@covers US-042` / `@verifies US-042`,
`covers US-042.AC1`, `@pytest.mark.covers("US-042")`, `verifies:`/`covers:` во frontmatter TC-документа
и JUnit `classname`/`name`. Упоминания ID в комментариях и строках (в том числе внутри тестовых файлов)
уходят в `mentions` и в `coverage-%` не входят. По умолчанию режим выключен (миграционный флаг,
поведение F-30.5 сохраняется до 0.2.0).

## Реестр секретов и сетевых кредов (F-35.3)

Секреты не хранятся в репозитории, конфиге или шаблонах CI — только в переменных окружения
процесса либо в secret store CI (`${{ secrets.* }}`, masked variables). Значения ниже —
имена переменных, а не значения.

| Компонент | Переменные окружения | Где используется |
| --- | --- | --- |
| Jira sync | `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | MCP `sa_sync_jira` (`tracker: "jira"`) |
| YouTrack sync | `YOUTRACK_BASE_URL`, `YOUTRACK_TOKEN` | MCP `sa_sync_jira` (`tracker: "youtrack"`) |
| GitLab sync | `GITLAB_BASE_URL`, `GITLAB_TOKEN` | MCP `sa_sync_jira` (`tracker: "gitlab"`) |
| Azure DevOps sync | `AZURE_DEVOPS_BASE_URL`, `AZURE_DEVOPS_TOKEN` | MCP `sa_sync_jira` (`tracker: "ado"` / `"azure-devops"`, PAT Basic) |
| Confluence sync | `CONFLUENCE_BASE_URL`, `CONFLUENCE_TOKEN` (+ опц. `CONFLUENCE_EMAIL`) | MCP `sa_sync_jira` (`tracker: "confluence"`, spaceKey; Basic email:token или Bearer PAT) |
| Notion sync | `NOTION_TOKEN` (+ опц. `NOTION_BASE_URL`, по умолчанию `https://api.notion.com`) | MCP `sa_sync_jira` (`tracker: "notion"`, database_id; Bearer + `Notion-Version: 2022-06-28`) |
| Yandex Tracker sync | `YANDEX_TRACKER_TOKEN` (+ опц. `YANDEX_TRACKER_BASE_URL`, `YANDEX_TRACKER_ORG_ID`) | MCP `sa_sync_jira` (`tracker: "yandex"` / `"yandex-tracker"`) |
| Kaiten sync | `KAITEN_TOKEN` (+ опц. `KAITEN_BASE_URL`) | MCP `sa_sync_jira` (`tracker: "kaiten"`) |
| OIDC (опционально для всех трекеров) | `SA_KIT_OIDC_TOKEN` **или** `SA_KIT_OIDC_TOKEN_URL` + `SA_KIT_OIDC_CLIENT_ID` + `SA_KIT_OIDC_CLIENT_SECRET` (+ опц. `SA_KIT_OIDC_SCOPE`) | `fetchOidcAccessToken` (client_credentials, кэш до `expires_in-30с`, egress-контур); применяется, когда токен трекера не задан |
| Семантика direct | `SA_KIT_LLM_API_KEY` (или `semantic.apiKeyEnv`), `SA_KIT_LLM_BASE_URL`, `SA_KIT_LLM_MODEL` | `lint --semantic direct` |
| Режим семантики | `SA_KIT_SEMANTIC_MODE` (`off` / `host` / `direct` / `agent`) | переопределяет `semantic.mode` для CLI |
| MCP HTTP | `SA_KIT_MCP_TOKEN` | сетевой транспорт MCP (требуется при не-loopback bind) |
| Корень MCP | `SA_KIT_ROOT_DIR` | корень воркспейса для `sa-kit-mcp` (по умолчанию — текущий каталог) |
| Release VSIX | `VSCE_PAT`, `OVSX_TOKEN`, `GITHUB_TOKEN` | `.github/workflows/release.yml` только при заданных секретах |
| npm publish | OIDC Trusted Publishing (без токена в репозитории) | `.github/workflows/release.yml` |

Правила: `privacy: "local-only"` (дефолт) запрещает egress кроме loopback-стабов;
CI-шаблоны `ci/*.example.yml` и composite-action не содержат секретов и передают только имена
переменных; тест `tests/unit/secrets-registry.test.ts` проверяет отсутствие похожих на токены
литералов в шаблонах/экшенах/конфиг-примере и полноту этого реестра.

## Синхронизация с трекерами (сетевой MCP-инструмент)

`sa_sync_jira` (`tracker: "jira" | "youtrack" | "gitlab" | "ado" | "azure-devops" | "confluence" | "notion" | "yandex" | "yandex-tracker" | "kaiten"`, `syncMode: "push" | "pull" | "bidirectional"`,
`conflictPolicy: "report" | "skip" | "source-wins"`, `sourceOfTruth: "tracker" | "local"` — при расхождении статуса документа с локальным по заголовку возвращается `conflicts[]`, `skip` исключает конфликтные документы из pull, `sourceOfTruth=local` подставляет локальный статус; по умолчанию `report` + `tracker`),
`dryRun: true` — читать, но не писать в трекер) выполняет внешние REST-вызовы через тот же
egress-контур, что и семантика: таймаут, лимит ответа 2 МБ, запрет редиректов, только `https`
или loopback. При `privacy: "local-only"` внешний трекер отклоняется (допускается только
loopback-стаб); для облачных трекеров нужен `privacy: "standard"` и креды в env.
Rate-limit политика (F-35.1): только GET/HEAD повторяются при `429`/`5xx` (до 2 повторов,
экспоненциальный backoff с базой 500 мс, `Retry-After` соблюдается с капом 10 с);
мутирующие запросы не повторяются, чтобы не дублировать записи.
(`JIRA_BASE_URL`/`JIRA_EMAIL`/`JIRA_API_TOKEN`, `YOUTRACK_BASE_URL`/`YOUTRACK_TOKEN`,
`GITLAB_BASE_URL`/`GITLAB_TOKEN` или `AZURE_DEVOPS_BASE_URL`/`AZURE_DEVOPS_TOKEN`
(база с организацией, напр. `https://dev.azure.com/my-org`; projectKey — имя проекта)
или `CONFLUENCE_BASE_URL`/`CONFLUENCE_TOKEN` (+ `CONFLUENCE_EMAIL` для Basic; projectKey — spaceKey)
или `NOTION_TOKEN` (projectKey — database_id базы Notion),
для GitLab projectKey — путь проекта `group/proj`). Push идемпотентен:
существующие issue обновляются по заголовку, новые создаются; результат содержит `audit`
(список планируемых/выполненных операций) и `dryRun`.
