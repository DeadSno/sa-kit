#!/usr/bin/env node
/** Генерирует schemas/sa-kit.schema.json из Zod-схемы конфига (pnpm build && node scripts/generate-schema.mjs). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configToJsonSchema } from '../dist/index.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(repoRoot, 'schemas');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, 'sa-kit.schema.json');
writeFileSync(outPath, `${JSON.stringify(configToJsonSchema(), null, 2)}\n`, 'utf8');
console.log(`schema: ${outPath}`);
