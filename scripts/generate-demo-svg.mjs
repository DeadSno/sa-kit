#!/usr/bin/env node
/**
 * Генерирует assets/demo.svg (RU) и assets/demo.en.svg (EN) — статичный
 * терминальный демо-кадр для README (F-20.1).
 *
 * Кадр статичный намеренно: анимированный SMIL-вариант на первом кадре был пустым
 * и плохо читался в превью GitHub/camo; здесь вся история lint → AI-fix → trace
 * видна сразу. Цифры/формат соответствуют реальному выводу CLI на временной фикстуре.
 *
 * Запуск: node scripts/generate-demo-svg.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

const STYLE = `
    rect.bg{fill:#0d1117;stroke:#30363d;stroke-width:1}
    text{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;fill:#c9d1d9}
    text.title{fill:#8b949e;font-size:12px}
    text.cmd{fill:#f0f6fc;font-weight:600}
    text.dim{fill:#8b949e}
    text.warn{fill:#d29922}
    text.plus{fill:#3fb950}
    text.minus{fill:#f85149}
  `;

const CONTENT = {
  ru: {
    file: 'assets/demo.svg',
    aria: 'SA-Kit: линт требования, AI-правка и трассировка',
    title: 'sa-kit · bash',
    lines: [
      [52, 'cmd', '$ npx sa-kit lint spec/us-042.md'],
      [71, 'dim', 'spec/us-042.md [US-042] — score 94'],
      [90, 'warn', '  15:1   warn  SA-STR-021  AC без измеримого критерия'],
      [109, 'warn', '  15:23  warn  SA-STR-006  Слово-туман «быстро»'],
      [128, 'dim', 'Метрики: completeness=100 clarity=98 testability=50'],
      [147, 'dim', 'Итого: errors=0 warnings=2 infos=0 score=94 exit=0'],
      [174, 'cmd', '$ npx sa-kit lint spec/us-042.md --fix-ai --semantic agent'],
      [193, 'minus', '- AC1: Поиск работает быстро.'],
      [212, 'plus', '+ AC1: P95 ответа ≤ 200 мс при 50 запросах/с.'],
      [239, 'cmd', '$ npx sa-kit trace .'],
      [258, 'plus', 'US-042 → TC-042-1, TC-042-2 · покрытие 100% (2/2)'],
      [277, 'dim', 'Матрица AC×TC: все критерии покрыты'],
    ],
  },
  en: {
    file: 'assets/demo.en.svg',
    aria: 'SA-Kit: requirement lint, AI fix and traceability',
    title: 'sa-kit · bash',
    lines: [
      [52, 'cmd', '$ npx sa-kit lint spec/us-042.md'],
      [71, 'dim', 'spec/us-042.md [US-042] — score 94'],
      [90, 'warn', '  15:1   warn  SA-STR-021  AC without a measurable criterion'],
      [109, 'warn', '  15:23  warn  SA-STR-006  Vague word “quickly”'],
      [128, 'dim', 'Metrics: completeness=100 clarity=98 testability=50'],
      [147, 'dim', 'Total: errors=0 warnings=2 infos=0 score=94 exit=0'],
      [174, 'cmd', '$ npx sa-kit lint spec/us-042.md --fix-ai --semantic agent'],
      [193, 'minus', '- AC1: Search works quickly.'],
      [212, 'plus', '+ AC1: Search P95 latency ≤ 200 ms at 50 RPS.'],
      [239, 'cmd', '$ npx sa-kit trace .'],
      [258, 'plus', 'US-042 → TC-042-1, TC-042-2 · coverage 100% (2/2)'],
      [277, 'dim', 'AC×TC matrix: every criterion covered'],
    ],
  },
};

const escapeXml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function buildSvg(lang) {
  const c = CONTENT[lang];
  const texts = c.lines
    .map(([y, cls, text]) => `  <text x="16" y="${y}" class="${cls}">${escapeXml(text)}</text>`)
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="300" viewBox="0 0 720 300" role="img" aria-label="${escapeXml(c.aria)}">
  <style>${STYLE}  </style>
  <rect class="bg" x="0.5" y="0.5" width="719" height="299" rx="10"/>
  <circle cx="20" cy="18" r="5" fill="#f85149"/><circle cx="38" cy="18" r="5" fill="#d29922"/><circle cx="56" cy="18" r="5" fill="#3fb950"/>
  <text x="72" y="22" class="title">${escapeXml(c.title)}</text>
  <line x1="1" y1="34" x2="719" y2="34" stroke="#30363d"/>
${texts}
</svg>
`;
}

mkdirSync(join(repoRoot, 'assets'), { recursive: true });
for (const lang of Object.keys(CONTENT)) {
  const out = join(repoRoot, CONTENT[lang].file);
  writeFileSync(out, buildSvg(lang), 'utf8');
  console.log(`${CONTENT[lang].file} generated`);
}
