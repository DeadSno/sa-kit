# JetBrains (LSP4IJ) для SA-Kit (F-56.2)

Дескриптор `plugin.xml` регистрирует `sa-kit-lsp` сервер (`node dist/lsp/server.js`)
для `*.md`/`*.adoc` через LSP4IJ: диагностика, hover, definition/references,
quick-fix и `workspace/executeCommand` `sa-kit.semanticReview` — как в Neovim/Zed.

Установка: соберите `npm run build` в репозитории sa-kit, затем установите плагин
из `plugin.xml` как локальный (`Settings → Plugins → ⚙ → Install Plugin from Disk`)
либо упакуйте Gradle-задачей `buildPlugin` при наличии IntelliJ Platform SDK.
