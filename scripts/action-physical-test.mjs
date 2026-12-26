#!/usr/bin/env node
/**
 * Физический тест composite action: берёт РЕАЛЬНЫЙ bash-блок шага id:lint из
 * action/action.yml и запускает его в настоящем bash с подставным sa-kit в PATH.
 * Проверяет P0-12: пути с пробелами, вложенные glob без shell-экспансии,
 * отказ от загрузки битого SARIF при exit 2.
 * Использование: node scripts/action-physical-test.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const actionYml = readFileSync(join(repoRoot, 'action', 'action.yml'), 'utf8');
const lines = actionYml.split(/\r?\n/);
const start = lines.findIndex((l) => /^\s*- id: lint\s*$/.test(l));
if (start < 0) throw new Error('не найден шаг id:lint в action.yml');
const runIdx = lines.findIndex((l, i) => i > start && /^\s+run: \|\s*$/.test(l));
if (runIdx < 0) throw new Error('не найден run: | в шаге id:lint');
const block = [];
for (let i = runIdx + 1; i < lines.length; i++) {
  const l = lines[i] ?? '';
  if (/^\s{6}\S/.test(l) || /^\s*-\s+(?:if|uses|shell|name):/.test(l)) break;
  block.push(l.replace(/^ {10}/, ''));
}
const script = block.join('\n');

const bash =
  process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash';
if (!existsSync(bash) && process.platform !== 'win32') {
  console.error('action-physical-test: нет bash');
  process.exit(2);
}

function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-action-'));
try {
  const bin = join(tmp, 'bin');
  const work = join(tmp, 'work');
  const stubArgs = join(tmp, 'argv.txt');
  const output = join(tmp, 'github_output.txt');
  const fs = await import('node:fs');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  const stub = join(bin, 'sa-kit');
  writeFileSync(
    stub,
    [
      '#!/usr/bin/env bash',
      `printf '%s\\n' "$@" > ${JSON.stringify(stubArgs)}`,
      'for arg in "$@"; do',
      '  case "$arg" in',
      '    --config-error)',
      '      echo "sa-kit: Cannot read config" >&2',
      '      printf "NOT JSON" > sa-kit.sarif',
      '      exit 2',
      '      ;;',
      '  esac',
      'done',
      'printf \'{"version":"2.1.0","runs":[]}\' > sa-kit.sarif',
      'exit 1',
      '',
    ].join('\n'),
    'utf8',
  );

  function run(inputs) {
    writeFileSync(output, '', 'utf8');
    const env = {
      ...process.env,
      PATH: `${bin};${process.env.PATH ?? ''}`,
      GITHUB_OUTPUT: output,
      INPUT_FORMAT: 'sarif',
      INPUT_VERSION: '0.0.2',
      INPUT_TARBALL: stub,
      INPUT_PATHS: '',
      INPUT_FAIL_UNDER: '',
      INPUT_PRESET: '',
      INPUT_COLLECTIONS: 'false',
      ...inputs,
    };
    return { ...spawnSync(bash, ['-c', script], { cwd: work, env, encoding: 'utf8' }), output };
  }

  const pathsWithSpaces = 'spec/my folder/**/*.md\nspec/**/*.md';
  const ok = run({ INPUT_PATHS: pathsWithSpaces });
  const argv = existsSync(stubArgs)
    ? readFileSync(stubArgs, 'utf8').trim().split('\n')
    : [];
  const outText = readFileSync(output, 'utf8');
  check(
    'P0-12: пути с пробелами и вложенный **/*.md передаются как есть (без shell-экспансии)',
    argv.includes('spec/my folder/**/*.md') && argv.includes('spec/**/*.md'),
    `argv=${argv.join(' | ')}`,
  );
  check(
    'P0-12: exit_code=1 и sarif_valid=true при валидном SARIF',
    outText.includes('exit_code=1') && outText.includes('sarif_valid=true'),
    outText.trim().replaceAll('\n', ' '),
  );

  const bad = run({ INPUT_PATHS: 'spec/**/*.md', INPUT_FAIL_UNDER: '--config-error' });
  const outBad = readFileSync(output, 'utf8');
  check(
    'P0-12: exit 2 + битый SARIF → sarif_valid=false (загрузка не производится)',
    bad.status === 0 &&
      outBad.includes('exit_code=2') &&
      outBad.includes('sarif_valid=false'),
    `status=${bad.status} out=${outBad.trim().replaceAll('\n', ' ')} stderr=${bad.stderr.trim().split('\n').pop() ?? ''}`,
  );
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(process.exitCode ? 'ACTION PHYSICAL TEST: FAIL' : 'ACTION PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
