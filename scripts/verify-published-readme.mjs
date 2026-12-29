#!/usr/bin/env node
/**
 * Пострелиз-проверка (P1-44): свежеопубликованная версия появилась в packument
 * реестра npm. Реестр держит один README на пакет (top-level packument) от версии
 * с dist-tag latest, но поле `readme` оказалось ненадёжным прокси рендера страницы:
 * 2026-12-28 для sa-kit@0.0.3 (latest) packument отдаёт пустой readme, хотя страница
 * npm показывала README (P1-44 закрыт визуально). Поэтому пустой readme — только
 * предупреждение в логе, а гейтом служит появление версии в реестре: для стабильных
 * версий это версия с dist-tag latest, для prerelease — версия с соответствующим
 * dist-tag (alpha/beta/...), latest при этом не двигается. Staged publishing может
 * задерживать появление версии на минуты (0.0.5-alpha появилась через ~4 минуты,
 * окно 12×15 с было недостаточным — увеличено до 40×15 с = 10 минут).
 * Использование: node scripts/verify-published-readme.mjs [version]
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const version = process.argv[2] ?? pkg.version;
const attempts = Number(process.env.SA_KIT_VERIFY_ATTEMPTS ?? 40);
const delayMs = Number(process.env.SA_KIT_VERIFY_DELAY_MS ?? 15_000);

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

for (let attempt = 1; attempt <= attempts; attempt++) {
  try {
    const res = await fetch(`https://registry.npmjs.org/${pkg.name}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const doc = await res.json();
    const published = Boolean(doc.versions?.[version]);
    const isLatest = doc['dist-tags']?.latest === version;
    const readmeLen = (doc.readme ?? '').length;
    console.log(
      `verify-readme: ${pkg.name}@${version} attempt=${attempt} published=${published} latest=${isLatest} readmeChars=${readmeLen}`,
    );
    if (published) {
      if (isLatest && readmeLen === 0) {
        console.log(
          `WARN: top-level readme в packument пуст для latest-версии ${pkg.name}@${version} — рендер страницы npm проверяется визуально (packument readme ненадёжен, см. P1-44)`,
        );
      }
      console.log(
        `OK: версия ${pkg.name}@${version} опубликована в реестре (dist-tags: ${JSON.stringify(doc['dist-tags'])})`,
      );
      process.exit(0);
    }
  } catch (err) {
    console.log(
      `verify-readme: попытка ${attempt} не удалась: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (attempt < attempts) await sleep(delayMs);
}
console.error(
  `FAIL: версия ${pkg.name}@${version} не появилась в реестре за окно проверки (staged publishing может занимать больше времени) — проверьте вручную: npm view ${pkg.name}@${version}`,
);
process.exit(1);
