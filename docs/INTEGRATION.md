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

## CLI-агент как семантический провайдер (без MCP)

В `sa-kit.config.json`:

```json
{ "semantic": { "mode": "agent", "command": "opencode", "args": ["run"] } }
```

Промпт подаётся в stdin, из stdout ожидается JSON со схемой findings; таймаут — `semantic.timeoutMs`.

## Прямой API (CI)

Ключ — только через env. Совместимо с OpenAI, DeepSeek, OpenRouter, Ollama (локально):

```bash
SA_KIT_LLM_API_KEY=... SA_KIT_LLM_BASE_URL=https://api.deepseek.com SA_KIT_LLM_MODEL=deepseek-chat \
  npx sa-kit lint --semantic direct
```
