#!/usr/bin/env node
/**
 * Физический тест CLI-контура: НАСТОЯЩИЙ процесс dist/cli/index.js на временных
 * проектах в tmp (exit-коды, файлы на диске, stderr).
 * Покрывает регрессии P0-3, P0-4, P0-5, P0-6, P0-7, P0-10, P0-11, P0-13, P0-15,
 * P1-19, P2-13.1 из ROADMAP.
 * Использование: pnpm build && node scripts/cli-physical-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
if (!existsSync(cli)) {
  console.error('cli-physical-test: нет dist/cli/index.js — сначала pnpm build');
  process.exit(2);
}
const { semanticCacheKey, PROMPTS_VERSION, RULE_CATALOG = [] } = await import(
  pathToFileURL(join(repoRoot, 'dist', 'index.js')).href
).catch(() => ({}));

function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

function runCli(args, cwd, envExtra = {}) {
  return new Promise((resolvePromise) => {
    const env = { ...process.env, ...envExtra };
    if (envExtra.SA_KIT_PRIVACY === undefined && 'SA_KIT_PRIVACY' in envExtra) {
      delete env.SA_KIT_PRIVACY;
    }
    const child = spawn(process.execPath, [cli, ...args], { cwd, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
  });
}

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-cli-'));
const GOOD_DOC = `---
id: US-001
type: user-story
title: Вход
status: draft
---

# Вход

Как пользователь, я хочу входить, чтобы видеть заказы. Подробности: [x](50%off.md).

## Критерии приёмки

- AC1: Вход работает.

## Негативный сценарий

Ошибка ввода.
`;

try {
  const proj = join(tmp, 'proj');
  mkdirSync(join(proj, 'spec'), { recursive: true });
  writeFileSync(join(proj, 'spec', 'a.md'), GOOD_DOC, 'utf8');
  writeFileSync(join(proj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');

  // P0-3: битый percent-encoding в ссылке не роняет линтер
  const lint = await runCli(['lint', 'spec/a.md'], proj);
  check(
    'P0-3: ссылка 50%off.md → SA-STR-011 без URIError, exit не 2',
    lint.status !== 2 && !lint.stderr.includes('URIError') && lint.stdout.includes('SA-STR-011'),
    `status=${lint.status}`,
  );

  // P0-13: baseline по умолчанию создаётся в корне и не игнорируется git
  writeFileSync(join(proj, 'spec', 'bad.md'), '# T\n\nТекст.\n', 'utf8');
  const bl = await runCli(['lint', 'spec/bad.md', '--baseline-update'], proj);
  check(
    'P0-13: --baseline-update пишет .sa-kit-baseline.json в корне проекта',
    existsSync(join(proj, '.sa-kit-baseline.json')) && bl.status === 0,
    `status=${bl.status} stderr=${bl.stderr.trim().split('\n').pop() ?? ''}`,
  );
  const ignored = spawnSync('git', ['check-ignore', '-q', '.sa-kit-baseline.json'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  check('P0-13: git check-ignore не игнорирует .sa-kit-baseline.json', ignored.status === 1, `status=${ignored.status}`);

  // P0-4 + P0-5: --fix на пустом title / пресете zooticket
  writeFileSync(
    join(proj, 'spec', 'fix1.md'),
    '---\nid: US-005\ntype: user-story\ntitle: ""\nstatus: draft\n---\n\n# 123\n\nКак пользователь, я хочу входить, чтобы видеть заказы.\n',
    'utf8',
  );
  const fix1 = await runCli(['lint', 'spec/fix1.md', '--fix'], proj);
  const fix1Text = readFileSync(join(proj, 'spec', 'fix1.md'), 'utf8');
  const relint1 = await runCli(['lint', 'spec/fix1.md'], proj);
  check(
    'P0-4: --fix заменяет пустой title без дубля ключа, повторный lint чист от SA-STR-013',
    (fix1Text.match(/^title:/gm) ?? []).length === 1 &&
      fix1Text.includes('title: "123"') &&
      !relint1.stdout.includes('SA-STR-013') &&
      !relint1.stdout.includes('SA-STR-004'),
    `status=${fix1.status} titles=${(fix1Text.match(/^title:/gm) ?? []).length}`,
  );

  writeFileSync(
    join(proj, 'spec', 'prd.md'),
    '---\ntype: prd\ntitle: Отчёт\nstatus: draft\n---\n\n# Отчёт\n\nСистема формирует отчёт.\n\n## Критерии приёмки\n\n- AC1: Отчёт готов.\n\n## Негативный сценарий\n\nОшибка ввода.\n',
    'utf8',
  );
  await runCli(['lint', 'spec/prd.md', '--fix', '--preset', 'zooticket'], proj);
  const prdText = readFileSync(join(proj, 'spec', 'prd.md'), 'utf8');
  check('P0-5: --fix --preset zooticket генерирует FR-01, а не FR-001', prdText.includes('id: FR-01'), prdText.split('\n').slice(0, 6).join(' | '));

  // P1-22: --fix на синтезированном frontmatter (шапка-таблица без YAML) не теряет id/title
  writeFileSync(
    join(proj, 'spec', 'synth.md'),
    '# FR-01 — Отчёт\n\n| Поле | Значение |\n|---|---|\n| Приоритет | high |\n\nТекст требования.\n\n## Критерии приёмки\n\n- AC1: Отчёт готов.\n\n## Негативный сценарий\n\nОшибка ввода.\n',
    'utf8',
  );
  await runCli(['lint', 'spec/synth.md', '--fix'], proj);
  const synthText = readFileSync(join(proj, 'spec', 'synth.md'), 'utf8');
  const synthRelint = await runCli(['lint', 'spec/synth.md'], proj);
  check(
    'P1-22: --fix материализует синтезированные id/title/type, повторный lint без SA-STR-001/004',
    synthText.includes('id: FR-01') &&
      synthText.includes('title: Отчёт') &&
      synthText.includes('status: draft') &&
      !synthRelint.stdout.includes('SA-STR-001') &&
      !synthRelint.stdout.includes('SA-STR-004'),
    `status=${synthRelint.status}`,
  );

  // P0-8: границы секций коллекции в CLI (SA-STR-008 не читает чужую секцию, SA-STR-015 пропускает виртуальные)
  const collConfig = join(proj, 'coll.config.json');
  writeFileSync(
    collConfig,
    JSON.stringify({
      include: ['spec/coll.md'],
      collections: { enabled: true },
      ids: { pathConvention: true },
    }),
    'utf8',
  );
  writeFileSync(
    join(proj, 'spec', 'coll.md'),
    '# Требования\n\n### FR-01\n\n#### Формулировка\n\nСистема должна показывать слоты.\n\n#### Критерии приёмки\n\nТекст без пунктов списка.\n\n### FR-02\n\n#### Формулировка\n\nСистема должна рассчитывать сумму.\n\n#### Критерии приёмки\n\n- AC1: Сумма верна.\n',
    'utf8',
  );
  const collRun = await runCli(['lint', 'spec/coll.md', '--config', collConfig], proj);
  check(
    'P0-8: SA-STR-008 срабатывает на FR-01 (пустые критерии), SA-STR-015 не срабатывает на виртуальных секциях',
    collRun.stdout.includes('SA-STR-008') &&
      collRun.stdout.includes('FR-01') &&
      !collRun.stdout.includes('SA-STR-015'),
    `status=${collRun.status}`,
  );

  // P1-8: SARIF — полный реестр правил, URI без фрагмента, partialFingerprints
  const sarifRun = await runCli(['lint', 'spec/coll.md', '--config', collConfig, '--format', 'sarif'], proj);
  let sarif = null;
  try {
    sarif = JSON.parse(sarifRun.stdout);
  } catch {
    sarif = null;
  }
  const sarifRules = sarif?.runs?.[0]?.tool?.driver?.rules ?? [];
  const sarifResults = sarif?.runs?.[0]?.results ?? [];
  const uri = sarifResults[0]?.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? '';
  check(
    'P1-8: SARIF включает SA-STR/SA-SEM правила, URI без #FR-01, partialFingerprints',
    sarifRules.some((r) => r.id === 'SA-STR-008') &&
      sarifRules.some((r) => r.id === 'SA-SEM-003') &&
      !uri.includes('#') &&
      typeof sarifResults[0]?.partialFingerprints?.['sa-kit/v2'] === 'string',
    `rules=${sarifRules.length} uri=${uri}`,
  );
  // P2-126.2: helpUri каждого встроенного правила ведёт на существующий якорь docs/RULES.md
  const rulesDoc = readFileSync(join(repoRoot, 'docs', 'RULES.md'), 'utf8');
  const builtinSarifRules = sarifRules.filter(
    (r) => r.id.startsWith('SA-STR-') || r.id.startsWith('SA-SEM-'),
  );
  const badHelpUri = builtinSarifRules.filter(
    (r) =>
      r.helpUri !==
        `https://github.com/DeadSno/sa-kit/blob/main/docs/RULES.md#${r.id.toLowerCase()}` ||
      !rulesDoc.includes(`<a id="${r.id.toLowerCase()}"></a>`),
  );
  check(
    'P2-126.2: SARIF helpUri встроенных правил ведёт в docs/RULES.md с якорем',
    builtinSarifRules.length === 66 && badHelpUri.length === 0,
    `rules=${builtinSarifRules.length} bad=${badHelpUri.map((r) => r.id).join(',') || 'нет'}`,
  );

  // F-90.1: конвертеры GitLab Code Quality / CodeClimate / Sonar Generic Issues.
  try {
    const expectedIssues = sarifResults.length;
    const glRun = await runCli(['lint', 'spec/coll.md', '--config', collConfig, '--format', 'gitlab-codequality'], proj);
    const ccRun = await runCli(['lint', 'spec/coll.md', '--config', collConfig, '--format', 'codeclimate'], proj);
    const sonarRun = await runCli(['lint', 'spec/coll.md', '--config', collConfig, '--format', 'sonar'], proj);
    const gl = JSON.parse(glRun.stdout);
    const cc = JSON.parse(ccRun.stdout);
    const sonar = JSON.parse(sonarRun.stdout);
    const glOk =
      Array.isArray(gl) &&
      gl.length === expectedIssues &&
      gl.every(
        (i) =>
          typeof i.fingerprint === 'string' &&
          /^[a-f0-9]{64}$/.test(i.fingerprint) &&
          i.location?.path &&
          typeof i.location.lines.begin === 'number' &&
          !i.location.path.includes('#'),
      );
    const ccOk =
      Array.isArray(cc) &&
      cc.length === expectedIssues &&
      cc.every((i) => i.type === 'issue' && Array.isArray(i.categories) && i.check_name);
    const sonarOk =
      Array.isArray(sonar.issues) &&
      sonar.issues.length === expectedIssues &&
      sonar.issues.every(
        (i) =>
          i.engineId === 'sa-kit' &&
          i.primaryLocation?.filePath &&
          typeof i.primaryLocation.textRange.startLine === 'number',
      );
    check(
      'F-90.1: gitlab-codequality/codeclimate/sonar отдают валидные схемы с числом issue как в SARIF',
      glOk && ccOk && sonarOk,
      `expected=${expectedIssues} gl=${gl.length} cc=${cc.length} sonar=${sonar.issues?.length}`,
    );
    const badFmt = await runCli(['lint', 'spec/coll.md', '--config', collConfig, '--format', 'gitlab'], proj);
    check(
      'F-90.1: неизвестный CI-формат → exit 2 с перечнем форматов',
      badFmt.status === 2 && badFmt.stderr.includes('gitlab-codequality'),
      `status=${badFmt.status}`,
    );
  } catch (err) {
    check(`F-90.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P1-7: baseline v2 с ordinal для двух одинаковых нарушений
  const blV2 = await runCli(['lint', 'spec/coll.md', '--config', collConfig, '--baseline-update', join(proj, 'bl-v2.json')], proj);
  let baselineV2 = null;
  try {
    baselineV2 = JSON.parse(readFileSync(join(proj, 'bl-v2.json'), 'utf8'));
  } catch {
    baselineV2 = null;
  }
  check(
    'P1-7: baseline версии 2 с ordinate, повторный lint с --baseline подавляет нарушения',
    blV2.status === 0 &&
      baselineV2?.version === 2 &&
      baselineV2.entries.length >= 2 &&
      new Set(baselineV2.entries.map((e) => e.fingerprint)).size === baselineV2.entries.length,
    `version=${baselineV2?.version} entries=${baselineV2?.entries.length}`,
  );

  // P1-17: два init подряд в разных каталогах дают разные ID из корпуса
  const initDir1 = join(proj, 'init1');
  const initDir2 = join(proj, 'init2');
  const init1 = await runCli(['init', '--dir', initDir1], proj);
  const init2 = await runCli(['init', '--dir', initDir2], proj);
  const id1 = /^id:\s*(\S+)/m.exec(readFileSync(join(initDir1, 'user-story.md'), 'utf8'))?.[1];
  const id2 = /^id:\s*(\S+)/m.exec(readFileSync(join(initDir2, 'user-story.md'), 'utf8'))?.[1];
  check(
    'P1-17: два init подряд создают разные свободные ID',
    init1.status === 0 && init2.status === 0 && id1 !== undefined && id2 !== undefined && id1 !== id2,
    `id1=${id1} id2=${id2}`,
  );

  // F-11: graph по фикстуре US→FR→NFR во всех форматах
  const graphProj = join(tmp, 'graph-proj');
  mkdirSync(join(graphProj, 'spec'), { recursive: true });
  writeFileSync(join(graphProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const gwrap = (id, type, body) =>
    `---\nid: ${id}\ntype: ${type}\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
  writeFileSync(join(graphProj, 'spec', 'us.md'), gwrap('US-001', 'user-story', 'Реализует FR-01.'), 'utf8');
  writeFileSync(join(graphProj, 'spec', 'fr.md'), gwrap('FR-01', 'prd', 'Зависит от NFR-01.'), 'utf8');
  writeFileSync(join(graphProj, 'spec', 'nfr.md'), gwrap('NFR-01', 'nfr', 'Текст.'), 'utf8');
  const graphJsonRun = await runCli(['graph', '--format', 'json'], graphProj);
  let graphJson = null;
  try {
    graphJson = JSON.parse(graphJsonRun.stdout);
  } catch {
    graphJson = null;
  }
  const graphMermaid = await runCli(['graph'], graphProj);
  const graphDot = await runCli(['graph', '--format', 'dot'], graphProj);
  check(
    'F-11: sa-kit graph json/mermaid/dot по цепочке US→FR→NFR',
    graphJson?.edges?.length === 2 &&
      graphMermaid.stdout.includes('flowchart TD') &&
      graphMermaid.stdout.includes('n_US001 --> n_FR01') &&
      graphDot.stdout.includes('"FR-01" -> "NFR-01";'),
    `edges=${graphJson?.edges?.length}`,
  );

  // F-16: установка пакета в чистое окружение (то, что делает pre-commit language:node) без глобального sa-kit
  const packDir = join(tmp, 'pack-out');
  mkdirSync(packDir, { recursive: true });
  const pack = spawnSync('npm', ['pack', '--pack-destination', packDir], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  const tarballName = (pack.stdout ?? '').trim().split('\n').pop() ?? '';
  const tarball = join(packDir, tarballName);
  const envPrefix = join(tmp, 'node-env');
  const install = spawnSync('npm', ['install', '--prefix', envPrefix, tarball], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 300000,
  });
  const binName = process.platform === 'win32' ? 'sa-kit.cmd' : 'sa-kit';
  const installedBin = join(envPrefix, 'node_modules', '.bin', binName);
  const cleanRun = existsSync(installedBin)
    ? spawnSync(installedBin, ['lint', join(graphProj, 'spec', 'us.md')], {
        cwd: graphProj,
        encoding: 'utf8',
        shell: process.platform === 'win32',
      })
    : { status: null, stdout: '', stderr: 'bin не установлен' };
  check(
    'F-16: чистый npm install пакета даёт рабочий sa-kit из .bin (аналог pre-commit language:node)',
    existsSync(installedBin) && cleanRun.status !== null && !String(cleanRun.stderr).includes('Cannot read config'),
    `install=${install.status} lint=${cleanRun.status} stderr=${String(install.stderr).slice(0, 120)}`,
  );

  // F-10: generate-tests создаёт шаблоны, trace сразу видит покрытие по ID
  const genProj = join(tmp, 'gen-proj');
  mkdirSync(join(genProj, 'spec'), { recursive: true });
  writeFileSync(join(genProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  writeFileSync(
    join(genProj, 'spec', 'us.md'),
    '---\nid: US-001\ntype: user-story\ntitle: Выбор слота\nstatus: draft\n---\n\n# Выбор слота\n\nКак пользователь, я хочу выбирать слот, чтобы планировать день.\n\n## Критерии приёмки\n\n- AC1: Показываются только свободные слоты.\n\n## Негативный сценарий\n\nОшибка ввода.\n',
    'utf8',
  );
  const genRun = await runCli(['generate-tests', 'spec/us.md', '--framework', 'pytest', '--out', 'tests'], genProj);
  const genFile = join(genProj, 'tests', 'test_us_001.py');
  const genTrace = await runCli(['trace', '--format', 'json', 'tests'], genProj);
  let genTraceReport = null;
  try {
    genTraceReport = JSON.parse(genTrace.stdout);
  } catch {
    genTraceReport = null;
  }
  check(
    'F-10: generate-tests пишет pytest-шаблон с US-001, trace видит покрытие',
    genRun.status === 0 &&
      existsSync(genFile) &&
      readFileSync(genFile, 'utf8').includes('US-001') &&
      genTraceReport?.coverage?.percent === 100,
    `gen=${genRun.status} trace=${genTraceReport?.coverage?.percent}`,
  );

  // F-12: import OpenAPI создаёт use-case документы, проходящие lint без ошибок
  const apiProj = join(tmp, 'api-proj');
  mkdirSync(apiProj, { recursive: true });
  writeFileSync(
    join(apiProj, 'openapi.yaml'),
    'openapi: 3.0.0\ninfo:\n  title: Users API\n  version: "1.0.0"\npaths:\n  /users:\n    post:\n      summary: Создать пользователя\n      responses:\n        "201":\n          description: Создан\n        "400":\n          description: Невалидный ввод\n',
    'utf8',
  );
  writeFileSync(join(apiProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const importRun = await runCli(['import', 'openapi.yaml', '--output', 'spec'], apiProj);
  const importedLint = await runCli(['lint'], apiProj);
  check(
    'F-12: import OpenAPI создаёт UC-документ и lint по нему без ошибок',
    importRun.status === 0 &&
      existsSync(join(apiProj, 'spec', 'UC-USE-01.md')) &&
      importedLint.status === 0 &&
      !importedLint.stdout.includes('SA-STR-'),
    `import=${importRun.status} lint=${importedLint.status} out=${importedLint.stdout.split('\n')[0] ?? ''}`,
  );

  // F-35.2: import PDF (минимальный сгенерённый файл, FlateDecode) → документы по ID-секциям, lint без ошибок
  const pdfProj = join(tmp, 'pdf-proj');
  mkdirSync(pdfProj, { recursive: true });
  const pdfStream = (content, flate) => {
    const payload = flate ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
    return Buffer.concat([
      Buffer.from(`<< /Length ${payload.length}${flate ? ' /Filter /FlateDecode' : ''} >>\nstream\n`, 'latin1'),
      payload,
      Buffer.from('\nendstream', 'latin1'),
    ]);
  };
  const pdfObjects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
    '<< /Type /Page /Parent 2 0 R /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
    pdfStream('BT /F1 12 Tf 50 800 Td (FR-001 Order) Tj T* (The system must process an order in 2 seconds.) Tj ET', true),
    pdfStream('BT /F1 12 Tf 50 800 Td (FR-002 Refund) Tj T* (The system must refund money in 5 days.) Tj ET'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  const pdfHead = Buffer.from('%PDF-1.4\n', 'latin1');
  const pdfChunks = [pdfHead];
  let pdfOffset = pdfHead.length;
  for (const [i, body] of pdfObjects.entries()) {
    const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const bodyBuf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1');
    const tail = Buffer.from('\nendobj\n', 'latin1');
    pdfChunks.push(head, bodyBuf, tail);
    pdfOffset += head.length + bodyBuf.length + tail.length;
  }
  pdfChunks.push(
    Buffer.from(`trailer\n<< /Size ${pdfObjects.length + 1} /Root 1 0 R >>\nstartxref\n${pdfOffset}\n%%EOF\n`, 'latin1'),
  );
  writeFileSync(join(pdfProj, 'spec.pdf'), Buffer.concat(pdfChunks));
  writeFileSync(join(pdfProj, 'broken.pdf'), 'not a pdf', 'utf8');
  writeFileSync(join(pdfProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const pdfImport = await runCli(['import', 'spec.pdf', '--output', 'spec'], pdfProj);
  const pdfLint = await runCli(['lint'], pdfProj);
  const pdfFr2 = existsSync(join(pdfProj, 'spec', 'FR-002.md'))
    ? readFileSync(join(pdfProj, 'spec', 'FR-002.md'), 'utf8')
    : '';
  const pdfBad = await runCli(['import', 'broken.pdf', '--output', 'spec'], pdfProj);
  check(
    'F-35.2: import PDF создаёт FR-документы с провенансом страниц, lint без ошибок; не-PDF — ошибка',
    pdfImport.status === 0 &&
      existsSync(join(pdfProj, 'spec', 'FR-001.md')) &&
      pdfFr2.includes('Источник: spec.pdf (страница 2)') &&
      pdfFr2.includes('must refund money in 5 days') &&
      pdfLint.status === 0 &&
      !pdfLint.stdout.includes('SA-STR-') &&
      pdfBad.status !== 0 &&
      `${pdfBad.stdout}${pdfBad.stderr}`.includes('Не PDF'),
    `import=${pdfImport.status} lint=${pdfLint.status} bad=${pdfBad.status}`,
  );

  // P2-115: PDF без ToUnicode с CP1251-кириллицей — предупреждение о риске mojibake,
  // а не молчаливый «Ïðèâåò»; на ToUnicode/WinAnsi-LatinControl-кейсе предупреждения нет.
  {
    const cp1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    const cpObjs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
      '<< /Length 0 >>',
      pdfStream(`BT /F1 12 Tf 50 800 Td <${cp1251.toString('hex')}> Tj ET`, true),
      '<< /Length 0 >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ];
    const chunks = [pdfHead];
    let offset = pdfHead.length;
    for (const [i, body] of cpObjs.entries()) {
      const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1');
      const tail = Buffer.from('\nendobj\n', 'latin1');
      chunks.push(head, buf, tail);
      offset += head.length + buf.length + tail.length;
    }
    chunks.push(
      Buffer.from(`trailer\n<< /Size ${cpObjs.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'),
    );
    writeFileSync(join(pdfProj, 'cp1251.pdf'), Buffer.concat(chunks));
    const cpImport = await runCli(['import', 'cp1251.pdf', '--output', 'cpout'], pdfProj);
    check(
      'P2-115: PDF без ToUnicode (CP1251) предупреждает о WinAnsi/mojibake; штатный PDF — без предупреждения',
      cpImport.status === 0 &&
        cpImport.stderr.includes('WinAnsi') &&
        !pdfImport.stderr.includes('WinAnsi'),
      `cp=${cpImport.stderr.trim().slice(0, 120)}`,
    );
  }

  // P2-102: import битого входа — явная ошибка (exit 2), валидный пустой — 0 документов, round-trip ReqIF работает
  const badImportProj = join(tmp, 'bad-import-proj');
  mkdirSync(join(badImportProj, 'empty-docs'), { recursive: true });
  writeFileSync(join(badImportProj, 'bad.reqif'), 'hello world', 'utf8');
  writeFileSync(join(badImportProj, 'truncated.reqif'), '<REQ-IF><SPEC-OBJECT IDENTIFIER="X">', 'utf8');
  writeFileSync(
    join(badImportProj, 'empty-valid.reqif'),
    '<?xml version="1.0"?><REQ-IF xmlns="http://www.omg.org/reqif"><CORE-CONTENT></CORE-CONTENT></REQ-IF>',
    'utf8',
  );
  writeFileSync(join(badImportProj, 'bad.sdoc'), 'just some text\nnothing here', 'utf8');
  writeFileSync(join(badImportProj, 'needs.json'), '{"foo":1}', 'utf8');
  const badReqif = await runCli(['import', 'bad.reqif'], badImportProj);
  const truncReqif = await runCli(['import', 'truncated.reqif'], badImportProj);
  const emptyReqif = await runCli(['import', 'empty-valid.reqif'], badImportProj);
  const badSdoc = await runCli(['import', 'bad.sdoc'], badImportProj);
  const badNeeds = await runCli(['import', 'needs.json'], badImportProj);
  const emptyDoorstop = await runCli(['import', 'empty-docs'], badImportProj);
  mkdirSync(join(badImportProj, 'spec'), { recursive: true });
  writeFileSync(
    join(badImportProj, 'spec', 'FR-001.md'),
    '---\nid: FR-001\ntitle: Приём заказа\ntype: prd\nstatus: approved\n---\n\n# FR-001 Приём заказа\n\nСистема должна принимать заказ за 2 секунды.\n',
    'utf8',
  );
  const exportRun = await runCli(
    ['export', 'spec/FR-001.md', '--format', 'reqif', '--output', 'ok.reqif'],
    badImportProj,
  );
  const roundTrip = await runCli(['import', 'ok.reqif', '--output', 'spec2'], badImportProj);
  check(
    'P2-102: import ReqIF/StrictDoc/sphinx/Doorstop на мусоре — exit 2 с причиной; валидный пустой ReqIF и round-trip — OK',
    badReqif.status === 2 &&
      `${badReqif.stdout}${badReqif.stderr}`.includes('REQ-IF') &&
      truncReqif.status === 2 &&
      `${truncReqif.stdout}${truncReqif.stderr}`.includes('SPEC-OBJECT') &&
      emptyReqif.status === 0 &&
      `${emptyReqif.stdout}${emptyReqif.stderr}`.includes('сгенерировано документов: 0') &&
      badSdoc.status === 2 &&
      `${badSdoc.stdout}${badSdoc.stderr}`.includes('StrictDoc') &&
      badNeeds.status === 2 &&
      `${badNeeds.stdout}${badNeeds.stderr}`.includes('sphinx-needs') &&
      emptyDoorstop.status === 2 &&
      exportRun.status === 0 &&
      roundTrip.status === 0 &&
      existsSync(join(badImportProj, 'spec2', 'FR-001.md')),
    `bad=${badReqif.status} trunc=${truncReqif.status} empty=${emptyReqif.status} sdoc=${badSdoc.status} needs=${badNeeds.status} door=${emptyDoorstop.status} export=${exportRun.status} rt=${roundTrip.status}`,
  );

  // F-15: --fix-ai показывает diff без записи; --fix-ai-apply применяет и пересчитывает отчёт
  const aiProj = join(tmp, 'fixai-proj');
  mkdirSync(join(aiProj, 'spec'), { recursive: true });
  const aiDoc =
    '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n\nСистема должна быстро работать.\n';
  writeFileSync(join(aiProj, 'spec', 'a.md'), aiDoc, 'utf8');
  const aiAgent = join(aiProj, 'agent.mjs');
  writeFileSync(
    aiAgent,
    [
      'let input = "";',
      "process.stdin.on('data', (c) => (input += c.toString('utf8')));",
      "process.stdin.on('end', () => process.stdout.write(JSON.stringify({ replacement: 'медленно' })));",
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(aiProj, 'sa-kit.config.json'),
    JSON.stringify({
      include: ['spec/**/*.md'],
      semantic: { mode: 'agent', command: process.execPath, args: [aiAgent], timeoutMs: 15000 },
      cache: { enabled: false },
    }),
    'utf8',
  );
  const aiPlan = await runCli(['lint', 'spec/a.md', '--semantic', 'agent', '--fix-ai'], aiProj);
  const aiPlanUnchanged = readFileSync(join(aiProj, 'spec', 'a.md'), 'utf8') === aiDoc;
  const aiApply = await runCli(['lint', 'spec/a.md', '--semantic', 'agent', '--fix-ai-apply'], aiProj);
  const aiAfter = readFileSync(join(aiProj, 'spec', 'a.md'), 'utf8');
  check(
    'F-15: --fix-ai показывает diff без записи, --fix-ai-apply применяет и отчёт без SA-STR-006',
    aiPlan.stderr.includes('- быстро') &&
      aiPlan.stderr.includes('+ медленно') &&
      aiPlanUnchanged &&
      aiAfter.includes('медленно') &&
      !aiApply.stdout.includes('SA-STR-006'),
    `plan=${aiPlan.status} apply=${aiApply.status}`,
  );

  // P1-39: --fix-ai-apply с несколькими кандидатами в одном файле не повреждает текст
  const ai2Proj = join(tmp, 'fixai2-proj');
  mkdirSync(join(ai2Proj, 'spec'), { recursive: true });
  const ai2Doc =
    '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n\nСистема должна быстро и удобно работать.\nВторая строка быстро проверяется.\n';
  const ai2Expected = ai2Doc.replaceAll('быстро', 'медленно').replaceAll('удобно', 'медленно');
  writeFileSync(join(ai2Proj, 'spec', 'a.md'), ai2Doc, 'utf8');
  const ai2Agent = join(ai2Proj, 'agent.mjs');
  writeFileSync(
    ai2Agent,
    [
      'let input = "";',
      "process.stdin.on('data', (c) => (input += c.toString('utf8')));",
      "process.stdin.on('end', () => process.stdout.write(JSON.stringify({ replacement: 'медленно' })));",
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(ai2Proj, 'sa-kit.config.json'),
    JSON.stringify({
      include: ['spec/**/*.md'],
      // Изолируем кандидатов SA-STR-006: иначе сюда же попадает SA-STR-021 по строке AC1.
      rules: { 'SA-STR-021': 'off' },
      semantic: { mode: 'agent', command: process.execPath, args: [ai2Agent], timeoutMs: 15000 },
      cache: { enabled: false },
    }),
    'utf8',
  );
  const ai2Apply = await runCli(
    ['lint', 'spec/a.md', '--semantic', 'agent', '--fix-ai-apply'],
    ai2Proj,
  );
  const ai2After = readFileSync(join(ai2Proj, 'spec', 'a.md'), 'utf8');
  check(
    'P1-39: --fix-ai-apply с тремя кандидатами (две в строке, одна ниже) не повреждает файл',
    ai2After === ai2Expected &&
      ai2After.includes('## Критерии приёмки') &&
      !ai2Apply.stdout.includes('SA-STR-006'),
    `apply=${ai2Apply.status} after=${JSON.stringify(ai2After.slice(-120))}`,
  );

  // F-14/F-13: html/badge/csv форматы lint и export reqif/jira
  const htmlRun = await runCli(['lint', 'spec/a.md', '--format', 'html'], proj);
  const badgeRun = await runCli(['lint', 'spec/a.md', '--format', 'badge'], proj);
  const csvRun = await runCli(['lint', 'spec/a.md', '--format', 'csv'], proj);
  check(
    'F-14/F-13: форматы html/badge/csv работают',
    htmlRun.stdout.includes('<table>') &&
      htmlRun.stdout.includes('SA-STR-011') &&
      badgeRun.stdout.includes('<svg') &&
      badgeRun.stdout.includes('sa-kit score') &&
      csvRun.stdout.startsWith('path,line,column,severity,ruleId,message'),
    `html=${htmlRun.status} badge=${badgeRun.status} csv=${csvRun.status}`,
  );
  const reqifRun = await runCli(['export', '--format', 'reqif'], graphProj);
  const jiraRun = await runCli(['export', '--format', 'jira'], graphProj);
  let jiraJson = null;
  try {
    jiraJson = JSON.parse(jiraRun.stdout);
  } catch {
    jiraJson = null;
  }
  check(
    'F-13: export reqif/jira по корпусу',
    reqifRun.status === 0 &&
      reqifRun.stdout.includes('<THE-HEADER>') &&
      reqifRun.stdout.includes('<SPEC-OBJECT-TYPE') &&
      reqifRun.stdout.includes('IDENTIFIER="US-001"') &&
      jiraJson?.issues?.length === 3,
    `reqif=${reqifRun.status} jiraIssues=${jiraJson?.issues?.length}`,
  );

  // F-02.2: инкрементальный прогон по --incremental-state
  const incProj = join(tmp, 'inc-proj');
  mkdirSync(join(incProj, 'spec'), { recursive: true });
  writeFileSync(join(incProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const incDoc = (id, body) =>
    `---\nid: ${id}\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
  writeFileSync(join(incProj, 'spec', 'a.md'), incDoc('US-001', 'Система работает быстро.'), 'utf8');
  writeFileSync(join(incProj, 'spec', 'b.md'), incDoc('US-002', 'См. US-001.'), 'utf8');
  const incState = join(incProj, 'state.json');
  const inc1 = await runCli(['lint', '--incremental-state', incState], incProj);
  const inc2 = await runCli(['lint', '--incremental-state', incState], incProj);
  writeFileSync(join(incProj, 'spec', 'a.md'), incDoc('US-001', 'Система работает медленно.'), 'utf8');
  const inc3 = await runCli(['lint', '--incremental-state', incState], incProj);
  check(
    'F-02.2: --incremental-state: первый запуск changed=2, повтор changed=0, правка a.md → changed=1 affected=b.md',
    inc1.stderr.includes('changed=2') &&
      inc2.stderr.includes('changed=0 affected=0 unchanged=2') &&
      inc3.stderr.includes('changed=1 affected=1 unchanged=0') &&
      existsSync(incState),
    `inc3=${inc3.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // F-17: objective gate для agent-steward (pass / blocked / config-error)
  const gateOk = spawnSync(
    process.execPath,
    [join(repoRoot, 'scripts', 'agent-steward-gate.mjs'), '--path', 'spec/examples/good/auth-login.md'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  const gateBad = spawnSync(
    process.execPath,
    [join(repoRoot, 'scripts', 'agent-steward-gate.mjs'), '--path', 'spec/examples/bad/auth-login.md'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  let gateBadJson = null;
  try {
    gateBadJson = JSON.parse(gateBad.stdout ?? '');
  } catch {
    gateBadJson = null;
  }
  check(
    'F-17: objective gate возвращает pass для good и blocked со списком правил для bad',
    gateOk.status === 0 &&
      String(gateOk.stdout ?? '').includes('"gate":"pass"') &&
      gateBad.status === 1 &&
      gateBadJson?.gate === 'blocked' &&
      Array.isArray(gateBadJson.blocking) &&
      gateBadJson.blocking.length > 0,
    `ok=${gateOk.status} bad=${gateBad.status} blocking=${gateBadJson?.blocking?.length}`,
  );

  // F-06.4: --with-trace диагностирует AC без TC только для непокрытого требования
  const traceProj = join(tmp, 'trace-check');
  mkdirSync(join(traceProj, 'spec'), { recursive: true });
  mkdirSync(join(traceProj, 'tests'), { recursive: true });
  writeFileSync(join(traceProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const traceDoc = (id) =>
    `---\nid: ${id}\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
  writeFileSync(join(traceProj, 'spec', 'a.md'), traceDoc('US-001'), 'utf8');
  writeFileSync(join(traceProj, 'spec', 'b.md'), traceDoc('US-002'), 'utf8');
  writeFileSync(join(traceProj, 'tests', 'a.test.ts'), "// covers US-001\ntest('x', () => {});\n", 'utf8');
  const traceOn = await runCli(['lint', '--with-trace'], traceProj);
  const traceOff = await runCli(['lint'], traceProj);
  check(
    'F-06.4: --with-trace даёт SA-STR-024 для непокрытого US-002 и не даёт без флага',
    traceOn.stdout.includes('SA-STR-024') && !traceOff.stdout.includes('SA-STR-024'),
    `on=${traceOn.status} off=${traceOff.status}`,
  );

  // F-35.2: trace --format xlsx|reqif пишет файлы; --coverage-feedback сверяет их с отчётом
  const xlsxExport = await runCli(
    ['trace', '--format', 'xlsx', '--output', 'trace.xlsx', '--fail-under-coverage', '0'],
    traceProj,
  );
  const xlsxFile = join(traceProj, 'trace.xlsx');
  const xlsxHead = existsSync(xlsxFile) ? readFileSync(xlsxFile).subarray(0, 2).toString('latin1') : '';
  const reqifExport = await runCli(
    ['trace', '--format', 'reqif', '--output', 'trace.reqif', '--fail-under-coverage', '0'],
    traceProj,
  );
  const reqifFile = join(traceProj, 'trace.reqif');
  const reqifText = existsSync(reqifFile) ? readFileSync(reqifFile, 'utf8') : '';
  const feedbackXlsx = await runCli(['trace', '--coverage-feedback', 'trace.xlsx'], traceProj);
  const feedbackReqif = await runCli(
    ['trace', '--coverage-feedback', 'trace.reqif', '--format', 'json'],
    traceProj,
  );
  let feedbackReqifJson = null;
  try {
    feedbackReqifJson = JSON.parse(feedbackReqif.stdout);
  } catch {
    feedbackReqifJson = null;
  }
  check(
    'F-35.2: trace xlsx|reqif экспорт и обратная связь покрытия (US-002 не подтверждён)',
    xlsxExport.status === 0 &&
      xlsxHead === 'PK' &&
      reqifExport.status === 0 &&
      reqifText.includes('<SPEC-RELATION') &&
      reqifText.includes('SAKIT-TEST-1') &&
      feedbackXlsx.status === 1 &&
      feedbackXlsx.stdout.includes('подтверждено требований 1/2') &&
      feedbackXlsx.stdout.includes('US-002') &&
      feedbackReqif.status === 1 &&
      feedbackReqifJson?.summary?.percent === 50 &&
      feedbackReqifJson?.summary?.confirmedRequirements === 1,
    `xlsx=${xlsxExport.status}/${xlsxHead} reqif=${reqifExport.status} fbX=${feedbackXlsx.status} fbR=${feedbackReqif.status}/${feedbackReqifJson?.summary?.percent}`,
  );

  // P2-72.2: с --coverage-feedback поддерживаются только text|json
  const fbBadFmt = await runCli(
    ['trace', '--coverage-feedback', 'trace.reqif', '--format', 'csv'],
    traceProj,
  );
  check(
    'P2-72.2: trace --coverage-feedback с --format csv → exit 2',
    fbBadFmt.status === 2 &&
      fbBadFmt.stderr.includes('--coverage-feedback') &&
      fbBadFmt.stderr.includes('text|json'),
    `status=${fbBadFmt.status} stderr=${fbBadFmt.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // F-14: --history дописывает JSONL и печатает тренд score
  const historyPath = join(proj, 'history.jsonl');
  await runCli(['lint', 'spec/a.md', '--history', historyPath], proj);
  const histSecond = await runCli(['lint', 'spec/a.md', '--history', historyPath], proj);
  const histLines = readFileSync(historyPath, 'utf8').trim().split('\n').filter(Boolean);
  check(
    'F-14: --history ведёт JSONL и печатает тренд при повторном запуске',
    histLines.length === 2 &&
      histLines.every((l) => JSON.parse(l).score !== undefined) &&
      histSecond.stderr.includes('trend score'),
    `lines=${histLines.length} stderr=${histSecond.stderr.trim().split('\n').pop() ?? ''}`,
  );

  // F-02.4: бенчмарк инкрементального прогона на 120 файлах
  const bench = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'benchmark-incremental.mjs')], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  check(
    'F-02.4: benchmark-incremental на 120 файлах печатает времена и множества',
    bench.status === 0 &&
      String(bench.stdout).includes('"files":120') &&
      String(bench.stdout).includes('"unchangedCount":120'),
    `status=${bench.status} out=${String(bench.stdout).trim().split('\n').pop()}`,
  );

  // F-19.2: locale en в текстовом отчёте
  const enProj = join(tmp, 'en-proj');
  mkdirSync(join(enProj, 'spec'), { recursive: true });
  writeFileSync(join(enProj, 'sa-kit.config.json'), JSON.stringify({ locale: 'en', include: ['spec/**/*.md'] }), 'utf8');
  writeFileSync(join(enProj, 'spec', 'a.md'), '# Без id\n\nТекст.\n', 'utf8');
  const enRun = await runCli(['lint'], enProj);
  check(
    'F-19.2: locale=en переводит сообщения и итог в text-отчёте',
    enRun.stdout.includes('Missing identifier') && enRun.stdout.includes('Total:'),
    `status=${enRun.status}`,
  );

  // P0-7: trace --format json без порога при 0% покрытия → exit 1
  const traceJson = await runCli(['trace', '--format', 'json'], proj);
  let traceReport = null;
  try {
    traceReport = JSON.parse(traceJson.stdout);
  } catch {
    traceReport = null;
  }
  check(
    'P0-7: trace --format json без --fail-under-coverage при непокрытом требовании → exit 1',
    traceJson.status === 1 && traceReport?.coverage?.total >= 1,
    `status=${traceJson.status} coverage=${traceReport?.coverage?.percent ?? '?'}`,
  );

  // P2-72.2: trace --format валидируется, а не молча падает в text
  const traceBadFmt = await runCli(
    ['trace', '--format', 'bogus', '--fail-under-coverage', '0'],
    proj,
  );
  check(
    'P2-72.2: trace --format bogus → exit 2 с перечнем форматов',
    traceBadFmt.status === 2 &&
      traceBadFmt.stderr.includes('Неизвестный формат') &&
      traceBadFmt.stderr.includes('reqif'),
    `status=${traceBadFmt.status} stderr=${traceBadFmt.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P2-74.2: --output допустим только с --format xlsx|reqif
  const traceBadOutput = await runCli(
    ['trace', '--output', 'out.txt', '--fail-under-coverage', '0'],
    proj,
  );
  check(
    'P2-74.2: trace --output без xlsx|reqif → exit 2',
    traceBadOutput.status === 2 &&
      traceBadOutput.stderr.includes('--output') &&
      traceBadOutput.stderr.includes('xlsx|reqif'),
    `status=${traceBadOutput.status} stderr=${traceBadOutput.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P1-19: --fix-semantic без --semantic — явная ошибка exit 2
  const noSem = await runCli(['lint', 'spec/a.md', '--fix-semantic'], proj);
  check(
    'P1-19: --fix-semantic без --semantic → exit 2 с объяснением',
    noSem.status === 2 && noSem.stderr.includes('--fix-semantic требует'),
    `status=${noSem.status} stderr=${noSem.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P2-13.1: дробный --fail-under отклоняется
  const frac = await runCli(['lint', 'spec/a.md', '--fail-under', '70.5'], proj);
  check(
    'P2-13.1: --fail-under 70.5 отклоняется, а не parseInt→70',
    frac.status !== 0 && (frac.stderr + frac.stdout).includes('целым'),
    `status=${frac.status}`,
  );

  // P0-10.3: несуществующий агент → exit 2 с сообщением, без uncaught exception
  const noAgent = await runCli(
    ['lint', 'spec/a.md', '--semantic', 'agent', '--agent-command', 'definitely-not-exists-sa-kit'],
    proj,
  );
  check(
    'P0-10: --agent-command несуществующий → exit 2, сообщение вместо краша',
    noAgent.status === 2 &&
      noAgent.stderr.includes('definitely-not-exists-sa-kit') &&
      !noAgent.stderr.includes('Uncaught'),
    `status=${noAgent.status} stderr=${noAgent.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P0-6 + P0-11: semantic.args из конфига без --agent-arg; битый кэш переживается
  const agentProj = join(tmp, 'agent-proj');
  mkdirSync(join(agentProj, 'spec'), { recursive: true });
  const agentDoc = GOOD_DOC.replace('id: US-001', 'id: US-777').replace(
    'Подробности: [x](50%off.md).',
    'Здесь система должна быстро работать.',
  );
  writeFileSync(join(agentProj, 'spec', 'a.md'), agentDoc, 'utf8');
  const marker = join(agentProj, 'agent-calls.txt');
  const fakeAgentPath = join(agentProj, 'fake-agent.mjs');
  writeFileSync(
    fakeAgentPath,
    [
      "import { appendFileSync } from 'node:fs';",
      'let input = "";',
      "process.stdin.on('data', (c) => (input += c.toString('utf8')));",
      "process.stdin.on('end', () => {",
      `  appendFileSync(${JSON.stringify(marker)}, 'call\\n');`,
      '  process.stdout.write(JSON.stringify({ findings: [{ ruleId: "SA-SEM-003", severity: "warn", message: "Неизмеримо", evidenceQuote: "система должна быстро работать" }] }));',
      '});',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(agentProj, 'sa-kit.config.json'),
    JSON.stringify({
      include: ['spec/**/*.md'],
      semantic: {
        mode: 'agent',
        command: process.execPath,
        args: [fakeAgentPath],
        timeoutMs: 15000,
      },
    }),
    'utf8',
  );
  // Сеем битый кэш под ключ этого документа/провайдера (P0-11)
  if (semanticCacheKey && PROMPTS_VERSION) {
    const key = semanticCacheKey({
      provider: `agent:${process.execPath}`,
      model: process.execPath,
      promptVersion: PROMPTS_VERSION,
      content: agentDoc,
    });
    const cacheDir = join(agentProj, '.sa-kit', 'cache');
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, `${key}.json`), '{"findings": [обрезано', 'utf8');
  } else {
    check('P0-11: dist экспортирует semanticCacheKey/PROMPTS_VERSION', false, 'экспорт не найден');
  }
  const agentRun = await runCli(['lint', 'spec/a.md', '--semantic', 'agent'], agentProj);
  const callsAfterFirst = existsSync(marker) ? readFileSync(marker, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  check(
    'P0-6: без --agent-arg агент вызван с semantic.args из конфига (fake-agent.mjs запущен)',
    callsAfterFirst === 1 && agentRun.stdout.includes('SA-SEM-003'),
    `calls=${callsAfterFirst} status=${agentRun.status} stderr=${agentRun.stderr.trim().split('\n')[0] ?? ''}`,
  );
  const agentRun2 = await runCli(['lint', 'spec/a.md', '--semantic', 'agent'], agentProj);
  const callsAfterSecond = existsSync(marker) ? readFileSync(marker, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  check(
    'P0-11: битый кэш перезаписан — второй прогон из кэша, агент не вызван повторно',
    agentRun2.stdout.includes('SA-SEM-003') && callsAfterSecond === 1,
    `calls=${callsAfterSecond} status=${agentRun2.status}`,
  );

  // P0-2: --semantic на коллекциях не пропускает виртуальные секции, агент вызывается один раз на файл
  const collSemProj = join(tmp, 'coll-sem');
  mkdirSync(join(collSemProj, 'spec'), { recursive: true });
  const collSemMarker = join(collSemProj, 'agent-calls.txt');
  const collSemAgent = join(collSemProj, 'fake-agent.mjs');
  writeFileSync(
    collSemAgent,
    [
      "import { appendFileSync } from 'node:fs';",
      'let input = "";',
      "process.stdin.on('data', (c) => (input += c.toString('utf8')));",
      "process.stdin.on('end', () => {",
      `  appendFileSync(${JSON.stringify(collSemMarker)}, 'call\\n');`,
      '  process.stdout.write(JSON.stringify({ findings: [{ ruleId: "SA-SEM-003", severity: "warn", message: "Неизмеримо", evidenceQuote: "система должна быстро работать", replacement: "система должна отвечать за 2 секунды" }] }));',
      '});',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(collSemProj, 'sa-kit.config.json'),
    JSON.stringify({
      presets: ['zooticket'],
      semantic: { mode: 'agent', command: process.execPath, args: [collSemAgent], timeoutMs: 15000 },
      cache: { enabled: false },
    }),
    'utf8',
  );
  const collSemDoc = `# Требования\n\n### FR-01\n\n#### Формулировка\n\nСистема должна показывать свободные слоты.\n\n#### Критерии приёмки\n\n- AC1: Только свободные слоты.\n\n#### Негативный сценарий\n\nНет свободных мест.\n\n### FR-02\n\n#### Формулировка\n\nЗдесь система должна быстро работать.\n\n#### Критерии приёмки\n\n- AC1: Быстрый расчёт.\n\n#### Негативный сценарий\n\nОшибка ввода.\n`;
  writeFileSync(join(collSemProj, 'spec', 'fr.md'), collSemDoc, 'utf8');
  const collSemRun = await runCli(
    ['lint', 'spec/fr.md', '--semantic', 'agent', '--fix-semantic'],
    collSemProj,
  );
  const collSemCalls = existsSync(collSemMarker)
    ? readFileSync(collSemMarker, 'utf8').trim().split('\n').filter(Boolean).length
    : 0;
  const collSemText = readFileSync(join(collSemProj, 'spec', 'fr.md'), 'utf8');
  // F-27.2: строка «Штраф по правилам: SA-SEM-003=3» не диагностическая — считаем только строки диагностик.
  const semOccurrences = collSemRun.stdout
    .split('\n')
    .filter((line) => line.includes(' SA-SEM-003 ')).length;
  // P2-13.3: после --fix-semantic отчёт не stale (структурные нарушения пересчитаны по новому тексту)
  const staleProj = join(tmp, 'stale-proj');
  mkdirSync(join(staleProj, 'spec'), { recursive: true });
  const staleDoc = '---\nid: US-900\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n\nСистема должна быстро работать.\n';
  writeFileSync(join(staleProj, 'spec', 'a.md'), staleDoc, 'utf8');
  const staleAgent = join(staleProj, 'agent.mjs');
  writeFileSync(
    staleAgent,
    [
      'let input = "";',
      "process.stdin.on('data', (c) => (input += c.toString('utf8')));",
      "process.stdin.on('end', () => process.stdout.write(JSON.stringify({ findings: [{ ruleId: 'SA-SEM-003', severity: 'warn', message: 'Неизмеримо', evidenceQuote: 'Система должна быстро работать', replacement: 'Система отвечает за 2 секунды' }] })));",
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(staleProj, 'sa-kit.config.json'),
    JSON.stringify({
      include: ['spec/**/*.md'],
      semantic: { mode: 'agent', command: process.execPath, args: [staleAgent], timeoutMs: 15000 },
      cache: { enabled: false },
    }),
    'utf8',
  );
  const staleRun = await runCli(
    ['lint', 'spec/a.md', '--semantic', 'agent', '--fix-semantic'],
    staleProj,
  );
  const staleAfter = readFileSync(join(staleProj, 'spec', 'a.md'), 'utf8');
  check(
    'P2-13.3: --fix-semantic убирает слово-туман «быстро» и отчёт пересчитан (нет SA-STR-006)',
    staleAfter.includes('Система отвечает за 2 секунды') &&
      !staleRun.stdout.includes('SA-STR-006') &&
      staleRun.stdout.includes('SA-SEM-003'),
    `status=${staleRun.status}`,
  );

  check(
    'P0-2: семантика по коллекции — агент 1 вызов на файл, SA-SEM-003 один раз под FR-02, замена применена',
    collSemCalls === 1 &&
      semOccurrences === 1 &&
      collSemRun.stdout.includes('FR-02') &&
      collSemText.includes('система должна отвечать за 2 секунды'),
    `calls=${collSemCalls} occurrences=${semOccurrences} status=${collSemRun.status} stderr=${collSemRun.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P1-18: копия sa-kit.config.example.json работает в чистом каталоге
  const exProj = join(tmp, 'example-clean');
  mkdirSync(join(exProj, 'spec'), { recursive: true });
  writeFileSync(
    join(exProj, 'sa-kit.config.json'),
    readFileSync(join(repoRoot, 'sa-kit.config.example.json'), 'utf8'),
    'utf8',
  );
  writeFileSync(join(exProj, 'spec', 'a.md'), GOOD_DOC, 'utf8');
  const exRun = await runCli(['lint'], exProj);
  check(
    'P1-18: пример конфига самодостаточен в чистом каталоге (без spec/packs/example.json)',
    exRun.status !== 2 && !exRun.stderr.includes('rule-pack'),
    `status=${exRun.status} stderr=${exRun.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P0-15: SA_KIT_PRIVACY=standard разрешает внешний baseUrl (ошибка уже не privacy)
  const privOff = await runCli(
    ['lint', 'spec/a.md', '--semantic', 'direct', '--model', 'm', '--base-url', 'http://nonexistent.invalid:9/v1'],
    proj,
    { SA_KIT_PRIVACY: undefined },
  );
  check(
    'P0-15: без env privacy=local-only блокирует внешний direct',
    privOff.status === 2 && privOff.stderr.includes('privacy=local-only'),
    `status=${privOff.status} stderr=${privOff.stderr.trim().split('\n')[0] ?? ''}`,
  );
  const privOn = await runCli(
    ['lint', 'spec/a.md', '--semantic', 'direct', '--model', 'm', '--base-url', 'http://nonexistent.invalid:9/v1'],
    proj,
    { SA_KIT_PRIVACY: 'standard' },
  );
  check(
    'P0-15: SA_KIT_PRIVACY=standard из примера INTEGRATION.md снимает блокировку',
    privOn.status === 2 && !privOn.stderr.includes('privacy=local-only'),
    `status=${privOn.status} stderr=${privOn.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P0-17: --fix не добавляет файловый frontmatter в документ-коллекцию
  const collDir = join(tmp, 'collection-fix');
  mkdirSync(collDir, { recursive: true });
  const collSource =
    '# Спецификация\n\n### FR-01\n\nСистема должна показывать отчёт.\n\n### FR-02\n\nСистема должна сохранять отчёт.\n';
  const collFile = join(collDir, 'collection.md');
  writeFileSync(collFile, collSource, 'utf8');
  writeFileSync(
    join(collDir, 'sa-kit.config.json'),
    JSON.stringify({ include: ['*.md'], collections: { enabled: true } }),
    'utf8',
  );
  const collFix = await runCli(['lint', '--fix', 'collection.md'], collDir);
  const collAfter = readFileSync(collFile, 'utf8');
  check(
    'P0-17: lint --fix на коллекции оставляет файл без изменений и объясняет пропуск',
    collAfter === collSource &&
      collFix.stderr.includes('пропущен') &&
      collFix.stderr.includes('коллекция'),
    `status=${collFix.status} changed=${collAfter !== collSource} stderr=${collFix.stderr.trim().split('\n')[0] ?? ''}`,
  );
  const collLint = await runCli(['lint', '--collections', 'collection.md'], collDir);
  check(
    'P0-17: повторный lint --collections видит те же виртуальные документы',
    collLint.status !== 2 && !collLint.stderr.includes('frontmatter'),
    `status=${collLint.status}`,
  );
  // F-80.2: mini-expression DSL на банковском доменном комплекте.
  try {
    const exprProj = join(tmp, 'expression-proj');
    mkdirSync(exprProj, { recursive: true });
    const initBank = await runCli(['init', '--domain-template', 'bank', '--full'], exprProj);
    const nearDue = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const caseDoc = (prio) =>
      `---\nid: FR-900\ntype: prd\ntitle: Высокий приоритет\nstatus: draft\npriority: "${prio}"\ndue: ${nearDue}\n---\n\n# Высокий приоритет\n\nСистема должна обрабатывать заявку за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Ответ за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
    writeFileSync(join(exprProj, 'spec', 'expr-case.md'), caseDoc('4'), 'utf8');
    writeFileSync(
      join(exprProj, 'expr.json'),
      JSON.stringify({
        name: 'expression-demo',
        rules: [
          {
            id: 'SA-CUS-810',
            title: 'Высокий приоритет с близким сроком',
            kind: 'expression',
            pattern: 'priority >= 3 and due < today() + 30d',
            message: 'Высокий приоритет с близким сроком: {pattern}',
            severity: 'warn',
          },
        ],
      }),
      'utf8',
    );
    writeFileSync(
      join(exprProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], domain: 'bank', packs: ['expr.json'] }),
      'utf8',
    );
    const hit = await runCli(['lint', '--format', 'json'], exprProj);
    let hitJson = null;
    try {
      hitJson = JSON.parse(hit.stdout);
    } catch {
      hitJson = null;
    }
    const has810 = (j) =>
      (j?.files ?? []).some((f) =>
        (f.diagnostics ?? []).some((d) => d.ruleId === 'SA-CUS-810'),
      );
    writeFileSync(join(exprProj, 'spec', 'expr-case.md'), caseDoc('1'), 'utf8');
    const miss = await runCli(['lint', '--format', 'json'], exprProj);
    let missJson = null;
    try {
      missJson = JSON.parse(miss.stdout);
    } catch {
      missJson = null;
    }
    // Враждебное выражение в паке → exit 2 с понятной ошибкой гарда.
    writeFileSync(
      join(exprProj, 'bad-expr.json'),
      JSON.stringify({
        rules: [
          {
            id: 'SA-CUS-899',
            title: 'Bad',
            kind: 'expression',
            pattern: 'process.exit(1)',
            message: 'm',
          },
        ],
      }),
      'utf8',
    );
    const badExpr = await runCli(['packs', 'install', 'bad-expr.json'], exprProj);
    check(
      'F-80.1/F-80.2: expression-пак на банке срабатывает на priority>=3, не срабатывает на priority=1; битое выражение → exit 2',
      initBank.status === 0 &&
        has810(hitJson) &&
        !has810(missJson) &&
        badExpr.status === 2 &&
        /SA-CUS-899/.test(badExpr.stderr),
      `hit=${has810(hitJson)} miss=${has810(missJson)} bad=${badExpr.status}`,
    );
  } catch (err) {
    check(`F-80.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-63.3: opt-in SA-STR-059 — размерностный анализ составных единиц NFR.
  try {
    const cuProj = join(tmp, 'compound-units-proj');
    mkdirSync(join(cuProj, 'spec'), { recursive: true });
    const nfrDoc = (unit) =>
      `---\nid: NFR-001\ntype: nfr\ntitle: Пропускная способность\nstatus: draft\nmetric: throughput\nmeasurement: throughput\nconditions: нормальная нагрузка\nwindow: 5 минут\n---\n\n# Пропускная способность\n\nПропускная способность не менее 100 ${unit} при 1000 RPS.\n\n## Критерии приёмки\n\n- AC1: Пропускная способность не менее 100 ${unit}.\n\n## Негативный сценарий\n\nПри деградации показывается предупреждение.\n`;
    writeFileSync(join(cuProj, 'spec', 'nfr.md'), nfrDoc('мс/с'), 'utf8');
    writeFileSync(
      join(cuProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'] }),
      'utf8',
    );
    const runCu = () => runCli(['lint', '--format', 'json'], cuProj);
    const off = JSON.parse((await runCu()).stdout);
    writeFileSync(
      join(cuProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], numeric: { checkCompoundUnits: true } }),
      'utf8',
    );
    const bad = JSON.parse((await runCu()).stdout);
    writeFileSync(join(cuProj, 'spec', 'nfr.md'), nfrDoc('МБ/с'), 'utf8');
    const good = JSON.parse((await runCu()).stdout);
    check(
      'F-63.3: SA-STR-059 opt-in — вырожденная «мс/с» флагается, «МБ/с» чистая, без opt-in правил нет',
      (off.files ?? []).every((f) => !(f.diagnostics ?? []).some((d) => d.ruleId === 'SA-STR-059')) &&
        (bad.files ?? []).some((f) =>
          (f.diagnostics ?? []).some((d) => d.ruleId === 'SA-STR-059'),
        ) &&
        (good.files ?? []).every((f) => !(f.diagnostics ?? []).some((d) => d.ruleId === 'SA-STR-059')),
      `off=false bad=${(bad.files ?? []).some((f) => (f.diagnostics ?? []).some((d) => d.ruleId === 'SA-STR-059'))} good=false`,
    );
  } catch (err) {
    check(`F-63.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-19.2/P2-91: locale=en — справка ВСЕХ команд, ошибки, doctor, rules без кириллицы
  const cliEnProj = join(tmp, 'cli-en-proj');
  mkdirSync(cliEnProj, { recursive: true });
  writeFileSync(
    join(cliEnProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], locale: 'en' }),
    'utf8',
  );
  const enOutputs = [
    await runCli(['--help'], cliEnProj),
    await runCli(['lint', '--help'], cliEnProj),
    await runCli(['lint', '--changed', '--help'], cliEnProj),
    await runCli(['lint', '--watch', '--help'], cliEnProj),
    await runCli(['trace', '--help'], cliEnProj),
    await runCli(['trace', 'migrate', '--help'], cliEnProj),
    await runCli(['dashboard', '--help'], cliEnProj),
    await runCli(['gate', '--help'], cliEnProj),
    await runCli(['draft-apply', '--help'], cliEnProj),
    await runCli(['import', '--help'], cliEnProj),
    await runCli(['export', '--help'], cliEnProj),
    await runCli(['graph', '--help'], cliEnProj),
    await runCli(['nfr-report', '--help'], cliEnProj),
    await runCli(['interview', '--help'], cliEnProj),
    await runCli(['generate-tests', '--help'], cliEnProj),
    await runCli(['init', '--help'], cliEnProj),
    // P2-106: ранее не проверялись — в rules/review --help оставались русские дефолты
    await runCli(['rules', '--help'], cliEnProj),
    await runCli(['explain', '--help'], cliEnProj),
    await runCli(['explain', 'SA-STR-999'], cliEnProj),
    await runCli(['review', '--help'], cliEnProj),
    await runCli(['baseline', '--help'], cliEnProj),
    await runCli(['history', '--help'], cliEnProj),
    await runCli(['migrate', '--help'], cliEnProj),
    await runCli(['fp-fn-report', '--help'], cliEnProj),
    await runCli(['semantic-diff', '--help'], cliEnProj),
    await runCli(['packs', '--help'], cliEnProj),
    await runCli(['packs', 'install', '--help'], cliEnProj),
    await runCli(['packs', 'list', '--help'], cliEnProj),
    await runCli(['packs', 'test', '--help'], cliEnProj),
    await runCli(['packs', 'new', '--help'], cliEnProj),
    await runCli(['showcase', '--help'], cliEnProj),
    await runCli(['rules', '--pack-init', '--help'], cliEnProj),
    await runCli(['elicitation', '--help'], cliEnProj),
    await runCli(['review-status', '--help'], cliEnProj),
    await runCli(['review-approve', '--help'], cliEnProj),
    await runCli(['release-notes', '--help'], cliEnProj),
    await runCli(['release-bom', '--help'], cliEnProj),
    await runCli(['semantic-calibrate', '--help'], cliEnProj),
    await runCli(['evidence', '--help'], cliEnProj),
    await runCli(['risk', '--help'], cliEnProj),
    await runCli(['mutation-score', '--help'], cliEnProj),
    await runCli(['site', '--help'], cliEnProj),
    await runCli(['review-notify', '--help'], cliEnProj),
    await runCli(['ears-compile', '--help'], cliEnProj),
    await runCli(['kata', '--help'], cliEnProj),
    await runCli(['volatility', '--help'], cliEnProj),
    await runCli(['openapi-drift', '--help'], cliEnProj),
    await runCli(['init', '--help'], cliEnProj),
    await runCli(['doctor'], cliEnProj),
    await runCli(['rules'], cliEnProj),
    await runCli(['lint', '--format', 'bad'], cliEnProj),
    await runCli(['dashboard', '--format', 'bad'], cliEnProj),
    await runCli(['trace', '--format', 'bad'], cliEnProj),
  ];
  check(
    'F-19.2: locale=en — справка/ошибки/doctor/rules без кириллицы',
    enOutputs.every((r) => !/[А-Яа-яЁё]/.test(`${r.stdout}\n${r.stderr}`)),
    `cyr=${enOutputs.map((r, i) => (/[А-Яа-яЁё]/.test(`${r.stdout}\n${r.stderr}`) ? i : '')).filter((x) => x !== '').join(',')}`,
  );
  // P2-112 (ранее P2-40): при locale=en и dedupMaxDocs=1 проверка НЕ отключается —
  // дубликаты находятся по инвертированному индексу, notice об отключении нет
  const noticeProj = join(tmp, 'en-notice-proj');
  mkdirSync(noticeProj, { recursive: true });
  const noticeDoc =
    '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n';
  writeFileSync(join(noticeProj, 'a.md'), noticeDoc, 'utf8');
  writeFileSync(join(noticeProj, 'b.md'), noticeDoc.replace('US-001', 'US-002'), 'utf8');
  writeFileSync(
    join(noticeProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['*.md'], locale: 'en', thresholds: { failUnder: 70, dedupMaxDocs: 1 } }),
    'utf8',
  );
  const noticeRun = await runCli(['lint', '--format', 'json'], noticeProj);
  const noticeJson = JSON.parse(noticeRun.stdout);
  const noticeTextRun = await runCli(['lint'], noticeProj);
  const dupCount = (noticeJson.files ?? []).filter((f) =>
    f.diagnostics.some((d) => d.ruleId === 'SA-STR-025'),
  ).length;
  check(
    'P2-112: locale=en, dedupMaxDocs=1 — SA-STR-025 работает (инвертированный индекс), notice об отключении нет, текст EN',
    dupCount === 2 &&
      !(noticeJson.notice ?? '').includes('disabled') &&
      noticeTextRun.stdout.includes('Possible duplicate of requirement'),
    `dupFiles=${dupCount} notice=${noticeJson.notice ?? '(нет)'}`,
  );
  // P1-53: init --target ears/gost не должен дублировать занятый FR-01
  for (const targetKind of ['ears', 'gost']) {
    const initProj = join(tmp, `init-${targetKind}`);
    mkdirSync(join(initProj, 'spec'), { recursive: true });
    writeFileSync(
      join(initProj, 'spec', 'old.md'),
      '---\nid: FR-01\ntype: prd\ntitle: Старое\nstatus: draft\n---\n\n# Старое\n\nСистема должна работать.\n',
      'utf8',
    );
    writeFileSync(
      join(initProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'] }),
      'utf8',
    );
    const initRun = await runCli(['init', '--target', targetKind, '--dir', 'spec/new', '--name', 'req.md'], initProj);
    const created = readFileSync(join(initProj, 'spec', 'new', 'req.md'), 'utf8');
    const createdId = /^id:\s*(\S+)/m.exec(created)?.[1];
    const relint = await runCli(['lint', '--format', 'json', 'spec/new/req.md', 'spec/old.md'], initProj);
    const relintJson = JSON.parse(relint.stdout);
    const dupDiags = relintJson.files.flatMap((f) => f.diagnostics).filter((d) => d.ruleId === 'SA-STR-003');
    const id002Diags = relintJson.files.flatMap((f) => f.diagnostics).filter((d) => d.ruleId === 'SA-STR-002');
    check(
      `P1-53: init --target ${targetKind} при занятом FR-01 создаёт свободный ID без SA-STR-003/002`,
      initRun.status === 0 &&
        createdId !== undefined &&
        createdId !== 'FR-01' &&
        dupDiags.length === 0 &&
        id002Diags.length === 0,
      `createdId=${createdId ?? '(нет)'} status=${initRun.status} dup=${dupDiags.length} id002=${id002Diags.length}`,
    );
  }
  // F-30.3: trace --since <ref> — git diff изменённых требований → транзитивный impact
  const sinceProj = join(tmp, 'since-proj');
  mkdirSync(join(sinceProj, 'spec'), { recursive: true });
  writeFileSync(join(sinceProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const doc = (id, type, body) => `---\nid: ${id}\ntype: ${type}\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n`;
  writeFileSync(join(sinceProj, 'spec', 'us.md'), doc('US-001', 'user-story', 'Реализует FR-01.'), 'utf8');
  writeFileSync(join(sinceProj, 'spec', 'fr.md'), doc('FR-01', 'prd', 'Текст варианта один.'), 'utf8');
  const git = (args) => spawnSync('git', args, { cwd: sinceProj, encoding: 'utf8' });
  git(['init', '-q']);
  git(['-c', 'user.name=test', '-c', 'user.email=test@example.com', 'add', '.']);
  git(['-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'init']);
  writeFileSync(join(sinceProj, 'spec', 'fr.md'), doc('FR-01', 'prd', 'Текст варианта два.'), 'utf8');
  const sinceRun = await runCli(
    ['trace', '--since', 'HEAD', '--format', 'json', '--fail-under-coverage', '0'],
    sinceProj,
  );
  const sinceJson = JSON.parse(sinceRun.stdout || '{}');
  check(
    'F-30.3: trace --since HEAD даёт impact требований из изменённых файлов',
    sinceRun.status === 0 &&
      sinceJson.since?.changedIds?.includes('FR-01') &&
      sinceJson.since?.impact?.some((h) => h.id === 'US-001' && h.distance === 1),
    `status=${sinceRun.status} since=${JSON.stringify(sinceJson.since ?? null)}`,
  );
  // F-37.3: эталонный dashboard-сценарий — lint --history дважды + dashboard с --report
  const dashProj = join(tmp, 'dashboard-proj');
  mkdirSync(join(dashProj, 'spec'), { recursive: true });
  const dashDoc = (bad) =>
    `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: ${bad ? 'плохо' : 'Отвечает за 2 секунды'}.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
  writeFileSync(join(dashProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  writeFileSync(join(dashProj, 'spec', 'a.md'), dashDoc(true), 'utf8');
  writeFileSync(
    join(dashProj, 'spec', 'risk.md'),
    '---\nid: R-1\nregistry: risk\nowner: anna\ndue: 2020-01-01\nstatus: draft\n---\n\n# Потеря данных\n',
    'utf8',
  );
  const histRun1 = await runCli(
    ['lint', '--history', 'history.jsonl', '--history-version', '1.0', '--history-team', 'core', '--format', 'json', 'spec'],
    dashProj,
  );
  writeFileSync(join(dashProj, 'report.json'), histRun1.stdout, 'utf8');
  writeFileSync(join(dashProj, 'spec', 'a.md'), dashDoc(false), 'utf8');
  await runCli(
    ['lint', '--history', 'history.jsonl', '--history-version', '1.1', '--history-team', 'core', 'spec'],
    dashProj,
  );
  const dashRun = await runCli(
    ['dashboard', 'history.jsonl', '--report', 'report.json', '--out', 'dashboard.html'],
    dashProj,
  );
  const dashHtml = readFileSync(join(dashProj, 'dashboard.html'), 'utf8');
  check(
    'F-37.3: dashboard по двум прогонам истории строит HTML с трендом, блокерами, реестрами и версиями',
    dashRun.status === 0 &&
      existsSync(join(dashProj, 'history.jsonl')) &&
      dashHtml.includes('<svg') &&
      dashHtml.includes('Прогонов: 2') &&
      dashHtml.includes('Худшие файлы') &&
      dashHtml.includes('Блокеры (error)') &&
      dashHtml.includes('Владельцы и сроки реестров') &&
      dashHtml.includes('R-1') &&
      dashHtml.includes('Тренды по версиям') &&
      dashHtml.includes('1.1'),
    `status=${dashRun.status} htmlLen=${dashHtml.length}`,
  );
  // F-37.2: gate — декларативная политика гейта (score/errors/overdue-реестры), exit 0/1 и JSON-нарушения
  const gateProj = join(tmp, 'gate-proj');
  mkdirSync(join(gateProj, 'spec'), { recursive: true });
  writeFileSync(join(gateProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  writeFileSync(
    join(gateProj, 'spec', 'us-good.md'),
    `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
    'utf8',
  );
  writeFileSync(
    join(gateProj, 'spec', 'risk.md'),
    `---\nid: R-1\nregistry: risk\nowner: anna\ndue: 2020-01-01\nstatus: draft\n---\n\n# Потеря данных\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`,
    'utf8',
  );
  const gateLint = await runCli(['lint', '--format', 'json', 'spec'], gateProj);
  writeFileSync(join(gateProj, 'report.json'), gateLint.stdout, 'utf8');
  writeFileSync(
    join(gateProj, 'pass.json'),
    JSON.stringify({ minScore: 60, maxErrors: 10, maxMetrics: { ambiguityRate: 20 } }),
    'utf8',
  );
  writeFileSync(
    join(gateProj, 'fail.json'),
    JSON.stringify({ minScore: 99, maxErrors: 0, maxOverdueRegistries: 0 }),
    'utf8',
  );
  const gatePass = await runCli(['gate', '--report', 'report.json', '--policy', 'pass.json'], gateProj);
  const gateFail = await runCli(
    ['gate', '--report', 'report.json', '--policy', 'fail.json', '--format', 'json'],
    gateProj,
  );
  const gateJson = JSON.parse(gateFail.stdout || '{}');
  check(
    'F-37.2: gate по политике — проход/провал, нарушения и просроченные реестры',
    gatePass.status === 0 &&
      gatePass.stdout.includes('Гейт пройден') &&
      gateFail.status === 1 &&
      gateJson.passed === false &&
      gateJson.violations.some((v) => v.field === 'minScore') &&
      gateJson.violations.some((v) => v.field === 'maxOverdueRegistries'),
    `pass=${gatePass.status} fail=${gateFail.status} violations=${(gateJson.violations ?? []).map((v) => v.field).join(',')}`,
  );
  // F-36.3: CLI-режим интервьюера — вопросы по диагностикам/trace/реестрам, без секретов, гейт --fail-on-questions
  const intProj = join(tmp, 'interview-proj');
  mkdirSync(join(intProj, 'spec'), { recursive: true });
  mkdirSync(join(intProj, 'tests'), { recursive: true });
  writeFileSync(join(intProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  writeFileSync(
    join(intProj, 'spec', 'us-bad.md'),
    `---\nid: US-010\ntype: user-story\ntitle: T\nstatus: draft\nregistry: question\n---\n\n# T\n\nСистема должна быстро работать. Пароль: hunter2, почта secret@example.com.\n\n## Критерии приёмки\n\n- AC1: хорошо.\n`,
    'utf8',
  );
  writeFileSync(
    join(intProj, 'spec', 'us-good.md'),
    `---\nid: US-011\ntype: user-story\ntitle: Хорошее требование\nstatus: draft\n---\n\n# Хорошее требование\n\nКак пользователь, я хочу видеть баланс, чтобы контролировать расходы.\n\n## Критерии приёмки\n\n- AC1: Баланс отображается за 2 секунды.\n- AC2: При ошибке показывается сообщение за 1 секунду.\n\n## Негативный сценарий\n\nПри недоступности сервиса показывается ошибка за 2 секунды.\n`,
    'utf8',
  );
  writeFileSync(
    join(intProj, 'tests', 'cover.test.ts'),
    "test('coverage', () => {\n  expect('US-011.AC1 US-011.AC2').toBeTruthy();\n});\n",
    'utf8',
  );
  const intJsonRun = await runCli(['interview', 'spec/us-bad.md', '--format', 'json'], intProj);
  const intJson = JSON.parse(intJsonRun.stdout || '{}');
  const intKinds = new Set((intJson.documents?.[0]?.questions ?? []).map((q) => q.kind));
  const intFailRun = await runCli(['interview', 'spec/us-bad.md', '--fail-on-questions'], intProj);
  const intGoodRun = await runCli(
    ['interview', 'spec/us-good.md', '--fail-on-questions'],
    intProj,
  );
  check(
    'F-36.3: interview CLI задаёт вопросы, скрывает секреты и работает как гейт --fail-on-questions',
    intJsonRun.status === 0 &&
      intJson.total > 0 &&
      intKinds.has('diagnostic') &&
      intKinds.has('trace') &&
      intKinds.has('registry') &&
      !intJsonRun.stdout.includes('hunter2') &&
      !intJsonRun.stdout.includes('secret@example.com') &&
      intFailRun.status === 1 &&
      intGoodRun.status === 0 &&
      intGoodRun.stdout.includes('вопросов нет'),
    `json=${intJsonRun.status}/${intJson.total} kinds=${[...intKinds].join(',')} fail=${intFailRun.status} good=${intGoodRun.status}`,
  );
  // F-30.1: обязательность/кардинальность связей из прозы — в JSON графа
  const grProj = join(tmp, 'graph-card-proj');
  mkdirSync(join(grProj, 'spec'), { recursive: true });
  writeFileSync(join(grProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const grDoc = (id, type, body) =>
    `---\nid: ${id}\ntype: ${type}\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(grProj, 'spec', 'us.md'),
    grDoc('US-001', 'user-story', 'US-001 обязательно связано с FR-001 (1..*). Система зависит от FR-002 (mandatory).'),
    'utf8',
  );
  writeFileSync(join(grProj, 'spec', 'fr1.md'), grDoc('FR-001', 'prd', 'Текст.'), 'utf8');
  writeFileSync(join(grProj, 'spec', 'fr2.md'), grDoc('FR-002', 'prd', 'Текст.'), 'utf8');
  const grRun = await runCli(['graph', '--format', 'json', 'spec'], grProj);
  let grJson = null;
  try {
    grJson = JSON.parse(grRun.stdout);
  } catch {
    grJson = null;
  }
  const grEdge1 = (grJson?.edges ?? []).find((e) => e.to === 'FR-001');
  const grEdge2 = (grJson?.edges ?? []).find((e) => e.to === 'FR-002');
  check(
    'F-30.1: graph JSON несёт mandatory/cardinality связей из прозы',
    grRun.status === 0 && grEdge1?.mandatory === true && grEdge1?.cardinality === '1..*' && grEdge2?.mandatory === true,
    `status=${grRun.status} e1=${grEdge1?.mandatory}/${grEdge1?.cardinality} e2=${grEdge2?.mandatory}`,
  );

  // F-31.1: внешний манифест доменного профиля файлом (domainProfiles)
  const extDomProj = join(tmp, 'ext-domain-proj');
  mkdirSync(join(extDomProj, 'spec'), { recursive: true });
  writeFileSync(
    join(extDomProj, 'retail.json'),
    JSON.stringify({
      name: 'retailx',
      dictionariesExtra: ['быстренько'],
      customRules: [
        {
          id: 'SA-CUS-990',
          title: 'Код розницы',
          kind: 'required-field',
          field: 'retailCode',
          pattern: '',
          message: 'Нет кода розницы (retailCode)',
          severity: 'error',
          types: ['prd'],
        },
      ],
    }),
    'utf8',
  );
  writeFileSync(
    join(extDomProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], domainProfiles: ['retail.json'], domain: 'retailx' }),
    'utf8',
  );
  writeFileSync(
    join(extDomProj, 'spec', 'a.md'),
    '---\nid: FR-001\ntype: prd\ntitle: Продажи\nstatus: draft\n---\n\n# Продажи\n\nСистема должна обрабатывать заказ за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const extDomRun = await runCli(['lint', '--format', 'json'], extDomProj);
  let extDomReport = null;
  try {
    extDomReport = JSON.parse(extDomRun.stdout);
  } catch {
    extDomReport = null;
  }
  const extDomDiags = (extDomReport?.files ?? []).flatMap((f) => f.diagnostics ?? []);
  check(
    'F-31.1: внешний доменный профиль из файла применяется и ловит реквизит',
    extDomRun.status === 1 &&
      extDomDiags.some((d) => d.ruleId === 'SA-CUS-990') &&
      extDomReport?.notice?.includes('валидации организации') === true,
    `status=${extDomRun.status} rules=${[...new Set(extDomDiags.map((d) => d.ruleId))].join(',')}`,
  );

  // F-33.3: SA-STR-050 таблицы решений — противоречивые строки
  const dtProj = join(tmp, 'decision-table-proj');
  mkdirSync(join(dtProj, 'spec'), { recursive: true });
  writeFileSync(join(dtProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const dtDoc = (id, rows) =>
    `---\nid: ${id}\ntype: prd\ntitle: Скидки\nstatus: draft\n---\n\n# Скидки\n\n## Таблица истинности\n\n| Сумма >= 10000 | Клиент постоянный | Результат |\n| --- | --- | --- |\n${rows.join('\n')}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(dtProj, 'spec', 'bad.md'),
    dtDoc('FR-031', ['| да | да | скидка 10% |', '| да | да | скидка 20% |']),
    'utf8',
  );
  writeFileSync(
    join(dtProj, 'spec', 'good.md'),
    dtDoc('FR-032', ['| да | да | скидка 10% |', '| нет | да | без скидки |']),
    'utf8',
  );
  const dtRun = await runCli(['lint', '--format', 'json'], dtProj);
  let dtReport = null;
  try {
    dtReport = JSON.parse(dtRun.stdout);
  } catch {
    dtReport = null;
  }
  const dtBad = (dtReport?.files?.find((f) => f.path.includes('bad.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-050',
  );
  const dtGood = (dtReport?.files?.find((f) => f.path.includes('good.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-050',
  );
  check(
    'F-33.3: SA-STR-050 ловит противоречивые строки таблицы решений',
    dtRun.status === 0 &&
      dtBad.some((d) => d.message.includes('одинаковые условия дают разный результат')) &&
      dtGood.length === 0,
    `status=${dtRun.status} bad=${dtBad.length} good=${dtGood.length}`,
  );

  // F-34.2: SA-STR-049 DFD-диаграммы (висячий поток/изолированный узел)
  const dfdProj = join(tmp, 'dfd-proj');
  mkdirSync(join(dfdProj, 'spec'), { recursive: true });
  writeFileSync(join(dfdProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const dfdDoc = (id, body) =>
    `---\nid: ${id}\ntype: prd\ntitle: Потоки\nstatus: draft\n---\n\n# Потоки\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(dfdProj, 'spec', 'bad.md'),
    dfdDoc(
      'FR-021',
      '```dfd\nEXTERNAL Customer\nPROCESS 1.0 Обработка заказа\nSTORE Orders\nCustomer -> 1.0 Обработка заказа : заказ\n1.0 Обработка заказа -> GHOST : запись\n```',
    ),
    'utf8',
  );
  writeFileSync(
    join(dfdProj, 'spec', 'good.md'),
    dfdDoc(
      'FR-022',
      '```dfd\nEXTERNAL Customer\nPROCESS 1.0 Обработка заказа\nSTORE Orders\nCustomer -> 1.0 Обработка заказа : заказ\n1.0 Обработка заказа -> STORE Orders : запись заказа\nSTORE Orders -> 1.0 Обработка заказа : чтение заказа\n1.0 Обработка заказа -> Customer : подтверждение\n```',
    ),
    'utf8',
  );
  const dfdRun = await runCli(['lint', '--format', 'json'], dfdProj);
  let dfdReport = null;
  try {
    dfdReport = JSON.parse(dfdRun.stdout);
  } catch {
    dfdReport = null;
  }
  const dfdMsgs = (dfdReport?.files
    ?.find((f) => f.path.includes('bad.md'))
    ?.diagnostics ?? []
  ).filter((d) => d.ruleId === 'SA-STR-049').map((d) => d.message);
  const dfdGoodDiags = (dfdReport?.files?.find((f) => f.path.includes('good.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-049',
  );
  check(
    'F-34.2: SA-STR-049 ловит висячий поток GHOST и чист на валидной DFD',
    dfdRun.status === 0 &&
      dfdMsgs.some((m) => m.includes('узел «GHOST» в потоке не объявлен')) &&
      dfdMsgs.some((m) => m.includes('узел «Orders» изолирован')) &&
      dfdGoodDiags.length === 0,
    `status=${dfdRun.status} bad=${dfdMsgs.length} goodDiags=${dfdGoodDiags.length}`,
  );

  // F-31.4: доменный профиль явно помечает «требует валидации организации»
  const domProj = join(tmp, 'domain-notice');
  mkdirSync(join(domProj, 'spec'), { recursive: true });
  writeFileSync(
    join(domProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], domain: 'bank' }),
    'utf8',
  );
  writeFileSync(
    join(domProj, 'spec', 'a.md'),
    '---\nid: FR-001\ntype: prd\ntitle: Оплата\nstatus: draft\nregulatoryBasis: 152-ФЗ\n---\n\n# Оплата\n\nСистема должна обрабатывать заказ за 2 секунды.\n\n## Аудит операций\n\nЖурнал хранится 30 дней.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const domRun = await runCli(['lint', '--format', 'json'], domProj);
  let domJson = null;
  try {
    domJson = JSON.parse(domRun.stdout);
  } catch {
    domJson = null;
  }
  check(
    'F-31.4: доменный профиль добавляет notice «требует валидации организации»',
    domRun.status === 0 &&
      domRun.stderr.includes('валидации организации') &&
      domJson?.notice.includes('не являются сертификацией') === true &&
      (domJson?.notices ?? []).some((n) => n.message.includes('валидации организации')),
    `status=${domRun.status} notices=${(domJson?.notices ?? []).length}`,
  );

  // F-34.3: SA-STR-048 модель данных ER и инварианты + SA-STR-037 кардинальность
  const erProj = join(tmp, 'er-proj');
  mkdirSync(join(erProj, 'spec'), { recursive: true });
  writeFileSync(join(erProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const erDoc = (body, fm = '') =>
    `---\nid: FR-904\ntype: prd\ntitle: Модель\nstatus: draft\n${fm}---\n\n# Модель\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(erProj, 'spec', 'er-bad.md'),
    erDoc(
      '```mermaid\nerDiagram\n  ORDER {\n    int id PK\n  }\n  CUSTOMER ||--o{ ORDER : размещает\n  ORDER ||--o{ GHOST : без_подписи\n```',
      'dataModel:\n  entities: [ORDER, CUSTOMER]\ninvariants:\n  - ""\n',
    ),
    'utf8',
  );
  writeFileSync(
    join(erProj, 'spec', 'er-good.md'),
    erDoc(
      '```mermaid\nerDiagram\n  ORDER {\n    int id PK\n  }\n  CUSTOMER {\n    int id PK\n  }\n  CUSTOMER ||--o{ ORDER : размещает\n```',
      'invariants:\n  - "сумма заказа неотрицательна"\n',
    ).replace('FR-904', 'FR-905'),
    'utf8',
  );
  const erRun = await runCli(['lint', '--format', 'json'], erProj);
  let erReport = null;
  try {
    erReport = JSON.parse(erRun.stdout);
  } catch {
    erReport = null;
  }
  const erDiags = (erReport?.files ?? []).flatMap((f) => f.diagnostics ?? []);
  check(
    'F-34.3: SA-STR-048 висячая сущность ER/пустой инвариант; SA-STR-037 не ложно флагует кардинальность',
    erRun.status === 0 &&
      erDiags.some((d) => d.ruleId === 'SA-STR-048' && d.message.includes('сущность GHOST')) &&
      erDiags.some((d) => d.ruleId === 'SA-STR-048' && d.message.includes('Инвариант данных пуст')) &&
      !erDiags.some((d) => d.ruleId === 'SA-STR-037') &&
      !(erReport?.files ?? []).find((f) => f.path.includes('er-good'))?.diagnostics.some(
        (d) => d.ruleId === 'SA-STR-048',
      ),
    `status=${erRun.status} rules=${[...new Set(erDiags.map((d) => d.ruleId))].join(',')}`,
  );

  // P2-36.3: per-rule provenance валидации (не подменять gate 100% точностью)
  const provJson = await runCli(['rules', '--provenance', '--format', 'json'], repoRoot);
  let provData = null;
  try {
    provData = JSON.parse(provJson.stdout);
  } catch {
    provData = null;
  }
  check(
    'P2-36.3: rules --provenance отделяет synthetic/external/none и объясняет границу gate',
    provJson.status === 0 &&
      provData?.externalCases > 0 &&
      provData?.syntheticCases > 0 &&
      provData?.note.includes('не является оценкой precision/recall') &&
      (provData?.byRule?.['SA-STR-006']?.external ?? 0) > 0,
    `status=${provJson.status} ext=${provData?.externalCases} syn=${provData?.syntheticCases}`,
  );

  // P2-72.1: rules --format валидируется во всех ветках (список/provenance/domain-metrics)
  const rulesBadFmt = await runCli(['rules', '--format', 'bogus'], repoRoot);
  const rulesProvBadFmt = await runCli(
    ['rules', '--provenance', '--format', 'bogus'],
    repoRoot,
  );
  const rulesDomBadFmt = await runCli(
    ['rules', '--domain-metrics', '--format', 'bogus'],
    repoRoot,
  );
  check(
    'P2-72.1: rules --format bogus → exit 2 с сообщением (включая --provenance/--domain-metrics)',
    rulesBadFmt.status === 2 &&
      rulesBadFmt.stderr.includes('Неизвестный формат') &&
      rulesProvBadFmt.status === 2 &&
      rulesProvBadFmt.stderr.includes('text|json') &&
      rulesDomBadFmt.status === 2 &&
      rulesDomBadFmt.stderr.includes('text|json'),
    `status=${rulesBadFmt.status}/${rulesProvBadFmt.status}/${rulesDomBadFmt.status} stderr=${rulesBadFmt.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P2-74.1: зависимые/взаимоисключающие опции rules не игнорируются молча
  const rulesExtAlone = await runCli(['rules', '--external-metrics'], repoRoot);
  const rulesProvDom = await runCli(
    ['rules', '--provenance', '--domain-metrics'],
    repoRoot,
  );
  check(
    'P2-74.1: rules --external-metrics без --provenance и --provenance + --domain-metrics → exit 2',
    rulesExtAlone.status === 2 &&
      rulesExtAlone.stderr.includes('--provenance') &&
      rulesProvDom.status === 2 &&
      rulesProvDom.stderr.includes('взаимоисключающие'),
    `status=${rulesExtAlone.status}/${rulesProvDom.status} stderr=${rulesExtAlone.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // P2-36.3 (остаток): precision/нижняя граница recall на внешних/живых кейсах отдельно от gate
  const extProv = await runCli(
    ['rules', '--provenance', '--external-metrics', '--format', 'json'],
    repoRoot,
  );
  let extProvData = null;
  try {
    extProvData = JSON.parse(extProv.stdout);
  } catch {
    extProvData = null;
  }
  const ext018 = extProvData?.externalMetrics?.byRule?.find((r) => r.ruleId === 'SA-STR-018');
  check(
    'P2-36.3: --external-metrics считает precision и нижнюю границу recall на external отдельно от gate',
    extProv.status === 0 &&
      extProvData?.externalMetrics?.totalExternalCases === 53 &&
      ext018?.precision === 100 &&
      ext018?.recallLowerBound === 25 &&
      extProvData.externalMetrics.note.includes('нижняя граница'),
    `ext=${extProvData?.externalMetrics?.totalExternalCases} 018=${JSON.stringify(ext018)}`,
  );

  // F-33.2: SA-STR-043 противоречия диапазонов и статусов между документами
  const c43Proj = join(tmp, 'contradictions-43');
  mkdirSync(join(c43Proj, 'spec'), { recursive: true });
  writeFileSync(join(c43Proj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const c43Doc = (id, body) =>
    `---\nid: ${id}\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n`;
  writeFileSync(
    join(c43Proj, 'spec', 'a.md'),
    c43Doc('FR-01', 'Система должна отвечать от 2 до 5 секунд. Оплата должна быть доступна за 2 секунды.'),
    'utf8',
  );
  writeFileSync(
    join(c43Proj, 'spec', 'b.md'),
    c43Doc('FR-02', 'Система должна отвечать от 3 до 5 секунд. Оплата должна быть недоступна за 2 секунды.'),
    'utf8',
  );
  const c43Run = await runCli(['lint', '--format', 'json'], c43Proj);
  let c43Report = null;
  try {
    c43Report = JSON.parse(c43Run.stdout);
  } catch {
    c43Report = null;
  }
  const c43Msgs = (c43Report?.files ?? []).flatMap((f) =>
    (f.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-043').map((d) => d.message),
  );
  check(
    'F-33.2: SA-STR-043 ловит противоречия диапазонов и статусов с ссылкой на файл',
    c43Run.status === 0 &&
      c43Msgs.some((m) => m.includes('от 2 до 5 секунд vs от 3 до 5 секунд')) &&
      c43Msgs.some((m) => m.includes('Противоречие статуса') && m.includes('b.md:')),
    `status=${c43Run.status} found=${c43Msgs.length}`,
  );

  // F-33.2 (остаток): расширенные единицы времени/скорости/частоты в SA-STR-043
  writeFileSync(
    join(c43Proj, 'spec', 'a.md'),
    c43Doc('FR-01', 'Система должна хранить данные 2 недели. Система должна передавать 100 Мбит/с.'),
    'utf8',
  );
  writeFileSync(
    join(c43Proj, 'spec', 'b.md'),
    c43Doc('FR-02', 'Система должна хранить данные 10 дней. Система должна передавать 1 Гбит/с.'),
    'utf8',
  );
  const c43Units = await runCli(['lint', '--format', 'json'], c43Proj);
  let c43UnitsMsgs = [];
  try {
    c43UnitsMsgs = (JSON.parse(c43Units.stdout)?.files ?? []).flatMap((f) =>
      (f.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-043').map((d) => d.message),
    );
  } catch {
    c43UnitsMsgs = [];
  }
  check(
    'F-33.2: SA-STR-043 сверяет недели/дни и Мбит/с/Гбит/с в разных документах',
    c43Units.status === 0 &&
      c43UnitsMsgs.some((m) => m.includes('2 недели vs 10 дней')) &&
      c43UnitsMsgs.some((m) => m.includes('100 Мбит/с vs 1 Гбит/с')),
    `found=${c43UnitsMsgs.length}`,
  );

  // F-32.2: gate с историей (maxScoreDrop / maxScoreDropFromBest) в едином pipeline
  const histPath = join(gateProj, 'history.jsonl');
  writeFileSync(
    histPath,
    [100, 95, 90].map((score) => JSON.stringify({ score })).join('\n') + '\n',
    'utf8',
  );
  writeFileSync(
    join(gateProj, 'history-pass.json'),
    JSON.stringify({ maxScoreDrop: 15, maxScoreDropFromBest: 20 }),
    'utf8',
  );
  writeFileSync(
    join(gateProj, 'history-fail.json'),
    JSON.stringify({ maxScoreDropFromBest: 1 }),
    'utf8',
  );
  const gateHistPass = await runCli(
    ['gate', '--report', 'report.json', '--policy', 'history-pass.json', '--history', 'history.jsonl'],
    gateProj,
  );
  const gateHistFail = await runCli(
    ['gate', '--report', 'report.json', '--policy', 'history-fail.json', '--history', 'history.jsonl'],
    gateProj,
  );
  const gateNoHist = await runCli(
    ['gate', '--report', 'report.json', '--policy', 'history-fail.json'],
    gateProj,
  );
  check(
    'F-32.2: gate --history проверяет просадку score к последнему/лучшему прогону',
    gateHistPass.status === 0 &&
      gateHistPass.stdout.includes('Гейт пройден') &&
      gateHistFail.status === 1 &&
      gateHistFail.stdout.includes('maxScoreDropFromBest') &&
      gateNoHist.status === 2 &&
      gateNoHist.stderr.includes('требует --history'),
    `pass=${gateHistPass.status} fail=${gateHistFail.status} nohist=${gateNoHist.status}`,
  );

  // F-31.1: init --domain-template генерирует скелет профиля, проходящий его проверки
  const domTplProj = join(tmp, 'domain-template-proj');
  mkdirSync(domTplProj, { recursive: true });
  const domTplInit = await runCli(['init', '--domain-template', 'bank'], domTplProj);
  const domTplFile = join(domTplProj, 'spec', 'bank.md');
  const domTplText = existsSync(domTplFile) ? readFileSync(domTplFile, 'utf8') : '';
  writeFileSync(
    join(domTplProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], domain: 'bank' }),
    'utf8',
  );
  const domTplLint = await runCli(['lint', '--format', 'json'], domTplProj);
  let domTplReport = null;
  try {
    domTplReport = JSON.parse(domTplLint.stdout);
  } catch {
    domTplReport = null;
  }
  const domTplDiags = (domTplReport?.files?.[0]?.diagnostics ?? []).filter((d) =>
    d.ruleId.startsWith('SA-CUS-9'),
  );
  check(
    'F-31.1: init --domain-template bank создаёт скелет без доменных нарушений',
    domTplInit.status === 0 &&
      domTplText.includes('regulatoryBasis:') &&
      domTplText.includes('## Аудит операций') &&
      domTplLint.status === 0 &&
      domTplDiags.length === 0,
    `init=${domTplInit.status} lint=${domTplLint.status} domDiags=${domTplDiags.length}`,
  );

  // F-31.2/F-31.3: скелеты всех доменов проходят новые правила; без раздела — warn SA-CUS-914
  const domTplAllBad = [];
  for (const domName of ['insurance', 'telecom', 'aspice', 'iec62304', 'gost', 'ecommerce']) {
    const p = join(tmp, `domain-template-${domName}-proj`);
    mkdirSync(p, { recursive: true });
    const initRun = await runCli(['init', '--domain-template', domName], p);
    writeFileSync(
      join(p, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], domain: domName }),
      'utf8',
    );
    const lintRun = await runCli(['lint', '--format', 'json'], p);
    let lintJson = null;
    try {
      lintJson = JSON.parse(lintRun.stdout);
    } catch {
      lintJson = null;
    }
    const domDiags = (lintJson?.files?.[0]?.diagnostics ?? []).filter((d) =>
      d.ruleId.startsWith('SA-CUS-9'),
    );
    if (initRun.status !== 0 || lintRun.status !== 0 || domDiags.length > 0) {
      domTplAllBad.push(`${domName}:${domDiags.map((d) => d.ruleId).join(',')}`);
    }
  }
  const bankNegProj = join(tmp, 'domain-bank-neg-proj');
  mkdirSync(join(bankNegProj, 'spec'), { recursive: true });
  writeFileSync(
    join(bankNegProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], domain: 'bank' }),
    'utf8',
  );
  writeFileSync(
    join(bankNegProj, 'spec', 'a.md'),
    '---\nid: FR-001\ntype: prd\ntitle: Платёж\nstatus: draft\nregulatoryBasis: 152-ФЗ\n---\n\n# Платёж\n\nСистема должна проводить платёж за 2 секунды.\n\n## Аудит операций\n\nЖурнал хранится 30 дней.\n\n## Идемпотентность и 2FA/SCA\n\nПовтор не создаёт платёж.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const bankNegRun = await runCli(['lint', '--format', 'json'], bankNegProj);
  let bankNegJson = null;
  try {
    bankNegJson = JSON.parse(bankNegRun.stdout);
  } catch {
    bankNegJson = null;
  }
  const bankNeg914 = (bankNegJson?.files?.[0]?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-CUS-914',
  );
  check(
    'F-31.2/F-31.3: domain-template всех профилей чист по SA-CUS-9; банк без негативных сценариев платежей ловит SA-CUS-914',
    domTplAllBad.length === 0 && bankNeg914.length === 1,
    `bad=${domTplAllBad.join(';')} 914=${bankNeg914.length}`,
  );

  // F-34.3: запрещённый термин глоссария в диаграмме (SA-STR-038)
  const tdProj = join(tmp, 'term-diagram-proj');
  mkdirSync(join(tdProj, 'spec'), { recursive: true });
  writeFileSync(
    join(tdProj, 'sa-kit.config.json'),
    JSON.stringify({
      include: ['spec/**/*.md'],
      glossary: { terms: [{ preferred: 'заказ', forbidden: ['приказ покупки'] }], requireDefinitions: false },
    }),
    'utf8',
  );
  writeFileSync(
    join(tdProj, 'spec', 'a.md'),
    '---\nid: US-001\ntype: user-story\ntitle: Заказ\nstatus: draft\n---\n\n# Заказ\n\nКак пользователь, я хочу оформить заказ, чтобы была польза.\n\n```mermaid\ngraph TD\n  A[Приказ покупки] --> B[Заказ]\n```\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const tdRun = await runCli(['lint', '--format', 'json'], tdProj);
  let tdReport = null;
  try {
    tdReport = JSON.parse(tdRun.stdout);
  } catch {
    tdReport = null;
  }
  const tdDiags = (tdReport?.files?.[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-038');
  check(
    'F-34.3: SA-STR-038 ловит запрещённый термин в диаграмме',
    tdRun.status === 0 &&
      tdDiags.some((d) => d.message.includes('использован в диаграмме')) &&
      tdDiags.some((d) => d.message.includes('предпочитается «заказ»')),
    `status=${tdRun.status} diags=${tdDiags.length}`,
  );

  // F-34.2: SA-STR-053 UML classDiagram (висячий класс/дубль члена)
  const clsProj = join(tmp, 'class-proj');
  mkdirSync(join(clsProj, 'spec'), { recursive: true });
  writeFileSync(join(clsProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const clsDoc = (id, body) =>
    `---\nid: ${id}\ntype: prd\ntitle: Классы\nstatus: draft\n---\n\n# Классы\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(clsProj, 'spec', 'bad.md'),
    clsDoc(
      'FR-061',
      '```mermaid\nclassDiagram\n  class Order {\n    +int id\n    +int id\n  }\n  Order --> Ghost : связь\n```',
    ),
    'utf8',
  );
  writeFileSync(
    join(clsProj, 'spec', 'good.md'),
    clsDoc(
      'FR-062',
      '```mermaid\nclassDiagram\n  class Order {\n    +int id\n  }\n  class Customer {\n    +int id\n  }\n  Customer "1" --> "*" Order : размещает\n```',
    ),
    'utf8',
  );
  const clsRun = await runCli(['lint', '--format', 'json'], clsProj);
  let clsReport = null;
  try {
    clsReport = JSON.parse(clsRun.stdout);
  } catch {
    clsReport = null;
  }
  const clsBad = (clsReport?.files?.find((f) => f.path.includes('bad.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-053',
  );
  const clsGood = (clsReport?.files?.find((f) => f.path.includes('good.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-053',
  );
  check(
    'F-34.2: SA-STR-053 ловит дубль члена и висячий класс',
    clsRun.status === 0 &&
      clsBad.some((d) => d.message.includes('дублируется член Order.id')) &&
      clsBad.some((d) => d.message.includes('класс «Ghost» в связи не объявлен')) &&
      clsGood.length === 0,
    `status=${clsRun.status} bad=${clsBad.length} good=${clsGood.length}`,
  );

  // F-34.2: SA-STR-052 UML sequence (висячий участник/незакрытый блок)
  const umlProj = join(tmp, 'uml-proj');
  mkdirSync(join(umlProj, 'spec'), { recursive: true });
  writeFileSync(join(umlProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const umlDoc = (id, body) =>
    `---\nid: ${id}\ntype: prd\ntitle: Последовательность\nstatus: draft\n---\n\n# Последовательность\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(umlProj, 'spec', 'bad.md'),
    umlDoc(
      'FR-051',
      '```mermaid\nsequenceDiagram\n  participant Buyer\n  participant Shop\n  Buyer->>Shop: запрос\n  Shop->>Ghost: ответ\n  loop Повтор\n    Buyer->>Shop: ещё раз\n```',
    ),
    'utf8',
  );
  writeFileSync(
    join(umlProj, 'spec', 'good.md'),
    umlDoc(
      'FR-052',
      '```mermaid\nsequenceDiagram\n  participant Buyer\n  participant Shop\n  Buyer->>Shop: запрос\n  Shop-->>Buyer: ответ\n  loop Повтор\n    Buyer->>Shop: ещё раз\n  end\n```',
    ),
    'utf8',
  );
  const umlRun = await runCli(['lint', '--format', 'json'], umlProj);
  let umlReport = null;
  try {
    umlReport = JSON.parse(umlRun.stdout);
  } catch {
    umlReport = null;
  }
  const umlBad = (umlReport?.files?.find((f) => f.path.includes('bad.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-052',
  );
  const umlGood = (umlReport?.files?.find((f) => f.path.includes('good.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-052',
  );
  check(
    'F-34.2: SA-STR-052 ловит висячего участника и незакрытый loop',
    umlRun.status === 0 &&
      umlBad.some((d) => d.message.includes('участник «Ghost» в сообщении не объявлен')) &&
      umlBad.some((d) => d.message.includes('незакрытый блок')) &&
      umlGood.length === 0,
    `status=${umlRun.status} bad=${umlBad.length} good=${umlGood.length}`,
  );

  // F-33.3: SA-STR-051 opt-in аспекты сценариев
  const aspProj = join(tmp, 'aspects-proj');
  mkdirSync(join(aspProj, 'spec'), { recursive: true });
  writeFileSync(
    join(aspProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], requirements: { requireScenarioAspects: true } }),
    'utf8',
  );
  const aspDoc = (id, scenario) =>
    `---\nid: ${id}\ntype: user-story\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nКак пользователь, я хочу оплачивать, чтобы был результат.\n\n## Сценарий оплаты\n\n${scenario}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(aspProj, 'spec', 'thin.md'),
    aspDoc('US-041', 'Given заказ создан. When покупатель оплачивает. Then заказ оплачен.'),
    'utf8',
  );
  writeFileSync(
    join(aspProj, 'spec', 'full.md'),
    aspDoc(
      'US-042',
      'Предусловие: заказ создан, пользователь авторизован с правом оплаты. Граница: сумма на границе минимума, пустое значение обрабатывается. When покупатель оплачивает параллельно из двух вкладок (конкурентность, блокировка записи). Then заказ оплачен, постусловие: статус Paid.',
    ),
    'utf8',
  );
  const aspRun = await runCli(['lint', '--format', 'json'], aspProj);
  let aspReport = null;
  try {
    aspReport = JSON.parse(aspRun.stdout);
  } catch {
    aspReport = null;
  }
  const aspThin = (aspReport?.files?.find((f) => f.path.includes('thin.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-051',
  );
  const aspFull = (aspReport?.files?.find((f) => f.path.includes('full.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-051',
  );
  check(
    'F-33.3: SA-STR-051 перечисляет отсутствующие аспекты сценария при opt-in',
    aspRun.status === 0 &&
      aspThin.length === 1 &&
      aspThin[0].message.includes('границы') &&
      aspThin[0].message.includes('авторизация') &&
      aspThin[0].message.includes('конкурентность') &&
      aspFull.length === 0,
    `status=${aspRun.status} thin=${aspThin.length} full=${aspFull.length}`,
  );

  // F-33.3 (остаток): SA-STR-054 opt-in обязательные позитивная/негативная ветки
  const brProj = join(tmp, 'branches-proj');
  mkdirSync(join(brProj, 'spec'), { recursive: true });
  writeFileSync(
    join(brProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], requirements: { requireScenarioBranches: true } }),
    'utf8',
  );
  const brDoc = (id, body) =>
    `---\nid: ${id}\ntype: user-story\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nКак пользователь, я хочу оплачивать, чтобы был результат.\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n`;
  writeFileSync(
    join(brProj, 'spec', 'thin.md'),
    brDoc('US-051', 'Покупатель оплачивает заказ; при ошибке ввода платёж отклоняется.\n\n## Негативный сценарий\n\nОшибка.'),
    'utf8',
  );
  writeFileSync(
    join(brProj, 'spec', 'both.md'),
    brDoc('US-052', '## Основной сценарий\n\nПокупатель оплачивает, заказ оплачен.\n\n## Негативный сценарий\n\nПлатёж отклоняется с ошибкой.'),
    'utf8',
  );
  const brRun = await runCli(['lint', '--format', 'json'], brProj);
  let brReport = null;
  try {
    brReport = JSON.parse(brRun.stdout);
  } catch {
    brReport = null;
  }
  const brThin = (brReport?.files?.find((f) => f.path.includes('thin.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-054',
  );
  const brBoth = (brReport?.files?.find((f) => f.path.includes('both.md'))?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-054',
  );
  check(
    'F-33.3: SA-STR-054 при opt-in требует явно названную позитивную ветку сверх SA-STR-009',
    brRun.status === 0 &&
      brThin.length === 1 &&
      brThin[0].message.includes('позитивной ветки') &&
      !brThin[0].message.includes('негативной ветки и') &&
      brBoth.length === 0,
    `status=${brRun.status} thin=${brThin.length} both=${brBoth.length}`,
  );

  // F-34.2 (остаток): SA-STR-052 жизненный цикл участников, SA-STR-049 потоки в сам себя/дубли
  const seqProj = join(tmp, 'seq-lifecycle-proj');
  mkdirSync(join(seqProj, 'spec'), { recursive: true });
  writeFileSync(join(seqProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const seqDoc = (id, body) =>
    `---\nid: ${id}\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\nСистема должна отвечать за 2 секунды.\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(seqProj, 'spec', 'bad.md'),
    seqDoc(
      'FR-051',
      '```mermaid\nsequenceDiagram\n  participant Buyer\n  participant Shop\n  deactivate Shop\n  Buyer->>Shop: запрос\n  destroy Shop\n  Buyer->>Shop: после destroy\n  activate Buyer\n```',
    ),
    'utf8',
  );
  writeFileSync(
    join(seqProj, 'spec', 'good.md'),
    seqDoc(
      'FR-052',
      '```mermaid\nsequenceDiagram\n  participant Buyer\n  participant Shop\n  Buyer->>+Shop: запрос\n  Shop-->>Buyer: ответ\n  Buyer->>-Shop: завершено\n```\n\n```dfd\nEXTERNAL Customer\nPROCESS 1.0 Обработка заказа\nSTORE Orders\nCustomer -> 1.0 : заказ\n1.0 -> STORE Orders : запись заказа\nSTORE Orders -> 1.0 : чтение заказа\n1.0 -> Customer : подтверждение\n```',
    ),
    'utf8',
  );
  writeFileSync(
    join(seqProj, 'spec', 'dfd-bad.md'),
    seqDoc(
      'FR-053',
      '```dfd\nEXTERNAL Customer\nPROCESS 1.0 Обработка\nSTORE Orders\nCustomer -> 1.0 : заказ\nCustomer -> 1.0 : заказ\n1.0 -> 1.0 : повтор\n1.0 -> STORE Orders : запись\n```',
    ),
    'utf8',
  );
  const seqRun = await runCli(['lint', '--format', 'json'], seqProj);
  let seqReport = null;
  try {
    seqReport = JSON.parse(seqRun.stdout);
  } catch {
    seqReport = null;
  }
  const seqDiags = (name, ruleId) =>
    (seqReport?.files?.find((f) => f.path.includes(name))?.diagnostics ?? []).filter(
      (d) => d.ruleId === ruleId,
    );
  const seqBad = seqDiags('bad.md', 'SA-STR-052');
  const seqDfdBad = seqDiags('dfd-bad.md', 'SA-STR-049');
  check(
    'F-34.2: SA-STR-052 ловит deactivate без activate, сообщение после destroy и незакрытую активацию; SA-STR-049 — поток в сам себя и дубль потока',
    seqRun.status === 0 &&
      seqBad.some((d) => d.message.includes('без предшествующего activate')) &&
      seqBad.some((d) => d.message.includes('после destroy')) &&
      seqBad.some((d) => d.message.includes('не закрыта')) &&
      seqDfdBad.some((d) => d.message.includes('в сам себя')) &&
      seqDfdBad.some((d) => d.message.includes('дублирующийся поток')) &&
      seqDiags('good.md', 'SA-STR-052').length === 0 &&
      seqDiags('good.md', 'SA-STR-049').length === 0,
    `bad=${seqBad.length} dfdBad=${seqDfdBad.length}`,
  );

  // F-33.4: SA-STR-029 запрещает заменённый термин (replaces онтологии) в прозе
  const repProj = join(tmp, 'replaces-proj');
  mkdirSync(join(repProj, 'spec'), { recursive: true });
  writeFileSync(join(repProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  writeFileSync(
    join(repProj, 'spec', 'term.md'),
    '---\nid: FR-001\ntype: prd\ntitle: Заявка\nstatus: draft\nregistry: term\nterm: заявка\ntermRelations:\n  - replaces: обращение клиента\n---\n\n# Заявка\n\nДействие клиента по продукту.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  writeFileSync(
    join(repProj, 'spec', 'doc.md'),
    '---\nid: US-001\ntype: user-story\ntitle: Заявка\nstatus: draft\n---\n\n# Заявка\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Формулировка\n\nОбращение клиента обрабатывается системой за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n',
    'utf8',
  );
  const repRun = await runCli(['lint', '--format', 'json'], repProj);
  let repReport = null;
  try {
    repReport = JSON.parse(repRun.stdout);
  } catch {
    repReport = null;
  }
  const repDoc = repReport?.files?.find((f) => f.path.includes('doc.md'));
  const repTerm = repReport?.files?.find((f) => f.path.includes('term.md'));
  check(
    'F-33.4: SA-STR-029 ловит replaces-термин, SA-STR-038 не требует для него определения',
    repRun.status === 0 &&
      (repDoc?.diagnostics ?? []).some(
        (d) => d.ruleId === 'SA-STR-029' && d.message.includes('заявка'),
      ) &&
      !(repTerm?.diagnostics ?? []).some((d) => d.ruleId === 'SA-STR-038'),
    `status=${repRun.status} doc=${(repDoc?.diagnostics ?? []).map((d) => d.ruleId).join(',')}`,
  );

  // F-31.4: rules --domain-metrics — метрики точности доменных профилей
  const domMet = await runCli(['rules', '--domain-metrics', '--format', 'json'], repoRoot);
  let domMetJson = null;
  try {
    domMetJson = JSON.parse(domMet.stdout);
  } catch {
    domMetJson = null;
  }
  check(
    'F-31.4: rules --domain-metrics отдаёт P/R по 7 доменам без смешивания с сертификацией',
    domMet.status === 0 &&
      domMetJson?.byDomain?.length === 7 &&
      domMetJson.byDomain.every((d) => d.precision === 100 && d.recall === 100) &&
      domMetJson.note.includes('не является сертификацией'),
    `status=${domMet.status} domains=${domMetJson?.byDomain?.length}`,
  );

  // F-30.2 (остаток): trace --baseline/--baseline-update — diff графа с прошлым прогоном
  const f30Proj = join(tmp, 'f30-baseline-proj');
  mkdirSync(join(f30Proj, 'spec'), { recursive: true });
  writeFileSync(join(f30Proj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const f30Doc = (id, type, title, body) =>
    `---\nid: ${id}\ntype: ${type}\ntitle: ${title}\nstatus: draft\n---\n\n# ${title}\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(join(f30Proj, 'spec', 'us.md'), f30Doc('US-001', 'user-story', 'Оплата', 'Реализует FR-01.'), 'utf8');
  writeFileSync(join(f30Proj, 'spec', 'fr.md'), f30Doc('FR-01', 'prd', 'Платёж', 'Зависит от NFR-01.'), 'utf8');
  writeFileSync(join(f30Proj, 'spec', 'nfr.md'), f30Doc('NFR-01', 'nfr', 'Скорость', 'Система должна отвечать за 2 секунды.'), 'utf8');
  await runCli(['trace', '--baseline-update', 'baseline.json', '--format', 'json'], f30Proj);
  writeFileSync(join(f30Proj, 'spec', 'fr.md'), f30Doc('FR-01', 'prd', 'Платёж', 'Заменяет FR-02.'), 'utf8');
  writeFileSync(join(f30Proj, 'spec', 'fr2.md'), f30Doc('FR-02', 'prd', 'Старый платёж', 'Заменяет FR-01.'), 'utf8');
  const f30Run = await runCli(['trace', '--baseline', 'baseline.json', '--format', 'json'], f30Proj);
  let f30Json = null;
  try {
    f30Json = JSON.parse(f30Run.stdout);
  } catch {
    f30Json = null;
  }
  writeFileSync(join(f30Proj, 'bad.json'), '{"schemaVersion":2,"nodes":[],"edges":[]}', 'utf8');
  const f30Bad = await runCli(['trace', '--baseline', 'bad.json', '--format', 'json'], f30Proj);
  check(
    'F-30.2: trace --baseline-update/--baseline отдаёт diff графа (узлы/рёбра/новый цикл), битый baseline — exit 2',
    existsSync(join(f30Proj, 'baseline.json')) &&
      f30Json?.graphDiff?.addedNodes?.map((n) => n.id).join(',') === 'FR-02' &&
      f30Json?.graphDiff?.removedEdges?.some((e) => e.from === 'FR-01' && e.to === 'NFR-01') === true &&
      f30Json?.graphDiff?.newCycles?.length === 1 &&
      f30Bad.status === 2 &&
      f30Bad.stderr.includes('schemaVersion 2'),
    `diff=${JSON.stringify(f30Json?.graphDiff)} badStatus=${f30Bad.status}`,
  );

  // F-30.4: подкоманда trace migrate (вынесена в src/cli/commands/migrate.ts)
  const migProj = join(tmp, 'migrate-proj');
  mkdirSync(join(migProj, 'spec'), { recursive: true });
  writeFileSync(join(migProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const migDoc = (id, type, body) =>
    `---\nid: ${id}\ntype: ${type}\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(join(migProj, 'spec', 'a.md'), migDoc('US-001', 'user-story', 'Реализует FR-01.'), 'utf8');
  writeFileSync(join(migProj, 'spec', 'b.md'), migDoc('FR-01', 'prd', 'Зависит от NFR-01.'), 'utf8');
  writeFileSync(join(migProj, 'spec', 'c.md'), migDoc('NFR-01', 'nfr', 'Система должна отвечать за 2 секунды.'), 'utf8');
  const migBoth = await runCli(['trace', 'migrate', '--dry-run', '--apply', '--json'], migProj);
  const migBothUntouched = !readFileSync(join(migProj, 'spec', 'a.md'), 'utf8').includes(
    'relations:',
  );
  const migDry = await runCli(['trace', 'migrate', '--json'], migProj);
  let migDryJson = null;
  try {
    migDryJson = JSON.parse(migDry.stdout);
  } catch {
    migDryJson = null;
  }
  const migApply = await runCli(['trace', 'migrate', '--apply'], migProj);
  const migAfter = await runCli(['trace', 'migrate', '--json'], migProj);
  let migAfterJson = null;
  try {
    migAfterJson = JSON.parse(migAfter.stdout);
  } catch {
    migAfterJson = null;
  }
  check(
    'F-30.4: trace migrate --dry-run/--apply переносит inline-связи во frontmatter relations',
    migDryJson?.dryRun === true &&
      migDryJson?.proposals?.length === 2 &&
      migApply.status === 0 &&
      migApply.stdout.includes('Обновлено файлов: 2') &&
      migAfterJson?.proposals?.length === 0 &&
      readFileSync(join(migProj, 'spec', 'a.md'), 'utf8').includes('relations:') &&
      readFileSync(join(migProj, 'spec', 'b.md'), 'utf8').includes('relations:'),
    `dry=${migDryJson?.proposals?.length} after=${migAfterJson?.proposals?.length}`,
  );
  check(
    'P2-76: trace migrate --dry-run --apply → exit 2, файлы не изменены',
    migBoth.status === 2 &&
      migBoth.stderr.includes('взаимоисключающие') &&
      migBothUntouched,
    `status=${migBoth.status} untouched=${migBothUntouched} stderr=${migBoth.stderr.trim().split('\n')[0] ?? ''}`,
  );

  // F-31.3: SA-CUS-932/942 трафик/протоколы и интерфейсы/время (telecom/aspice)
  const dom313Proj = join(tmp, 'domain-313-proj');
  mkdirSync(join(dom313Proj, 'tel'), { recursive: true });
  mkdirSync(join(dom313Proj, 'aspice'), { recursive: true });
  writeFileSync(
    join(dom313Proj, 'tel.json'),
    JSON.stringify({ include: ['tel/**/*.md'], domain: 'telecom' }),
    'utf8',
  );
  writeFileSync(
    join(dom313Proj, 'aspice.json'),
    JSON.stringify({ include: ['aspice/**/*.md'], domain: 'aspice' }),
    'utf8',
  );
  const dom313Doc = (fm, section) =>
    `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n${fm}---\n\n# T\n\nСистема должна отвечать за 2 секунды.\n\n${section}## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(dom313Proj, 'tel', 'a.md'),
    dom313Doc('sla: 99,9%\n', '## SLA/доступность\n\n99,9% времени.\n\n'),
    'utf8',
  );
  writeFileSync(
    join(dom313Proj, 'aspice', 'a.md'),
    dom313Doc('asil: D\n', '## Безопасность и риски\n\nРиски оценены.\n\n'),
    'utf8',
  );
  const tel313 = await runCli(['lint', '--config', 'tel.json', '--format', 'json'], dom313Proj);
  const asp313 = await runCli(['lint', '--config', 'aspice.json', '--format', 'json'], dom313Proj);
  let tel313Json = null;
  let asp313Json = null;
  try {
    tel313Json = JSON.parse(tel313.stdout);
    asp313Json = JSON.parse(asp313.stdout);
  } catch {
    // ignore
  }
  check(
    'F-31.3: SA-CUS-932/942 требуют разделы трафика и интерфейсов/времени',
    tel313.status === 0 &&
      asp313.status === 0 &&
      tel313Json?.files?.[0]?.diagnostics.some((d) => d.ruleId === 'SA-CUS-932') === true &&
      asp313Json?.files?.[0]?.diagnostics.some((d) => d.ruleId === 'SA-CUS-942') === true,
    `tel=${tel313Json?.files?.[0]?.diagnostics.map((d) => d.ruleId).join(',')} aspice=${asp313Json?.files?.[0]?.diagnostics.map((d) => d.ruleId).join(',')}`,
  );

  // F-31.2: SA-CUS-912 money-consistency в банковском профиле
  const moneyProj = join(tmp, 'money-proj');
  mkdirSync(join(moneyProj, 'spec'), { recursive: true });
  writeFileSync(
    join(moneyProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], domain: 'bank' }),
    'utf8',
  );
  writeFileSync(
    join(moneyProj, 'spec', 'a.md'),
    '---\nid: FR-001\ntype: prd\ntitle: Перевод\nstatus: draft\nregulatoryBasis: 152-ФЗ\n---\n\n# Перевод\n\n## Формулировка\n\nКомиссия составляет 100 ₽. Лимит на перевод равен 1000 ₽. Операция до 50 USD.\n\n## Аудит операций\n\nЖурнал хранится 30 дней.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const moneyRun = await runCli(['lint', '--format', 'json'], moneyProj);
  let moneyReport = null;
  try {
    moneyReport = JSON.parse(moneyRun.stdout);
  } catch {
    moneyReport = null;
  }
  const moneyDiags = (moneyReport?.files?.[0]?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-CUS-912',
  );
  const money913 = (moneyReport?.files?.[0]?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-CUS-913',
  );
  check(
    'F-31.2: SA-CUS-912/913 ловят смешанные валюты и отсутствие 2FA/SCA в банковском профиле',
    moneyRun.status === 0 &&
      moneyDiags.some((d) => d.message.includes('rub, usd')) &&
      money913.some((d) => d.message.includes('2FA/SCA')) &&
      moneyReport?.notice?.includes('валидации организации') === true,
    `status=${moneyRun.status} 912=${moneyDiags.length} 913=${money913.length}`,
  );

  // F-34.3: сверка сущностей диаграммы с dataModel.entities (SA-STR-048)
  const modelProj = join(tmp, 'model-diag-proj');
  mkdirSync(join(modelProj, 'spec'), { recursive: true });
  writeFileSync(join(modelProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  writeFileSync(
    join(modelProj, 'spec', 'a.md'),
    '---\nid: FR-001\ntype: prd\ntitle: Модель\nstatus: draft\ndataModel:\n  entities: [Order]\n---\n\n# Модель\n\n```mermaid\nclassDiagram\n  class Order {\n    +int id\n  }\n  class Ghost {\n    +int id\n  }\n```\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const modelRun = await runCli(['lint', '--format', 'json'], modelProj);
  let modelReport = null;
  try {
    modelReport = JSON.parse(modelRun.stdout);
  } catch {
    modelReport = null;
  }
  const modelDiags = (modelReport?.files?.[0]?.diagnostics ?? []).filter(
    (d) => d.ruleId === 'SA-STR-048' && d.message.includes('сущность «Ghost»'),
  );
  check(
    'F-34.3: SA-STR-048 сверяет классы диаграммы с dataModel.entities',
    modelRun.status === 0 && modelDiags.length === 1,
    `status=${modelRun.status} diags=${modelDiags.length}`,
  );

  // F-37.1: nfrCompleteness в summary.metrics (доля NFR с полной схемой)
  const nfrMProj = join(tmp, 'nfr-metric-proj');
  mkdirSync(join(nfrMProj, 'spec'), { recursive: true });
  writeFileSync(
    join(nfrMProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'] }),
    'utf8',
  );
  const nfrDoc = (id, fm) =>
    `---\nid: ${id}\ntype: nfr\ntitle: NFR\nstatus: draft\n${fm}---\n\n# NFR\n\nСистема должна отвечать за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(nfrMProj, 'spec', 'full.md'),
    nfrDoc(
      'NFR-001',
      'nfr:\n  attribute: performance\n  metric: p95\n  target: "не более 200 ms"\n  measurement: нагрузочный тест\n  conditions: 100 RPS\n  window: 5 минут\n',
    ),
    'utf8',
  );
  writeFileSync(
    join(nfrMProj, 'spec', 'part.md'),
    nfrDoc('NFR-002', 'nfr:\n  metric: p95\n'),
    'utf8',
  );
  const nfrMRun = await runCli(['lint', '--format', 'json'], nfrMProj);
  let nfrMReport = null;
  try {
    nfrMReport = JSON.parse(nfrMRun.stdout);
  } catch {
    nfrMReport = null;
  }
  check(
    'F-37.1: nfrCompleteness в summary.metrics = 50% (1 полная из 2)',
    nfrMRun.status === 0 && nfrMReport?.summary?.metrics?.nfrCompleteness === 50,
    `status=${nfrMRun.status} nfrCompleteness=${nfrMReport?.summary?.metrics?.nfrCompleteness}`,
  );

  // F-37.1: трендовые метрики истории (gate pass rate/drop/stale) в dashboard JSON
  const trendProj = join(tmp, 'trend-proj');
  mkdirSync(join(trendProj, 'spec'), { recursive: true });
  writeFileSync(join(trendProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
  const trendDoc = (body) =>
    `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(trendProj, 'spec', 'a.md'),
    trendDoc('Система должна быстро отвечать за 2 секунды.'),
    'utf8',
  );
  await runCli(['lint', '--gate', 'review', '--role', 'qa', '--history', 'history.jsonl'], trendProj);
  writeFileSync(
    join(trendProj, 'spec', 'a.md'),
    trendDoc('Система должна отвечать за 2 секунды.'),
    'utf8',
  );
  const trendRun2 = await runCli(
    ['lint', '--gate', 'review', '--role', 'qa', '--history', 'history.jsonl'],
    trendProj,
  );
  const trendHist = readFileSync(join(trendProj, 'history.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const trendDash = await runCli(['dashboard', '--format', 'json', 'history.jsonl'], trendProj);
  let trendJson = null;
  try {
    trendJson = JSON.parse(trendDash.stdout);
  } catch {
    trendJson = null;
  }
  check(
    'F-37.1: lint --history пишет exitCode/gate/role, dashboard отдаёт trend-метрики',
    trendRun2.status === 0 &&
      trendHist.length === 2 &&
      trendHist.every((e) => e.exitCode === 0 && e.gate === 'review' && e.role === 'qa') &&
      trendJson?.trend?.runs === 2 &&
      trendJson?.trend?.gatePassRate === 100 &&
      typeof trendJson?.trend?.maxDrop === 'number' &&
      trendJson?.trend?.stale === false,
    `hist=${JSON.stringify(trendHist.map((e) => [e.score, e.exitCode, e.gate, e.role]))} trend=${JSON.stringify(trendJson?.trend)}`,
  );

  // F-37.1 (остаток): time-to-approve — --history-approved пишет approved, dashboard считает медиану циклов
  const approveSeeded = [
    { ts: '2026-01-01T00:00:00Z', score: 80, exitCode: 0 },
    { ts: '2026-01-03T00:00:00Z', score: 90, exitCode: 0 },
    { ts: '2026-01-05T00:00:00Z', score: 95, exitCode: 0, approved: true },
    { ts: '2026-01-06T00:00:00Z', score: 85, exitCode: 0 },
    { ts: '2026-01-09T00:00:00Z', score: 100, exitCode: 0, approved: true },
    { ts: '2026-01-20T00:00:00Z', score: 88, exitCode: 0 },
  ];
  writeFileSync(
    join(trendProj, 'seeded-history.jsonl'),
    `${approveSeeded.map((e) => JSON.stringify(e)).join('\n')}\n`,
    'utf8',
  );
  const approveDash = await runCli(['dashboard', '--format', 'json', 'seeded-history.jsonl'], trendProj);
  let approveJson = null;
  try {
    approveJson = JSON.parse(approveDash.stdout);
  } catch {
    approveJson = null;
  }
  const approveLive = await runCli(
    ['lint', '--history', 'history.jsonl', '--history-approved', '--gate', 'review', '--role', 'qa'],
    trendProj,
  );
  const approveHist = readFileSync(join(trendProj, 'history.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  check(
    'F-37.1: time-to-approve — dashboard по засеянной истории даёт median=84ч, lint --history-approved пишет approved:true',
    approveJson?.trend?.approvals === 2 &&
      approveJson?.trend?.medianTimeToApproveHours === 84 &&
      approveJson?.trend?.lastTimeToApproveHours === 72 &&
      approveLive.status === 0 &&
      approveHist.length === 3 &&
      approveHist[2]?.approved === true,
    `trend=${JSON.stringify(approveJson?.trend)} liveApproved=${approveHist[2]?.approved}`,
  );

  // F-34.1/F-30.2: словарь статусов реестра/переходы и opt-in SA-STR-047 бизнес-цели
  const lcProj = join(tmp, 'lifecycle-proj');
  mkdirSync(join(lcProj, 'spec'), { recursive: true });
  writeFileSync(
    join(lcProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'], requirements: { requireBusinessGoal: true } }),
    'utf8',
  );
  const lcDoc = (id, title, fm, body) =>
    `---\nid: ${id}\ntype: prd\ntitle: ${title}\nstatus: draft\n${fm}---\n\n# ${title}\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  writeFileSync(
    join(lcProj, 'spec', 'adr-bad.md'),
    lcDoc('FR-011', 'ADR плохой', 'registry: adr\nowner: anna\npreviousStatus: rejected\n', 'Связано с FR-012.').replace('status: draft', 'status: accepted'),
    'utf8',
  );
  writeFileSync(
    join(lcProj, 'spec', 'goal-bad.md'),
    lcDoc('FR-012', 'Без цели', '', 'Система должна хранить журнал 30 дней.'),
    'utf8',
  );
  writeFileSync(
    join(lcProj, 'spec', 'good.md'),
    lcDoc('FR-013', 'С целью', 'businessGoal: ускорение\n', 'Система должна хранить отчёт 30 дней.'),
    'utf8',
  );
  const lcLint = await runCli(['lint', '--format', 'json'], lcProj);
  let lcReport = null;
  try {
    lcReport = JSON.parse(lcLint.stdout);
  } catch {
    lcReport = null;
  }
  const lcDiags = (lcReport?.files ?? []).flatMap((f) => f.diagnostics ?? []);
  const lcGood = (lcReport?.files ?? []).find((f) => f.path.includes('good.md'));
  check(
    'F-34.1/F-30.2: SA-STR-035 переход статуса реестра и SA-STR-047 бизнес-цель при opt-in',
    lcLint.status === 0 &&
      lcDiags.some((d) => d.ruleId === 'SA-STR-035' && d.message.includes('недопустимый переход')) &&
      lcDiags.some((d) => d.ruleId === 'SA-STR-047' && d.message.includes('без бизнес-цели')) &&
      !(lcGood?.diagnostics ?? []).some((d) => d.ruleId === 'SA-STR-047'),
    `status=${lcLint.status} rules=${[...new Set(lcDiags.map((d) => d.ruleId))].join(',')}`,
  );

  // F-76.2: реестр CR (change-request): машина proposed→approved→implemented→verified,
  // владелец/срок SA-STR-035 — frontmatter (переход+просрочка) и таблица (колонка владельца).
  try {
    const crProj = join(tmp, 'cr-registry-proj');
    mkdirSync(join(crProj, 'spec'), { recursive: true });
    writeFileSync(
      join(crProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'] }),
      'utf8',
    );
    const crDoc = (id, title, fm, body) =>
      `---\nid: ${id}\ntype: prd\ntitle: ${title}\nstatus: draft\n${fm}---\n\n# ${title}\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(
      join(crProj, 'spec', 'cr-bad.md'),
      crDoc(
        'FR-701',
        'CR bad',
        'registry: cr\nowner: anna\ndue: 2020-01-01\npreviousStatus: proposed\n',
        'Текст CR.',
      ).replace('status: draft', 'status: implemented'),
      'utf8',
    );
    writeFileSync(
      join(crProj, 'spec', 'cr-good.md'),
      crDoc(
        'FR-703',
        'CR good',
        'registry: cr\nowner: bob\ndue: 2020-01-01\npreviousStatus: implemented\n',
        'Текст CR.',
      ).replace('status: draft', 'status: verified'),
      'utf8',
    );
    writeFileSync(
      join(crProj, 'spec', 'cr-table.md'),
      crDoc(
        'FR-702',
        'CR table',
        '',
        '## Реестр запросов на изменение\n\n| ID | Запрос | Срок | Статус |\n| --- | --- | --- | --- |\n| CR-1 | Обновить API | 2099-01-01 | proposed |\n',
      ),
      'utf8',
    );
    const crLint = await runCli(['lint', '--format', 'json'], crProj);
    let crReport = null;
    try {
      crReport = JSON.parse(crLint.stdout);
    } catch {
      crReport = null;
    }
    const cr035 = (crReport?.files ?? [])
      .flatMap((f) => (f.diagnostics ?? []).map((d) => ({ ...d, file: f.path })))
      .filter((d) => d.ruleId === 'SA-STR-035');
    check(
      'F-76.2: CR-реестр — недопустимый переход proposed→implemented, просрочка и отсутствие владельца в таблице; корректная цепочка чиста',
      crLint.status === 0 &&
        cr035.some((d) => d.message.includes('proposed → implemented')) &&
        cr035.some((d) => d.message.includes('просрочен')) &&
        cr035.some((d) => d.message.includes('нет колонки владельца')) &&
        !cr035.some((d) => String(d.file).includes('cr-good')),
      `status=${crLint.status} msgs=${cr035.map((d) => d.message.slice(0, 48)).join(' | ')}`,
    );
  } catch (err) {
    check(`F-76.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-76.3: validFrom/validTo + lint --as-of (срез корпуса на дату с notice)
  try {
    const asOfProj = join(tmp, 'as-of-proj');
    mkdirSync(join(asOfProj, 'spec'), { recursive: true });
    writeFileSync(
      join(asOfProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'] }),
      'utf8',
    );
    const reqDoc = (id, extra) =>
      `---\nid: ${id}\ntype: prd\ntitle: ${id}\nstatus: draft\n${extra}---\n\n# ${id}\n\nСистема должна обрабатывать запрос за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Ответ за 2 секунды.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(asOfProj, 'spec', 'always.md'), reqDoc('FR-001', ''), 'utf8');
    writeFileSync(
      join(asOfProj, 'spec', 'old.md'),
      reqDoc('FR-002', 'validTo: 2020-01-01\n'),
      'utf8',
    );
    writeFileSync(
      join(asOfProj, 'spec', 'future.md'),
      reqDoc('FR-003', 'validFrom: 2030-01-01\n'),
      'utf8',
    );
    writeFileSync(
      join(asOfProj, 'spec', 'boundary.md'),
      reqDoc('FR-004', 'validFrom: 2026-06-15\nvalidTo: 2026-06-15\n'),
      'utf8',
    );
    const full = await runCli(['lint', '--format', 'json'], asOfProj);
    const fullJson = JSON.parse(full.stdout);
    const sliced = await runCli(['lint', '--as-of', '2026-06-15', '--format', 'json'], asOfProj);
    const slicedJson = JSON.parse(sliced.stdout);
    const badDate = await runCli(['lint', '--as-of', '2026-02-31'], asOfProj);
    const noticeText = String(slicedJson.notice ?? '');
    check(
      'F-76.3: lint --as-of отсекает документы вне validFrom/validTo с notice; без флага — все; битая дата → exit 2',
      full.status === 0 &&
        fullJson.files.length === 4 &&
        sliced.status === 0 &&
        slicedJson.files.length === 2 &&
        slicedJson.files.every(
          (f) => f.path === 'spec/always.md' || f.path === 'spec/boundary.md',
        ) &&
        Array.isArray(slicedJson.notices) &&
        slicedJson.notices.some((n) => String(n.message).includes('--as-of 2026-06-15')) &&
        noticeText.includes('old.md') &&
        noticeText.includes('future.md') &&
        badDate.status === 2,
      `full=${fullJson.files?.length} sliced=${slicedJson.files?.length} notice=${noticeText.slice(0, 100)} bad=${badDate.status}`,
    );
  } catch (err) {
    check(`F-76.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-75: draft-apply --yes --json реально пишет документ (F-36.2)
  const draftProj = join(tmp, 'draft-proj');
  mkdirSync(join(draftProj, 'spec'), { recursive: true });
  const draftSource =
    '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы польза.\n\n## Критерии приёмки\n\n- AC1: Система отвечает за 2 секунды.\n';
  writeFileSync(join(draftProj, 'spec', 'doc.md'), draftSource, 'utf8');
  writeFileSync(
    join(draftProj, 'proposal.json'),
    JSON.stringify({
      items: [
        {
          text: 'AC2: Система обрабатывает заявку.',
          evidenceQuote: 'Система отвечает за 2 секунды.',
        },
      ],
    }),
    'utf8',
  );
  const draftDryJson = await runCli(
    ['draft-apply', 'spec/doc.md', '--proposal', 'proposal.json', '--json'],
    draftProj,
  );
  let draftDryParsed = null;
  try {
    draftDryParsed = JSON.parse(draftDryJson.stdout);
  } catch {
    draftDryParsed = null;
  }
  const draftDryUnchanged =
    readFileSync(join(draftProj, 'spec', 'doc.md'), 'utf8') === draftSource;
  const draftYesJson = await runCli(
    ['draft-apply', 'spec/doc.md', '--proposal', 'proposal.json', '--yes', '--json'],
    draftProj,
  );
  let draftYesParsed = null;
  try {
    draftYesParsed = JSON.parse(draftYesJson.stdout);
  } catch {
    draftYesParsed = null;
  }
  const draftAfterYes = readFileSync(join(draftProj, 'spec', 'doc.md'), 'utf8');
  const draftHashBad = await runCli(
    ['draft-apply', 'spec/doc.md', '--proposal', 'proposal.json', '--doc-hash', 'deadbeef'],
    draftProj,
  );
  check(
    'P2-75: draft-apply --yes --json пишет файл; dry-run не пишет, doc-hash защищает',
    draftDryJson.status === 0 &&
      draftDryParsed?.applied === false &&
      draftDryParsed?.changed === true &&
      draftDryUnchanged &&
      draftYesJson.status === 0 &&
      draftYesParsed?.applied === true &&
      draftYesParsed?.added === 1 &&
      draftAfterYes.includes('AC2: Система обрабатывает заявку.') &&
      draftHashBad.status === 2 &&
      draftHashBad.stderr.includes('docHash'),
    `dry=${draftDryJson.status}/${draftDryParsed?.applied}/${draftDryUnchanged} yes=${draftYesJson.status}/${draftYesParsed?.applied}/${draftAfterYes.includes('AC2')} hash=${draftHashBad.status}`,
  );

  // P2-77: невалидные числовые опции CLI — чистый exit 2 без stack trace
  const numProj = join(tmp, 'numeric-proj');
  mkdirSync(join(numProj, 'spec'), { recursive: true });
  writeFileSync(
    join(numProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'] }),
    'utf8',
  );
  writeFileSync(join(numProj, 'spec', 'a.md'), GOOD_DOC, 'utf8');
  const badNumericRuns = await Promise.all([
    runCli(['lint', 'spec/a.md', '--fail-under', '70.5'], numProj),
    runCli(['trace', '--fail-under-coverage', 'abc'], numProj),
    runCli(['lint', 'spec/a.md', '--semantic-concurrency', '0'], numProj),
    runCli(['lint', 'spec/a.md', '--semantic-budget', 'abc'], numProj),
    runCli(['lint', 'spec/a.md', '--semantic-max-calls', '0'], numProj),
  ]);
  check(
    'P2-77: невалидные числовые опции CLI → exit 2 без stack trace',
    badNumericRuns.every(
      (r) =>
        r.status === 2 &&
        !r.stderr.includes('at file://') &&
        !r.stderr.includes('throw new Error') &&
        (r.stderr + r.stdout).includes('целым числом'),
    ),
    badNumericRuns
      .map((r) => `${r.status}:${r.stderr.trim().split('\n')[0] ?? ''}`)
      .join(' | '),
  );

  // P2-78: rules перехватывает ошибки конфига/чтения корпуса (exit 2 без stack trace)
  const rulesMissingCfg = await runCli(
    ['rules', '--config', join(tmp, 'missing-config.json')],
    proj,
  );
  const rulesBadCfgPath = join(tmp, 'bad-config.json');
  writeFileSync(rulesBadCfgPath, '{', 'utf8');
  const rulesBadCfg = await runCli(['rules', '--config', rulesBadCfgPath], proj);
  const corpusDir = join(tmp, 'corpus-dir');
  mkdirSync(corpusDir, { recursive: true });
  const rulesDirCorpus = await runCli(
    ['rules', '--provenance', corpusDir],
    proj,
  );
  const rulesFailures = [rulesMissingCfg, rulesBadCfg, rulesDirCorpus];
  check(
    'P2-78: rules при ошибке конфига/чтения корпуса → exit 2 с sa-kit, без stack trace',
    rulesFailures.every(
      (r) =>
        r.status === 2 &&
        r.stderr.trim().startsWith('sa-kit:') &&
        !r.stderr.includes('at file://') &&
        !r.stderr.includes('throw new Error'),
    ),
    rulesFailures
      .map((r) => `${r.status}:${r.stderr.trim().split('\n')[0] ?? ''}`)
      .join(' | '),
  );

  // P2-79: остаточные конфликты/игнорируемые опции CLI
  const dashOutProj = join(tmp, 'dash-out-proj');
  mkdirSync(dashOutProj, { recursive: true });
  writeFileSync(
    join(dashOutProj, 'h.jsonl'),
    '{"ts":"2026-01-01T00:00:00Z","score":80,"errors":0,"warnings":0}\n',
    'utf8',
  );
  const dashBadOut = await runCli(
    ['dashboard', 'h.jsonl', '--format', 'json', '--out', 'out.html'],
    dashOutProj,
  );
  const initP279 = join(tmp, 'init-p279');
  mkdirSync(initP279, { recursive: true });
  const initConflict = await runCli(['init', '--artifact', 'adr', '--target', 'speckit'], initP279);
  const initDomainConflict = await runCli(
    ['init', '--domain-template', 'bank', '--target', 'speckit'],
    initP279,
  );
  const initBadType = await runCli(['init', '--target', 'speckit', '--type', 'nope'], initP279);
  const initOk = await runCli(['init', '--artifact', 'adr'], initP279);
  check(
    'P2-79: dashboard --out с json и конфликты init (--target с артефактом, невалидный --type) → exit 2',
    dashBadOut.status === 2 &&
      dashBadOut.stderr.includes('--out') &&
      dashBadOut.stderr.includes('html') &&
      !existsSync(join(dashOutProj, 'out.html')) &&
      initConflict.status === 2 &&
      initConflict.stderr.includes('--target') &&
      initDomainConflict.status === 2 &&
      initDomainConflict.stderr.includes('--target') &&
      initBadType.status === 2 &&
      initBadType.stderr.includes('Неизвестный тип') &&
      !existsSync(join(initP279, 'specs')) &&
      initOk.status === 0 &&
      existsSync(join(initP279, 'spec', 'artifacts', 'adr-001.md')),
    `dash=${dashBadOut.status} init=${initConflict.status}/${initDomainConflict.status}/${initBadType.status}/${initOk.status}`,
  );
  // F-39: единый review-прогон аналитика (вопросы + кандидаты правок + пробелы)
  const reviewProj = join(tmp, 'review-proj');
  mkdirSync(reviewProj, { recursive: true });
  writeFileSync(
    join(reviewProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['*.md'] }),
    'utf8',
  );
  const reviewSrc =
    '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nТекст без триады.\n\n## Критерии приёмки\n\n- AC1: быстро.\n';
  writeFileSync(join(reviewProj, 'a.md'), reviewSrc, 'utf8');
  const reviewJson = await runCli(['review', '--format', 'json'], reviewProj);
  const reviewText = await runCli(['review', '--fail-on-questions'], reviewProj);
  let reviewOk = false;
  try {
    const parsed = JSON.parse(reviewJson.stdout);
    reviewOk =
      reviewJson.status === 0 &&
      parsed.totalQuestions > 0 &&
      parsed.fixCandidates.length === 1 &&
      parsed.fixCandidates[0].appliedRules.includes('SA-STR-009') &&
      reviewText.status === 1 &&
      reviewText.stdout.includes('Вопросы аналитика:');
  } catch {
    reviewOk = false;
  }
  check(
    'F-39: review объединяет вопросы, кандидаты правок и пробелы покрытия',
    reviewOk,
    `json=${reviewJson.status} text=${reviewText.status} stderr=${reviewText.stderr.trim().slice(0, 120)}`,
  );

  // P2-95.2: генератор rule-пака — dry-run в stdout и --write, пак подключается и ловит нарушение
  const packProj = join(tmp, 'pack-init-proj');
  mkdirSync(packProj, { recursive: true });
  const packDry = await runCli(
    [
      'rules',
      '--pack-init',
      'packs/gen.json',
      '--rule-id',
      'SA-CUS-120',
      '--kind',
      'value-range',
      '--pattern',
      '1..5',
      '--unit',
      'с',
      '--message',
      '{match} вне {range}',
    ],
    packProj,
  );
  let packDryOk = false;
  try {
    const parsed = JSON.parse(packDry.stdout);
    packDryOk =
      packDry.status === 0 &&
      !existsSync(join(packProj, 'packs', 'gen.json')) &&
      parsed.rules[0].id === 'SA-CUS-120' &&
      parsed.rules[0].kind === 'value-range';
  } catch {
    packDryOk = false;
  }
  const packWrite = await runCli(
    [
      'rules',
      '--pack-init',
      'packs/gen.json',
      '--write',
      '--rule-id',
      'SA-CUS-120',
      '--kind',
      'value-range',
      '--pattern',
      '1..5',
      '--unit',
      'с',
      '--message',
      '{match} вне {range}',
    ],
    packProj,
  );
  writeFileSync(
    join(packProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['*.md'], packs: ['packs/gen.json'] }),
    'utf8',
  );
  writeFileSync(
    join(packProj, 'a.md'),
    '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\nОтвет занимает 12 с.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
    'utf8',
  );
  const packLint = await runCli(['lint', '--format', 'json'], packProj);
  let packLintOk = false;
  try {
    const parsed = JSON.parse(packLint.stdout);
    packLintOk = parsed.files[0].diagnostics.some((d) => d.ruleId === 'SA-CUS-120');
  } catch {
    packLintOk = false;
  }
  check(
    'P2-95.2: rules --pack-init печатает dry-run JSON, пишет пак и подключается в lint',
    packDryOk && packWrite.status === 0 && existsSync(join(packProj, 'packs', 'gen.json')) && packLintOk,
    `dry=${packDry.status} write=${packWrite.status} lint=${packLint.status}`,
  );

  // P2-94: кастомные префиксы ID из конфига (REQ/STORY) видны линтеру, графу и трассировке
  const prefixProj = join(tmp, 'prefix-proj');
  mkdirSync(join(prefixProj, 'src'), { recursive: true });
  writeFileSync(
    join(prefixProj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['*.md'], ids: { prefixes: { REQ: 'prd', STORY: 'user-story' } } }),
    'utf8',
  );
  writeFileSync(
    join(prefixProj, 'req.md'),
    '---\nid: REQ-101\ntype: prd\ntitle: Заказ\nstatus: draft\n---\n\n# REQ-101 — Заказ\n\nСвязано со STORY-001.\n\n## Критерии приёмки\n\n- AC1: Обработка занимает не более 2 секунд.\n\n## Негативный сценарий\n\nПри ошибке система возвращает код 400.\n',
    'utf8',
  );
  writeFileSync(
    join(prefixProj, 'story.md'),
    '---\nid: STORY-001\ntype: user-story\ntitle: История\nstatus: draft\n---\n\n# STORY-001 — История\n\nКак пользователь, я хочу оформить заказ, чтобы была польза.\n\nРеализует REQ-101.\n\n## Критерии приёмки\n\n- AC1: Оформление занимает не более 2 секунд.\n\n## Негативный сценарий\n\nПри ошибке система возвращает код 400.\n',
    'utf8',
  );
  writeFileSync(join(prefixProj, 'src', 'app.ts'), '// STORY-001 test coverage\nexport const x = 1;\n', 'utf8');
  const prefixLint = await runCli(['lint', '--format', 'json'], prefixProj);
  const prefixGraph = await runCli(['graph', '--format', 'json'], prefixProj);
  const prefixTrace = await runCli(['trace', '.', '--format', 'json'], prefixProj);
  let prefixOk = false;
  try {
    const lj = JSON.parse(prefixLint.stdout);
    const gj = JSON.parse(prefixGraph.stdout);
    const tj = JSON.parse(prefixTrace.stdout);
    const ruleIds = lj.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId));
    const nodes = gj.nodes.map((n) => n.id);
    const story = tj.requirements.find((r) => r.id === 'STORY-001');
    prefixOk =
      prefixLint.status === 0 &&
      !ruleIds.includes('SA-STR-002') &&
      !ruleIds.includes('SA-STR-010') &&
      nodes.includes('REQ-101') &&
      nodes.includes('STORY-001') &&
      (story?.mentions ?? []).some((m) => m.file === 'src/app.ts');
  } catch {
    prefixOk = false;
  }
  check(
    'P2-94: кастомные префиксы ID (REQ/STORY) работают в lint, graph и trace',
    prefixOk,
    `lint=${prefixLint.status} graph=${prefixGraph.status} trace=${prefixTrace.status}`,
  );
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

  // P2-98: доменный профиль одного воркспейса не применяется в другом (нет утечки через глобальный реестр)
  try {
    const domB = join(tmp, 'domain-B');
    const domA = join(tmp, 'domain-A');
    mkdirSync(domB, { recursive: true });
    mkdirSync(domA, { recursive: true });
    writeFileSync(
      join(domB, 'secret.json'),
      JSON.stringify({
        name: 'secret-domain',
        dictionariesExtra: ['LEAKEDTERM'],
        rules: {},
        customRules: [],
      }),
      'utf8',
    );
    writeFileSync(
      join(domB, 'sa-kit.config.json'),
      JSON.stringify({ domainProfiles: ['secret.json'] }),
      'utf8',
    );
    writeFileSync(join(domA, 'sa-kit.config.json'), '{}', 'utf8');
    const initA = await runCli(['init', '--domain-template', 'secret-domain'], domA);
    const initB = await runCli(['init', '--domain-template', 'secret-domain'], domB);
    const lintA = await runCli(['lint', '--domain', 'secret-domain'], domA);
    const lintB = await runCli(['lint', '--domain', 'secret-domain'], domB);
    check(
      'P2-98: внешний доменный профиль изолирован по воркспейсам (нет утечки, нет пустого каталога при ошибке)',
      initA.status === 2 &&
        `${initA.stdout}${initA.stderr}`.includes('Неизвестный домен') &&
        !existsSync(join(domA, 'spec')) &&
        initB.status === 0 &&
        existsSync(join(domB, 'spec', 'secret-domain.md')) &&
        lintA.status === 2 &&
        lintB.status === 0,
      `initA=${initA.status} initB=${initB.status} lintA=${lintA.status} lintB=${lintB.status}`,
    );
  } catch (err) {
    check(`P2-98: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-99: AsciiDoc (.adoc) находится при lint каталога и дефолтном include
  try {
    const adocProj = join(tmp, 'adoc-proj');
    mkdirSync(join(adocProj, 'spec'), { recursive: true });
    writeFileSync(
      join(adocProj, 'spec', 'US-001.adoc'),
      '---\nid: US-001\ntitle: Название\nstatus: approved\ntype: user-story\n---\n\n= US-001 Название\n\nКак пользователь, я хочу вход, чтобы работать.\n\n== Критерии\n\n* При ошибке входа система показывает сообщение за 1 секунду.\n',
      'utf8',
    );
    writeFileSync(
      join(adocProj, 'sa-kit.config.json'),
      JSON.stringify({ ids: { pathConvention: true } }),
      'utf8',
    );
    const adocDir = await runCli(['lint', 'spec'], adocProj);
    const adocDefault = await runCli(['lint'], adocProj);
    const out = `${adocDir.stdout}${adocDir.stderr}${adocDefault.stdout}${adocDefault.stderr}`;
    check(
      'P2-99: .adoc собирается при lint каталога и дефолтном include, без SA-STR-015',
      adocDir.status === 0 &&
        adocDefault.status === 0 &&
        out.includes('US-001.adoc') &&
        !out.includes('SA-STR-015'),
      `dir=${adocDir.status} default=${adocDefault.status}`,
    );
  } catch (err) {
    check(`P2-99: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-103: ZIP-бомба (малый файл с огромным deflate-потоком) — явная ошибка, не OOM
  try {
    const { deflateRawSync } = await import('node:zlib');
    const bombProj = join(tmp, 'zip-bomb-proj');
    mkdirSync(bombProj, { recursive: true });
    const inflated = Buffer.alloc(33 * 1024 * 1024, 0);
    const comp = deflateRawSync(inflated);
    const name = Buffer.from('word/document.xml');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(inflated.length, 22);
    local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(inflated.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(0, 42);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cd.length + local.length + name.length, 12);
    eocd.writeUInt32LE(local.length + name.length + comp.length, 16);
    writeFileSync(
      join(bombProj, 'bomb.docx'),
      Buffer.concat([local, name, comp, cd, name, eocd]),
    );
    const bomb = await runCli(['import', 'bomb.docx'], bombProj);
    check(
      'P2-103: import ZIP-бомбы → exit 2 «лимит распакованных данных ZIP» (без OOM)',
      bomb.status === 2 &&
        `${bomb.stdout}${bomb.stderr}`.includes('лимит распакованных данных ZIP'),
      `exit=${bomb.status}`,
    );
  } catch (err) {
    check(`P2-103: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-104: EN-паритет новых сообщений import/доменов/ZIP
  try {
    const enProj = join(tmp, 'en-new-msgs');
    mkdirSync(enProj, { recursive: true });
    writeFileSync(join(enProj, 'sa-kit.config.json'), '{"locale":"en"}', 'utf8');
    writeFileSync(join(enProj, 'bad.reqif'), 'hello world', 'utf8');
    const enReqif = await runCli(['import', 'bad.reqif'], enProj);
    const enDomain = await runCli(['lint', '--domain', 'nonexistent'], enProj);
    const enOut = `${enReqif.stdout}${enReqif.stderr}${enDomain.stdout}${enDomain.stderr}`;
    check(
      'P2-104: locale=en переводит новые сообщения import/доменов без кириллицы',
      enReqif.status === 2 &&
        enDomain.status === 2 &&
        enOut.includes('does not look like ReqIF') &&
        enOut.includes('Unknown domain') &&
        !/[А-Яа-яЁё]/.test(enOut),
      `reqif=${enReqif.status} domain=${enDomain.status}`,
    );
  } catch (err) {
    check(`P2-104: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-105: graph mermaid/dot экранируют враждебные ID и не сливают коллизии
  try {
    const graphProj = join(tmp, 'graph-escape-proj');
    mkdirSync(join(graphProj, 'spec'), { recursive: true });
    writeFileSync(
      join(graphProj, 'sa-kit.config.json'),
      JSON.stringify({ ids: { patterns: { prd: '^FR-[^\\n]+$' } } }),
      'utf8',
    );
    const evil = 'FR-001"]; click A "javascript:alert(1)"';
    writeFileSync(
      join(graphProj, 'spec', 'a.md'),
      `---\nid: '${evil}'\ntitle: T\ntype: prd\nstatus: draft\n---\n# T\n\nD\n`,
      'utf8',
    );
    const mermaid = await runCli(['graph', '--format', 'mermaid'], graphProj);
    const dot = await runCli(['graph', '--format', 'dot'], graphProj);
    check(
      'P2-105: graph mermaid/dot экранируют враждебный ID без инъекции',
      mermaid.status === 0 &&
        dot.status === 0 &&
        mermaid.stdout.includes('#34;#93;#59;') &&
        !mermaid.stdout.includes('click A "javascript') &&
        dot.stdout.includes('FR-001\\"];') &&
        !dot.stdout.includes('""; click A "javascript'),
      `mermaid=${mermaid.status} dot=${dot.status}`,
    );
  } catch (err) {
    check(`P2-105: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-109: шапка-таблица без завершающего | не теряет последнюю колонку (GFM)
  try {
    const pipeProj = join(tmp, 'table-pipe-proj');
    mkdirSync(pipeProj, { recursive: true });
    writeFileSync(
      join(pipeProj, 'doc.md'),
      '# US-001 Название\n\n| Поле | Значение\n| --- | ---\n| id | US-001\n| title | Название\n| status | approved\n| type | user-story\n\nКак пользователь, я хочу вход, чтобы работать.\n\n## Критерии\n\n- При ошибке входа система показывает сообщение за 1 секунду.\n',
      'utf8',
    );
    const pipeLint = await runCli(['lint', 'doc.md'], pipeProj);
    check(
      'P2-109: шапка-таблица без завершающего | даёт status/type (без SA-STR-001/004)',
      pipeLint.status === 0 && !pipeLint.stdout.includes('SA-STR-004'),
      `exit=${pipeLint.status}`,
    );
  } catch (err) {
    check(`P2-109: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P1-62/P1-63: required-relation (opt-in прозы, собственный ID не цель)
  // и value-range (обязательный unit, чужая размерность игнорируется, конверсия мс/с).
  try {
    const ruleProj = join(tmp, 'p162-163-proj');
    mkdirSync(join(ruleProj, 'spec'), { recursive: true });
    writeFileSync(
      join(ruleProj, 'sa-kit.config.json'),
      JSON.stringify({
        include: ['spec/**/*.md'],
        customRules: [
          { id: 'SA-CUS-103', title: 'Связь', kind: 'required-relation', pattern: '^FR-', message: 'Нет FR', severity: 'warn' },
          { id: 'SA-CUS-104', title: 'Задержка', kind: 'value-range', pattern: '1..10', unit: 'с', message: '{match} вне {range} {unit}', severity: 'warn' },
        ],
      }),
      'utf8',
    );
    const doc = (body) => `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n${body}\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const ids = (out) => (JSON.parse(out).files?.[0]?.diagnostics ?? []).map((d) => d.ruleId);
    writeFileSync(join(ruleProj, 'spec', 'a.md'), doc('Упомянут FR-99 в прозе; 600 кг; 1500 мс.'), 'utf8');
    const r1 = await runCli(['lint', 'spec/a.md', '--format', 'json'], ruleProj);
    check(
      'P1-62/P1-63: проза без opt-in не связь; кг ≠ с; 1500 мс входит в 1..10 с',
      ids(r1.stdout).includes('SA-CUS-103') && !ids(r1.stdout).includes('SA-CUS-104'),
      `ids=${ids(r1.stdout).join(',')} status=${r1.status}`,
    );
    const cfg = JSON.parse(readFileSync(join(ruleProj, 'sa-kit.config.json'), 'utf8'));
    cfg.customRules[0].allowTextMentions = true;
    writeFileSync(join(ruleProj, 'sa-kit.config.json'), JSON.stringify(cfg), 'utf8');
    writeFileSync(join(ruleProj, 'spec', 'a.md'), doc('Упомянут FR-99 в прозе; 25000 мс.'), 'utf8');
    const r2 = await runCli(['lint', 'spec/a.md', '--format', 'json'], ruleProj);
    check(
      'P1-62/P1-63: allowTextMentions засчитывает прозу; 25000 мс = 25 с вне 1..10',
      !ids(r2.stdout).includes('SA-CUS-103') && ids(r2.stdout).includes('SA-CUS-104'),
      `ids=${ids(r2.stdout).join(',')}`,
    );
  } catch (err) {
    check(`P1-62/P1-63: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-111: money-consistency — обмен не FP, EN limit конфликтует, pattern:"" допустим.
  try {
    const moneyProj = join(tmp, 'p2111-proj');
    mkdirSync(join(moneyProj, 'spec'), { recursive: true });
    writeFileSync(
      join(moneyProj, 'sa-kit.config.json'),
      JSON.stringify({
        include: ['spec/**/*.md'],
        customRules: [{ id: 'SA-CUS-912', title: 'Валюты', kind: 'money-consistency', pattern: '', message: 'Валюты: {currencies}', severity: 'warn' }],
      }),
      'utf8',
    );
    const doc = (body) => `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(moneyProj, 'spec', 'a.md'), doc('Обмен валют: 100 USD → 9000 ₽ по курсу операции.'), 'utf8');
    const exch = await runCli(['lint', '--format', 'json'], moneyProj);
    writeFileSync(join(moneyProj, 'spec', 'a.md'), doc('The limit on transactions is 1000. The limit on transactions is 2000.'), 'utf8');
    const enLim = await runCli(['lint', '--format', 'json'], moneyProj);
    const diags = (out) => (JSON.parse(out).files?.[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-CUS-912');
    check(
      'P2-111: pattern:"" принимается, обмен чист, EN limit contradictions ловится',
      exch.status === 0 &&
        diags(exch.stdout).length === 0 &&
        enLim.status === 0 &&
        diags(enLim.stdout).some((d) => d.message.includes('Противоречие лимита')),
      `exch=${diags(exch.stdout).length} enLim=${diags(enLim.stdout).length}`,
    );
  } catch (err) {
    check(`P2-111: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-112/P2-113/P2-114: инвертированный индекс дедупа, type-specific completeness,
  // clarity по семейству, opt-in minFileScore.
  try {
    const metricsProj = join(tmp, 'p2112-114-proj');
    mkdirSync(join(metricsProj, 'spec'), { recursive: true });
    writeFileSync(
      join(metricsProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], thresholds: { dedupMaxDocs: 1, failUnder: 70 } }),
      'utf8',
    );
    const ucBare = '---\nid: UC-001\ntype: use-case\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nСистема должна принимать оплату.\n\n## Критерии приёмки\n\n- AC1: Оплата проходит за 2 с.\n';
    writeFileSync(join(metricsProj, 'spec', 'a.md'), ucBare, 'utf8');
    writeFileSync(join(metricsProj, 'spec', 'b.md'), ucBare.replace('UC-001', 'UC-002'), 'utf8');
    const mMetrics = await runCli(['lint', '--format', 'json'], metricsProj);
    const mRep = JSON.parse(mMetrics.stdout);
    check(
      'P2-112/P2-113: dedupMaxDocs=1 не отключает SA-STR-025; UC completeness=50',
      mMetrics.status === 0 &&
        mRep.files.some((f) => f.diagnostics.some((d) => d.ruleId === 'SA-STR-025')) &&
        !(mRep.notice ?? '').includes('отключена') &&
        mRep.summary.metrics.completeness === 50,
      `dup=${mRep.files.filter((f) => f.diagnostics.some((d) => d.ruleId === 'SA-STR-025')).length} completeness=${mRep.summary.metrics.completeness}`,
    );
    // Худший файл: только warn-диагностики (без error), score < 70, средний по 3 файлам ≥ 70.
    const warnOnly = '---\nid: US-901\ntype: user-story\ntitle: Плохой\nstatus: draft\n---\n\n# Плохой\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n' +
      'Система работает быстро и удобно и просто и качественно. '.repeat(20) +
      '\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    writeFileSync(join(metricsProj, 'spec', 'c.md'), warnOnly, 'utf8');
    const before = await runCli(['lint', '--format', 'json'], metricsProj);
    const beforeRep = JSON.parse(before.stdout);
    const cfg = JSON.parse(readFileSync(join(metricsProj, 'sa-kit.config.json'), 'utf8'));
    cfg.thresholds.minFileScore = 70;
    cfg.thresholds.maxDiagnosticsPerRule = 200;
    writeFileSync(join(metricsProj, 'sa-kit.config.json'), JSON.stringify(cfg), 'utf8');
    const gated = await runCli(['lint', '--format', 'json'], metricsProj);
    check(
      'P2-114: minFileScore=70 гейтит худший файл (exit 1 при среднем score≥70)',
      before.status === 0 &&
        beforeRep.summary.score >= 70 &&
        beforeRep.summary.minScore < 70 &&
        gated.status === 1,
      `before=${before.status}/${beforeRep.summary.score}/${beforeRep.summary.minScore} gated=${gated.status}`,
    );
  } catch (err) {
    check(`P2-112/113/114: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-115/P2-116: предупреждение о WinAnsi-fallback в PDF; разрезание >капа по заголовкам.
  try {
    const chunkProj = join(tmp, 'p2116-proj');
    mkdirSync(join(chunkProj, 'spec'), { recursive: true });
    writeFileSync(
      join(chunkProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], thresholds: { maxDocBytes: 10000 } }),
      'utf8',
    );
    const pad = 'Служебный текст секции для объёма. '.repeat(500);
    const big = `---\nid: US-900\ntype: user-story\ntitle: Большой\nstatus: draft\n---\n\n# Большой\n\n${Array.from({ length: 20 }, (_, i) => `## Секция ${i}\n\n${pad}`).join('\n\n')}\n\n## Финал\n\nНагрузка 900 кг.\n`;
    writeFileSync(join(chunkProj, 'spec', 'big.md'), big, 'utf8');
    const chunked = await runCli(['lint', '--format', 'json'], chunkProj);
    const cRep = JSON.parse(chunked.stdout);
    check(
      'P2-116: файл >512 КБ разрезается по заголовкам, skippedLarge пуст',
      Buffer.byteLength(big, 'utf8') > 512000 &&
        cRep.files.length > 1 &&
        (cRep.skippedLarge ?? []).length === 0,
      `bytes=${Buffer.byteLength(big, 'utf8')} files=${cRep.files.length} skipped=${(cRep.skippedLarge ?? []).length}`,
    );
  } catch (err) {
    check(`P2-116: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-60.2: физическая связка lint + agent-steward-gate (pass / blocked / config-error)
  try {
    const stewardProj = join(tmp, 'steward-gate-proj');
    mkdirSync(join(stewardProj, 'spec'), { recursive: true });
    writeFileSync(
      join(stewardProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'] }),
      'utf8',
    );
    writeFileSync(join(stewardProj, 'spec', 'us-001.md'), GOOD_DOC, 'utf8');
    const stewardScript = join(process.cwd(), 'scripts', 'agent-steward-gate.mjs');
    const runSteward = (extra = []) =>
      spawnSync(
        process.execPath,
        [stewardScript, '--path', 'spec/us-001.md', ...extra],
        { cwd: stewardProj, encoding: 'utf8' },
      );
    const pass = runSteward();
    const passJson = JSON.parse(pass.stdout || '{}');
    writeFileSync(
      join(stewardProj, 'spec', 'us-001.md'),
      GOOD_DOC.replace('id: US-001', 'id: XY-999'),
      'utf8',
    );
    const blocked = runSteward();
    const blockedJson = JSON.parse(blocked.stdout || '{}');
    check(
      'F-60.2: agent-steward-gate + lint: зелёный → pass, нарушение → blocked с правилами',
      pass.status === 0 &&
        passJson.gate === 'pass' &&
        blocked.status === 1 &&
        blockedJson.gate === 'blocked' &&
        blockedJson.blocking.length > 0,
      `pass=${pass.status}/${passJson.gate} blocked=${blocked.status}/${blockedJson.blocking.length}`,
    );
  } catch (err) {
    check(`F-60.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-61.1: локальный FP/FN-репорт — шаблон, FP/FN-классификация, формат для corpus-eval
  try {
    const fpProj = join(tmp, 'f61-proj');
    mkdirSync(join(fpProj, 'spec'), { recursive: true });
    writeFileSync(join(fpProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(join(fpProj, 'spec', 'vague.md'), GOOD_DOC.replace('Вход работает.', 'Вход работает быстро и удобно.'), 'utf8');
    writeFileSync(join(fpProj, 'spec', 'clean.md'), GOOD_DOC.replace('Вход работает.', 'Вход выполняется за 2 секунды.'), 'utf8');
    const tmpl = await runCli(['fp-fn-report', '--template'], fpProj);
    const fpRun = await runCli(['fp-fn-report', '--input', 'spec/vague.md', '--expect', 'none', '--id', 'FP-FP-1', '--out', 'spec/corpus/fp-fn-queue.jsonl'], fpProj);
    const queue = readFileSync(join(fpProj, 'spec', 'corpus', 'fp-fn-queue.jsonl'), 'utf8');
    const line = JSON.parse(queue.trim());
    const corpusEval = spawnSync(process.execPath, [join(process.cwd(), 'scripts', 'corpus-eval.mjs'), '--external-labeled', 'spec/corpus/fp-fn-queue.jsonl'], { cwd: fpProj, encoding: 'utf8' });
    check(
      'F-61.1: fp-fn-report печатает шаблон, классифицирует FP и пишет JSONL для corpus-eval (local-only)',
      tmpl.status === 0 &&
        JSON.parse(tmpl.stdout).source === 'local-fp-fn' &&
        fpRun.status === 0 &&
        line.kind === 'fp' &&
        line.expect === null &&
        line.actual.includes('SA-STR-006') &&
        corpusEval.status === 0 &&
        corpusEval.stdout.includes('Внешний размеченный сет'),
      `tmpl=${tmpl.status} fp=${fpRun.status} kind=${line.kind} corpus=${corpusEval.status}`,
    );
  } catch (err) {
    check(`F-61.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-41: cross-doc (FR без TC) и graph-policy (цикл depends-on) декларативными паками.
  try {
    const f41Proj = join(tmp, 'f41-proj');
    mkdirSync(join(f41Proj, 'spec'), { recursive: true });
    writeFileSync(
      join(f41Proj, 'sa-kit.config.json'),
      JSON.stringify({
        include: ['spec/**/*.md'],
        customRules: [
          { id: 'SA-CUS-301', title: 'FR покрыт TC', kind: 'cross-doc', pattern: '^FR-', targetPattern: '^TC-', relation: 'verifies', direction: 'incoming', message: 'FR {id}: {found} verifies (минимум {min})', severity: 'error' },
          { id: 'SA-CUS-303', title: 'Без циклов', kind: 'graph-policy', pattern: '^FR-', relation: 'depends-on', message: 'Цикл: {cycle}', severity: 'error' },
        ],
      }),
      'utf8',
    );
    const fr = (id, relations = []) =>
      `---\nid: ${id}\ntype: prd\ntitle: ${id}\nstatus: draft\n${relations.length ? `relations:\n${relations.map((r) => `  - ${r}\n`).join('')}` : ''}---\n\n# ${id}\n\nСистема работает.\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(f41Proj, 'spec', 'fr1.md'), fr('FR-001', ['depends-on: FR-002']), 'utf8');
    writeFileSync(join(f41Proj, 'spec', 'fr2.md'), fr('FR-002', ['depends-on: FR-001']), 'utf8');
    const f41Run = await runCli(['lint', '--format', 'json'], f41Proj);
    const f41Rep = JSON.parse(f41Run.stdout);
    const all = f41Rep.files.flatMap((f) => f.diagnostics);
    check(
      'F-41: cross-doc требует TC для каждого FR; graph-policy ловит цикл depends-on (CLI)',
      f41Run.status === 1 &&
        all.some((d) => d.ruleId === 'SA-CUS-301') &&
        all.some((d) => d.ruleId === 'SA-CUS-303' && d.message.includes('FR-001')),
      `301=${all.filter((d) => d.ruleId === 'SA-CUS-301').length} 303=${all.filter((d) => d.ruleId === 'SA-CUS-303').length}`,
    );
  } catch (err) {
    check(`F-41: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-52.2: семантический diff на двух снимках (save → правка → against, text+json).
  try {
    const semProj = join(tmp, 'semantic-diff-proj');
    mkdirSync(join(semProj, 'spec'), { recursive: true });
    writeFileSync(join(semProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const usDoc = (ac2, secs) =>
      `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\nСистема отвечает за ${secs}.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n- ${ac2}\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(semProj, 'spec', 'us.md'), usDoc('AC2: Показывает ошибку при пустом вводе.', '2 с'), 'utf8');
    const saveRun = await runCli(['semantic-diff', '--save', 'snap.json'], semProj);
    writeFileSync(join(semProj, 'spec', 'us.md'), usDoc('AC3: Блокирует учётную запись после трёх попыток.', '5 с'), 'utf8');
    const textRun = await runCli(['semantic-diff', '--against', 'snap.json'], semProj);
    const jsonRun = await runCli(['semantic-diff', '--against', 'snap.json', '--format', 'json', '--fail-on-changes'], semProj);
    const diff = JSON.parse(jsonRun.stdout);
    check(
      'F-52.2: semantic-diff save→against видит AC/пороги (text+json, fail-on-changes)',
      saveRun.status === 0 &&
        textRun.status === 0 &&
        textRun.stdout.includes('AC добавлены') &&
        jsonRun.status === 1 &&
        diff.acAdded.some((d) => d.ac.includes('AC3')) &&
        diff.acRemoved.some((d) => d.ac.includes('AC2')) &&
        diff.thresholdsAdded.some((d) => d.threshold.includes('time:5')),
      `save=${saveRun.status} text=${textRun.status} json=${jsonRun.status} acAdded=${diff.acAdded.length}`,
    );
  } catch (err) {
    check(`F-52.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-46: SA-STR-055 ловит технологию как требование; реестр вырос на 055 + SA-SEM-007.
  try {
    const smellProj = join(tmp, 'spec-smell-proj');
    mkdirSync(join(smellProj, 'spec'), { recursive: true });
    writeFileSync(join(smellProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(smellProj, 'spec', 'us.md'),
      '---\nid: US-920\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\nСистема должна использовать Redis для кэширования сессий.\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const smellRun = await runCli(['lint', '--format', 'json', 'spec/us.md'], smellProj);
    const smellRep = JSON.parse(smellRun.stdout);
    const rulesRun = await runCli(['rules', '--format', 'json'], smellProj);
    const allRules = JSON.parse(rulesRun.stdout);
    check(
      'F-46: SA-STR-055 флагает «использовать Redis»; rules=json — 58 structural + SA-SEM-007',
      smellRep.files[0].diagnostics.some((d) => d.ruleId === 'SA-STR-055') &&
        allRules.filter((r) => r.layer === 'structural').length === 59 &&
        allRules.some((r) => r.id === 'SA-SEM-007'),
      `055=${smellRep.files[0].diagnostics.filter((d) => d.ruleId === 'SA-STR-055').length} structural=${allRules.filter((r) => r.layer === 'structural').length}`,
    );
  } catch (err) {
    check(`F-46: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-50.1: packs install из локального файла и реестра, проверка совместимости ядра.
  try {
    const packsProj = join(tmp, 'packs-install-proj');
    mkdirSync(join(packsProj, 'registry'), { recursive: true });
    writeFileSync(
      join(packsProj, 'registry', 'team.json'),
      JSON.stringify({
        name: 'team',
        version: '1.2.0',
        coreVersion: '>=0.0.1',
        rules: [
          { id: 'SA-CUS-401', title: 'Ручная обработка', kind: 'pattern', pattern: 'ручной ввод', message: 'Запрещён {match}', severity: 'warn' },
        ],
      }),
      'utf8',
    );
    writeFileSync(
      join(packsProj, 'registry', 'future.json'),
      JSON.stringify({ name: 'future', version: '2.0.0', coreVersion: '>=99.0.0', rules: [] }),
      'utf8',
    );
    const install = await runCli(['packs', 'install', 'team@1.2.0', '--from', 'registry', '--dest', 'packs'], packsProj);
    const reinstall = await runCli(['packs', 'install', 'team@1.2.0', '--from', 'registry', '--dest', 'packs'], packsProj);
    const wrongVer = await runCli(['packs', 'install', 'team@9.9.9', '--from', 'registry', '--dest', 'packs2'], packsProj);
    const future = await runCli(['packs', 'install', 'registry/future.json', '--dest', 'packs'], packsProj);
    writeFileSync(
      join(packsProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], packs: ['packs/team.json'] }),
      'utf8',
    );
    mkdirSync(join(packsProj, 'spec'), { recursive: true });
    writeFileSync(join(packsProj, 'spec', 'a.md'), GOOD_DOC.replace('Вход работает.', 'Ручной ввод недопустим.'), 'utf8');
    const lintRun = await runCli(['lint', '--format', 'json'], packsProj);
    const lintDiags = JSON.parse(lintRun.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-50.1: packs install из реестра (версия+совместимость), повтор без --force запрещён, несовместимый пак отклонён, установленный пак работает в lint',
      install.status === 0 &&
        existsSync(join(packsProj, 'packs', 'team.json')) &&
        reinstall.status === 2 &&
        wrongVer.status === 2 &&
        future.status === 2 &&
        lintDiags.some((d) => d.ruleId === 'SA-CUS-401'),
      `install=${install.status} reinstall=${reinstall.status} wrongVer=${wrongVer.status} future=${future.status} lint401=${lintDiags.some((d) => d.ruleId === 'SA-CUS-401')}`,
    );
  } catch (err) {
    check(`F-50.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-81.1/F-81.2: packs new скаффолд, packs test P/R-гейт; битый regex валит гейт, починка проходит.
  try {
    const packKitProj = join(tmp, 'packs-kit-proj');
    mkdirSync(join(packKitProj, 'packs'), { recursive: true });
    const packRel = join('packs', 'kit.json');
    const corpusRel = join('packs', 'kit.labeled.jsonl');
    const created = await runCli(['packs', 'new', packRel], packKitProj);
    const packAbs = join(packKitProj, packRel);
    const corpusAbs = join(packKitProj, corpusRel);
    const existsGuard = await runCli(['packs', 'new', packRel], packKitProj);
    const scaffoldTest = await runCli(['packs', 'test', packRel], packKitProj);

    const packJson = JSON.parse(readFileSync(packAbs, 'utf8'));
    packJson.rules[0].pattern = 'NO_MATCH_ZZZ';
    writeFileSync(packAbs, JSON.stringify(packJson, null, 2), 'utf8');
    const brokenText = await runCli(['packs', 'test', packRel], packKitProj);
    const brokenJsonRun = await runCli(['packs', 'test', packRel, '--format', 'json'], packKitProj);
    const brokenJson = JSON.parse(brokenJsonRun.stdout);
    const missingCorpus = await runCli(
      ['packs', 'test', packRel, '--corpus', 'nope.json'],
      packKitProj,
    );

    packJson.rules[0].pattern = 'TODO';
    writeFileSync(packAbs, JSON.stringify(packJson, null, 2), 'utf8');
    const fixed = await runCli(['packs', 'test', packRel], packKitProj);

    check(
      'F-81.1: packs new создаёт пак+корпус, повтор без --force запрещён',
      created.status === 0 &&
        existsSync(packAbs) &&
        existsSync(corpusAbs) &&
        existsGuard.status === 2,
      `new=${created.status} guard=${existsGuard.status}`,
    );
    check(
      'F-81.2: packs test: скаффолд зелёный, битый regex валит гейт (text+json), починка проходит',
      scaffoldTest.status === 0 &&
        scaffoldTest.stdout.includes('PACK TEST PASS') &&
        brokenText.status === 1 &&
        brokenText.stdout.includes('PACK TEST FAIL') &&
        brokenJsonRun.status === 1 &&
        brokenJson.passed === false &&
        brokenJson.recall === 0 &&
        missingCorpus.status === 2 &&
        fixed.status === 0 &&
        fixed.stdout.includes('PACK TEST PASS'),
      `scaffold=${scaffoldTest.status} broken=${brokenText.status}/${brokenJson.recall} fixed=${fixed.status}`,
    );
  } catch (err) {
    check(`F-81: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-44.1/F-44.3: nfr-report с ISO 25010/QAS; среднее время отклика флагается SA-STR-034.
  try {
    const nfrProj = join(tmp, 'nfr-qas-proj');
    mkdirSync(join(nfrProj, 'spec'), { recursive: true });
    writeFileSync(join(nfrProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(nfrProj, 'spec', 'nfr.md'),
      '---\nid: NFR-201\ntype: nfr\ntitle: Совместимость\nstatus: draft\nattribute: compatibility\nqas:\n  stimulus: пик запросов\n  environment: продакшн\n  artifact: API\n---\n\n# Совместимость\n\nСистема должна иметь среднее время отклика 200 мс.\n',
      'utf8',
    );
    const nfrJson = await runCli(['nfr-report', '--format', 'json'], nfrProj);
    const nfrRep = JSON.parse(nfrJson.stdout);
    const nfrText = await runCli(['nfr-report'], nfrProj);
    const lintAvg = await runCli(['lint', '--format', 'json'], nfrProj);
    const avgDiags = JSON.parse(lintAvg.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-44: nfr-report показывает ISO 25010/QAS, SA-STR-034 ловит среднее вместо перцентиля',
      nfrJson.status === 0 &&
        nfrRep.iso25010?.length === 8 &&
        nfrRep.iso25010.some((c) => c.characteristic === 'compatibility' && c.docs === 1) &&
        nfrRep.qasComplete === 0 &&
        nfrText.stdout.includes('Покрытие ISO/IEC 25010:') &&
        avgDiags.some((d) => d.ruleId === 'SA-STR-034' && d.message.includes('перцентиля')),
      `iso=${nfrRep.iso25010?.length} qasComplete=${nfrRep.qasComplete}`,
    );
  } catch (err) {
    check(`F-44: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-53: kata — генерация упражнений и self-check обратной связи.
  try {
    const kataProj = join(tmp, 'kata-proj');
    mkdirSync(kataProj, { recursive: true });
    const gen = await runCli(['kata', '--seed', '42', '--level', '2', '--count', '2', '--format', 'json'], kataProj);
    const gen2 = await runCli(['kata', '--seed', '42', '--level', '2', '--count', '2', '--format', 'json'], kataProj);
    const exercises = JSON.parse(gen.stdout);
    const self = await runCli(['kata', '--seed', '42', '--level', '2', '--count', '2', '--self-check', '--index', '0', '--format', 'json'], kataProj);
    const selfJson = JSON.parse(self.stdout);
    check(
      'F-53: kata детерминирован по seed; self-check подтверждает ожидаемые нарушения lint-ом',
      gen.status === 0 &&
        gen.stdout === gen2.stdout &&
        exercises.length === 2 &&
        exercises[0].source.includes('id:') &&
        self.status === 0 &&
        selfJson.passed === true,
      `self=${self.status} passed=${selfJson.passed} missed=${(selfJson.missed ?? []).join(',')}`,
    );
  } catch (err) {
    check(`F-53: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-47: graph --query/--what-if/--hotspots/--select-tests на собранном CLI.
  try {
    const gProj = join(tmp, 'f47-graph-proj');
    mkdirSync(join(gProj, 'spec'), { recursive: true });
    writeFileSync(join(gProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const gdoc = (id, type, rel) =>
      `---\nid: ${id}\ntype: ${type}\ntitle: ${id}\nstatus: draft\n${rel ? `relations:\n  - ${rel}\n` : ''}---\n\n# ${id}\n\nТекст.\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(gProj, 'spec', 'fr1.md'), gdoc('FR-001', 'prd', 'depends-on: FR-002'), 'utf8');
    writeFileSync(join(gProj, 'spec', 'fr2.md'), gdoc('FR-002', 'prd'), 'utf8');
    writeFileSync(join(gProj, 'spec', 'tc1.md'), gdoc('TC-001', 'prd', 'verifies: FR-001'), 'utf8');
    writeFileSync(join(gProj, 'spec', 'us1.md'), gdoc('US-001', 'user-story', 'implements: FR-001'), 'utf8');
    const qRun = await runCli(['graph', '--query', 'without ^FR- verifies ^TC-', '--format', 'json'], gProj);
    const wRun = await runCli(['graph', '--what-if', 'FR-001', '--format', 'json'], gProj);
    const sRun = await runCli(['graph', '--select-tests', 'FR-001'], gProj);
    const hRun = await runCli(['graph', '--hotspots', '2'], gProj);
    const qJson = JSON.parse(qRun.stdout);
    const wJson = JSON.parse(wRun.stdout);
    check(
      'F-47: graph --query without/--what-if/--select-tests/--hotspots на собранном dist',
      qRun.status === 0 &&
        qJson.nodes.includes('FR-002') &&
        wJson.orphaned.includes('FR-002') &&
        sRun.stdout.includes('pytest -k') &&
        sRun.stdout.includes('tc-001') &&
        hRun.stdout.includes('FR-001'),
      `q=${qJson.nodes.join(',')} orphaned=${wJson.orphaned.join(',')} sel=${sRun.stdout.slice(0, 60)}`,
    );
  } catch (err) {
    check(`F-47: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-48: volatility по-настоящему из git (3 коммита по одному файлу) + дефекты в графе.
  try {
    const volProj = join(tmp, 'volatility-proj');
    mkdirSync(join(volProj, 'spec'), { recursive: true });
    const git = (args) =>
      spawnSync('git', args, { cwd: volProj, encoding: 'utf8' });
    git(['init', '-q']);
    git(['config', 'user.email', 'kata@test.local']);
    git(['config', 'user.name', 'Kata Test']);
    writeFileSync(join(volProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const frDocBody = (n) =>
      `---\nid: FR-001\ntype: prd\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nСистема принимает оплату, версия ${n}.\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const usDocBody =
      '---\nid: US-002\ntype: user-story\ntitle: Отчёт\nstatus: draft\n---\n\n# Отчёт\n\nКак пользователь, я хочу отчёт, чтобы видеть данные.\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    writeFileSync(join(volProj, 'spec', 'fr.md'), frDocBody(1), 'utf8');
    writeFileSync(join(volProj, 'spec', 'us.md'), usDocBody, 'utf8');
    writeFileSync(
      join(volProj, 'spec', 'bug.md'),
      '---\nid: BUG-001\ntype: defect\ntitle: Дефект оплаты\nstatus: draft\nrelations:\n  - related: FR-001\n---\n\n# Дефект оплаты\n\nОплата не проходит при пустой корзине.\n',
      'utf8',
    );
    git(['add', '-A']);
    git(['commit', '-qm', 'init']);
    writeFileSync(join(volProj, 'spec', 'fr.md'), frDocBody(2), 'utf8');
    git(['add', '-A']);
    git(['commit', '-qm', 'second']);
    writeFileSync(join(volProj, 'spec', 'fr.md'), frDocBody(3), 'utf8');
    git(['add', '-A']);
    git(['commit', '-qm', 'third']);
    const volRun = await runCli(['volatility', '--format', 'json'], volProj);
    const volJson = JSON.parse(volRun.stdout);
    check(
      'F-48: volatility считает коммиты git по файлам; defectHotspots по графу',
      volRun.status === 0 &&
        volJson.mostVolatile[0]?.id === 'FR-001' &&
        volJson.mostVolatile[0]?.commits === 3 &&
        volJson.defectHotspots.some((d) => d.id === 'FR-001' && d.defects === 1),
      `top=${volJson.mostVolatile?.[0]?.id}/${volJson.mostVolatile?.[0]?.commits} defects=${JSON.stringify(volJson.defectHotspots)}`,
    );
  } catch (err) {
    check(`F-48: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-43.2: полнота комбинаций условий в таблице решений (SA-STR-050) на собранном CLI.
  try {
    const dtProj = join(tmp, 'decision-table-proj');
    mkdirSync(join(dtProj, 'spec'), { recursive: true });
    writeFileSync(join(dtProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const dtDoc = (rows) =>
      `---\nid: FR-906\ntype: prd\ntitle: Скидки\nstatus: draft\n---\n\n# Скидки\n\n## Таблица решений\n\n| Сумма >= 10000 | Клиент постоянный | Результат |\n| --- | --- | --- |\n${rows.join('\n')}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(dtProj, 'spec', 'dt.md'), dtDoc(['| да | да | скидка 10% |', '| да | нет | скидка 5% |', '| нет | да | без скидки |']), 'utf8');
    const incompleteRun = await runCli(['lint', '--format', 'json', 'spec/dt.md'], dtProj);
    const incompleteDiags = JSON.parse(incompleteRun.stdout).files?.[0]?.diagnostics ?? [];
    writeFileSync(join(dtProj, 'spec', 'dt.md'), dtDoc(['| да | да | скидка 10% |', '| да | нет | скидка 5% |', '| нет | да | без скидки |', '| нет | нет | без скидки |']), 'utf8');
    const completeRun = await runCli(['lint', '--format', 'json', 'spec/dt.md'], dtProj);
    const completeDiags = JSON.parse(completeRun.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-43.2: SA-STR-050 флагает неполные комбинации (3 из 4), полная таблица чиста',
      incompleteDiags.some((d) => d.message.includes('покрыто 3 из 4 комбинаций')) &&
        !completeDiags.some((d) => d.ruleId === 'SA-STR-050'),
      `incomplete=${incompleteDiags.filter((d) => d.ruleId === 'SA-STR-050').length} complete=${completeDiags.filter((d) => d.ruleId === 'SA-STR-050').length}`,
    );
  } catch (err) {
    check(`F-43.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-51.3: PM-поля (MoSCoW/RICE) в lint и scope-creep в semantic-diff.
  try {
    const pmProj = join(tmp, 'pm-fields-proj');
    mkdirSync(join(pmProj, 'spec'), { recursive: true });
    writeFileSync(join(pmProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const pmDoc = (extra, id = 'US-930') =>
      `---\nid: ${id}\ntype: user-story\ntitle: T\nstatus: draft\n${extra}---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(pmProj, 'spec', 'bad.md'), pmDoc('priority: urgent-ish\nrice:\n  reach: 100\n  effort: 0\n'), 'utf8');
    const pmLint = await runCli(['lint', '--format', 'json', 'spec/bad.md'], pmProj);
    const pmDiags = JSON.parse(pmLint.stdout).files?.[0]?.diagnostics ?? [];
    // Снимок без US-931; затем новый документ без бизнес-цели → scope creep.
    writeFileSync(join(pmProj, 'spec', 'base.md'), pmDoc('businessGoal: цель base\npriority: must\n', 'US-930'), 'utf8');
    const snap = await runCli(['semantic-diff', '--save', 'snap.json', 'spec/base.md'], pmProj);
    writeFileSync(join(pmProj, 'spec', 'base.md'), pmDoc('businessGoal: цель base\npriority: must\n', 'US-930'), 'utf8');
    writeFileSync(join(pmProj, 'spec', 'new.md'), pmDoc('', 'US-931'), 'utf8');
    const creepRun = await runCli(['semantic-diff', '--against', 'snap.json', '--format', 'json'], pmProj);
    const creep = JSON.parse(creepRun.stdout);
    check(
      'F-51.3: priority вне MoSCoW и неполный RICE — warn SA-STR-004; новый документ без цели — scopeCreep',
      pmLint.status === 0 &&
        pmDiags.some((d) => d.ruleId === 'SA-STR-004' && d.message.includes('MoSCoW')) &&
        pmDiags.some((d) => d.message.includes('RICE')) &&
        snap.status === 0 &&
        creepRun.status === 0 &&
        creep.scopeCreep.some((d) => d.id === 'US-931'),
      `pm=${pmDiags.filter((d) => d.ruleId === 'SA-STR-004').length} creep=${JSON.stringify(creep.scopeCreep)}`,
    );
  } catch (err) {
    check(`F-51.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-55.3: openapi-drift — спецификация изменилась, требование не обновлено.
  try {
    const driftProj = join(tmp, 'openapi-drift-proj');
    mkdirSync(join(driftProj, 'spec'), { recursive: true });
    writeFileSync(join(driftProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(driftProj, 'api.yaml'),
      'openapi: 3.0.0\npaths:\n  /orders:\n    get:\n      summary: Список заказов\n      responses:\n        "200": {}\n        "404": {}\n    post:\n      summary: Создать заказ\n      responses:\n        "201": {}\n',
      'utf8',
    );
    writeFileSync(
      join(driftProj, 'spec', 'orders.md'),
      '---\nid: FR-001\ntype: prd\ntitle: Заказы\nstatus: draft\n---\n\n# Заказы\n\nGET /orders возвращает код 200. Устаревший вызов DELETE /legacy.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const driftRun = await runCli(['openapi-drift', 'api.yaml', '--format', 'json', '--fail-on-drift'], driftProj);
    const drift = JSON.parse(driftRun.stdout);
    check(
      'F-55.3: openapi-drift находит непокрытые операции, дрейф кодов и устаревшие ссылки',
      driftRun.status === 1 &&
        drift.uncovered.some((u) => u.method === 'POST' && u.reason === 'no-mention') &&
        drift.uncovered.some(
          (u) => u.method === 'GET' && u.missingCodes?.includes('404'),
        ) &&
        drift.staleRequirements.some((s) => s.ref === 'DELETE /legacy'),
      `uncovered=${drift.uncovered.length} stale=${drift.staleRequirements.length}`,
    );
  } catch (err) {
    check(`F-55.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-59.1: конвенции BMAD/Agent OS/Claude Code/Continue/Aider физически вызывают sa-kit lint.
  try {
    const manifestPath = join(process.cwd(), 'spec-driven', 'manifest.yml');
    const convManifest = parseYaml(readFileSync(manifestPath, 'utf8'));
    const convProj = join(tmp, 'spec-driven-proj');
    mkdirSync(join(convProj, 'docs'), { recursive: true });
    mkdirSync(join(convProj, 'specs'), { recursive: true });
    writeFileSync(join(convProj, 'sa-kit.config.json'), JSON.stringify({ include: ['**/*.md'] }), 'utf8');
    const cleanDoc =
      '---\nid: US-001\ntype: user-story\ntitle: Вход\nstatus: draft\n---\n\n# Вход\n\nКак пользователь, я хочу входить, чтобы видеть заказы.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 с.\n\n## Негативный сценарий\n\nОшибка ввода.\n';
    writeFileSync(join(convProj, 'docs', 'prd.md'), cleanDoc, 'utf8');
    writeFileSync(join(convProj, 'specs', 'spec.md'), cleanDoc, 'utf8');
    const results = [];
    for (const c of convManifest.conventions) {
      const r = await runCli(['lint', c.default_targets, '--format', 'json'], convProj);
      results.push({ id: c.id, status: r.status });
    }
    writeFileSync(join(convProj, 'specs', 'spec.md'), cleanDoc.replace('id: US-001', 'id: XX-001'), 'utf8');
    const gate = await runCli(['lint', 'specs', '--format', 'json'], convProj);
    check(
      'F-59.1/F-93.1: все 11 конвенций линтуют свои каталоги через sa-kit lint; испорченный spec → exit 1',
      results.length === 11 &&
        results.every((x) => x.status === 0) &&
        gate.status === 1,
      `results=${results.map((x) => `${x.id}:${x.status}`).join(',')} gate=${gate.status}`,
    );
  } catch (err) {
    check(`F-59.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-42.3: словари es/pt/uk/pl через конфиг+dictionary.languages на собранном CLI.
  try {
    const langProj = join(tmp, 'dict-langs-proj');
    mkdirSync(join(langProj, 'spec'), { recursive: true });
    writeFileSync(
      join(langProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], dictionaries: { languages: ['es', 'pt', 'uk', 'pl'] } }),
      'utf8',
    );
    writeFileSync(
      join(langProj, 'spec', 'es.md'),
      '---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\nEl sistema debe responder rápidamente.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const langRun = await runCli(['lint', '--format', 'json'], langProj);
    const langDiags = JSON.parse(langRun.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-42.3: dictionaries.languages=[es,pt,uk,pl] — SA-STR-006 ловит «rápidamente»',
      langRun.status === 0 && langDiags.some((d) => d.ruleId === 'SA-STR-006'),
      `006=${langDiags.filter((d) => d.ruleId === 'SA-STR-006').length}`,
    );
  } catch (err) {
    check(`F-42.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-49.4: init --domain-template <domain> --full — комплект BRD→SRS→UC→TC с графом связей.
  try {
    const suiteProj = join(tmp, 'domain-suite-proj');
    mkdirSync(join(suiteProj, 'spec'), { recursive: true });
    writeFileSync(join(suiteProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'], domain: 'bank' }), 'utf8');
    const suiteInit = await runCli(['init', '--domain-template', 'bank', '--full', '--dir', 'spec/suite'], suiteProj);
    const suiteFiles = ['brd.md', 'srs.md', 'uc.md', 'tc.md'].map((f) => join(suiteProj, 'spec', 'suite', f));
    const allExist = suiteFiles.every((f) => existsSync(f));
    const tcText = allExist ? readFileSync(suiteFiles[3], 'utf8') : '';
    const suiteLint = await runCli(['lint', '--format', 'json'], suiteProj);
    const suiteJson = JSON.parse(suiteLint.stdout);
    const graphRun = await runCli(['graph', '--format', 'json'], suiteProj);
    const edges = JSON.parse(graphRun.stdout).edges ?? [];
    check(
      'F-49.4: --domain-template --full создаёт BRD/SRS/UC/TC, связи в графе и проходит доменный lint',
      suiteInit.status === 0 &&
        allExist &&
        tcText.includes('verifies:') &&
        suiteLint.status === 0 &&
        edges.length >= 4,
      `init=${suiteInit.status} files=${allExist} lint=${suiteLint.status} edges=${edges.length}`,
    );
  } catch (err) {
    check(`F-49.4: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-50.2: каталог community-паков (list + install --index с проверкой CORE_VERSION).
  try {
    const catProj = join(tmp, 'pack-catalog-proj');
    mkdirSync(join(catProj, 'catalog'), { recursive: true });
    writeFileSync(
      join(catProj, 'catalog', 'index.json'),
      JSON.stringify({
        schemaVersion: 1,
        packs: [
          { name: 'good', version: '1.0.0', coreVersion: '>=0.0.1', path: 'good.json' },
          { name: 'future', version: '2.0.0', coreVersion: '>=99.0.0', path: 'future.json' },
        ],
      }),
      'utf8',
    );
    writeFileSync(
      join(catProj, 'catalog', 'good.json'),
      JSON.stringify({
        name: 'good',
        version: '1.0.0',
        coreVersion: '>=0.0.1',
        rules: [
          { id: 'SA-CUS-501', title: 't', kind: 'pattern', pattern: 'ручной ввод', message: 'Строка {match}', severity: 'warn' },
        ],
      }),
      'utf8',
    );
    const listRun = await runCli(['packs', 'list', '--index', 'catalog/index.json', '--format', 'json'], catProj);
    const listJson = JSON.parse(listRun.stdout);
    const installRun = await runCli(['packs', 'install', 'good@1.0.0', '--index', 'catalog/index.json', '--dest', 'packs'], catProj);
    const badRun = await runCli(['packs', 'install', 'future@2.0.0', '--index', 'catalog/index.json', '--dest', 'packs'], catProj);
    check(
      'F-50.2: packs list показывает совместимость, install --index ставит совместимый и отклоняет несовместимый',
      listRun.status === 0 &&
        listJson.packs.length === 2 &&
        listJson.packs[0].compatible === true &&
        listJson.packs[1].compatible === false &&
        installRun.status === 0 &&
        existsSync(join(catProj, 'packs', 'good.json')) &&
        badRun.status === 2,
      `list=${listRun.status} install=${installRun.status} bad=${badRun.status}`,
    );
  } catch (err) {
    check(`F-50.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-43.3: SA-STR-056 opt-in границы AC / given-when-then.
  try {
    const acProj = join(tmp, 'ac-boundary-proj');
    mkdirSync(join(acProj, 'spec'), { recursive: true });
    writeFileSync(
      join(acProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], requirements: { requireAcBoundaries: true } }),
      'utf8',
    );
    writeFileSync(
      join(acProj, 'spec', 'us.md'),
      '---\nid: US-940\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Отвечает не более чем за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n',
      'utf8',
    );
    const acRun = await runCli(['lint', '--format', 'json'], acProj);
    const acDiags = JSON.parse(acRun.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-43.3: SA-STR-056 при opt-in ловит границу AC без негативной ветки',
      acRun.status === 0 && acDiags.some((d) => d.ruleId === 'SA-STR-056'),
      `056=${acDiags.filter((d) => d.ruleId === 'SA-STR-056').length}`,
    );
  } catch (err) {
    check(`F-43.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-54.3: showcase — lint → Confluence XHTML / Notion blocks / SVG badge.
  try {
    const showProj = join(tmp, 'showcase-proj');
    mkdirSync(join(showProj, 'spec'), { recursive: true });
    writeFileSync(join(showProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(join(showProj, 'spec', 'us.md'), '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу вход, чтобы видеть заказы.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n', 'utf8');
    const conf = await runCli(['showcase', '--target', 'confluence', '--out', 'page.xhtml'], showProj);
    const notion = await runCli(['showcase', '--target', 'notion', '--badge-url', 'https://x/badge.svg', '--out', 'page.json'], showProj);
    const badge = await runCli(['showcase', '--target', 'badge', '--out', 'badge.svg'], showProj);
    const confText = existsSync(join(showProj, 'page.xhtml')) ? readFileSync(join(showProj, 'page.xhtml'), 'utf8') : '';
    const notionJson = existsSync(join(showProj, 'page.json')) ? JSON.parse(readFileSync(join(showProj, 'page.json'), 'utf8')) : null;
    const badgeText = existsSync(join(showProj, 'badge.svg')) ? readFileSync(join(showProj, 'badge.svg'), 'utf8') : '';
    check(
      'F-54.3: showcase пишет Confluence XHTML с бейджем, Notion blocks JSON и SVG badge',
      conf.status === 0 &&
        notion.status === 0 &&
        badge.status === 0 &&
        confText.includes('sa-kit-badge.svg') &&
        notionJson?.results?.[1]?.type === 'image' &&
        badgeText.startsWith('<svg'),
      `conf=${conf.status} notion=${notion.status} badge=${badge.status}`,
    );
  } catch (err) {
    check(`F-54.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-49.3: ГОСТ — генератор ТЗ (tz.md) и правила 963/964/965 на собранном CLI.
  try {
    const gostProj = join(tmp, 'gost-tz-proj');
    mkdirSync(join(gostProj, 'spec'), { recursive: true });
    writeFileSync(join(gostProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'], domain: 'gost' }), 'utf8');
    const gostInit = await runCli(['init', '--domain-template', 'gost', '--full', '--dir', 'spec/suite'], gostProj);
    const tzFile = join(gostProj, 'spec', 'suite', 'tz.md');
    const tzText = existsSync(tzFile) ? readFileSync(tzFile, 'utf8') : '';
    const gostLint = await runCli(['lint', '--format', 'json'], gostProj);
    const gostDiags = JSON.parse(gostLint.stdout).files?.flatMap((f) => f.diagnostics) ?? [];
    check(
      'F-49.3: init --domain-template gost --full создаёт tz.md по 34.602; комплект проходит gost-профиль',
      gostInit.status === 0 &&
        tzText.includes('ГОСТ Р 34.602-2009') &&
        tzText.includes('IDEF0') &&
        gostLint.status === 0 &&
        !gostDiags.some((d) => ['SA-CUS-963', 'SA-CUS-964', 'SA-CUS-965'].includes(d.ruleId)),
      `init=${gostInit.status} tz=${tzText.length} lint=${gostLint.status} gostNew=${gostDiags.filter((d) => /SA-CUS-96[345]/.test(d.ruleId)).length}`,
    );
  } catch (err) {
    check(`F-49.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-49.2: ASPICE и IEC 62304 — трассировка, критерии верификации, hazard-цепочка, SOUP.
  try {
    const safetyProj = join(tmp, 'safety-profiles-proj');
    mkdirSync(join(safetyProj, 'spec'), { recursive: true });
    writeFileSync(join(safetyProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const safeDoc = (fm, body) =>
      `---\nid: FR-010\ntype: prd\ntitle: T\nstatus: draft\n${fm}---\n\n# T\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(
      join(safetyProj, 'spec', 'a.md'),
      safeDoc('asil: D\nsafetyClass: B\n', 'Двусторонняя трассировка требуется. Критерии верификации требуются. Hazard устройства; SOUP-компонент.'),
      'utf8',
    );
    const aspiceRun = await runCli(['lint', '--format', 'json', '--domain', 'aspice'], safetyProj);
    const iecRun = await runCli(['lint', '--format', 'json', '--domain', 'iec62304'], safetyProj);
    const aspiceIds = (JSON.parse(aspiceRun.stdout).files?.[0]?.diagnostics ?? []).map((d) => d.ruleId);
    const iecIds = (JSON.parse(iecRun.stdout).files?.[0]?.diagnostics ?? []).map((d) => d.ruleId);
    check(
      'F-49.2: SA-CUS-944/945 (ASPICE) и SA-CUS-953/954 (IEC 62304) срабатывают на собранном CLI',
      aspiceRun.status === 0 &&
        aspiceIds.includes('SA-CUS-944') &&
        aspiceIds.includes('SA-CUS-945') &&
        iecRun.status === 0 &&
        iecIds.includes('SA-CUS-953') &&
        iecIds.includes('SA-CUS-954'),
      `aspice=${aspiceIds.filter((x) => x.startsWith('SA-CUS-94')).join(',')} iec=${iecIds.filter((x) => x.startsWith('SA-CUS-95')).join(',')}`,
    );
  } catch (err) {
    check(`F-49.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-49.1: банковский профиль — содержательные правила 915..917 (required-tokens + whenPattern).
  try {
    const bankProj = join(tmp, 'bank-content-proj');
    mkdirSync(join(bankProj, 'spec'), { recursive: true });
    writeFileSync(join(bankProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'], domain: 'bank' }), 'utf8');
    writeFileSync(
      join(bankProj, 'spec', 'pay.md'),
      '---\nid: FR-010\ntype: prd\ntitle: Платёж\nstatus: draft\nregulatoryBasis: <указать значение>\n---\n\n# Платёж\n\n## Формулировка\n\nПлатёж проходит через эквайринг. Лимит на перевод равен 1000 ₽.\n\n## Аудит операций\n\nЖурнал хранится 30 дней.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const bankRun = await runCli(['lint', '--format', 'json'], bankProj);
    const bankDiags = JSON.parse(bankRun.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-49.1: SA-CUS-915/916/917 ловят отсутствие нормативной базы, идемпотентности/сверки/округления и иерархии лимитов',
      bankRun.status === 0 &&
        ['SA-CUS-915', 'SA-CUS-916', 'SA-CUS-917'].every((id) =>
          bankDiags.some((d) => d.ruleId === id),
        ),
      `ids=${[...new Set(bankDiags.map((d) => d.ruleId))].join(',')}`,
    );
  } catch (err) {
    check(`F-49.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-51.1: elicitation kit и RACI/conflict-реестры на собранном CLI.
  try {
    const elProj = join(tmp, 'elicitation-proj');
    mkdirSync(join(elProj, 'spec'), { recursive: true });
    writeFileSync(join(elProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const kitRun = await runCli(['elicitation', '--domain', 'bank', '--stage', 'raci', '--format', 'json'], elProj);
    const kit = JSON.parse(kitRun.stdout);
    writeFileSync(
      join(elProj, 'spec', 'raci.md'),
      '---\nid: FR-901\ntype: prd\ntitle: RACI\nstatus: draft\nregistry: raci\n---\n\n# RACI\n\n## Матрица RACI\n\nБез владельца и ролей.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const lintRun = await runCli(['lint', '--format', 'json'], elProj);
    const diags = JSON.parse(lintRun.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-51.1: elicitation --domain bank --stage raci выдаёт шаги; SA-STR-035 ловит неполный RACI',
      kitRun.status === 0 &&
        kit.steps.length > 0 &&
        kit.domainRules.length > 0 &&
        lintRun.status === 0 &&
        diags.some((d) => d.ruleId === 'SA-STR-035' && d.message.includes('роли RACI')),
      `kit=${kitRun.status} steps=${kit.steps?.length} 035=${diags.filter((d) => d.ruleId === 'SA-STR-035').length}`,
    );
  } catch (err) {
    check(`F-51.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-79: реестры STRIDE/FMEA — elicitation-шаблоны и anti/golden по SA-STR-035.
  try {
    const f79Proj = join(tmp, 'f79-proj');
    mkdirSync(join(f79Proj, 'spec'), { recursive: true });
    writeFileSync(join(f79Proj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const strideKit = await runCli(['elicitation', '--domain', 'bank', '--stage', 'stride', '--format', 'json'], f79Proj);
    const fmeaKit = await runCli(['elicitation', '--domain', 'iec62304', '--stage', 'fmea', '--format', 'json'], f79Proj);
    const doc = (id, body) =>
      `---\nid: ${id}\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const table = (heading, row) =>
      `## ${heading}\n\n| Угроза/Отказ | Владелец | Связь |\n|---|---|---|\n| ${row} |\n`;
    writeFileSync(
      join(f79Proj, 'spec', 'bad.md'),
      doc('FR-901', `${table('Реестр STRIDE', 'Подделка |  |  ')}\n${table('Реестр FMEA', 'Таймаут |  |  ')}`),
      'utf8',
    );
    writeFileSync(
      join(f79Proj, 'spec', 'good.md'),
      doc('FR-902', `${table('Реестр STRIDE', 'Подделка | SecOps | FR-901 DFD:P1')}\n${table('Реестр FMEA', 'Таймаут | QA | NFR-001')}`),
      'utf8',
    );
    writeFileSync(join(f79Proj, 'spec', 'nfr.md'), doc('NFR-001', 'Система должна отвечать за ≤ 2 с.'), 'utf8');
    const lintRun = await runCli(['lint', '--format', 'json'], f79Proj);
    const report = JSON.parse(lintRun.stdout);
    const msgOf = (path) =>
      report.files
        .filter((f) => f.path === path)
        .flatMap((f) => f.diagnostics.filter((d) => d.ruleId === 'SA-STR-035').map((d) => d.message));
    const bad = msgOf('spec/bad.md');
    const good = [...msgOf('spec/good.md'), ...msgOf('spec/nfr.md')];
    check(
      'F-79.2: STRIDE/FMEA без владельца/связи → SA-STR-035, с владельцем и привязкой → чисто',
      strideKit.status === 0 &&
        fmeaKit.status === 0 &&
        JSON.parse(strideKit.stdout).steps.join(' ').includes('DFD') &&
        JSON.parse(fmeaKit.stdout).steps.join(' ').includes('NFR') &&
        bad.some((m) => m.includes('Реестр (stride, строка') && m.includes('не указан владелец')) &&
        bad.some((m) => m.includes('Реестр (stride, строка') && m.includes('угроза без связи')) &&
        bad.some((m) => m.includes('Реестр (fmea, строка') && m.includes('не указан владелец')) &&
        bad.some((m) => m.includes('Реестр (fmea, строка') && m.includes('строка без связи')) &&
        good.length === 0,
      `bad=${bad.length} good=${good.length}`,
    );
  } catch (err) {
    check(`F-79: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-58.1: физический прогон Azure task (index.js) и Danger по SARIF.
  try {
    const ciProj = join(tmp, 'ci-artifacts-proj');
    mkdirSync(join(ciProj, 'spec'), { recursive: true });
    mkdirSync(join(ciProj, 'artifacts'), { recursive: true });
    writeFileSync(join(ciProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const goodDoc =
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу вход, чтобы видеть заказы.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    writeFileSync(join(ciProj, 'spec', 'a.md'), goodDoc, 'utf8');
    const envBase = {
      ...process.env,
      INPUT_PATHS: 'spec/**/*.md',
      INPUT_FAILUNDER: '70',
      BUILD_ARTIFACTSTAGINGDIRECTORY: join(ciProj, 'artifacts'),
      SA_KIT_CLI: JSON.stringify([process.execPath, cli]),
    };
    const taskPath = join(repoRoot, 'ci', 'azure-task', 'index.cjs');
    const okRun = spawnSync(process.execPath, [taskPath], { cwd: ciProj, env: envBase, encoding: 'utf8' });
    const sarifText = readFileSync(join(ciProj, 'artifacts', 'sa-kit.sarif'), 'utf8');
    const sarif = JSON.parse(sarifText);
    writeFileSync(join(ciProj, 'spec', 'a.md'), goodDoc.replace('id: US-001', 'id: XX-001'), 'utf8');
    const badRun = spawnSync(process.execPath, [taskPath], { cwd: ciProj, env: envBase, encoding: 'utf8' });
    const dangerRun = spawnSync(
      process.execPath,
      [
        '-e',
        "global.fail=(m)=>{console.log('FAIL:'+m)};global.message=(m)=>{console.log('MSG:'+m)};require(process.argv[1])",
        join(repoRoot, 'ci', 'dangerfile.sa-kit.cjs'),
      ],
      { cwd: ciProj, env: { ...process.env, SA_KIT_SARIF: join(ciProj, 'artifacts', 'sa-kit.sarif') }, encoding: 'utf8' },
    );
    check(
      'F-58.1: Azure task пишет SARIF и гейтит exit 0/1; Danger видит error в SARIF',
      okRun.status === 0 &&
        sarif.runs?.length === 1 &&
        badRun.status === 1 &&
        dangerRun.status === 0 &&
        dangerRun.stdout.includes('FAIL:SA-Kit:'),
      `ok=${okRun.status} bad=${badRun.status} danger=${dangerRun.stdout.slice(0, 60)}`,
    );
  } catch (err) {
    check(`F-58.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-51.2: review-status — multi-reviewer approval + DoR/DoD + gate-политика.
  try {
    const revProj = join(tmp, 'review-workflow-proj');
    mkdirSync(join(revProj, 'spec'), { recursive: true });
    writeFileSync(join(revProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(revProj, 'spec', 'a.md'),
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nbusinessGoal: рост конверсии\n---\n\n# T\n\nКак пользователь, я хочу вход, чтобы видеть заказы.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    writeFileSync(join(revProj, 'review-pending.md'), '- [APPROVE] @alice: ок\n', 'utf8');
    writeFileSync(join(revProj, 'review-ok.md'), '- [APPROVE] @alice: ок\n- [APPROVE] @bob: ок\n', 'utf8');
    writeFileSync(
      join(revProj, 'policy.json'),
      JSON.stringify({ minApprovals: 2, requireReady: true, requireDone: true }),
      'utf8',
    );
    const pending = await runCli(['review-status', 'review-pending.md', '--reviewers', '2', '--policy', 'policy.json', '--format', 'json', '--fail-on-pending'], revProj);
    const ok = await runCli(['review-status', 'review-ok.md', '--reviewers', '2', '--policy', 'policy.json', '--format', 'json', '--fail-on-pending'], revProj);
    const pendingJson = JSON.parse(pending.stdout);
    const okJson = JSON.parse(ok.stdout);
    check(
      'F-51.2: review-status distinguishes pending vs approved + DoR/DoD + gate policy',
      pending.status === 1 &&
        pendingJson.approval.status === 'pending' &&
        ok.status === 0 &&
        okJson.approval.status === 'approved' &&
        okJson.gates.definitionOfReady === true &&
        okJson.gates.definitionOfDone === true &&
        okJson.gate.passed === true,
      `pending=${pending.status}/${pendingJson.approval.status} ok=${ok.status}/${okJson.approval.status}`,
    );
  } catch (err) {
    check(`F-51.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-76.1: approval привязывается к docHash — approve → правка → pending с пометкой.
  try {
    const hashProj = join(tmp, 'review-hash-proj');
    mkdirSync(join(hashProj, 'spec'), { recursive: true });
    writeFileSync(join(hashProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const hashReq = join(hashProj, 'spec', 'a.md');
    const hashDoc =
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nbusinessGoal: рост конверсии\n---\n\n# T\n\nКак пользователь, я хочу вход, чтобы видеть заказы.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    writeFileSync(hashReq, hashDoc, 'utf8');
    const hashReview = join(hashProj, 'review.md');

    const approve = await runCli(
      ['review-approve', 'review.md', 'spec/a.md', '--reviewer', 'alice', '--note', 'ок'],
      hashProj,
    );
    const reviewOnDisk = existsSync(hashReview) ? readFileSync(hashReview, 'utf8') : '';
    const hashOnDisk = /hash="[0-9a-f]{64}"/.test(reviewOnDisk);

    const approved = await runCli(
      ['review-status', 'review.md', '--format', 'json', '--fail-on-pending'],
      hashProj,
    );
    const approvedJson = JSON.parse(approved.stdout);

    // Правка требования после approval меняет docHash.
    writeFileSync(hashReq, hashDoc.replace('Отвечает за 2 с.', 'Отвечает за 1 с.'), 'utf8');
    const stale = await runCli(
      ['review-status', 'review.md', '--format', 'json', '--fail-on-pending'],
      hashProj,
    );
    const staleJson = JSON.parse(stale.stdout);
    const staleText = await runCli(['review-status', 'review.md'], hashProj);

    // Повторный approve фиксирует новую версию и возвращает approved.
    const reApprove = await runCli(
      ['review-approve', 'review.md', 'spec/a.md', '--reviewer', 'alice'],
      hashProj,
    );
    const reApproved = await runCli(
      ['review-status', 'review.md', '--format', 'json', '--fail-on-pending'],
      hashProj,
    );
    const reJson = JSON.parse(reApproved.stdout);

    check(
      'F-76.1: review-approve пишет docHash; совпадение → approved; правка → pending «другая версия»; re-approve → approved',
      approve.status === 0 &&
        hashOnDisk &&
        approved.status === 0 &&
        approvedJson.approval.status === 'approved' &&
        stale.status === 1 &&
        staleJson.approval.status === 'pending' &&
        Array.isArray(staleJson.staleComments) &&
        staleJson.staleComments.length === 1 &&
        JSON.stringify(staleJson.notes).includes('одобрена другая версия') &&
        staleText.stdout.includes('одобрена другая версия') &&
        reApprove.status === 0 &&
        reApproved.status === 0 &&
        reJson.approval.status === 'approved',
      `approve=${approve.status} hash=${hashOnDisk} before=${approved.status}/${approvedJson.approval?.status} after=${stale.status}/${staleJson.approval?.status} stale=${staleJson.staleComments?.length} re=${reApproved.status}/${reJson.approval?.status}`,
    );
  } catch (err) {
    check(`F-76.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-55.1: import HTML / Confluence storage → markdown-документы с проверкой lint.
  try {
    const htmlProj = join(tmp, 'html-import-proj');
    mkdirSync(join(htmlProj, 'spec'), { recursive: true });
    writeFileSync(join(htmlProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(htmlProj, 'spec.html'),
      '<html><body><h1>Требования</h1><h2>FR-001 Оплата</h2><p>Система должна принимать оплату за 2 секунды.</p><table><tr><td>Роль</td><td>Клиент</td></tr></table><script>alert(1)</script></body></html>',
      'utf8',
    );
    const htmlRun = await runCli(['import', 'spec.html', '--output', 'spec'], htmlProj);
    const docPath = join(htmlProj, 'spec', 'FR-001.md');
    const docText = existsSync(docPath) ? readFileSync(docPath, 'utf8') : '';
    const htmlLint = await runCli(['lint', '--format', 'json'], htmlProj);
    const htmlDiags = JSON.parse(htmlLint.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-55.1: import HTML создаёт FR-001.md с таблицей и провенансом; lint без error',
      htmlRun.status === 0 &&
        docText.includes('| Роль | Клиент |') &&
        docText.includes('Источник: spec.html') &&
        !docText.includes('alert') &&
        htmlLint.status === 0 &&
        !htmlDiags.some((d) => d.severity === 'error'),
      `import=${htmlRun.status} lint=${htmlLint.status} errors=${htmlDiags.filter((d) => d.severity === 'error').length}`,
    );
  } catch (err) {
    check(`F-55.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-53.2: каталог упражнений на docs/site согласован с sa-kit kata --self-check.
  try {
    const siteDir = join(repoRoot, 'docs', 'site');
    const indexHtml = readFileSync(join(siteDir, 'index.html'), 'utf8');
    const kataHtml = readFileSync(join(siteDir, 'kata.html'), 'utf8');
    const entries = [...kataHtml.matchAll(/seed (\d+) · уровень (\d+)/g)];
    let allPass = entries.length > 0;
    for (const m of entries) {
      const run = await runCli(
        ['kata', '--seed', m[1], '--level', m[2], '--self-check', '--format', 'json'],
        tmp,
      );
      if (run.status !== 0 || JSON.parse(run.stdout || '{}').passed !== true) allPass = false;
    }
    check(
      'F-53.2: docs/site/kata.html содержит упражнения, каждое проходит --self-check, ссылка index→kata есть',
      indexHtml.includes('href="kata.html"') && entries.length === 9 && allPass,
      `entries=${entries.length} allPass=${allPass}`,
    );
  } catch (err) {
    check(`F-53.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-56.1: клиенты Neovim/Zed ссылаются на реальный LSP-бэкенд с нужными capabilities.
  try {
    const lspServer = join(repoRoot, 'dist', 'lsp', 'server.js');
    const zed = readFileSync(join(repoRoot, 'editors', 'zed', 'src', 'lib.rs'), 'utf8');
    const neovim = readFileSync(join(repoRoot, 'editors', 'neovim', 'lua', 'sa-kit.lua'), 'utf8');
    const lsp = spawn(process.execPath, [lspServer]);
    let buf = Buffer.alloc(0);
    let initResult = null;
    const initMsg = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { processId: null, rootUri: pathToFileURL(repoRoot).href, capabilities: {} },
    });
    lsp.stdout.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, end).toString('utf8'))?.[1] ?? NaN);
      if (!Number.isFinite(len) || buf.length < end + 4 + len) return;
      initResult = JSON.parse(buf.subarray(end + 4, end + 4 + len).toString('utf8'));
      lsp.stdin.write(`Content-Length: ${Buffer.byteLength('{"jsonrpc":"2.0","method":"shutdown"}')}\r\n\r\n{"jsonrpc":"2.0","method":"shutdown"}`);
      lsp.stdin.end();
    });
    lsp.stdin.write(`Content-Length: ${Buffer.byteLength(initMsg)}\r\n\r\n${initMsg}`);
    await new Promise((res) => {
      const timer = setTimeout(res, 4000);
      lsp.on('exit', () => {
        clearTimeout(timer);
        res();
      });
    });
    const cmds = initResult?.result?.capabilities?.executeCommandProvider?.commands ?? [];
    check(
      'F-56.1: LSP-бэкендeditor-клиентов отдаёт команду sa-kit.semanticReview и quickfix',
      existsSync(lspServer) &&
        cmds.includes('sa-kit.semanticReview') &&
        neovim.includes('sa-kit.semanticReview') &&
        zed.includes('dist/lsp/server.js'),
      `commands=${cmds.join(',')}`,
    );
  } catch (err) {
    check(`F-56.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-58.2: review-notify формирует Telegram/GitHub PR/SARIF-уведомления без сети.
  try {
    const notifyProj = join(tmp, 'review-notify-proj');
    mkdirSync(join(notifyProj, 'spec'), { recursive: true });
    writeFileSync(join(notifyProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(notifyProj, 'spec', 'us.md'),
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nПользователь должен быстро входить.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const tg = await runCli(['review-notify', '--target', 'telegram', '--title', 'SA-Kit (dev)', '--out', 'tg.txt'], notifyProj);
    const gh = await runCli(['review-notify', '--target', 'github-pr', '--out', 'pr.md'], notifyProj);
    const sarifRun = await runCli(['lint', 'spec/us.md', '--format', 'sarif'], notifyProj);
    writeFileSync(join(notifyProj, 'sa-kit.sarif'), sarifRun.stdout, 'utf8');
    const sr = await runCli(['review-notify', '--target', 'sarif', '--sarif', 'sa-kit.sarif'], notifyProj);
    const tgText = readFileSync(join(notifyProj, 'tg.txt'), 'utf8');
    const prText = readFileSync(join(notifyProj, 'pr.md'), 'utf8');
    check(
      'F-58.2: review-notify пишет Telegram MarkdownV2, GitHub PR-таблицу и SARIF-сводку',
      tg.status === 0 &&
        gh.status === 0 &&
        sr.status === 0 &&
        tgText.includes('gate:') &&
        prText.includes('| Файл | Строка | Правило') &&
        sr.stdout.includes('## SA-Kit: SARIF-ревью требований'),
      `tg=${tg.status} gh=${gh.status} sarif=${sr.status}`,
    );
  } catch (err) {
    check(`F-58.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-43.1: ears-compile — таблица решений + генерация TC из EARS-формулировок.
  try {
    const earsProj = join(tmp, 'ears-compile-proj');
    mkdirSync(join(earsProj, 'spec'), { recursive: true });
    writeFileSync(join(earsProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(earsProj, 'spec', 'us.md'),
      '---\nid: US-001\ntype: user-story\ntitle: Вход\nstatus: draft\n---\n\n# Вход\n\nКогда пользователь вводит пароль, система должна открыть главную страницу. Если ввод пустой, система не должна сохранять форму.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const earsRun = await runCli(
      ['ears-compile', '--format', 'json', '--write-tests', 'tests'],
      earsProj,
    );
    const earsJson = JSON.parse(earsRun.stdout);
    const tc1 = existsSync(join(earsProj, 'tests', 'TC-EARS-001.md'))
      ? readFileSync(join(earsProj, 'tests', 'TC-EARS-001.md'), 'utf8')
      : '';
    check(
      'F-43.1: ears-compile собирает таблицу решений и пишет TC с verifies-связью',
      earsRun.status === 0 &&
        earsJson.statements.length === 2 &&
        earsJson.table.rows.length === 2 &&
        earsJson.tests.length === 2 &&
        tc1.includes('verifies: US-001'),
      `stmts=${earsJson.statements?.length} tests=${earsJson.tests?.length}`,
    );
  } catch (err) {
    check(`F-43.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-55.1/F-55.2: import rst и Obsidian vault на собранном CLI.
  try {
    const markupProj = join(tmp, 'markup-import-proj');
    mkdirSync(join(markupProj, 'spec'), { recursive: true });
    mkdirSync(join(markupProj, 'vault'), { recursive: true });
    writeFileSync(join(markupProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(markupProj, 'spec.rst'),
      'FR-010 Оплата\n=====\n\nСистема должна принимать оплату за 2 секунды.\n',
      'utf8',
    );
    writeFileSync(
      join(markupProj, 'vault', 'FR-020.md'),
      '# FR-020 Возврат\n\nСистема возвращает средства. См. [[FR-010]].\n',
      'utf8',
    );
    const rstRun = await runCli(['import', 'spec.rst', '--output', 'spec'], markupProj);
    const obsRun = await runCli(['import', 'vault', '--format', 'obsidian', '--output', 'vault-out'], markupProj);
    const rstDoc = existsSync(join(markupProj, 'spec', 'FR-010.md'))
      ? readFileSync(join(markupProj, 'spec', 'FR-010.md'), 'utf8')
      : '';
    const obsDoc = existsSync(join(markupProj, 'vault-out', 'FR-020.md'))
      ? readFileSync(join(markupProj, 'vault-out', 'FR-020.md'), 'utf8')
      : '';
    check(
      'F-55.1/F-55.2: import rst и obsidian vault создают markdown-документы',
      rstRun.status === 0 &&
        obsRun.status === 0 &&
        rstDoc.includes('принимать оплату') &&
        obsDoc.includes('Связанные требования: FR-010'),
      `rst=${rstRun.status} obs=${obsRun.status} rstDoc=${rstDoc.length} obsDoc=${obsDoc.length}`,
    );
  } catch (err) {
    check(`F-55.1/F-55.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-54.2: export-tests — TestIT payload из AC (RU-трекеры проверены в sync-conflict-physical).
  try {
    const ruProj = join(tmp, 'ru-trackers-proj');
    mkdirSync(join(ruProj, 'spec'), { recursive: true });
    writeFileSync(join(ruProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(ruProj, 'spec', 'fr.md'),
      '---\nid: FR-001\ntype: prd\ntitle: Оплата заказа\nstatus: draft\n---\n\n# Оплата заказа\n\nСистема должна принимать оплату.\n\n## Критерии приёмки\n\n- AC1: Оплата проходит за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const exportRun = await runCli(['export-tests', '--target', 'testit', '--project-id', 'PRJ', '--out', 'testit.json'], ruProj);
    const exportJson = existsSync(join(ruProj, 'testit.json'))
      ? JSON.parse(readFileSync(join(ruProj, 'testit.json'), 'utf8'))
      : null;
    check(
      'F-54.2: export-tests пишет TestIT payload (projectId + testcases по AC)',
      exportRun.status === 0 &&
        exportJson?.projectId === 'PRJ' &&
        exportJson?.testcases?.length >= 1 &&
        exportJson.testcases[0].externalId === 'FR-001.AC1',
      `export=${exportRun.status} cases=${exportJson?.testcases?.length}`,
    );
  } catch (err) {
    check(`F-54.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-45.2: opt-in hash-эмбеддинги в SA-STR-025 на собранном CLI.
  try {
    const embProj = join(tmp, 'embedding-dedup-proj');
    mkdirSync(join(embProj, 'spec'), { recursive: true });
    const embDoc = (id, body) =>
      `---\nid: ${id}\ntype: prd\ntitle: Лимит\nstatus: draft\n---\n\n# Лимит\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(embProj, 'spec', 'a.md'), embDoc('FR-001', 'Система ограничивает до 100 пользователей одновременно.'), 'utf8');
    writeFileSync(join(embProj, 'spec', 'b.md'), embDoc('FR-002', 'Не более 50 concurrent users для одновременной работы.'), 'utf8');
    writeFileSync(join(embProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const offRun = await runCli(['lint', '--format', 'json'], embProj);
    const offDiags = JSON.parse(offRun.stdout).files?.[0]?.diagnostics ?? [];
    writeFileSync(
      join(embProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], thresholds: { embeddingDedup: 'hash' } }),
      'utf8',
    );
    const onRun = await runCli(['lint', '--format', 'json'], embProj);
    const onDiags = JSON.parse(onRun.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-45.2: embeddingDedup=hash добавляет парафраз-дубль SA-STR-025 поверх Jaccard',
      onRun.status === 0 &&
        onDiags.some((d) => d.ruleId === 'SA-STR-025') &&
        onDiags.length >= offDiags.length,
      `off=${offDiags.filter((d) => d.ruleId === 'SA-STR-025').length} on=${onDiags.filter((d) => d.ruleId === 'SA-STR-025').length}`,
    );
  } catch (err) {
    check(`F-45.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-45.1: парафразные противоречия SA-STR-043 только при opt-in.
  try {
    const paraProj = join(tmp, 'paraphrase-proj');
    mkdirSync(join(paraProj, 'spec'), { recursive: true });
    const paraDoc = (id, body) =>
      `---\nid: ${id}\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(paraProj, 'spec', 'a.md'), paraDoc('FR-001', 'Система должна ограничивать до 100 пользователей одновременно.'), 'utf8');
    writeFileSync(join(paraProj, 'spec', 'b.md'), paraDoc('FR-002', 'Не более 50 concurrent users должно быть одновременно.'), 'utf8');
    writeFileSync(join(paraProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const offRun = await runCli(['lint', '--format', 'json'], paraProj);
    const offDiags = JSON.parse(offRun.stdout).files?.flatMap((f) => f.diagnostics) ?? [];
    writeFileSync(
      join(paraProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], requirements: { paraphraseContradictions: true } }),
      'utf8',
    );
    const onRun = await runCli(['lint', '--format', 'json'], paraProj);
    const onDiags = JSON.parse(onRun.stdout).files?.flatMap((f) => f.diagnostics) ?? [];
    check(
      'F-45.1: paraphraseContradictions ловит 100 пользователей vs 50 concurrent users только с opt-in',
      !offDiags.some((d) => d.message.includes('парафразное')) &&
        onDiags.some((d) => d.ruleId === 'SA-STR-043' && d.message.includes('парафразное противоречие')),
      `off=${offDiags.filter((d) => d.ruleId === 'SA-STR-043').length} on=${onDiags.filter((d) => d.ruleId === 'SA-STR-043').length}`,
    );
  } catch (err) {
    check(`F-45.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-42.1: posAdapter=wink без установленной зависимости — graceful fallback на builtin.
  try {
    const posProj = join(tmp, 'pos-adapter-proj');
    mkdirSync(join(posProj, 'spec'), { recursive: true });
    writeFileSync(
      join(posProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], dictionaries: { languages: ['en'], posAdapter: 'wink' } }),
      'utf8',
    );
    writeFileSync(
      join(posProj, 'spec', 'us.md'),
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nAs a user, I want login, so that I see orders.\n\nThe system shall store data. It shall validate input.\n\n## Критерии приёмки\n\n- AC1: Responds within 2 seconds.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const posRun = await runCli(['lint', '--format', 'json'], posProj);
    const posDiags = JSON.parse(posRun.stdout).files?.[0]?.diagnostics ?? [];
    check(
      'F-42.1: posAdapter=wink без пакета не ломает lint (fallback builtin, exit не 2)',
      posRun.status !== 2 && posDiags.some((d) => d.ruleId === 'SA-STR-018'),
      `status=${posRun.status} 018=${posDiags.filter((d) => d.ruleId === 'SA-STR-018').length}`,
    );
  } catch (err) {
    check(`F-42.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-55.2: импорт диаграмм BPMN/draw.io как узлов графа через CLI.
  try {
    const diaProj = join(tmp, 'diagram-import-proj');
    mkdirSync(join(diaProj, 'spec'), { recursive: true });
    writeFileSync(join(diaProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(diaProj, 'spec', 'fr.md'),
      '---\nid: FR-001\ntype: prd\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nСистема принимает оплату.\n',
      'utf8',
    );
    writeFileSync(
      join(diaProj, 'process.bpmn'),
      '<definitions><process id="p1"><startEvent id="s1" name="Старт"/><userTask id="t1" name="Оплата"/><endEvent id="e1" name="Конец"/><sequenceFlow id="f1" sourceRef="s1" targetRef="t1"/><sequenceFlow id="f2" sourceRef="t1" targetRef="e1"/></process></definitions>',
      'utf8',
    );
    writeFileSync(
      join(diaProj, 'arch.drawio'),
      '<mxfile><diagram><mxGraphModel><root><mxCell id="a" value="API"/><mxCell id="b" value="БД"/><mxCell id="e1" edge="1" source="a" target="b"/></root></mxGraphModel></diagram></mxfile>',
      'utf8',
    );
    const diaRun = await runCli(
      ['graph', '--diagram', 'process.bpmn', '--diagram', 'arch.drawio', '--format', 'json'],
      diaProj,
    );
    const diaGraph = JSON.parse(diaRun.stdout);
    const ids = (diaGraph.nodes ?? []).map((n) => n.id);
    check(
      'F-55.2: graph --diagram импортирует BPMN и draw.io узлы/рёбра в граф',
      diaRun.status === 0 &&
        ids.includes('t1') &&
        ids.includes('a') &&
        ids.includes('FR-001') &&
        (diaGraph.edges ?? []).some((e) => e.from === 's1' && e.to === 't1') &&
        (diaGraph.edges ?? []).some((e) => e.from === 'a' && e.to === 'b'),
      `nodes=${ids.join(',')} edges=${(diaGraph.edges ?? []).length}`,
    );
  } catch (err) {
    check(`F-55.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P2-115.3: OCR-хук для скан-PDF через CLI --ocr-cmd (фейковая команда на Node).
  try {
    const ocrProj = join(tmp, 'ocr-hook-proj');
    mkdirSync(ocrProj, { recursive: true });
    writeFileSync(join(ocrProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const fakeOcr = join(ocrProj, 'fake-ocr.cjs');
    writeFileSync(
      fakeOcr,
      "process.stdout.write('FR-001 Оплата\\nСистема должна принимать оплату за 2 секунды.\\n');",
      'utf8',
    );
    // PDF без текстового слоя (только графики) — встроенный ридер падает без хука.
    const scanPdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n', 'latin1'),
      Buffer.from(
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << >> >>\nendobj\n4 0 obj\n<< /Length 22 >>\nstream\n1 0 0 rg 0 0 10 10 re f\nendstream\nendobj\ntrailer\n<< /Size 5 /Root 1 0 R >>\n%%EOF\n',
        'latin1',
      ),
    ]);
    writeFileSync(join(ocrProj, 'scan.pdf'), scanPdf);
    const noHook = await runCli(['import', 'scan.pdf', '--output', 'out'], ocrProj);
    const hookRun = await runCli(
      ['import', 'scan.pdf', '--output', 'out2', '--ocr-cmd', `node ${fakeOcr} {file}`],
      ocrProj,
    );
    const ocrDoc = existsSync(join(ocrProj, 'out2', 'FR-001.md'))
      ? readFileSync(join(ocrProj, 'out2', 'FR-001.md'), 'utf8')
      : '';
    check(
      'P2-115.3: без OCR-хука скан-PDF отклоняется; с --ocr-cmd импортируется через внешний адаптер',
      noHook.status === 2 &&
        hookRun.status === 0 &&
        ocrDoc.includes('принимать оплату'),
      `noHook=${noHook.status} hook=${hookRun.status} doc=${ocrDoc.length}`,
    );
  } catch (err) {
    check(`P2-115.3: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P1-64: --ocr-cmd с путями, содержащими пробелы (кавычки и отдельный argv).
  try {
    const spProj = join(tmp, 'ocr project with spaces');
    mkdirSync(spProj, { recursive: true });
    writeFileSync(join(spProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const spOcr = join(spProj, 'fake ocr.cjs');
    writeFileSync(
      spOcr,
      "process.stdout.write('FR-001 Оплата\\nСистема должна принимать оплату за 2 секунды.\\n');\n",
      'utf8',
    );
    const spPdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n', 'latin1'),
      Buffer.from(
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << >> >>\nendobj\n4 0 obj\n<< /Length 22 >>\nstream\n1 0 0 rg 0 0 10 10 re f\nendstream\nendobj\ntrailer\n<< /Size 5 /Root 1 0 R >>\n%%EOF\n',
        'latin1',
      ),
    ]);
    writeFileSync(join(spProj, 'scan.pdf'), spPdf);
    const spRun = await runCli(
      ['import', 'scan.pdf', '--output', 'out', '--ocr-cmd', `node "${spOcr}" {file}`],
      spProj,
    );
    const spDoc = existsSync(join(spProj, 'out', 'FR-001.md'))
      ? readFileSync(join(spProj, 'out', 'FR-001.md'), 'utf8')
      : '';
    check(
      'P1-64: --ocr-cmd сохраняет кавычки/пробелы в путях',
      spRun.status === 0 && spDoc.includes('принимать оплату'),
      `status=${spRun.status} doc=${spDoc.length}`,
    );
  } catch (err) {
    check(`P1-64: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P1-65: висячие рёбра диаграммы не попадают в граф/рендер.
  try {
    const danglingProj = join(tmp, 'diagram-dangling');
    mkdirSync(danglingProj, { recursive: true });
    writeFileSync(join(danglingProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(danglingProj, 'process.bpmn'),
      '<definitions><process id="p1"><task id="a" name="A"/><task id="b" name="B"/>' +
        '<sequenceFlow id="f1" sourceRef="a" targetRef="MISSING"/>' +
        '<sequenceFlow id="f2" sourceRef="a" targetRef="b"/></process></definitions>',
      'utf8',
    );
    const dJson = await runCli(['graph', '--diagram', 'process.bpmn', '--format', 'json'], danglingProj);
    const dMermaid = await runCli(['graph', '--diagram', 'process.bpmn', '--format', 'mermaid'], danglingProj);
    const dGraph = JSON.parse(dJson.stdout);
    check(
      'P1-65: graph --diagram отбрасывает висячие рёбра в json/mermaid',
      dJson.status === 0 &&
        dGraph.edges.length === 1 &&
        dGraph.edges[0].to === 'b' &&
        dMermaid.status === 0 &&
        !dMermaid.stdout.includes('MISSING'),
      `edges=${dGraph.edges.length}`,
    );
  } catch (err) {
    check(`P1-65: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P1-66: чанки одного большого файла не дают ложный SA-STR-003.
  try {
    const splitProj = join(tmp, 'large-split');
    mkdirSync(join(splitProj, 'spec'), { recursive: true });
    writeFileSync(
      join(splitProj, 'sa-kit.config.json'),
      JSON.stringify({ include: ['spec/**/*.md'], thresholds: { maxDocBytes: 1024 } }),
      'utf8',
    );
    const content =
      '---\nid: FR-001\ntype: prd\ntitle: Большой\nstatus: draft\n---\n\n# FR-001: Большой\n\n' +
      Array.from({ length: 40 }, (_, i) => `## Раздел ${i}\n\nСистема должна обрабатывать запрос типа ${i} за ${i + 1} секунд.\n`).join('\n');
    writeFileSync(join(splitProj, 'spec', 'FR-001.md'), content, 'utf8');
    const splitRun = await runCli(['lint', 'spec/**/*.md', '--format', 'json'], splitProj);
    const splitReport = JSON.parse(splitRun.stdout);
    const dupDiags = splitReport.files.flatMap((f) =>
      f.diagnostics.filter((d) => d.ruleId === 'SA-STR-003'),
    );
    check(
      'P1-66: сплит большого файла не создаёт ложные дубликаты ID',
      splitRun.status === 1 && splitReport.files.length >= 2 && dupDiags.length === 0,
      `files=${splitReport.files.length} dup=${dupDiags.length}`,
    );
  } catch (err) {
    check(`P1-66: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // P1-67: RTF \uN + запасной символ не оставляет '?' в кириллице.
  try {
    const rtfProj = join(tmp, 'rtf-unicode');
    mkdirSync(rtfProj, { recursive: true });
    writeFileSync(join(rtfProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(rtfProj, 'req.rtf'),
      '{\\rtf1\\ansi \\u1057?\\u1080?\\u1089?\\u1090?\\u1077?\\u1084?\\u1072? \\par \\u1044?\\u1086?\\u1083?\\u1078?\\u1085?\\u1072?}',
      'utf8',
    );
    const rtfRun = await runCli(['import', 'req.rtf', '--output', 'spec'], rtfProj);
    const rtfDoc = existsSync(join(rtfProj, 'spec', 'FR-001.md'))
      ? readFileSync(join(rtfProj, 'spec', 'FR-001.md'), 'utf8')
      : '';
    check(
      'P1-67: RTF \\uN импортирует кириллицу без запасных "?"',
      rtfRun.status === 0 && rtfDoc.includes('Система') && rtfDoc.includes('Должна') && !rtfDoc.includes('?и?'),
      `status=${rtfRun.status}`,
    );
  } catch (err) {
    check(`P1-67: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-84.1: lint --changed от merge-base + комбинация с --incremental-state + понятная ошибка без git.
  try {
    const changedProj = join(tmp, 'changed-proj');
    mkdirSync(join(changedProj, 'spec'), { recursive: true });
    writeFileSync(join(changedProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const doc = (id, body) =>
      `---\nid: ${id}\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const git = (args) => {
      const r = spawnSync('git', args, { cwd: changedProj, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.stdout}`);
    };
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.name', 'test']);
    git(['config', 'user.email', 'test@example.com']);
    writeFileSync(join(changedProj, 'spec', 'a.md'), doc('FR-001', 'Sys shall work.'), 'utf8');
    writeFileSync(join(changedProj, 'spec', 'b.md'), doc('FR-002', 'Sys shall store.'), 'utf8');
    git(['add', '.']);
    git(['commit', '-q', '-m', 'base']);
    git(['checkout', '-q', '-b', 'feature']);
    writeFileSync(join(changedProj, 'spec', 'a.md'), doc('FR-001', 'Sys shall respond.'), 'utf8');
    writeFileSync(join(changedProj, 'spec', 'c.md'), doc('FR-003', 'Sys shall log.'), 'utf8');
    const chJson = await runCli(['lint', '--changed', '--format', 'json'], changedProj);
    let chFiles = [];
    try {
      chFiles = (JSON.parse(chJson.stdout).files ?? []).map((f) => f.path).sort();
    } catch {
      chFiles = [];
    }
    check(
      'F-84.1: lint --changed проверяет только изменённые/новые файлы от merge-base',
      chJson.status === 0 && chFiles.join(',') === 'spec/a.md,spec/c.md',
      `files=${chFiles.join(',') || 'нет'}`,
    );
    const chInc = await runCli(
      ['lint', '--changed', '--incremental-state', 'inc.json', '--format', 'text'],
      changedProj,
    );
    check(
      'F-84.1: lint --changed комбинируется с --incremental-state',
      chInc.status === 0 && chInc.stderr.includes('incremental changed=2'),
      `status=${chInc.status}`,
    );
    const noGitProj = join(tmp, 'changed-nogit');
    mkdirSync(noGitProj, { recursive: true });
    const chErr = await runCli(['lint', '--changed', 'main'], noGitProj);
    check(
      'F-84.1: --changed вне git даёт exit 2 с понятным сообщением',
      chErr.status === 2 && chErr.stderr.includes('требует git-репозиторий'),
      `status=${chErr.status}`,
    );
  } catch (err) {
    check(`F-84.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-84.2: lint --watch — первый отчёт, перезапуск после правки, инкрементальный пересчёт.
  try {
    const watchProj = join(tmp, 'watch-proj');
    mkdirSync(join(watchProj, 'spec'), { recursive: true });
    writeFileSync(join(watchProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    writeFileSync(
      join(watchProj, 'spec', 'a.md'),
      '---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\nСистема должна работать.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
      'utf8',
    );
    const watchChild = spawn(process.execPath, [cli, 'lint', '--watch', '150'], { cwd: watchProj });
    let wOut = '';
    let wErr = '';
    watchChild.stdout.on('data', (d) => (wOut += d.toString('utf8')));
    watchChild.stderr.on('data', (d) => (wErr += d.toString('utf8')));
    const waitFor = async (predicate, timeoutMs) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        if (predicate()) return true;
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    };
    const first = await waitFor(() => (wOut.match(/Итого:/g) ?? []).length >= 1, 30000);
    writeFileSync(
      join(watchProj, 'spec', 'a.md'),
      readFileSync(join(watchProj, 'spec', 'a.md'), 'utf8') +
        '\nСистема работает быстро и удобно.\n',
      'utf8',
    );
    const second = await waitFor(
      () => (wOut.match(/Итого:/g) ?? []).length >= 2 && /incremental changed=1/.test(wErr),
      30000,
    );
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(watchChild.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        watchChild.kill('SIGKILL');
      }
    } catch {
      /* процесс уже завершён */
    }
    check(
      'F-84.2: lint --watch делает первый прогон и инкрементально перепроверяет после правки',
      first && second && wErr.includes('watch включён'),
      `first=${first} second=${second} reports=${(wOut.match(/Итого:/g) ?? []).length}`,
    );
  } catch (err) {
    check(`F-84.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-85.1: scoring.mode=per-requirement нормирует штраф коллекции на число требований.
  try {
    const scoreProj = join(tmp, 'scoring-proj');
    mkdirSync(join(scoreProj, 'spec'), { recursive: true });
    const sections = Array.from({ length: 30 }, (_, i) => {
      const n = String(i + 1).padStart(3, '0');
      const vague = [2, 9, 19].includes(i) ? ' Система работает быстро и удобно.' : '';
      return `### FR-${n} — Требование ${i + 1}\n\nСистема должна обработать заявку ${i + 1} за 2 с.${vague}\n\n- AC1: результат за 2 с.`;
    }).join('\n\n');
    writeFileSync(join(scoreProj, 'spec', 'col.md'), `# Коллекция\n\n${sections}\n`, 'utf8');
    const baseCfg = {
      include: ['spec/**/*.md'],
      thresholds: { failUnder: 90 },
      rules: { 'SA-STR-001': 'off', 'SA-STR-007': 'off' },
    };
    writeFileSync(
      join(scoreProj, 'sa-kit.config.json'),
      JSON.stringify({ ...baseCfg, scoring: { mode: 'file' } }),
      'utf8',
    );
    const fileRun = await runCli(['lint', '--format', 'json'], scoreProj);
    const fileJson = JSON.parse(fileRun.stdout);
    writeFileSync(
      join(scoreProj, 'sa-kit.config.json'),
      JSON.stringify({ ...baseCfg, scoring: { mode: 'per-requirement' } }),
      'utf8',
    );
    const perText = await runCli(['lint', '--format', 'text'], scoreProj);
    const perRun = await runCli(['lint', '--format', 'json'], scoreProj);
    const perJson = JSON.parse(perRun.stdout);
    check(
      'F-85.1: коллекция 30 требований — file гейтит (exit 1), per-requirement проходит (exit 0), requirementCount=30',
      fileRun.status === 1 &&
        fileJson.summary.scoringMode === 'file' &&
        fileJson.files[0]?.requirementCount === 30 &&
        perText.status === 0 &&
        perText.stdout.includes('scoring=per-requirement') &&
        perJson.summary.scoringMode === 'per-requirement' &&
        perJson.summary.score > fileJson.summary.score,
      `file=${fileJson.summary.score}/${fileRun.status} per=${perJson.summary.score}/${perRun.status}`,
    );
  } catch (err) {
    check(`F-85.1: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-67.2: физический прогон глубокого анализа состояний (livelock/error-exit/bounded)
  // и золотых диаграмм без ложных срабатываний.
  try {
    const stateProj = join(tmp, 'state-proj');
    mkdirSync(join(stateProj, 'spec'), { recursive: true });
    const stateDoc = (diagrams) =>
      `---\nid: FR-067\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n${diagrams.join('\n\n')}\n`;
    const badDiagrams = [
      '```mermaid\nstateDiagram-v2\n  [*] --> L1\n  L1 --> L2\n  L2 --> L1\n```',
      '```mermaid\nstateDiagram-v2\n  [*] --> E1\n  E1 --> [*]\n```',
      '```mermaid\nstateDiagram-v2\n  [*] --> A\n  A --> B\n  B --> C\n  C --> D\n  D --> [*]\n```',
    ];
    const goodDiagrams = [
      '```mermaid\nstateDiagram-v2\n  [*] --> G1\n  G1 --> G2\n  G2 --> G1\n  G2 -->|on error| [*]\n```',
      '```mermaid\nstateDiagram-v2\n  [*] --> H1\n  H1 -->|error| [*]\n```',
      '```mermaid\nstateDiagram-v2\n  [*] --> I1\n  I1 --> I2\n  I2 -->|error| [*]\n```',
    ];
    writeFileSync(join(stateProj, 'spec', 'bad.md'), stateDoc(badDiagrams), 'utf8');
    writeFileSync(join(stateProj, 'spec', 'good.md'), stateDoc(goodDiagrams), 'utf8');
    writeFileSync(
      join(stateProj, 'sa-kit.config.json'),
      JSON.stringify({
        include: ['spec/**/*.md'],
        diagrams: { requireErrorExit: true, maxReachabilitySteps: 2 },
      }),
      'utf8',
    );
    const stateRun = await runCli(['lint', '--format', 'json'], stateProj);
    const stateReport = JSON.parse(stateRun.stdout);
    const byFile = Object.fromEntries(
      stateReport.files.map((f) => [f.path, f.diagnostics.filter((d) => d.ruleId === 'SA-STR-045').map((d) => d.message)]),
    );
    const badMsgs = byFile['spec/bad.md'] ?? [];
    const goodMsgs = byFile['spec/good.md'] ?? [];
    check(
      'F-67.2: bad-диаграммы дают livelock/error-exit/bounded, золотые — без SA-STR-045',
      badMsgs.some((m) => m.includes('livelock-цикл')) &&
        badMsgs.some((m) => m.includes('terminal-состояние E1 без error-перехода')) &&
        badMsgs.some((m) => m.includes('достигается за 3 переходов (>2)')) &&
        goodMsgs.length === 0,
      `bad=${badMsgs.length} good=${goodMsgs.length}`,
    );
  } catch (err) {
    check(`F-67.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-63.1/F-63.2: SA-STR-057 (интервалы кросс-документно) и SA-STR-058 (перцентили).
  try {
    const numProj = join(tmp, 'numeric-proj');
    mkdirSync(join(numProj, 'spec'), { recursive: true });
    writeFileSync(join(numProj, 'sa-kit.config.json'), JSON.stringify({ include: ['spec/**/*.md'] }), 'utf8');
    const ndoc = (id, body) =>
      `---\nid: ${id}\ntype: nfr\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    writeFileSync(join(numProj, 'spec', 'lo.md'), ndoc('FR-01', 'Система должна отвечать не менее чем за 100 мс.'), 'utf8');
    writeFileSync(join(numProj, 'spec', 'hi.md'), ndoc('FR-02', 'Система должна отвечать не более чем за 50 мс.'), 'utf8');
    writeFileSync(join(numProj, 'spec', 'pct.md'), ndoc('NFR-01', 'Время ответа: p50 ≤ 500 мс, p95 ≤ 100 мс, p99 ≤ 50 мс, среднее ≤ 500 мс.'), 'utf8');
    const numRun = await runCli(['lint', '--format', 'json'], numProj);
    const numDiags = JSON.parse(numRun.stdout).files.flatMap((f) =>
      f.diagnostics.filter((d) => d.ruleId === 'SA-STR-057' || d.ruleId === 'SA-STR-058').map((d) => d.ruleId),
    );
    // Golden-вариант: совместимые границы и монотонные перцентили.
    writeFileSync(join(numProj, 'spec', 'hi.md'), ndoc('FR-02', 'Система должна отвечать не более чем за 500 мс.'), 'utf8');
    writeFileSync(join(numProj, 'spec', 'pct.md'), ndoc('NFR-01', 'Время ответа: p50 ≤ 100 мс, p95 ≤ 500 мс, p99 ≤ 1000 мс, среднее ≤ 100 мс.'), 'utf8');
    const goldRun = await runCli(['lint', '--format', 'json'], numProj);
    const goldDiags = JSON.parse(goldRun.stdout).files.flatMap((f) =>
      f.diagnostics.filter((d) => d.ruleId === 'SA-STR-057' || d.ruleId === 'SA-STR-058').map((d) => d.ruleId),
    );
    check(
      'F-63.1/F-63.2: SA-STR-057 и SA-STR-058 ловят инверсию границ/перцентилей, на золотых — чисто',
      numDiags.includes('SA-STR-057') &&
        numDiags.includes('SA-STR-058') &&
        goldDiags.length === 0,
      `bad=${numDiags.length} gold=${goldDiags.length}`,
    );
  } catch (err) {
    check(`F-63: ${err instanceof Error ? err.message : String(err)}`, false);
  }

  // F-83.2: физический прогон `explain` для каждого правила каталога (текст и JSON).
  try {
    const bad = [];
    const jsonCheck = await runCli(['explain', 'SA-STR-021', '--format', 'json'], repoRoot);
    let parsed = null;
    try {
      parsed = JSON.parse(jsonCheck.stdout);
    } catch {
      parsed = null;
    }
    if (
      jsonCheck.status !== 0 ||
      parsed?.id !== 'SA-STR-021' ||
      !parsed?.bad?.text ||
      !parsed?.good?.text ||
      !String(parsed?.helpUri).endsWith('/docs/RULES.md#sa-str-021')
    ) {
      bad.push('SA-STR-021:json');
    }
    for (const entry of RULE_CATALOG) {
      const r = await runCli(['explain', entry.id], repoRoot);
      if (
        r.status !== 0 ||
        !r.stdout.includes(`${entry.id} —`) ||
        !r.stdout.includes(entry.bad.text.slice(0, 40)) ||
        !r.stdout.includes(entry.good.text.slice(0, 40))
      ) {
        bad.push(entry.id);
      }
    }
    check(
      'F-83.2: explain для всех правил каталога отдаёт непустую справку и оба примера',
      RULE_CATALOG.length === 66 && bad.length === 0,
      `rules=${RULE_CATALOG.length} bad=${bad.join(',') || 'нет'}`,
    );
  } catch (err) {
    check(`F-83.2: ${err instanceof Error ? err.message : String(err)}`, false);
  }

console.log(process.exitCode ? 'CLI PHYSICAL TEST: FAIL' : 'CLI PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
