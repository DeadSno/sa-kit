# Neovim-клиент SA-Kit

[← SA-Kit](../../README.md) · [Редакторы и IDE](../../README.md#редакторы-и-ide) · [LSP в INTEGRATION](../../docs/INTEGRATION.md#lsp-клиенты-neovim-helix-zed-)

Плагин запускает language server `sa-kit-lsp` через `vim.lsp.start` для файлов Markdown и
AsciiDoc и даёт те же возможности, что и LSP в других редакторах:

- диагностики `textDocument/publishDiagnostics` (`SA-STR-*`);
- definition, references, hover;
- quick-fix (`textDocument/codeAction`);
- семантическое ревью через `workspace/executeCommand` `sa-kit.semanticReview`
  (с graceful degradation, если `semantic.mode=off`).

## Требования

- [Node.js](https://nodejs.org/) ≥ 22.12.
- Собранный сервер: `pnpm install && pnpm build` в корне репозитория SA-Kit
  (появится `dist/lsp/server.js`), либо глобальный пакет `npm i -g sa-kit` с бинарём `sa-kit-lsp`.

## Установка (lazy.nvim)

```lua
{
  dir = '/path/to/sa-kit/editors/neovim',
  config = function()
    require('sa-kit').setup({
      cmd = { 'node', '/path/to/sa-kit/dist/lsp/server.js' },
      -- либо при глобальной установке: cmd = { 'sa-kit-lsp' },
    })
  end,
}
```

Путь в `cmd` должен указывать на реальный собранный `dist/lsp/server.js`; по умолчанию плагин
ищет репозиторий в `vim.fn.stdpath('data') .. '/sa-kit'`.

## Команды

| Команда | Действие |
|---|---|
| `:SAKitLint` | Показать диагностики текущего файла |
| `:SAKitCodeAction` | Быстрые исправления и семантические действия |
| `:SAKitSemanticReview` | Семантическое ревью через LSP |

Клиент ищет файлы типов `markdown` и `asciidoc`. Подробности LSP-контракта и конфигурация — в
[`docs/INTEGRATION.md`](../../docs/INTEGRATION.md).

## См. также

[Zed](../zed/README.md) · [JetBrains LSP4IJ](../jetbrains-lsp4ij/README.md) ·
[Obsidian](../obsidian/README.md) · [VS Code](../../vscode-extension/README.md)
