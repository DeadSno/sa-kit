# SA-Kit для VS Code

Diagnostics по правилам SA-STR-* в Markdown-файлах требований, CodeLens со score
и покрытием AC/TC, статус-бар, команды `SA-Kit: Lint Current File`,
`SA-Kit: Lint Workspace`, `SA-Kit: Review with Host Model` (семантика через
LM-модель хоста, например Copilot; находки валидируются по `evidenceQuote`) и
`SA-Kit: Extract to New Requirement` (выделенный текст — в новое требование),
QuickFix лампочкой у диагностики (frontmatter, скелеты разделов), панель
Diagnostics Explorer в проводнике и definition/hover/references/rename ID.
Конфиг читается из `sa-kit.config.json` рабочей папки; настройки `saKit.preset`,
`saKit.collections`, `saKit.failUnder` переопределяют его в редакторе, а
`saKit.enabled=true` включает расширение и без конфиг-файла (`false` — полностью
выключает; без значения автоматика по наличию `sa-kit.config.json`).

Это один из двух независимых режимов интеграции с VS Code: встроенное расширение
работает in-process (ядро бандлится в `dist/extension.js`) и активируется при
открытии Markdown или наличии `sa-kit.config.json`, линтуя файлы при наличии
конфига или явном `saKit.enabled=true`. Альтернатива — подключить внешний `sa-kit-lsp` через
LSP-клиент (см. раздел LSP в корневом README); оба режима дают одинаковые диагностики
и QuickFix, но расширение не зависит от установленного `sa-kit-lsp` в PATH.

## Разработка

```bash
pnpm install
pnpm build        # tsup → dist/extension.js (ядро бандлится из ../src/core)
pnpm typecheck
pnpm package:vsix # .vsix для установки вручную или публикации
```

Отладка: открыть папку `vscode-extension/` в VS Code и нажать F5 (Extension Development Host).

Публикация: релизный workflow публикует VSIX в Marketplace при заданном `VSCE_PAT`
и в Open VSX при заданном `OVSX_TOKEN` (шаги в `.github/workflows/release.yml`);
локально — `pnpm exec vsce publish` с PAT издателя `deadsno`.
