# Aider: конвенция SA-Kit lint

[← Spec-driven конвенции](../README.md) · [SA-Kit](../../README.md)

Подключите [`.aider.conf.yml`](.aider.conf.yml) через поле `lint-cmd` (файл уже содержит
`lint-cmd: "npx -y sa-kit lint specs"`) либо запустите проверку прямо в сессии Aider:

```text
/run npx -y sa-kit lint specs
```

Путь `specs` можно заменить на `docs`, каталог требований или конкретный файл.

## Интерпретация exit-кодов

- `0` — гейт пройден;
- `1` — есть нарушения: исправьте `error` `SA-STR-001…058` или зафиксируйте текущее состояние
  через `--baseline-update`;
- `2` — ошибка конфигурации/IO: не продолжайте реализацию, пока она не устранена.

Семантическое ревью в Aider не встроено: при необходимости используйте MCP- или CLI-канал
SA-Kit ([INTEGRATION](../../docs/INTEGRATION.md)).

См. также [Continue](../continue/README.md) и [остальные конвенции](../README.md).
