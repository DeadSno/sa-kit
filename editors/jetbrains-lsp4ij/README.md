# JetBrains (LSP4IJ) для SA-Kit

[← SA-Kit](../../README.md) · [Редакторы и IDE](../../README.md#редакторы-и-ide) · [LSP в INTEGRATION](../../docs/INTEGRATION.md#lsp-клиенты-neovim-helix-zed-)

Дескриптор [`plugin.xml`](plugin.xml) (id `com.deadsno.sakit.lsp4ij`) регистрирует language server
`sa-kit-lsp` (`node dist/lsp/server.js`) для файлов `*.md` и `*.adoc` через плагин
[LSP4IJ](https://github.com/redhat-developer/lsp4ij). Доступны диагностика, hover,
definition/references, quick-fix и `workspace/executeCommand` `sa-kit.semanticReview` — как в
Neovim и Zed.

## Требования

- JetBrains IDE сборки 231+ (2023.1 и новее).
- Установленный плагин **LSP4IJ** (`com.redhat.devtools.lsp4ij`).
- [Node.js](https://nodejs.org/) ≥ 22.12 и собранный SA-Kit: `pnpm install && pnpm build`
  в корне репозитория (должен существовать `dist/lsp/server.js`).

## Установка

1. Соберите SA-Kit в корне репозитория.
2. Подключите локальный плагин через **Settings → Plugins → ⚙ → Install Plugin from Disk**
   (выберите собранный ZIP плагина; при разработке — дескриптор `plugin.xml`).
3. Либо упакуйте плагин Gradle-задачей `buildPlugin` при наличии IntelliJ Platform SDK.

В настройках LSP4IJ при необходимости замените относительную команду
`node dist/lsp/server.js` на абсолютный путь к `dist/lsp/server.js` или на глобальный бинарь
`sa-kit-lsp`.

## См. также

[Neovim](../neovim/README.md) · [Zed](../zed/README.md) · [Obsidian](../obsidian/README.md) ·
[INTEGRATION](../../docs/INTEGRATION.md)
