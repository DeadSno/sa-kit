#!/usr/bin/env node
/**
 * F-58.1: рантайм нативного Azure DevOps task для SA-Kit.
 * Читает INPUT_PATHS / INPUT_FAILUNDER / INPUT_PRIVACY, генерирует sa-kit.sarif
 * в BUILD_ARTIFACTSTAGINGDIRECTORY и падает по quality gate (exit 1).
 * SA_KIT_CLI позволяет подставить локальный dist/cli/index.js (для тестов и on-prem).
 */
const { spawnSync } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const paths = process.env.INPUT_PATHS || 'spec/**/*.md';
const failUnder = process.env.INPUT_FAILUNDER || '70';
const privacy = process.env.INPUT_PRIVACY || 'local-only';
const cli = process.env.SA_KIT_CLI || 'npx -y sa-kit@0.0.5';
// SA_KIT_CLI — JSON-массив argv (надёжно для путей с пробелами) либо строка argv.
const argv = cli.trim().startsWith('[')
  ? JSON.parse(cli)
  : cli.match(/"[^"]+"|'[^']+'|\S+/g).map((s) => s.replace(/^["']|["']$/g, ''));
const [cmd, ...prefixArgs] = argv;
const cwd = process.cwd();
const artifactDir = process.env.BUILD_ARTIFACTSTAGINGDIRECTORY
  ? resolve(process.env.BUILD_ARTIFACTSTAGINGDIRECTORY)
  : cwd;
mkdirSync(artifactDir, { recursive: true });

const env = { ...process.env, SA_KIT_PRIVACY: privacy };
const sarif = spawnSync(cmd, [...prefixArgs, 'lint', paths, '--format', 'sarif'], {
  cwd,
  env,
  encoding: 'utf8',
});
writeFileSync(join(artifactDir, 'sa-kit.sarif'), sarif.stdout || '', 'utf8');

const gate = spawnSync(
  cmd,
  [...prefixArgs, 'lint', paths, '--format', 'json', '--fail-under', failUnder],
  { cwd, env, encoding: 'utf8' },
);
console.log(gate.stdout || gate.stderr || '');
if (sarif.status === 2 || gate.status === 2) {
  console.error('##vso[task.logissue type=error]SA-Kit: ошибка конфигурации/ввода (exit 2)');
  process.exit(2);
}
if (gate.status !== 0) {
  console.error(`##vso[task.logissue type=error]SA-Kit: quality gate не пройден (failUnder=${failUnder})`);
  process.exit(1);
}
