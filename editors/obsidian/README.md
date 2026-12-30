# Плагин SA-Kit для Obsidian

[← SA-Kit](../../README.md) · [Редакторы и IDE](../../README.md#редакторы-и-ide) · [INTEGRATION](../../docs/INTEGRATION.md)

Плагин (id `sa-kit-requirements`, desktop-only) линтует требования прямо в vault аналитика.
Команды палитры:

- **SA-Kit: проверить текущую заметку** (`sa-kit-lint-current`);
- **SA-Kit: проверить весь vault** (`sa-kit-lint-vault`).

Прогон выполняется через `sa-kit lint … --fail-under N`, результат показывается уведомлением
Notice; семантическое ревью доступно через MCP/LSP (`sa-kit.semanticReview`).

## Требования

- Obsidian ≥ 1.4.0 (только Desktop).
- [Node.js](https://nodejs.org/) ≥ 22.12.
- `sa-kit` в PATH (глобальная установка или `npx`) либо собранный локальный
  `dist/cli/index.js` — путь к нему задаётся в настройке `cliPath`.

## Сборка

```bash
cd editors/obsidian
npm install
npm run build   # esbuild: src/main.ts → main.js (CJS, platform=node)
```

## Установка в vault

Скопируйте `manifest.json` и собранный `main.js` в папку

```text
<vault>/.obsidian/plugins/sa-kit-requirements/
```

затем включите плагин в **Settings → Community plugins**.

## См. также

[Neovim](../neovim/README.md) · [Zed](../zed/README.md) ·
[JetBrains LSP4IJ](../jetbrains-lsp4ij/README.md) · [VS Code](../../vscode-extension/README.md)
