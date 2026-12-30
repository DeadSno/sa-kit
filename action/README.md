# GitHub Action: SA-Kit lint

[← Назад к README](../README.md) · [Интеграция в CI](../docs/INTEGRATION.md#github-action) · [Все CI-варианты](../README.md#непрерывная-интеграция)

Composite-action для прогона `sa-kit lint` в GitHub Actions: структурные проверки требований,
SARIF для code scanning, GitHub Check Run с аннотациями, комментарий с итогом в PR и
уведомление в Slack.

## Быстрый пример

```yaml
name: Requirements gate
on:
  pull_request:
  push:
    branches: [main]

jobs:
  sa-kit:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write   # для загрузки SARIF
      pull-requests: write     # только для comment-on-pr
    steps:
      - uses: actions/checkout@v4
      - uses: DeadSno/sa-kit/action@v0.0.5
        with:
          paths: 'spec/**/*.md'
          preset: zooticket     # необязательно
          fail-under: '80'
```

> Action проверяет файлы из рабочего дерева, поэтому перед ним нужен `actions/checkout`.

Для SARIF в GitHub code scanning обязательны права:

```yaml
permissions:
  contents: read
  security-events: write
```

Для PR-комментария (`comment-on-pr: 'true'`, работает только с `format: sarif`) дополнительно:

```yaml
permissions:
  pull-requests: write
```

Для Check Run с аннотациями из SARIF (`checks: 'true'`, работает только с `format: sarif`):

```yaml
permissions:
  checks: write
```

Сбой Checks API не валит lint-гейт (шаг `continue-on-error`): PR-комментарий и SARIF остаются
независимыми каналами.

## Входы

| Вход | По умолчанию | Назначение |
|---|---|---|
| `paths` | `''` (include из `sa-kit.config.json`) | Пути/глобы требований; несколько строк — по одной на строку |
| `version` | `0.0.5` | Версия пакета `sa-kit` из npm (независимо от тега action) |
| `format` | `sarif` | Формат отчёта: `sarif\|text\|json\|html\|badge\|csv` |
| `fail-under` | `''` (порог из конфига) | Порог score для падения шага |
| `preset` | `''` | Пресет конвенций: `zooticket\|speckit\|openspec\|gost` |
| `collections` | `'false'` | Режим документов-коллекций |
| `upload-sarif` | `'true'` | Загрузить SARIF в code scanning (только при `format: sarif`) |
| `tarball` | `''` | Путь к локальному `.tgz` пакета (приоритет над `version`, для тестов монорепо) |
| `baseline` | `''` | Файл baseline нарушений (`--baseline`): падают только новые |
| `comment-on-pr` | `'false'` | Комментарий с итогом lint в PR (нужны `format: sarif` и `pull-requests: write`) |
| `checks` | `'false'` | Создавать/обновлять GitHub Check Run с аннотациями из SARIF (батчи ≤50; нужны `format: sarif` и `checks: write`) |
| `post-to-slack` | `'false'` | Отправить итог lint в Slack (нужен `format: sarif`) |
| `slack-webhook-url` | `''` | Webhook URL для `post-to-slack` — передавайте из секрета вызывающего workflow, не литералом |

## Замечания

- Вход `version` по умолчанию равен `0.0.5` — указывайте нужную версию npm-пакета явно при обновлениях.
- Корневой `action.yml` и `action/action.yml` идентичны (проверяется `action-physical-test.mjs`);
  для листинга в GitHub Marketplace манифест должен лежать в корне репозитория.
- Action устанавливает Node 22 и запускает `npx -y sa-kit@<version> lint`.
- Другие CI: [GitLab component](../ci/gitlab-component/README.md) и
  [Azure DevOps task](../ci/azure-task/README.md), готовые
  [gitlab-ci.example.yml](../ci/gitlab-ci.example.yml) и
  [azure-pipelines.example.yml](../ci/azure-pipelines.example.yml).
