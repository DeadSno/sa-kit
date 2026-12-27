# Objective gate для agent-steward (F-17)

SA-Kit выступает объективным гейтом: агент не закрывает story, пока `sa-kit lint`
не зелёный для файлов этой истории.

## Контракт

```bash
sa-kit lint spec/us-001.md --format json --baseline .sa-kit-baseline.json
```

| Exit code | Смысл | Действие агента |
|---|---|---|
| `0` | Нет ошибок и score ≥ порога | Можно закрывать story |
| `1` | Есть нарушения или score < порога | Запрещено закрывать; исправить диагностики из JSON |
| `2` | Ошибка конфигурации/ввода | Запрещено закрывать; не интерпретировать как «чисто» |

JSON-отчёт содержит `summary.errors`, `summary.score`, `summary.metrics` и
`files[].diagnostics[]` с `ruleId`, `severity`, `message`, `range`. При включённом
baseline подавляются только известные нарушения; новые блокируют гейт.

Проверка по конкретной истории с трассировкой:

```bash
node scripts/agent-steward-gate.mjs --path spec/us-001.md --config sa-kit.config.json
```

Скрипт запускает собранный `dist/cli/index.js`, разбирает JSON, проверяет exit code
и выводит перечень блокирующих правил (формат, пригодный для агента).

## Общий формат rule-pack

`PackFileSchema` (`src/core/config/index.ts`) — общий контракт:
`{ name?, rules: [{ id: SA-CUS-NNN, title, kind: pattern|required-heading, pattern, message, severity, types? }] }`.
Пак подключается через `packs: ["..."]` в `sa-kit.config.json`; ReDoS-гвард
(`assertSafePattern`) обязателен для обоих потребителей.
