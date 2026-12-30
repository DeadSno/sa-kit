#!/usr/bin/env node
/**
 * F-53.2: генератор каталога упражнений тренажёра требований (kata) на docs/site.
 * Использование: npm run build && node scripts/generate-kata-catalog.mjs
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKataExercises } from '../dist/index.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const exercises = [];
for (const level of [1, 2, 3]) {
  for (const seed of [1, 2, 3]) {
    const [exercise] = generateKataExercises({ seed, level, count: 1 });
    exercises.push(exercise);
  }
}

const cards = exercises
  .map(
    (e) => `<article class="card">
  <h3>Упражнение ${e.index + 1} · seed ${e.seed} · уровень ${e.level}</h3>
  <pre>${esc(e.source)}</pre>
  <p>Команда: <code>sa-kit kata --seed ${e.seed} --level ${e.level} --self-check</code></p>
  <details>
    <summary>Ответ и подсказки</summary>
    <p>Ожидаемые правила: <code>${esc(e.expectedRuleIds.join(', '))}</code></p>
    <p>Подсказки: ${esc(e.hints.join('; '))}</p>
  </details>
</article>`,
  )
  .join('\n');

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>SA-Kit — тренажёр требований (kata)</title>
<style>body{font-family:system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;line-height:1.5}
.card{border:1px solid #ddd;border-radius:8px;padding:1rem;margin:1rem 0}pre{background:#f6f8fa;padding:.8rem;overflow:auto}code{background:#f6f8fa;padding:.1rem .3rem}</style>
</head><body>
<header><h1>SA-Kit kata — каталог упражнений</h1>
<p>Испорченные требования по 7 мутациям (SA-STR-002/005/006/009/021/028/055). Скопируйте текст в файл,
запустите <code>sa-kit lint</code>, найдите нарушения и проверьте себя через
<code>sa-kit kata --seed N --level L --self-check</code>. Seed и уровень задают упражнение детерминированно.</p>
<p><a href="index.html">← На главную</a></p></header>
<main>${cards}</main>
</body></html>
`;
const out = join(repoRoot, 'docs', 'site', 'kata.html');
writeFileSync(out, html, 'utf8');
console.log(`kata catalog: ${exercises.length} упражнений → ${out}`);
