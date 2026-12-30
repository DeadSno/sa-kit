# Spec-driven конвенции SA-Kit (F-59)

Пакет конвенций линтования спецификаций по образцу [`spec-kit-extension/`](../spec-kit-extension/README.md):
одинаковый объективный гейт `sa-kit lint` (exit `0`/`1`/`2`, правила `SA-STR-001…055`)
для инструментов, не входящих в экосистему Spec Kit.

| Конвенция | Файлы | Точка входа |
|---|---|---|
| BMAD-METHOD | `bmad/commands/lint.md`, `bmad/hooks/after_plan.md` | `/bmad:lint`, хук `after_plan` |
| Agent OS | `agent-os/commands/lint.md`, `agent-os/hooks/after_spec.md` | lint, хук `after_spec` |
| Claude Code | `claude-code/skills/sa-kit-lint/SKILL.md`, `claude-code/hooks/settings.example.json` | skill `sa-kit-lint`, PostToolUse |
| Continue | `continue/commands.json`, `continue/README.md` | команда `sa-kit-lint` |
| Aider | `aider/.aider.conf.yml`, `aider/README.md` | `lint-cmd` |

Индекс манифеста — `manifest.yml`. Все конвенции читают конфиг проекта
`sa-kit.config.json`, ничего не пишут без явного `--fix`/`--baseline-update` и
передают семантический слой в MCP `sa_semantic_start`/`sa_semantic_submit`.
