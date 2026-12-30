# Azure DevOps task: SA-Kit lint

[← SA-Kit](../../README.md) · [Непрерывная интеграция](../../README.md#непрерывная-интеграция) · [GitLab и Azure в INTEGRATION](../../docs/INTEGRATION.md#gitlab-ci-и-azure-pipelines-f-353)

Минимальный нативный task для Azure Pipelines: [`task.json`](task.json) + [`index.cjs`](index.cjs).
Генерирует `sa-kit.sarif` в `$(Build.ArtifactStagingDirectory)` и проверяет quality gate
(`failUnder`). Имя задачи — `SA-KitLint@1` (категория Build, версия 1.0.0).

## Пример pipeline

```yaml
steps:
  - task: NodeTool@0
    inputs:
      versionSpec: '22.x'

  - task: SA-KitLint@1
    inputs:
      paths: 'spec/**/*.md'
      failUnder: 70
      privacy: local-only

  - task: PublishBuildArtifacts@1
    condition: always()
    inputs:
      PathtoPublish: '$(Build.ArtifactStagingDirectory)'
      ArtifactName: 'sa-kit'
```

## Входы

| Вход | Обязателен | По умолчанию | Назначение |
|---|---|---|---|
| `paths` | да | `spec/**/*.md` | Пути/glob требований |
| `failUnder` | нет | `70` | Порог score (0–100) |
| `privacy` | нет | `local-only` | `local-only` или `standard` (pickList) |

## Поведение

Рантайм выполняет два прогона:

1. `lint <paths> --format sarif` → `sa-kit.sarif` в каталоге артефактов;
2. `lint <paths> --format json --fail-under <n>` — гейт; при провале задача завершается с кодом `1`.

Код `2` означает ошибку конфигурации/ввода-вывода. Переменная `SA_KIT_PRIVACY` проставляется из
входа `privacy`.

## Локальный прогон и on-prem

По умолчанию вызывается `npx -y sa-kit@0.0.5`. Без интернета или для проверки локальной сборки
задайте `SA_KIT_CLI`:

```bash
# строка с argv (учитываются кавычки):
SA_KIT_CLI="node /abs/path/sa-kit/dist/cli/index.js"
# либо JSON-массив argv (надёжно для путей с пробелами):
SA_KIT_CLI='["node","C:\\path with space\\dist\\cli\\index.js"]'
```

## Упаковка и установка

Упакуйте каталог утилитой [`tfx-cli`](https://github.com/microsoft/tfs-cli)
(`tfx extension create`) и установите полученный `.vsix` в организацию Azure DevOps.

См. также [GitLab component](../gitlab-component/README.md),
[GitHub Action](../../action/README.md) и [azure-pipelines.example.yml](../azure-pipelines.example.yml).
