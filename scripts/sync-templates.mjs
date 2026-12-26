#!/usr/bin/env node
/**
 * Синхронизирует templates/*.md с TEMPLATES/TARGET_TEMPLATES из собранного ядра
 * (единственный источник правды — TS). Запуск: pnpm build && node scripts/sync-templates.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { TEMPLATES } = await import(new URL('../dist/index.js', import.meta.url).href);

const dir = join(repoRoot, 'templates');
mkdirSync(dir, { recursive: true });
let changed = 0;
for (const [name, content] of Object.entries(TEMPLATES)) {
  const path = join(dir, `${name}.md`);
  const current = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (current !== content) {
    writeFileSync(path, content, 'utf8');
    changed++;
    console.log(`обновлён templates/${name}.md`);
  }
}
console.log(`sync-templates: изменено ${changed}`);
