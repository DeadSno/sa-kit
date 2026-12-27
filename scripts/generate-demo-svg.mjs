#!/usr/bin/env node
/**
 * Генерирует assets/demo.svg — анимированный (SMIL) терминальный демо-кадр для README (F-20.1).
 * Запуск: node scripts/generate-demo-svg.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const lines = [
  { text: '$ npx sa-kit lint spec/us-001.md', cls: 'cmd', begin: '0s' },
  { text: 'spec/us-001.md [US-001] — score 88', cls: 'dim', begin: '0.8s' },
  { text: '  spec/us-001.md:9:3 warn SA-STR-006 Слово-туман "быстро"', cls: 'warn', begin: '1.4s' },
  { text: 'Метрики: completeness=100 clarity=98 testability=100 traceability=n/a consistency=100', cls: 'dim', begin: '2s' },
  { text: 'Итого: errors=0 warnings=1 infos=0 score=97 exit=0', cls: 'dim', begin: '2.4s' },
  { text: '$ npx sa-kit lint spec/us-001.md --fix-ai --semantic agent', cls: 'cmd', begin: '3.2s' },
  { text: '- быстро', cls: 'minus', begin: '4s' },
  { text: '+ за 2 секунды', cls: 'plus', begin: '4.4s' },
  { text: '$ npx sa-kit trace .', cls: 'cmd', begin: '5.2s' },
  { text: 'Покрытие: 100% (1/1)', cls: 'dim', begin: '5.8s' },
];
const lineEls = lines
  .map(
    (l, i) =>
      `<text x="16" y="${44 + i * 22}" class="${l.cls}" opacity="0">${l.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.02;0.92;1" dur="8s" begin="${l.begin}" repeatCount="indefinite"/></text>`,
  )
  .join('\n');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="300" viewBox="0 0 720 300" role="img" aria-label="SA-Kit demo">
<style>
rect.bg{fill:#0d1117}
text{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;fill:#c9d1d9}
text.cmd{fill:#f0f6fc;font-weight:600}
text.dim{fill:#8b949e}
text.warn{fill:#d29922}
text.plus{fill:#3fb950}
text.minus{fill:#f85149}
</style>
<rect class="bg" width="720" height="300" rx="8"/>
<circle cx="20" cy="18" r="5" fill="#f85149"/><circle cx="38" cy="18" r="5" fill="#d29922"/><circle cx="56" cy="18" r="5" fill="#3fb950"/>
${lineEls}
</svg>
`;
mkdirSync(join(repoRoot, 'assets'), { recursive: true });
writeFileSync(join(repoRoot, 'assets', 'demo.svg'), svg, 'utf8');
console.log('assets/demo.svg сгенерирован');
