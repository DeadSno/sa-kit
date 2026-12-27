# GitHub Action: SA-Kit lint

```yaml
- uses: DeadSno/sa-kit/action@v0.0.3
  with:
    paths: 'spec/**/*.md'
    preset: zooticket   # опционально
```

Для SARIF в code scanning нужны права:

```yaml
permissions:
  contents: read
  security-events: write
```

Для PR-комментария (`comment-on-pr: 'true'`, нужен формат `sarif`) дополнительно
требуется доступ на запись комментариев:

```yaml
permissions:
  pull-requests: write
```

Вход `version` по умолчанию `0.0.3` — указывайте версию пакета из npm явно при обновлениях.
