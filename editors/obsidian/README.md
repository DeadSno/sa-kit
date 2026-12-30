# Obsidian-плагин SA-Kit (F-56.2)

Плагин линтует требования прямо в vault аналитика: `SA-Kit: проверить текущую заметку`
и `SA-Kit: проверить весь vault` через `sa-kit lint … --fail-under N`, статус — Notice.

Сборка:

```bash
cd editors/obsidian
npm install
npm run build   # esbuild -> main.js
```

Скопируйте `manifest.json` + `main.js` в `<vault>/.obsidian/plugins/sa-kit-requirements/`
и включите плагин в настройках Obsidian. Требуется Node >= 22.12 и `sa-kit` в PATH
или локальный `dist/cli/index.js` (настройка `cliPath`). Семантическое ревью —
через MCP/LSP (см. `sa-kit.semanticReview`).
