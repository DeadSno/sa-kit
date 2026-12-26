# GitHub Action: SA-Kit lint

```yaml
- uses: DeadSno/sa-kit/action@v0.0.2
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

Вход `version` по умолчанию `0.0.2` — указывайте версию пакета из npm явно при обновлениях.
