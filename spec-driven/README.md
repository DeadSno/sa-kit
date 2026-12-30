# Spec-driven конвенции SA-Kit

[← SA-Kit](../README.md) · [Spec Kit и OpenSpec в INTEGRATION](../docs/INTEGRATION.md#spec-kit-и-openspec) · [Расширение Spec Kit](../spec-kit-extension/README.md)

Пакет конвенций для встраивания объективного гейта требований `sa-kit lint` в spec-driven
инструменты, которые не входят в экосистему Spec Kit. Везде используется один и тот же контракт:
exit-коды `0` / `1` / `2` и актуальный диапазон структурных правил `SA-STR-001…056`.

Индекс манифеста — [`manifest.yml`](manifest.yml) (schema `1.0`, 5 конвенций).

## Конвенции

| Конвенция | Файлы | Точка входа |
|---|---|---|
| **BMAD-METHOD** | [`bmad/commands/lint.md`](bmad/commands/lint.md), [`bmad/hooks/after_plan.md`](bmad/hooks/after_plan.md) | команда `/bmad:lint`, хук `after_plan` |
| **Agent OS** | [`agent-os/commands/lint.md`](agent-os/commands/lint.md), [`agent-os/hooks/after_spec.md`](agent-os/hooks/after_spec.md) | команда `lint`, хук `after_spec` |
| **Claude Code** | [`claude-code/skills/sa-kit-lint/SKILL.md`](claude-code/skills/sa-kit-lint/SKILL.md), [`claude-code/hooks/settings.example.json`](claude-code/hooks/settings.example.json) | skill `sa-kit-lint`, хук PostToolUse |
| **Continue** | [`continue/commands.json`](continue/commands.json), [README](continue/README.md) | команда `sa-kit-lint` |
| **Aider** | [`aider/.aider.conf.yml`](aider/.aider.conf.yml), [README](aider/README.md) | `lint-cmd` |

## Общие принципы

- Все конвенции читают конфиг проекта `sa-kit.config.json` и не пишут в файлы без явных
  `--fix` / `--baseline-update`.
- Семантический слой делегируется MCP-инструментам `sa_semantic_start` / `sa_semantic_submit`.
- Интерпретация exit-кодов единая:
  - `0` — гейт пройден;
  - `1` — есть нарушения (исправьте `error` или зафиксируйте текущие через `--baseline-update`);
  - `2` — ошибка конфигурации/IO, реализацию начинать не следует.

Нативное расширение для Spec Kit (`speckit.sa-kit.lint`, хук `after_specify`) лежит в
[`spec-kit-extension/`](../spec-kit-extension/README.md).
