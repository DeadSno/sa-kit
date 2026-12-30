# GitLab CI/CD component: SA-Kit lint

[← SA-Kit](../../README.md) · [Непрерывная интеграция](../../README.md#непрерывная-интеграция) · [GitLab и Azure в INTEGRATION](../../docs/INTEGRATION.md#gitlab-ci-и-azure-pipelines-f-353)

Нативный [GitLab CI/CD component](https://docs.gitlab.com/ee/ci/components/) для прогона
`sa-kit lint`: два прохода (SARIF-отчёт и JSON-гейт по score), артефакты `sa-kit.sarif` и
`sa-kit-report.json`, приватность `local-only` по умолчанию.

## Использование

Компонент описан в [`template.yml`](template.yml) и публикуется как отдельный каталог компонентов
(тег компонента, например `1.0.0`, не связан с версией npm-пакета `sa-kit`).

```yaml
include:
  - component: $CI_SERVER_FQDN/<group>/sa-kit-ci/lint@1.0.0
    inputs:
      paths: "spec/**/*.md"
      fail-under: 70
      privacy: local-only
```

## Входы (`spec.inputs`)

| Вход | Тип | По умолчанию | Назначение |
|---|---|---|---|
| `paths` | string | `spec/**/*.md` | Пути/глобы требований |
| `fail-under` | number | `70` | Порог `summary.score` для гейта |
| `privacy` | string | `local-only` | Контур приватности: `local-only` / `standard` |
| `image` | string | `node:22` | Образ с Node ≥ 22.12 |
| `version` | string | `0.0.5` | Версия `sa-kit` в `npx -y sa-kit@<version>` |

## Что делает job `sa-kit:lint`

1. Прогон `lint --format sarif` записывает `sa-kit.sarif` (ошибки линта не валят этот шаг —
   используется `|| true`, чтобы SARIF всегда был доступен).
2. Прогон `lint --format json --fail-under <n>` записывает `sa-kit-report.json` и является
   основным гейтом: при score ниже порога job падает.
3. Оба файла сохраняются как артефакты (`when: always`).
4. Job запускается для merge request pipeline и для default-ветки.

В шаблон не записываются секреты: задаётся только `SA_KIT_PRIVACY` из входа `privacy` и параметры
`inputs`. SARIF можно скормить GitLab SAST / reviewdog.

## Без публикации компонента

Если каталог компонентов ещё не настроен, используйте обычный пример job-ов
[`ci/gitlab-ci.example.yml`](../gitlab-ci.example.yml) — он делает то же самое через `script:`.

См. также [Azure DevOps task](../azure-task/README.md),
[GitHub Action](../../action/README.md) и [INTEGRATION](../../docs/INTEGRATION.md).
