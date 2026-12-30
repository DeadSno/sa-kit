# Aider: SA-Kit lint convention

Подключите `.aider.conf.yml` (поле `lint-cmd`) или выполните в сессии:

```
/run npx -y sa-kit lint specs
```

Интерпретация exit-кодов: `0` — гейт пройден; `1` — нарушения (исправьте `error`
`SA-STR-001…056` или зафиксируйте через `--baseline-update`); `2` — ошибка
конфигурации/IO, не продолжать реализацию.
