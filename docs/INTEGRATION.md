# Подключение SA-Kit к AI-клиентам

Общее: MCP-сервер запускается как `sa-kit-mcp` (stdio). После публикации в npm —
`npx -y sa-kit-mcp`; из исходников — `node dist/mcp/server.js`.

## OpenCode (`opencode.json` в корне вашего проекта)

```json
{
  "mcp": {
    "sa-kit": { "type": "local", "command": ["npx", "-y", "sa-kit-mcp"], "enabled": true }
  }
}
```

## Cursor (`.cursor/mcp.json`)

```json
{ "mcpServers": { "sa-kit": { "command": "npx", "args": ["-y", "sa-kit-mcp"] } } }
```

Рекомендуемое правило `.cursor/rules/sa-kit.mdc`:

```markdown
Перед завершением пользовательской истории вызови sa_lint_structural,
затем sa_semantic_start и проверь результат через sa_semantic_submit.
Не выдумывай ID требований: формат US-042, как в существующих файлах.
```

## Claude Desktop / DeepSeek-harness / любой MCP-клиент

```json
{ "mcpServers": { "sa-kit": { "command": "npx", "args": ["-y", "sa-kit-mcp"] } } }
```

## Пакетная семантика хоста (MCP)

До 10 документов за один проход: `sa_semantic_start_batch {paths}` →
промпт по всем документам → `sa_semantic_submit_batch {documents: [{path, findings}]}`
(валидация цитат по каждому документу, общий отчёт). Поле `replacement` в finding
сохраняется как `suggestion` и попадает в SARIF как `fixes[]`.

## Baseline и автофиксы (CLI)

```bash
npx sa-kit lint spec/**/*.md --baseline-update   # зафиксировать текущие нарушения
npx sa-kit lint spec/**/*.md --baseline          # падают только новые нарушения
npx sa-kit lint spec/**/*.md --fix               # скелеты frontmatter/критериев/негатива
```

Baseline по умолчанию — `.sa-kit-baseline.json` в корне (fingerprints нарушений), коммитится в репозиторий; каталог `.sa-kit/` при этом остаётся игнорируемым (кэш семантики).

## GitHub Action

Готовый composite-action лежит в каталоге `action/` этого репозитория:

```yaml
permissions:
  contents: read
  security-events: write
steps:
  - uses: DeadSno/sa-kit/action@v0.0.2
    with:
      paths: 'spec/**/*.md'
      preset: zooticket
```

SARIF по умолчанию загружается в code scanning, нарушения видны аннотациями в PR.

## Spec Kit и OpenSpec

SA-Kit ставится quality-гейтом перед генерацией: `/speckit.specify` сначала поедает
требования — прогоните `sa-kit lint` по входным FR/US до этого шага.
Пресеты `speckit`/`openspec` отключают ID/AC-правила под их форматы артефактов
(остаются словарь, триада EN и проверка ссылок), шаблоны создаются так:

```bash
npx sa-kit init --target speckit --dir specs/my-feature
npx sa-kit init --target openspec --dir openspec/specs/my-capability
npx sa-kit lint specs/my-feature --preset speckit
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
  filetypes = { "markdown" },
  root_markers = { "sa-kit.config.json", ".git" },
  init_options = { preset = "zooticket" }, -- опционально
}
vim.lsp.enable("sa-kit")
```

## CLI-агент как семантический провайдер (без MCP)

В `sa-kit.config.json`:

```json
{ "semantic": { "mode": "agent", "command": "opencode", "args": ["run"] } }
```

Промпт подаётся в stdin, из stdout ожидается JSON со схемой findings; таймаут — `semantic.timeoutMs`.

## Прямой API (CI)

Ключ — только через env. По умолчанию действует `privacy: "local-only"`: разрешены только
`localhost`, `127.0.0.1` и `::1` без `userinfo`, а HTTP-редиректы (`3xx`) отклоняются, чтобы
запрос не ушёл на внешний хост; для облачных API задайте `privacy: "standard"` или
`SA_KIT_PRIVACY=standard`. Совместимо с OpenAI, DeepSeek, OpenRouter, Ollama (локально):

```bash
SA_KIT_PRIVACY=standard SA_KIT_LLM_API_KEY=... SA_KIT_LLM_BASE_URL=https://api.deepseek.com SA_KIT_LLM_MODEL=deepseek-chat \
  npx sa-kit lint --semantic direct
```

## Синхронизация с трекерами (сетевой MCP-инструмент)

`sa_sync_jira` (`tracker: "jira" | "youtrack"`, `syncMode: "push" | "pull" | "bidirectional"`)
выполняет внешние REST-вызовы через тот же egress-контур, что и семантика: таймаут, лимит
ответа 2 МБ, запрет редиректов, только `https` или loopback. При `privacy: "local-only"`
внешний трекер отклоняется (допускается только loopback-стаб); для облачного Jira/YouTrack
нужен `privacy: "standard"` и креды в env (`JIRA_BASE_URL`/`JIRA_EMAIL`/`JIRA_API_TOKEN`
или `YOUTRACK_BASE_URL`/`YOUTRACK_TOKEN`). Push идемпотентен: существующие issue
обновляются по заголовку, новые создаются.
