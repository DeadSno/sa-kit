--- F-56.1: Neovim-клиент SA-Kit поверх LSP (диагностика, навигация, quick-fix, семантика).
local M = {}

M.SEMANTIC_REVIEW_COMMAND = 'sa-kit.semanticReview'

local defaults = {
  -- По умолчанию запускаем собранный LSP-сервер из корня репозитория sa-kit;
  -- можно переопределить.cmd = { 'sa-kit-lsp' } при глобальной установке.
  cmd = { 'node', vim.fn.stdpath('data') .. '/sa-kit/dist/lsp/server.js' },
  filetypes = { 'markdown', 'asciidoc' },
  root_dir = function(fname)
    return vim.fn.getcwd()
  end,
}

M.config = vim.tbl_deep_extend('force', {}, defaults)

function M.setup(opts)
  M.config = vim.tbl_deep_extend('force', M.config, opts or {})
  return M.config
end

--- Запустить LSP-сервер SA-Kit для текущего буфера (если не запущен).
function M.start_lsp(bufnr)
  bufnr = bufnr or vim.api.nvim_get_current_buf()
  local clients = vim.lsp.get_clients({ name = 'sa-kit-lsp', bufnr = bufnr })
  if #clients > 0 then
    return clients[1].id
  end
  return vim.lsp.start({
    name = 'sa-kit-lsp',
    cmd = M.config.cmd,
    filetypes = M.config.filetypes,
    root_dir = M.config.root_dir(vim.api.nvim_buf_get_name(bufnr)),
    on_attach = M.on_attach,
  })
end

function M.on_attach(_, bufnr)
  vim.api.nvim_buf_create_user_command(bufnr, 'SAKitSemanticReview', function()
    M.semantic_review(bufnr)
  end, { desc = 'SA-Kit: semantic review через LSP executeCommand' })
  vim.api.nvim_buf_create_user_command(bufnr, 'SAKitCodeAction', function()
    vim.lsp.buf.code_action({ context = { only = { 'quickfix', M.SEMANTIC_REVIEW_COMMAND } } })
  end, { desc = 'SA-Kit: быстрые исправления и семантика' })
  vim.api.nvim_buf_create_user_command(bufnr, 'SAKitLint', function()
    M.lint()
  end, { desc = 'SA-Kit: показать диагностики текущего файла' })
end

function M.semantic_review(bufnr)
  local client_id = M.start_lsp(bufnr)
  if not client_id then
    vim.notify('sa-kit: LSP-сервер не запущен', vim.log.levels.WARN)
    return
  end
  local uri = vim.uri_from_bufnr(bufnr or vim.api.nvim_get_current_buf())
  vim.lsp.buf_execute_command({
    command = M.SEMANTIC_REVIEW_COMMAND,
    arguments = { { uri = uri } },
  })
end

function M.lint()
  local file = vim.fn.expand('%:p')
  local out = vim.fn.systemlist({ 'npx', '-y', 'sa-kit@0.0.5', 'lint', file })
  vim.notify(table.concat(out, '\n'), vim.log.levels.INFO)
end

return M
