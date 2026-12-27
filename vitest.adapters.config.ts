import { defineConfig } from 'vitest/config';

// P2-46: отдельный отчёт и пороги для адаптеров доставки (cli/mcp/lsp).
// Ядро по-прежнему гейтится vitest.config.ts (85/70/85/85, без изменений).
// Пороги ниже измеренных 2026-12-27 (lines 26.0 / statements 25.5 / branches 21.0 /
// functions 28.3): cli/index.ts нельзя импортировать без запуска CLI (top-level
// parseAsync), хэндлеры LSP идут через stdio-протокол — их покрывают физические
// скрипты; MCP tools/http/server покрываются unit/integration-тестами.
// Расширение VS Code сюда не входит: оно импортирует модуль `vscode` и проверяется
// typecheck/build в CI job `vscode`.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      reportsDirectory: 'coverage-adapters',
      include: ['src/cli/**/*.ts', 'src/mcp/**/*.ts', 'src/lsp/**/*.ts'],
      thresholds: { lines: 20, statements: 20, branches: 15, functions: 22 },
    },
  },
});
