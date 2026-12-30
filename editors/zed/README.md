# Zed-расширение SA-Kit (F-56.1)

Исходник расширения поверх `sa-kit lsp` (`dist/lsp/server.js`): диагностики,
навигация и quick-fix для Markdown/AsciiDoc через официальный Zed Extension API.

Сборка WASM требует Zed toolchain (`cargo build --target wasm32-wasip1 --release`
и `zed extension dev`); в CI репозитория эти инструменты не установлены —
поддерживаемый контракт LSP проверяется `scripts/lsp-physical-test.mjs`.

Установка после сборки: `zed extension install path/to/sa-kit-zed.wasm` или
`zed extension dev editors/zed`.
