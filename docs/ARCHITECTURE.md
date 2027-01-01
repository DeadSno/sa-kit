# SA-Kit — Архитектура v4

> [← README](../README.md) · [Индекс документации](README.md)

Актуально для ветки `dev` (готовится релиз `0.0.6`); стабильный релиз — `0.0.5`.

## Суть

Линтер требований: детерминированная структурная проверка (без LLM) + семантика через
порт `SemanticProvider` (хост-модель по MCP / прямой API / CLI-агент) + трассировка по ID.
Один пакет: `src/core` (логика правил/парсера/семантики, трассировки и репортеров;
IO — конфиг, воркспейс, кэш, атомарная запись и egress к провайдерам), `src/cli`, `src/mcp`,
`src/lsp` — тонкие адаптеры; расширение VS Code (`vscode-extension/`) использует ядро in-process.

## Решения

- **ADR-1** Node ≥22.12, ESM. Обоснование минимума (аудит P2-117.3, 2026-12-29): в собственном
  коде используются только долгоживущие API (`node:fs/path/crypto/zlib/http/child_process`,
  `structuredClone` с Node 17), но **рантайм-зависимость** `@hono/node-server@2.2.0` (через `@modelcontextprotocol/node@2.1.3` — peer-зависимость
  `@modelcontextprotocol/server@2.6.0`) требует `engines.node >=22.12.0`, а dev-тулчейн
  `vitest@5.1.2` — `^22.12.0 || ^24.0.0 || >=26.0.0` (`vite@8.4.6`/`rolldown@1.6.0` —
  `^20.19.0 || >=22.12.0`). Снижение до Node 20 LTS без даунгрейда MCP-стека/Vitest сломало бы
  `npm install`/CI; поэтому порог 22.12 сохранён и проверен по `pnpm-lock.yaml`, CI-матрице 22/24.
  **ADR-2** Парсер — remark/mdast: сохраняем `position` узлов,
  без неё diagnostics невозможны. **ADR-3** Конфиг `sa-kit.config.json` + Zod; секреты только env.
- **ADR-4** Семантика host-first и stateless: `sa_semantic_start` → промпт+схема →
  модель хоста → `sa_semantic_submit` (валидация Zod, `evidenceQuote` обязан встречаться
  в документе, иначе находка отбрасывается).
- **ADR-5** ID каноничен во frontmatter; встроенные префиксы `US/UC/FR/NFR|TC` + `\d{2,6}`,
  дополнительные префиксы задаются конфигом `ids.prefixes` без глобального состояния (P2-94);
  путь — опциональная конвенция (`ids.pathConvention`). **ADR-6** Трейсер фазы 1 — текстовый
  поиск ID-токенов.
- **ADR-7** Один публикуемый npm-пакет, без workspace. Исключение (F-57.1, 2026-12-30):
  браузерный артефакт `dist/browser/sa-kit-browser.global.js` (IIFE, `window.SaKitBrowser`)
  собирается тем же `tsup` из `src/browser/index.ts` с alias-ами на чистые JS-шиммы
  `src/browser/shims.ts` (SHA-256 совпадает с `node:crypto`, виртуальная FS, posix-пути);
  он не публикуется отдельным пакетом и не заменяет Node-ядро — playground
  (`docs/site/playground.html`) линтует текст локально в браузере, а fs/crypto/zlib/child_process
  и семантика остаются в CLI/MCP/LSP. `applyEnvOverrides` и SA-STR-011 безопасно
  работают при отсутствии `process`. **ADR-8**
  Семантические находки по умолчанию не выше `warn`: недетерминированный слой не валит CI сам.

## Контракты

`Diagnostic {ruleId, severity, message, range{line,column}, source}`,
`Report {schemaVersion: 1, files[], summary, exitCode}`. Scoring: error=10, warn=3, info=1;
`score=max(0,100−Σ)`; exit 1 при ошибках, `score < thresholds.failUnder` (дефолт 70) или
`summary.minScore < thresholds.minFileScore` (опционально, P2-114), exit 2 — конфиг/IO.
ID правил не переиспользуются. `summary.scoreBreakdown.byRule` (аддитивно, F-27.2) —
сырые очки штрафа по правилам до floor на файле и усреднения `score`.

## Модули core

