# SA-Kit — Архитектура v4 (релиз 0.0.2)

## Суть

Линтер требований: детерминированная структурная проверка (без LLM) + семантика через
порт `SemanticProvider` (хост-модель по MCP / прямой API / CLI-агент) + трассировка по ID.
Один пакет: `src/core` (чистая логика, без IO-форматов), `src/cli`, `src/mcp` — тонкие адаптеры.

## Решения

- **ADR-1** Node ≥22.12, ESM. **ADR-2** Парсер — remark/mdast: сохраняем `position` узлов,
  без неё diagnostics невозможны. **ADR-3** Конфиг `sa-kit.config.json` + Zod; секреты только env.
- **ADR-4** Семантика host-first и stateless: `sa_semantic_start` → промпт+схема →
  модель хоста → `sa_semantic_submit` (валидация Zod, `evidenceQuote` обязан встречаться
  в документе, иначе находка отбрасывается).
- **ADR-5** ID каноничен во frontmatter; префиксы `US/UC/FR/NFR|TC` + `\d{2,6}`; путь — опциональная
  конвенция (`ids.pathConvention`). **ADR-6** Трейсер фазы 1 — текстовый поиск ID-токенов.
- **ADR-7** Один пакет, без workspace, пока нет второго публикуемого артефакта. **ADR-8**
  Семантические находки по умолчанию не выше `warn`: недетерминированный слой не валит CI сам.

## Контракты

`Diagnostic {ruleId, severity, message, range{line,column}, source}`,
`Report {schemaVersion: 1, files[], summary, exitCode}`. Scoring: error=10, warn=3, info=1;
`score=max(0,100−Σ)`; exit 1 при ошибках или `score < thresholds.failUnder` (дефолт 70), exit 2 — конфиг/IO.
ID правил не переиспользуются.

## Модули core

`parser` (frontmatter+mdast+suppression; адаптер шапки-таблицы и сплит коллекций по `### FR-01`) · `ids` (паттерны, индекс с heading-ID, ссылки) · `rules` (встроенные + декларативные кастомные из конфига/паков)
(реестр + словари `src/core/rules/dictionaries.ts`) · `validator` (structural runner, scoring) ·
`semantic` (порт + openai-compatible/anthropic fetch-адаптеры + agent-cli сабпроцесс + кэш) ·
`tracer` · `reporter` (text/json/sarif) · `config` · `prompts` (версионированные промпт-паки).

## MCP

Фабрика `createServer(deps)` без side effects при импорте; отдельный bin `sa-kit-mcp`.
Инструменты: `sa_lint_structural`, `sa_semantic_start`, `sa_semantic_submit`,
`sa_semantic_start_batch`, `sa_semantic_submit_batch`, `sa_list_rules`,
`sa_trace_requirements`, `sa_init_template`. Prompts: `review-requirement`.
Resources: `sa-kit://rules`, `sa-kit://templates/{type}`, `sa-kit://config/schema`.
Read-only, пути ограничены корнем воркспейса, логи только в stderr.
Транспорт — официальный SDK v2 (`@modelcontextprotocol/server`, `src/mcp/server.ts`):
регистрация tools/prompts/resources с Zod-схемами; чистая логика — в `src/mcp/tools.ts`.

## Приватность

`privacy: "local-only"` (дефолт): структурная проверка офлайн; прямой провайдер обязан быть
loopback (Ollama и т.п.), не-loopback endpoint отклоняется. Режим `host` не делает сетевых
вызовов из sa-kit, но модель хоста может быть облачной — это выбор клиента, документируется в tool-ответе.
Сетевой MCP-инструмент `sa_sync_jira` (Jira/YouTrack) проходит через тот же egress-контур
(`assertTrackerUrl`/`fetchJsonGuarded`): при `local-only` только loopback, для облака —
`privacy=standard`; редиректы запрещены, ответ ограничен 2 МБ и таймаутом.
