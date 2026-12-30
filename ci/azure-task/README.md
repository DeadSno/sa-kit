# Azure DevOps task: SA-Kit lint (F-58.1)

`task.json` + `index.cjs` — минимальный нативный task для Azure Pipelines:
генерирует `sa-kit.sarif` в `$(Build.ArtifactStagingDirectory)` и проверяет
quality gate (`failUnder`). Для сборки расширения упакуйте каталог утилитой
`tfx extension create` и установите в организацию.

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

Для локального прогона без npx задайте `SA_KIT_CLI="node <path>/dist/cli/index.js"`.