`parser` (frontmatter+mdast+suppression; адаптер шапки-таблицы, сплит коллекций по `### FR-01`,
AsciiDoc-заголовки) · `ids` (паттерны только со встроенными префиксами US|UC|FR|NFR|TC, индекс с
heading-ID, ссылки) · `rules` (правила SA-STR-001…058: встроенные + декларативные кастомные
`SA-CUS-NNN` из конфига/паков; словари RU/EN/DE/FR/ES/PT/UK/PL в `src/core/rules/dictionaries.ts` (F-42.3; активный набор задаётся `dictionaries.languages`, дефолт — `ru`/`en`)) ·
`validator` (structural runner, `runStructural`, метрики качества, `rebuildReport`/`mergeDiagnostics`) ·
`semantic` (порт `SemanticProvider`: openai-compatible/anthropic fetch-адаптеры, agent-cli
сабпроцесс, кэш, egress-контур `assertEgressAllowed`/`fetchJsonGuarded`, промпты
`src/core/semantic/prompts.ts`, `reviewWithHostModel`) · `fixer` (planFixes, quick-fix, атомарная
запись, semantic replacements) · `baseline` · `incremental` · `cache` (FileCache TTL/LRU) ·
`tracer` (код + JUnit XML: CDATA, message, сущности, лимит; типизированные узлы/рёбра графа,
impact/gaps/матрица AC×TC, baseline-diff, экспорт CSV/HTML/XLSX/ReqIF) · `navigation` (индекс, definition,
references, hover, rename, document links) · `reporter` (text/json/sarif/html/badge/csv + CI-форматы gitlab-codequality/codeclimate/sonar, локаль
ru|en) · `config` (Zod strict-схема, extends с перебазированием путей, паки, env-оверрайды;
реестры ролей `ROLE_PROFILES`, lifecycle-гейтов `LIFECYCLE_GATES` и доменных профилей
`DOMAIN_PROFILES` bank/insurance/telecom/aspice/iec62304/gost/ecommerce) ·
`workspace` (`WorkspaceContext`: входы по include, кап 512 КБ с нарезкой `.md`/`.adoc` на `#chunk-N` и озвучиванием пропусков, кэш конфига по
зависимостям, индекс, `lintDocument`) · `generate` (pytest/jest шаблоны) · `exporter` (ReqIF/Jira/DOCX, `docx.ts` — собственный OOXML/ZIP-writer) ·
`importer` (openapi/doorstop/strictdoc/sphinx-needs/reqif/docx/xlsx/pdf/html/rst/org/typ/rtf/odt/obsidian; офисные форматы — в `office.ts`/`pdf.ts`) ·
`openapi` (импорт операций в use-case) · `graph` (mermaid/dot/json, AC-узлы, diff baseline) ·
`draft` (черновики AC/TC, PII-редакция, валидация по источнику) · `gate` (декларативные политики) ·
`dashboard` (тренды по истории, блокеры, владельцы реестров) · `nfr` (структурированная схема и
отчёт пробелов) · `rules/provenance` и `rules/domain-metrics` (происхождение валидации и метрики
по корпусам) · `templates` (+пресеты zooticket/speckit/openspec/gost, артефакты этапов и доменные
шаблоны `init --domain-template`) · `types`.

## MCP

Фабрика `createServer(deps)` без side effects при импорте; отдельный bin `sa-kit-mcp` (stdio по
умолчанию, `--http` — Streamable HTTP с токеном и Host-allowlist; корень воркспейса можно задать
`SA_KIT_ROOT_DIR`). Инструменты (18):
`sa_lint_structural`, `sa_semantic_start`, `sa_semantic_submit`, `sa_semantic_start_batch`,
`sa_semantic_submit_batch`, `sa_draft_start`, `sa_draft_submit`, `sa_list_rules`,
`sa_trace_requirements`, `sa_trace_impact`, `sa_trace_gaps`, `sa_trace_matrix`, `sa_graph_query` (читающие;
`sa_draft_start` возвращает промпт и детерминированный черновик, файлы не пишет);
`sa_plan_fixes` (читает, возвращает план), `sa_apply_fix` (пишет файл — атомарно, с проверкой
`docHash`), `sa_baseline` (create пишет baseline-файл), `sa_sync_jira` (СЕТЕВОЙ:
Jira/YouTrack/GitLab/Azure DevOps/Confluence/Notion/Yandex Tracker/Kaiten, push/pull/bidirectional, `dryRun`,
`conflictPolicy`/`sourceOfTruth` через egress-контур и OIDC), `sa_init_template` (читает шаблоны).
Prompts: `review-requirement`, `analyst-interview` и 21 доменный `<domain>-{elicitation|review|interview}`
(F-62.1: переиспользуют `DOMAIN_PROFILES`, ничего не пишут). Resources: `sa-kit://rules`,
`sa-kit://templates/{user-story,use-case,prd}`, `sa-kit://config/schema`, `sa-kit://domains`,
`sa-kit://domains/{name}`. Пути инструментов
ограничены корнем воркспейса (confinement + symlink),
логи только в stderr. Транспорт — официальный SDK v2 (`@modelcontextprotocol/server`,
`src/mcp/server.ts`): регистрация tools/prompts/resources с Zod-схемами; чистая логика — в
`src/mcp/tools.ts`.

## Приватность

`privacy: "local-only"` (дефолт): структурная проверка офлайн; прямой провайдер обязан быть
loopback (Ollama и т.п.), не-loopback endpoint отклоняется. Режим `host` не делает сетевых
вызовов из sa-kit, но модель хоста может быть облачной — это выбор клиента, документируется в tool-ответе.
Сетевой MCP-инструмент `sa_sync_jira` (Jira/YouTrack/GitLab/Azure DevOps/Confluence/Notion/Yandex Tracker/Kaiten)
проходит через тот же egress-контур
(`assertTrackerUrl`/`fetchJsonGuarded`): при `local-only` только loopback, для облака —
`privacy=standard`; редиректы запрещены, ответ ограничен 2 МБ и таймаутом.
