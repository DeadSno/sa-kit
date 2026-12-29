# GitHub Action: SA-Kit lint

```yaml
- uses: DeadSno/sa-kit/action@v0.0.5-alpha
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

Вход `version` по умолчанию `0.0.5-alpha` — указывайте версию пакета из npm явно при обновлениях.

## Входы

| Вход | По умолчанию | Назначение |
|---|---|---|
| `paths` | `''` (include из `sa-kit.config.json`) | Пути/глобы требований; несколько строк — по одной на строку |
| `version` | `0.0.5-alpha` | Версия `sa-kit` из npm |
| `format` | `sarif` | Формат отчёта: `sarif|text|json|html|badge|csv` |
| `fail-under` | `''` (порог из конфига) | Порог score для падения шага |
| `preset` | `''` | Пресет конвенций: `zooticket|speckit|openspec|gost` |
| `collections` | `'false'` | Режим документов-коллекций |
| `upload-sarif` | `'true'` | Загрузить SARIF в code scanning (только при `format: sarif`) |
| `tarball` | `''` | Путь к локальному `.tgz` пакета (приоритет над `version`, для тестов) |
| `baseline` | `''` | Файл baseline нарушений (`--baseline`): падают только новые |
| `comment-on-pr` | `'false'` | Комментарий с итогом lint в PR (нужен `format: sarif` и `pull-requests: write`) |
| `post-to-slack` | `'false'` | Отправить итог lint в Slack (нужен `format: sarif`) |
| `slack-webhook-url` | `''` | Webhook URL для `post-to-slack` — передавайте из секрета вызывающего workflow, не литералом |

Корневой `action.yml` и `action/action.yml` идентичны (проверяется action-physical-тестом); Marketplace требует файл в корне репозитория.
