#!/usr/bin/env node
/**
 * Пострелиз-проверка (P1-44): у свежеопубликованной версии поле `readme` в packument
 * реестра непусто, иначе страница npm покажет «This package does not have a README»
 * (известный дефект staged publishing, npm/cli#9405), хотя tarball корректен.
 * Реестр держит один README на пакет (top-level packument) от версии с dist-tag latest,
 * поэтому проверяем именно случай version === latest.
 * Использование: node scripts/verify-published-readme.mjs [version]
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const version = process.argv[2] ?? pkg.version;
const attempts = Number(process.env.SA_KIT_VERIFY_ATTEMPTS ?? 6);
const delayMs = Number(process.env.SA_KIT_VERIFY_DELAY_MS ?? 10_000);

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

for (let attempt = 1; attempt <= attempts; attempt++) {
  try {
    const res = await fetch(`https://registry.npmjs.org/${pkg.name}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const doc = await res.json();
    const isLatest = doc['dist-tags']?.latest === version;
    const len = isLatest ? (doc.readme ?? '').length : 0;
    console.log(`verify-readme: ${pkg.name}@${version} attempt=${attempt} latest=${isLatest} readmeChars=${len}`);
    if (len > 0) {
      console.log(`OK: README опубликован для ${pkg.name}@${version} (${len} символов)`);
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
  `FAIL: у ${pkg.name}@${version} нет README в реестре (latest не совпал или readme пуст) — страница npm будет без README. Публикуйте следующей версией через npm publish напрямую.`,
);
process.exit(1);
