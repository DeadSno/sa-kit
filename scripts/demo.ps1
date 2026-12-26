# SA-Kit demo — сценарий для записи терминала (asciinema / OBS / GIF-capture).
# Предусловие: pnpm build. Запуск: pwsh -File scripts/demo.ps1
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..')

if (-not (Test-Path 'dist/cli/index.js')) {
  Write-Host 'Сначала соберите проект: pnpm build' -ForegroundColor Red
  exit 2
}

function Step($title) {
  Write-Host ''
  Write-Host "=== $title ===" -ForegroundColor Cyan
}

Step '1. Хорошее требование проходит линтер (score 100)'
node dist/cli/index.js lint spec/examples/good/auth-login.md

Step '2. Плохое требование: ошибки с позициями и ruleId (exit 1 — ожидаемо)'
node dist/cli/index.js lint spec/examples/bad/auth-login.md
Write-Host "(exit=$LASTEXITCODE — так задумано: ошибки блокируют CI)" -ForegroundColor DarkGray

Step '3. Живой корпус ZooTicket (US-001, FR-01, UC-OP-01) с предупреждением словаря'
node dist/cli/index.js lint spec/examples/portfolio

Step '4. Трассировка требование → тесты, включая TC-документы'
node dist/cli/index.js trace . --include-docs --fail-under-coverage 50

Step '5. Физический тест LSP: реальный процесс по stdio'
node scripts/lsp-physical-test.mjs

Step 'Готово: SA-Kit — CLI + MCP + LSP на одном ядре'
