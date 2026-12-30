# Расширение SA-Kit для Spec Kit

[← SA-Kit](../README.md) · [Spec-driven конвенции](../spec-driven/README.md) · [Spec Kit и OpenSpec](../docs/INTEGRATION.md#spec-kit-и-openspec)

Расширение [Spec Kit](https://github.com/github/spec-kit) (schema `1.0`, id `sa-kit`, версия
`0.0.5`) добавляет объективный quality-гейт требований перед `/speckit.plan` и
`/speckit.implement`: команда `speckit.sa-kit.lint` и опциональный хук `after_specify`.

## Состав

- [`extension.yml`](extension.yml) — манифест: команда `speckit.sa-kit.lint`, хук
  `after_specify` (priority `10`, optional).
- [`commands/lint.md`](commands/lint.md) — описание команды; вызывает
  `sa-kit lint --preset speckit`.
- [`config/sa-kit-config.template.yml`](config/sa-kit-config.template.yml) — информационный
  шаблон (без ключей): пресет всегда `speckit`, пути и опции передаются аргументами команды,
  правила — из `sa-kit.config.json` проекта.

## Установка локально

```bash
specify extension add --from ./spec-kit-extension
```

Затем в проекте Spec Kit:

```text
/speckit.sa-kit.lint specs/001-feature
```

Хук `after_specify` после генерации спецификации спросит о запуске проверки
(«Проверить spec.md линтером SA-Kit?»).

## Контракт

Манифест соответствует формату Spec Kit Extensions (schema `1.0`): id `sa-kit`, команда
`speckit.sa-kit.lint`, опциональный хук `after_specify`. Структура и содержимое проверяются
юнит-тестом `tests/unit/spec-kit-extension.test.ts`.

Для инструментов вне экосистемы Spec Kit (BMAD, Agent OS, Claude Code, Continue, Aider) есть
отдельный пакет конвенций — [`spec-driven/`](../spec-driven/README.md).
