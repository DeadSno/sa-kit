# GitLab CI/CD component: SA-Kit lint (F-58.1)

Публикуется как отдельный компонент в GitLab (версия тега, например `1.0.0`).
Использование в `.gitlab-ci.yml`:

```yaml
include:
  - component: $CI_SERVER_FQDN/<group>/sa-kit-ci/lint@1.0.0
    inputs:
      paths: "spec/**/*.md"
      fail-under: 70
      privacy: local-only
```

Компонент выдаёт `sa-kit.sarif` (для GitLab SAST / reviewdog) и
`sa-kit-report.json`, а гейт по `--fail-under` падает при score ниже порога.
Секреты в шаблон не записываются — только `SA_KIT_PRIVACY` и параметры `inputs`.
