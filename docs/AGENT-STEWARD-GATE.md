# Objective gate для agent-steward (F-17, контракт F-60.1)

> [← README](../README.md) · [Индекс документации](README.md) · [INTEGRATION](INTEGRATION.md)

SA-Kit выступает **объективным гейтом качества требований** для coding-агентов:
агент не закрывает story, пока `sa-kit lint` не зелёный для файлов этой истории,
а steward-гейт принимает `scan`-результаты SA-Kit как критерий допуска к закрытию.
Это **двусторонний контракт**:

1. **SA-Kit → agent/steward**: детерминированный объективный отчёт (exit code +
   JSON с диагностиками/метриками/скан-результатом), без субъективной
   оценки «достаточно ли хорошо»; гейт не подменяет ревью или архитектурное решение.
2. **Agent/steward → SA-Kit**: передаёт путь(и) файлов истории, конфиг и baseline,
   интерпретирует только `exit 0` как допуск; `exit 1/2` блокирует закрытие story
   и требует исправления диагностик (или ошибок ввода), а не «обхода» гейта.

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
и выводит перечень блокирующих правил (формат, пригодный для агента):

```json
{ "gate": "pass|blocked", "exitCode": 0|1, "score": 97, "errors": 0, "blocking": [] }
```

`gate=pass` возможен только при `exitCode=0`; при ошибке конфигурации/script-сбое
скрипт возвращает `{"gate":"blocked","reason":"config-error"}` и exit 2. Steward
принимает этот `scan`-результат как критерий допуска: `pass` → закрытие story
разрешено; `blocked` → запрещено до исправления. Пример связки в CI:

```bash
npm run build
node scripts/agent-steward-gate.mjs --path spec/us-001.md --config sa-kit.config.json
```

Физический сценарий связки (зелёный и блокирующий кейсы) — в
`scripts/cli-physical-test.mjs` (F-60.2).

## Эталонный цикл починки (F-93.2)

`node scripts/repair-loop.mjs --path <файл|каталог> [--config <path>] [--max-iterations 3] [--max-fixes 10]`
повторяет `lint → sa_plan_fixes → sa_apply_fix → re-lint` не более 3 итераций
(правки идут только через MCP `sa_apply_fix` с `docHash`, TOCTOU-защита) и в конце
прогоняет объективный гейт `agent-steward-gate.mjs`; exit 0 — только при `gate=pass`.
Конвенции для AGENTS.md, Cursor, Copilot, Windsurf, Cline и Gemini CLI перечислены в
[`spec-driven/manifest.yml`](../spec-driven/manifest.yml) (11 конвенций); физический
прогон цикла и валидация манифеста — `scripts/repair-loop-physical-test.mjs`.

## Общий формат rule-pack

`PackFileSchema` (`src/core/config/index.ts`) — общий контракт:
`{ name?, rules: [{ id: SA-CUS-NNN, title, kind: pattern|required-heading|required-field|required-section|section-order|money-consistency|field-pattern|value-range|required-relation|cross-doc|graph-policy, pattern?, field?, unit?, allowTextMentions?, relation?, targetPattern?, direction?, minCount?, maxCount?, forbidCycles?, message, severity, types? }] }`
(`field` обязателен для `required-field`/`field-pattern`, `unit` — для `value-range`, `pattern` не требуется для `money-consistency`; `types` ограничивает правило типами
`user-story|use-case|prd|nfr` — см. каталог [`PACKS.md`](PACKS.md)).
Пак подключается через `packs: ["..."]` в `sa-kit.config.json`; ReDoS-гвард
(`assertSafePattern`) обязателен для обоих потребителей.
