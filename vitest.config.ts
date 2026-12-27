import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/core/**/*.ts'],
      exclude: ['src/core/index.ts'],
      // P2-8: coverage-гейт чуть ниже текущих значений (lines 91.8 / branches 73.7 на 2026-12-27).
      thresholds: { lines: 85, statements: 85, branches: 70, functions: 85 },
    },
  },
});
