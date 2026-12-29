#!/usr/bin/env node
/**
 * Пострелизная проверка согласованности версий (P1-44/F-релиз):
 *  - версия presence в реестре npm;
 *  - dist-tag `latest` для стабильного релиза (или prerelease-тег для alpha/beta/...);
 *  - README опубликованной версии (если packument отдаёт поле readme);
 *  - GitHub Release `releases/latest` == `v<version>` для стабильного релиза.
 * Источник правды — package.json. Отсутствие top-level readme в packument — WARN
 * (staged publishing npm/cli#9405), не блокирующий гейт.
 * Использование: node scripts/verify-release-consistency.mjs [version]
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const version = process.argv[2] ?? pkg.version;
const pre = version.split('-')[1]?.split('.')[0];
const expectedTag = pre ?? 'latest';
const registry = (process.env.SA_KIT_REGISTRY_URL ?? 'https://registry.npmjs.org').replace(/\/$/, '');
const ghApi = (process.env.SA_KIT_GITHUB_API ?? 'https://api.github.com').replace(/\/$/, '');
const repo = process.env.GITHUB_REPOSITORY ?? '';
const token = process.env.GITHUB_TOKEN ?? '';

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} для ${url}`);
  return (await res.json()) ?? {};
}

const doc = await fetchJson(`${registry}/${pkg.name}`);
if (!doc.versions?.[version]) {
  console.error(`FAIL: ${pkg.name}@${version} не найден в реестре ${registry}`);
  process.exit(1);
}
const actualTag = doc['dist-tags']?.[expectedTag];
if (actualTag !== version) {
  console.error(
    `FAIL: dist-tag "${expectedTag}" = ${actualTag ?? '—'}, ожидается ${version} (страница npm и "npm i ${pkg.name}" показывают старую версию)`,
  );
  process.exit(1);
}
console.log(`OK: npm ${pkg.name}@${version}, dist-tags.${expectedTag}=${version}`);

const readme = doc.readme ?? doc.versions?.[version]?.readme ?? '';
if (readme.length > 0) {
  if (readme.includes(`0.0.3`) && !pre && version !== '0.0.3') {
    console.log('WARN: packument readme упоминает 0.0.3 — проверьте страницу npm визуально');
  } else {
    console.log(`OK: packument readme (${readme.length} символов)`);
  }
} else {
  console.log(
    'WARN: top-level readme в packument пуст (staged publishing npm/cli#9405); страница npm рендерит README из dist-tag latest',
  );
}

if (!pre) {
  if (token && repo && process.env.SA_KIT_VERIFY_LATEST !== '0') {
    const latest = await fetchJson(`${ghApi}/repos/${repo}/releases/latest`, {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
    });
    if (latest.tag_name !== `v${version}`) {
      console.error(
        `FAIL: GitHub Release latest = ${latest.tag_name ?? '—'}, ожидается v${version}`,
      );
      process.exit(1);
    }
    console.log(`OK: GitHub Release latest = v${version}`);
  } else {
    console.log('SKIP: GitHub Release latest не проверяется (нет GITHUB_TOKEN/GITHUB_REPOSITORY)');
  }
}
