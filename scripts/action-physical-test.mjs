#!/usr/bin/env node
/**
 * Физический тест composite action: берёт РЕАЛЬНЫЙ bash-блок шага id:lint из
 * action/action.yml и запускает его в настоящем bash с подставным sa-kit в PATH.
 * Проверяет P0-12: пути с пробелами, вложенные glob без shell-экспансии,
 * отказ от загрузки битого SARIF при exit 2.
 * Использование: node scripts/action-physical-test.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const actionYml = readFileSync(join(repoRoot, 'action', 'action.yml'), 'utf8');
const rootActionYml = readFileSync(join(repoRoot, 'action.yml'), 'utf8');
if (actionYml !== rootActionYml) {
  console.error('FAIL  P2-9.3: корневой action.yml расходится с action/action.yml');
  process.exit(1);
}
console.log('PASS  P2-9.3: корневой action.yml идентичен action/action.yml (Marketplace)');
const lines = actionYml.split(/\r?\n/);
{
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  const versionIdx = lines.findIndex((l) => /^  version:\s*$/.test(l));
  const defaultLine = lines
    .slice(versionIdx + 1, versionIdx + 8)
    .find((l) => /^\s+default:/.test(l));
  const actionVersion = defaultLine?.match(/default:\s*['"]?([^'"\s]+)['"]?/)?.[1];
  if (versionIdx < 0 || actionVersion !== pkg.version) {
    console.error(
      `FAIL  P2-21.2: дефолтная версия action.yml (${actionVersion}) != package.json (${pkg.version})`,
    );
    process.exit(1);
  }
  console.log(`PASS  P2-21.2: версия action.yml синхронна package.json (${pkg.version})`);
  for (const wf of ['ci.yml', 'codeql.yml', 'action-test.yml']) {
    const src = readFileSync(join(repoRoot, '.github', 'workflows', wf), 'utf8');
    const branches = src.match(/branches:\s*\[([^\]]+)\]/)?.[1] ?? '';
    if (!branches.split(',').some((b) => b.trim() === 'dev')) {
      console.error(`FAIL  P2-21.1: ${wf} не запускается на ветке dev`);
      process.exit(1);
    }
  }
  console.log('PASS  P2-21.1: ci/codeql/action-test запускаются на main и dev');
}
// P2-108: release.yml не должен интерполировать workflow_dispatch-входы в bash-скрипты.
{
  const { parse: parseYaml } = await import('yaml');
  const release = parseYaml(readFileSync(join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8'));
  const jobs = Object.entries(release.jobs ?? {});
  const injected = jobs.flatMap(([job, def]) =>
    (def?.steps ?? [])
      .filter((s) => typeof s.run === 'string' && /\$\{\{\s*inputs\./.test(s.run))
      .map((s) => `${job}: ${s.name ?? s.id ?? 'run'}`),
  );
  const envOk = jobs
    .filter(([job]) => job === 'verify' || job === 'publish')
    .every(([, def]) => def?.env?.TAG === '${{ inputs.tag }}');
  if (injected.length > 0 || !envOk) {
    console.error(
      `FAIL  P2-108: release.yml script injection (${injected.join(', ') || 'нет'}), env TAG=${envOk}`,
    );
    process.exit(1);
  }
  console.log('PASS  P2-108: release.yml передаёт inputs.tag через env TAG, без интерполяции в run');
}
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
// existsSync('bash') искал бы файл ./bash в cwd и на Linux всегда давал false
// («нет bash» при живом /usr/bin/bash) — пробуем настоящий запуск через PATH.
const bashProbe = spawnSync(bash, ['--version'], { encoding: 'utf8' });
if (bashProbe.error || bashProbe.status !== 0) {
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
  // На Linux стаб без +x не запустится из PATH («Permission denied»/not found).
  if (process.platform !== 'win32') chmodSync(stub, 0o755);

  function run(inputs) {
    writeFileSync(output, '', 'utf8');
    const env = {
      ...process.env,
      // Разделитель PATH платформенный: жёсткое «;» на Linux ломало поиск стаба.
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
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

  // P2-89: не-SARIF формат не создаёт sa-kit.sarif — sarif_valid должен быть false,
  // иначе шаги comment/slack зовут скрипты без файла и джоба падает вторично.
  const textRun = run({ INPUT_FORMAT: 'text', INPUT_PATHS: 'spec/**/*.md' });
  const outTextFormat = readFileSync(output, 'utf8');
  check(
    'P2-89: format != sarif → sarif_valid=false (без ложного true)',
    textRun.status === 0 &&
      outTextFormat.includes('sarif_valid=false') &&
      !outTextFormat.includes('sarif_valid=true'),
    `status=${textRun.status} out=${outTextFormat.trim().replaceAll('\n', ' ')}`,
  );
  check(
    'P2-89: шаги comment-on-pr/post-to-slack гейтятся по inputs.format == sarif',
    actionYml.includes("inputs.comment-on-pr == 'true' && inputs.format == 'sarif'") &&
      actionYml.includes("inputs.post-to-slack == 'true' && inputs.format == 'sarif'"),
  );
  // F-14: PR-комментарий — POST при отсутствии маркера, PATCH при существующем
  const requests = [];
  let storedComment = null;
  const apiServer = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c.toString('utf8')));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.method === 'GET') {
        // P2-16.2: первая страница забита чужими комментариями, маркер — на второй
        const page = Number(new URL(req.url ?? '/', 'http://stub').searchParams.get('page') ?? '1');
        if (page === 1) {
          res.end(
            JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i, body: `filler ${i}` }))),
          );
        } else {
          res.end(JSON.stringify(storedComment ? [storedComment] : []));
        }
      } else if (req.method === 'POST') {
        storedComment = { id: 42, body: JSON.parse(body).body };
        res.end(JSON.stringify(storedComment));
      } else {
        storedComment = { id: 42, body: JSON.parse(body).body };
        res.end(JSON.stringify(storedComment));
      }
    });
  });
  await new Promise((resolvePromise) => apiServer.listen(0, '127.0.0.1', resolvePromise));
  try {
    const apiPort = apiServer.address().port;
    const sarifPath = join(tmp, 'pr-test.sarif');
    writeFileSync(
      sarifPath,
      JSON.stringify({
        runs: [
          {
            results: [
              {
                ruleId: 'SA-STR-006',
                level: 'warning',
                message: { text: 'Слово-туман' },
                locations: [
                  { physicalLocation: { artifactLocation: { uri: 'spec/a.md' }, region: { startLine: 3 } } },
                ],
              },
            ],
          },
        ],
      }),
      'utf8',
    );
    const runPrComment = () =>
      new Promise((resolvePromise) => {
        const child = spawn(process.execPath, [join(repoRoot, 'scripts', 'pr-comment.mjs')], {
          env: {
            ...process.env,
            GITHUB_TOKEN: 'test-token',
            GITHUB_REPOSITORY: 'owner/repo',
            PR_NUMBER: '7',
            SARIF_FILE: sarifPath,
            SA_KIT_GITHUB_API: `http://127.0.0.1:${apiPort}`,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        child.stdout.on('data', (c) => (out += c.toString('utf8')));
        child.stderr.on('data', (c) => (out += c.toString('utf8')));
        child.on('close', (code) => resolvePromise({ code, out }));
      });
    const first = await runPrComment();
    const second = await runPrComment();
    check(
      'F-14: pr-comment создаёт комментарий, затем обновляет его (PATCH)',
      first.code === 0 &&
        second.code === 0 &&
        requests.some((r) => r.method === 'POST') &&
        requests.some((r) => r.method === 'PATCH') &&
        String(storedComment?.body ?? '').includes('SA-STR-006'),
      `requests=${requests.map((r) => r.method).join(',')}`,
    );
    check(
      'P2-16.2: маркер ищется по страницам (page=2), а не только на первой сотне',
      requests.some((r) => r.method === 'GET' && String(r.url).includes('page=2')),
      `gets=${requests.filter((r) => r.method === 'GET').map((r) => r.url).join(',')}`,
    );

    // P2-16.1/16.3: враждебное сообщение и uri не внедряют markdown; runPrCommentEnv — с env
    const hostileSarif = join(tmp, 'hostile.sarif');
    writeFileSync(
      hostileSarif,
      JSON.stringify({
        runs: [
          {
            results: [
              {
                ruleId: 'SA-STR-006',
                level: 'warning',
                message: {
                  text: 'туман `код` [клик](https://evil.example)\n# Внедрённый заголовок',
                },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: 'spec/`evil`.md' },
                      region: { startLine: 1 },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
      'utf8',
    );
    const hostileRun = await new Promise((resolvePromise) => {
      const child = spawn(process.execPath, [join(repoRoot, 'scripts', 'pr-comment.mjs')], {
        env: {
          ...process.env,
          GITHUB_TOKEN: 'test-token',
          GITHUB_REPOSITORY: 'owner/repo',
          PR_NUMBER: '7',
          SARIF_FILE: hostileSarif,
          SA_KIT_GITHUB_API: `http://127.0.0.1:${apiPort}`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (c) => (out += c.toString('utf8')));
      child.stderr.on('data', (c) => (out += c.toString('utf8')));
      child.on('close', (code) => resolvePromise({ code, out }));
    });
    const hostileBody = String(storedComment?.body ?? '');
    check(
      'P2-16.1: markdown-инъекции в сообщении/uri нейтрализованы',
      hostileRun.code === 0 &&
        !hostileBody.includes('`код`') &&
        hostileBody.includes('\\[клик\\]') &&
        !hostileBody.split('\n').some((l) => l.startsWith('# Внедрённый')),
      `code=${hostileRun.code} body=${hostileBody.split('\n').slice(0, 6).join(' | ')}`,
    );
  } finally {
    apiServer.close();
  }

  // F-91: checks.mjs создаёт/обновляет Check Run с батчами аннотаций ≤50.
  const runChecks = (sarifPath, apiPort, extraEnv = {}) =>
    new Promise((resolvePromise) => {
      const child = spawn(process.execPath, [join(repoRoot, 'scripts', 'checks.mjs')], {
        env: {
          ...process.env,
          GITHUB_TOKEN: 'test-token',
          GITHUB_REPOSITORY: 'owner/repo',
          GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567',
          SARIF_FILE: sarifPath,
          SA_KIT_GITHUB_API: `http://127.0.0.1:${apiPort}`,
          ...extraEnv,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (c) => (out += c.toString('utf8')));
      child.stderr.on('data', (c) => (out += c.toString('utf8')));
      child.on('close', (code) => resolvePromise({ code, out }));
    });

  const buildChecksSarif = (n) => ({
    runs: [
      {
        results: Array.from({ length: n }, (_, i) => ({
          ruleId: i === 0 ? 'SA-STR-001' : 'SA-STR-006',
          level: i % 7 === 0 ? 'error' : 'warning',
          message: {
            text:
              i === 0
                ? 'Ошибка `код` [x](https://e.example)\n# Заголовок'
                : `Нарушение номер ${i}`,
          },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: `spec/f${i % 5}.md` },
                region: { startLine: (i % 40) + 1, endLine: (i % 40) + 1 },
              },
            },
          ],
        })),
      },
    ],
  });

  const checksSarif = join(tmp, 'checks-test.sarif');
  writeFileSync(checksSarif, JSON.stringify(buildChecksSarif(120)), 'utf8');

  // Сценарий 1: check-run отсутствует → POST (батч 50), затем два PATCH (50, 20).
  const createRequests = [];
  const createServer = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c.toString('utf8')));
    req.on('end', () => {
      createRequests.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.method === 'GET') res.end(JSON.stringify({ check_runs: [] }));
      else if (req.method === 'POST') res.end(JSON.stringify({ id: 77 }));
      else res.end(JSON.stringify({}));
    });
  });
  await new Promise((r) => createServer.listen(0, '127.0.0.1', r));
  try {
    const port = createServer.address().port;
    const run = await runChecks(checksSarif, port);
    const parsed = createRequests.map((r) => ({
      method: r.method,
      url: r.url,
      json: r.body ? JSON.parse(r.body) : {},
    }));
    const writes = parsed.filter((r) => r.method === 'POST' || r.method === 'PATCH');
    const batchSizes = writes.map((r) => r.json.output?.annotations?.length ?? -1);
    const totalAnnotations = batchSizes.reduce((s, n) => s + Math.max(0, n), 0);
    const first = writes[0]?.json;
    check(
      'F-91.1: checks создаёт check-run (POST) и дозаписывает батчи ≤50 через PATCH',
      run.code === 0 &&
        writes[0]?.method === 'POST' &&
        writes.filter((w) => w.method === 'PATCH').length === 2 &&
        batchSizes.every((n) => n >= 0 && n <= 50) &&
        totalAnnotations === 120 &&
        first?.conclusion === 'failure' &&
        first?.head_sha?.length === 40,
      `code=${run.code} batches=${batchSizes.join(',')}`,
    );
    const firstAnno = first?.output?.annotations?.[0];
    check(
      'F-91.2: аннотации не содержат markdown-инъекций (переносы/бэктики/скобки экранированы)',
      typeof firstAnno?.message === 'string' &&
        !firstAnno.message.includes('\n') &&
        !firstAnno.message.includes('`') &&
        firstAnno.message.includes('\\[') &&
        firstAnno.path === 'spec/f0.md' &&
        firstAnno.annotation_level === 'failure',
      `msg=${String(firstAnno?.message).slice(0, 80)}`,
    );
  } finally {
    createServer.close();
  }

  // Сценарий 2: check-run уже существует → первый запрос на запись — PATCH, без POST.
  const updateRequests = [];
  const updateServer = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c.toString('utf8')));
    req.on('end', () => {
      updateRequests.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.method === 'GET') res.end(JSON.stringify({ check_runs: [{ id: 88 }] }));
      else res.end(JSON.stringify({}));
    });
  });
  await new Promise((r) => updateServer.listen(0, '127.0.0.1', r));
  try {
    const port = updateServer.address().port;
    const smallSarif = join(tmp, 'checks-update.sarif');
    writeFileSync(smallSarif, JSON.stringify(buildChecksSarif(3)), 'utf8');
    const run = await runChecks(smallSarif, port);
    const writes = updateRequests.filter((r) => r.method === 'POST' || r.method === 'PATCH');
    check(
      'F-91.1: существующий check-run обновляется (PATCH /check-runs/88), без POST',
      run.code === 0 &&
        writes.length === 1 &&
        writes[0]?.method === 'PATCH' &&
        writes[0]?.url.includes('/check-runs/88'),
      `writes=${writes.map((w) => `${w.method} ${w.url}`).join(' | ')}`,
    );
  } finally {
    updateServer.close();
  }

  // F-14: slack-notify отправляет итог в webhook локального стаба
  let slackBody = '';
  const slackServer = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c.toString('utf8')));
    req.on('end', () => {
      slackBody = body;
      if (String(req.url).includes('/slow')) {
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('ok');
        }, 1500);
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
  });
  await new Promise((resolvePromise) => slackServer.listen(0, '127.0.0.1', resolvePromise));
  try {
    const slackPort = slackServer.address().port;
    const sarifPath2 = join(tmp, 'slack-test.sarif');
    writeFileSync(
      sarifPath2,
      JSON.stringify({
        runs: [
          {
            results: [
              { ruleId: 'SA-STR-001', level: 'error', message: { text: 'Нет id' }, locations: [] },
              { ruleId: 'SA-STR-006', level: 'warning', message: { text: 'Туман' }, locations: [] },
            ],
          },
        ],
      }),
      'utf8',
    );
    const slackRun = await new Promise((resolvePromise) => {
      const child = spawn(process.execPath, [join(repoRoot, 'scripts', 'slack-notify.mjs')], {
        env: {
          ...process.env,
          SLACK_WEBHOOK_URL: `http://127.0.0.1:${slackPort}/hook`,
          SARIF_FILE: sarifPath2,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (c) => (out += c.toString('utf8')));
      child.stderr.on('data', (c) => (out += c.toString('utf8')));
      child.on('close', (code) => resolvePromise({ status: code, stdout: out, stderr: out }));
    });
    check(
      'F-14: slack-notify отправляет JSON с итогом в webhook',
      slackRun.status === 0 && slackBody.includes('нарушений 2') && slackBody.includes('error: 1'),
      `status=${slackRun.status} body=${slackBody.slice(0, 120)}`,
    );

    // P2-16.3: медленный webhook упирается в timeout, а не висит до таймаута джоба
    const slowRun = await new Promise((resolvePromise) => {
      const child = spawn(process.execPath, [join(repoRoot, 'scripts', 'slack-notify.mjs')], {
        env: {
          ...process.env,
          SLACK_WEBHOOK_URL: `http://127.0.0.1:${slackPort}/slow`,
          SARIF_FILE: sarifPath2,
          SA_KIT_SCRIPT_TIMEOUT_MS: '200',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (c) => (out += c.toString('utf8')));
      child.stderr.on('data', (c) => (out += c.toString('utf8')));
      child.on('close', (code) => resolvePromise({ status: code, out }));
    });
    check(
      'P2-16.3: slack-notify уважает timeout (AbortController)',
      slowRun.status === 1 && slowRun.out.includes('timeout'),
      `status=${slowRun.status} out=${slowRun.out.slice(0, 160)}`,
    );
  } finally {
    slackServer.close();
  }
} catch (err) {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(process.exitCode ? 'ACTION PHYSICAL TEST: FAIL' : 'ACTION PHYSICAL TEST: PASS');
process.exit(process.exitCode ?? 0);
