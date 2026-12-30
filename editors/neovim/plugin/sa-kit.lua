--- F-56.1: автостарт SA-Kit LSP для Markdown/AsciiDoc и команды ревью.
local ok, sa_kit = pcall(require, 'sa-kit')
if not ok then
  return
end

local group = vim.api.nvim_create_augroup('sa-kit-lsp', { clear = true })
vim.api.nvim_create_autocmd('FileType', {
  group = group,
  pattern = sa_kit.config.filetypes,
  callback = function(ev)
    sa_kit.start_lsp(ev.buf)
  end,
})
