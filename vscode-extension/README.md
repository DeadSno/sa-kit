# SA-Kit для VS Code

Diagnostics по правилам SA-STR-* в Markdown-файлах требований, CodeLens со score,
статус-бар, команды `SA-Kit: Lint Current File` и `SA-Kit: Lint Workspace`,
QuickFix лампочкой у диагностики (frontmatter, скелеты разделов).
Конфиг читается из `sa-kit.config.json` рабочей папки; настройки `saKit.preset`,
`saKit.collections`, `saKit.failUnder` переопределяют его в редакторе.

## Разработка

```bash
pnpm install
pnpm build        # tsup → dist/extension.js (ядро бандлится из ../src/core)
pnpm typecheck
pnpm package:vsix # .vsix для установки вручную или публикации
```

Отладка: открыть папку `vscode-extension/` в VS Code и нажать F5 (Extension Development Host).

Публикация в Marketplace — `pnpm exec vsce publish` с PAT издателя `deadsno` (не автоматизирована).
