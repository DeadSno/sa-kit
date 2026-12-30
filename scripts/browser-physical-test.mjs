#!/usr/bin/env node
/**
 * Физический тест F-57.1 браузерного ядра и playground:
 * проверяем собранный dist/browser/sa-kit-browser.global.js (отсутствие node:-импортов),
 * исполняем его в изолированном VM-контексте без require/process/fs (только браузерные
 * глобалы + минимальный DOM-стим для ENTITY-декодирования remark), прогоняем линты,
 * сверяем SHA-256 с node:crypto и проверяем синхронизацию ассета docs/site/assets.
 */
import { createHash, webcrypto } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const bundlePath = join(root, 'dist/browser/sa-kit-browser.global.js');
const assetPath = join(root, 'docs/site/assets/sa-kit-browser.global.js');
const htmlPath = join(root, 'docs/site/playground.html');

let failed = 0;
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS ' : 'FAIL '} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failed++;
}

if (!existsSync(bundlePath)) {
  console.error('browser-physical-test: нет dist/browser/sa-kit-browser.global.js — сначала npm run build');
  process.exit(2);
}

const code = readFileSync(bundlePath, 'utf8');
const staticImport =
  /(?:from\s*["']|import\s*["']|require\()["']?(?:node:)?(?:fs|path|crypto|zlib|child_process|module|string_decoder|os|url|util|events|buffer|assert)(?:["'/]|$)/;
check(
  'F-57.1: бандл не содержит статических node:-импортов',
  !staticImport.test(code),
  staticImport.test(code) ? String(staticImport.exec(code)?.[0]) : `${code.length} байт`,
);

// Браузерный контекст: нет require, нет process, нет node:fs; DOM — только entity-декодер remark.
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const sandbox = {
  TextEncoder,
  TextDecoder,
  Uint8Array,
  DataView,
  ArrayBuffer,
  console,
  setTimeout,
  clearTimeout,
  crypto: { getRandomValues: (a) => webcrypto.getRandomValues(a) },
  document: {
    createElement: () => ({
      innerHTML: '',
      get textContent() {
        const m = /^&([a-z]+);$/i.exec(this.innerHTML);
        return m ? (entities[m[1].toLowerCase()] ?? this.innerHTML) : this.innerHTML;
      },
    }),
  },
};
const ctx = createContext(sandbox);
let mod;
try {
  mod = runInContext(`${code}\nSaKitBrowser`, ctx);
} catch (err) {
  check('F-57.1: бандл исполняется без Node-рантайма', false, String(err));
  console.log(failed ? 'BROWSER PHYSICAL TEST: FAIL' : 'BROWSER PHYSICAL TEST: PASS');
  process.exitCode = failed ? 1 : 0;
  process.exit(process.exitCode);
}
check(
  'F-57.1: бандл исполняется без Node-рантайма и экспортирует lintText/RULES/version',
  typeof mod.lintText === 'function' && Array.isArray(mod.RULES) && mod.version === '0.0.5',
  `rules=${mod.RULES?.length} version=${mod.version}`,
);

const good = `---
id: US-001
type: user-story
title: Вход в систему
status: draft
---

# US-001: Вход в систему

Как зарегистрированный пользователь, я хочу входить по паролю, чтобы видеть заказы.

## Критерии приёмки

- AC1: При верном пароле главная страница открывается за 2 с.
- AC2: После 3 неверных попыток учётная запись блокируется на 15 минут.

## Негативный сценарий

При пустом пароле форма показывает ошибку «Заполните пароль».
`;
const bad = 'Система должна работать хорошо и быстро, а также поддерживать только 100 пользователей и более 100 пользователей.';
const goodReport = mod.lintText(good, { fileName: 'good.md' });
const badReport = mod.lintText(bad, { fileName: 'bad.md' });
const badRules = badReport.files[0].diagnostics.map((d) => d.ruleId);
check(
  'F-57.1: lintText на валидной user story даёт score 100 без ошибок',
  goodReport.summary.score === 100 && goodReport.summary.errors === 0,
  `score=${goodReport.summary.score} errors=${goodReport.summary.errors}`,
);
check(
  'F-57.1: lintText на размытом/противоречивом тексте находит нарушения',
  badReport.summary.score < 100 && badRules.length >= 2,
  `score=${badReport.summary.score} rules=${badRules.join(',')}`,
);

const expectedHash = createHash('sha256').update('привет SA-Kit', 'utf8').digest('hex');
check(
  'F-57.1: SHA-256 шимма совпадает с node:crypto',
  mod.sha256('привет SA-Kit').toString('hex') === expectedHash,
  expectedHash.slice(0, 16),
);

check(
  'F-57.1: ассет playground синхронизирован с собранным бандлом',
  existsSync(assetPath) && readFileSync(assetPath, 'utf8') === code,
);
const html = existsSync(htmlPath) ? readFileSync(htmlPath, 'utf8') : '';
check(
  'F-57.1: страница playground подключает бандл и показывает RU-интерфейс',
  html.includes('./assets/sa-kit-browser.global.js') && html.includes('lintText('),
);

console.log(failed ? 'BROWSER PHYSICAL TEST: FAIL' : 'BROWSER PHYSICAL TEST: PASS');
process.exitCode = failed ? 1 : 0;
