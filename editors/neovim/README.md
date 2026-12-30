# Neovim-клиент SA-Kit (F-56.1)

Плагин запускает `dist/lsp/server.js` через `vim.lsp.start` для `markdown`/`asciidoc`
и даёт те же возможности, что и LSP в других редакторах: диагностики
`textDocument/publishDiagnostics`, definition/references/hover, quick-fix
(`textDocument/codeAction`) и семантическое ревью (`workspace/executeCommand`
`sa-kit.semanticReview` → graceful degradation при `semantic.mode=off`).

Установка (lazy.nvim):

```lua
{
  dir = '/path/to/sa-kit/editors/neovim',
  config = function()
    require('sa-kit').setup({
      cmd = { 'node', '/path/to/sa-kit/dist/lsp/server.js' },
    })
  end,
}
```

Команды: `:SAKitLint`, `:SAKitCodeAction`, `:SAKitSemanticReview`.
Требуется Node >= 22.12 и собранный `dist/lsp/server.js` (`npm run build`).
