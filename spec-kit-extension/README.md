# SA-Kit extension for Spec Kit

Расширение Spec Kit (schema 1.0) добавляет quality-гейт требований перед
`/speckit.plan` и `/speckit.implement`.

## Состав

- `extension.yml` — манифест (`speckit.sa-kit.lint`, hook `after_specify`).
- `commands/lint.md` — команда `speckit.sa-kit.lint` (вызывает `sa-kit lint --preset speckit`).
- `config/sa-kit-config.template.yml` — информационный шаблон (без ключей: пресет всегда `speckit`, пути/опции — аргументы команды, правила — `sa-kit.config.json` проекта).

## Установка локально

```bash
specify extension add --from ./spec-kit-extension
# затем в проекте Spec Kit:
/speckit.sa-kit.lint specs/001-feature
```

Манифест соответствует формату Spec Kit Extensions (schema 1.0): id `sa-kit`,
команда `speckit.sa-kit.lint`, hook `after_specify` (optional). Проверка структуры —
unit-тест `tests/unit/spec-kit-extension.test.ts`.
