import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'dist/browser/sa-kit-browser.global.js');
const dst = resolve(root, 'docs/site/assets/sa-kit-browser.global.js');
const code = readFileSync(src, 'utf8');

// Граница браузерного контракта: ни одного статического Node-импорта.
const nodeImport =
  /(?:from\s*["']|import\s*["']|require\()["']?(?:node:)?(?:fs|path|crypto|zlib|child_process|module|string_decoder|os|url|util|events|buffer|assert)(?:["'/]|$)/;
if (nodeImport.test(code)) {
  const m = nodeImport.exec(code);
  throw new Error(`Браузерный бандл содержит Node-импорт: ${m?.[0]}`);
}

mkdirSync(dirname(dst), { recursive: true });
copyFileSync(src, dst);
console.log(`Браузерный бандл синхронизирован: ${dst} (${code.length} байт, без node:-импортов)`);
