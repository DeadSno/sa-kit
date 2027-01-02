#!/usr/bin/env node
/**
 * F-93.2: физический прогон эталонного repair-loop
 * (lint → sa_plan_fixes → sa_apply_fix → re-lint + objective-gate)
 * на bad-фикстуре до exit 0 за ≤3 итераций, плюс проверка бюджета на неисправимом дефекте
 * и валидация 11 конвенций manifest.yml.
 * Использование: npm run build && node scripts/repair-loop-physical-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
const loopScript = join(repoRoot, 'scripts', 'repair-loop.mjs');
const gate = join(repoRoot, 'scripts', 'agent-steward-gate.mjs');
if (!existsSync(cli)) {
  console.error('repair-loop-physical: нет dist/cli/index.js — выполните npm run build');
  process.exit(2);
}

let failures = 0;
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`);
  if (!cond) failures++;
}
function runNode(script, args, cwd) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [script, ...args], { cwd, env: process.env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
  });
}

// F-93.1: физическая валидация manifest.yml (11 конвенций, все файлы на диске).
try {
  const root = join(repoRoot, 'spec-driven');
  const manifest = parseYaml(readFileSync(join(root, 'manifest.yml'), 'utf8'));
  const ok =
    manifest.schema_version === '1.0' &&
    manifest.conventions.length === 11 &&
    manifest.conventions.every(
      (c) =>
        existsSync(join(root, c.folder, c.command_file)) &&
        existsSync(join(root, c.folder, c.hook_file)) &&
        /sa-kit lint/.test(
          `${readFileSync(join(root, c.folder, c.command_file), 'utf8')}\n${readFileSync(join(root, c.folder, c.hook_file), 'utf8')}`,
        ),
    );
  check(
    'F-93.1: manifest.yml описывает 11 конвенций, все файлы существуют и вызывают sa-kit lint',
    ok,
    `conventions=${manifest.conventions?.length}`,
  );
} catch (err) {
  check('F-93.1: manifest.yml', false, err instanceof Error ? err.message : String(err));
}

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-repair-'));
const proj = join(tmp, 'proj');
try {
  mkdirSync(join(proj, 'spec'), { recursive: true });
  writeFileSync(
    join(proj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'] }, null, 2),
    'utf8',
  );
  // Bad-фикстура: нет frontmatter, триады, AC и негативного сценария.
  const badDoc = '# Требование\n\nТекст требования без структуры.\n';
  writeFileSync(join(proj, 'spec', 'bad.md'), badDoc, 'utf8');
  const initial = spawnSync(process.execPath, [cli, 'lint', 'spec/bad.md', '--format', 'json'], {
    cwd: proj,
    encoding: 'utf8',
  });

  const repaired = await runNode(loopScript, ['--path', 'spec/bad.md', '--max-iterations', '3'], proj);
  let loopJson = null;
  try {
    loopJson = JSON.parse(repaired.stdout);
  } catch {
    loopJson = null;
  }
  const afterText = readFileSync(join(proj, 'spec', 'bad.md'), 'utf8');
  const objective = spawnSync(process.execPath, [gate, '--path', 'spec/bad.md'], {
    cwd: proj,
    encoding: 'utf8',
  });
  check(
    'F-93.2: repair-loop чинит bad-фикстуру до exit 0 за ≤3 итераций + objective-gate pass',
    initial.status === 1 &&
      repaired.status === 0 &&
      loopJson?.outcome === 'pass' &&
      loopJson.iterations <= 3 &&
      afterText.includes('id:') &&
      afterText.includes('## Критерии приёмки') &&
      afterText.includes('## Негативный сценарий') &&
      objective.status === 0 &&
      /"gate"\s*:\s*"pass"/.test(objective.stdout ?? ''),
    `initial=${initial.status} loop=${repaired.status}/${loopJson?.outcome} iter=${loopJson?.iterations} gate=${objective.status}`,
  );

  // Неисправимый дефект (битый префикс ID): бюджет не превышен, честный отказ.
  writeFileSync(
    join(proj, 'spec', 'unfixable.md'),
    '---\nid: XX-001\ntype: prd\ntitle: Битый ID\nstatus: draft\n---\n\n# T\n\nСистема должна отвечать за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Ответ за 2 секунды.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const stuck = await runNode(loopScript, ['--path', 'spec/unfixable.md', '--max-iterations', '3'], proj);
  let stuckJson = null;
  try {
    stuckJson = JSON.parse(stuck.stdout);
  } catch {
    stuckJson = null;
  }
  check(
    'F-93.2: бюджет цикла соблюдён на неисправимом дефекте (exit 1, ≤3 итераций, no-progress)',
    stuck.status === 1 &&
      (stuckJson?.outcome === 'no-progress' || stuckJson?.outcome === 'budget-exceeded') &&
      stuckJson.iterations <= 3,
    `status=${stuck.status} outcome=${stuckJson?.outcome} iter=${stuckJson?.iterations}`,
  );
} catch (err) {
  check(
    'repair-loop physical: исключение',
    false,
    err instanceof Error ? err.stack ?? err.message : String(err),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? '\nrepair-loop-physical: ВСЕ ПРОВЕРКИ ПРОШЛИ'
    : `\nrepair-loop-physical: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`,
);
process.exit(failures === 0 ? 0 : 1);
