# Расширение SA-Kit для Zed

[← SA-Kit](../../README.md) · [Редакторы и IDE](../../README.md#редакторы-и-ide) · [LSP в INTEGRATION](../../docs/INTEGRATION.md#lsp-клиенты-neovim-helix-zed-)

Нативное расширение Zed (id `sa-kit`, language server `sa-kit-lsp`) поверх того же
`dist/lsp/server.js`: диагностики, навигация (definition/references/hover) и quick-fix для
Markdown и AsciiDoc через официальный Zed Extension API.

## Требования и статус сборки

- [Node.js](https://nodejs.org/) ≥ 22.12 и собранный SA-Kit (`pnpm build` в корне: нужен
  `dist/lsp/server.js`, либо бинарь `sa-kit-lsp` в PATH).
- Для сборки WASM-расширения нужен Zed toolchain: Rust с target `wasm32-wasip1` и
  `zed extension dev`. В CI репозитория эти инструменты не установлены — поддерживаемый контракт
  LSP проверяется скриптом `scripts/lsp-physical-test.mjs`.

## Сборка и установка

```bash
cargo build --target wasm32-wasip1 --release
zed extension dev editors/zed
```

После сборки:

```bash
zed extension install path/to/sa-kit-zed.wasm
# или режим разработки:
zed extension dev editors/zed
```

Манифест [`extension.toml`](extension.toml) регистрирует language server `sa-kit-lsp` для языков
Markdown и AsciiDoc; команда запуска и путь к серверу описаны в [`src/lib.rs`](src/lib.rs).

## См. также

[Neovim](../neovim/README.md) · [JetBrains LSP4IJ](../jetbrains-lsp4ij/README.md) ·
[Obsidian](../obsidian/README.md) · [INTEGRATION](../../docs/INTEGRATION.md)
