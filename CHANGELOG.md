# Changelog

Формат: закрытые задачи и уже реализованные/проверенные пункты. Открытые дефекты —
в [`ROADMAP.md`](ROADMAP.md). В текущем проходе код не изменялся: ниже зафиксировано
состояние ветки `dev` (`88b5739`, релиз `0.0.2`) по итогам сверки с аудитом.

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
