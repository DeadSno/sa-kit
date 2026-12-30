#!/usr/bin/env node
/**
 * Precision/recall эвристик SA-STR-006/017/018/019/020 на размеченном корпусе
 * spec/corpus/labeled.jsonl. Режимы: dictionaries.stemmed = false | true.
 * Использование: pnpm build && node scripts/corpus-eval.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cloneGroupsOf,
  DEFAULT_CONFIG,
  holdoutSplit,
  parsePromiseCsv,
  runStructural,
} from '../dist/index.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const corpusPath = join(repoRoot, 'spec', 'corpus', 'labeled.jsonl');
const items = readFileSync(corpusPath, 'utf8')
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));

// F-25.2: per-rule измерение расширено на ключевые правила, поддержанные harness
// (005/006/010/017/018/019/020/021/022/023/026/027/028/029/030/031/032/033). Мульти-лейблы: expect — строка/массив/null.
const RULES = [
  'SA-STR-005',
  'SA-STR-006',
  'SA-STR-010',
  'SA-STR-017',
  'SA-STR-018',
  'SA-STR-019',
  'SA-STR-020',
  'SA-STR-021',
  'SA-STR-022',
  'SA-STR-023',
  'SA-STR-026',
  'SA-STR-027',
  'SA-STR-028',
  'SA-STR-029',
  'SA-STR-030',
  'SA-STR-031',
  'SA-STR-032',
  'SA-STR-033',
  'SA-STR-034',
  'SA-STR-035',
  'SA-STR-036',
  'SA-STR-037',
  'SA-STR-038',
  'SA-STR-040',
  'SA-STR-041',
  'SA-STR-042',
  'SA-STR-044',
  'SA-STR-045',
  'SA-STR-046',
  'SA-STR-047',
  'SA-STR-048',
  'SA-STR-049',
  'SA-STR-050',
  'SA-STR-051',
  'SA-STR-052',
  'SA-STR-053',
  'SA-STR-054',
  'SA-STR-055',
  // P1-59.3: документные правила приоритетного внешнего сета.
  'SA-STR-009',
  'SA-STR-025',
];

function expectedSet(item) {
  if (item.expect === null || item.expect === undefined) return new Set();
  return new Set(Array.isArray(item.expect) ? item.expect : [item.expect]);
}

function docFor(item) {
  const section = item.section ? `\n\n## ${item.section}\n` : '\n';
  const status = item.status ?? 'draft';
  const fmExtra = `${item.supersedes ? `supersedes: ${item.supersedes}\n` : ''}${item.fm ? `${Object.entries(item.fm).map(([k, v]) => `${k}: ${v}\n`).join('')}` : ''}`;
  const triad =
    item.noTriad === true
      ? ''
      : 'Как пользователь, я хочу действие, чтобы была польза.\n\n';
  const ac = item.acceptance ?? '- AC1: Отвечает за 2 секунды.';
  // Триада — в преамбуле до первого подзаголовка (формулировочная область SA-STR-005).
  return `---\nid: ${item.idOverride ?? 'US-900'}\ntype: ${item.type ?? 'user-story'}\ntitle: T\nstatus: ${status}\n${fmExtra}---\n\n# T\n\n${triad}${section}\n${item.text}\n\n## Критерии приёмки\n\n${ac}\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
}

function evaluate(subset, stemmed, useRawDocument = false) {
  const base = structuredClone(DEFAULT_CONFIG);
  base.dictionaries.stemmed = stemmed;
  const stats = new Map(RULES.map((r) => [r, { tp: 0, fp: 0, fn: 0 }]));
  const misses = [];
  for (const item of subset) {
    const config = structuredClone(base);
    config.ears.enabled = item.ears === true;
    if (item.glossary) config.glossary = item.glossary;
    if (item.requireBusinessGoal) config.requirements.requireBusinessGoal = true;
    if (item.requireScenarioAspects) config.requirements.requireScenarioAspects = true;
    if (item.requireScenarioBranches) config.requirements.requireScenarioBranches = true;
    const inputs =
      useRawDocument && Array.isArray(item.documents)
        ? item.documents.map((src, i) => ({ path: `ext${i + 1}.md`, source: src }))
        : [
            {
              path: 'corpus.md',
              source:
                useRawDocument && typeof item.document === 'string'
                  ? item.document
                  : docFor(item),
            },
          ];
    const report = runStructural(inputs, config);
    const predicted = new Set(
      (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId).filter((r) => RULES.includes(r)),
    );
    const expected = expectedSet(item);
    for (const rule of RULES) {
      const s = stats.get(rule);
      const isPred = predicted.has(rule);
      const isExp = expected.has(rule);
      if (isPred && isExp) s.tp++;
      else if (isPred && !isExp) s.fp++;
      else if (!isPred && isExp) s.fn++;
    }
    const unexpected = [...predicted].filter((r) => !expected.has(r));
    const missing = [...expected].filter((r) => !predicted.has(r));
    if (unexpected.length > 0 || missing.length > 0) {
      misses.push({
        id: item.id,
        expect: [...expected],
        predicted: [...predicted],
        missing,
        unexpected,
      });
    }
  }
  return { stats, misses };
}

function fmtPercent(num, den) {
  return den === 0 ? '—' : `${Math.round((num / den) * 100)}%`;
}

const args = process.argv.slice(2);
function hasFlag(name) {
  return args.includes(name);
}
// P2-73: явно переданные опции не должны молча игнорироваться при опечатке.
function optionValue(name) {
  const idx = args.indexOf(name);
  if (idx >= 0) {
    const value = args[idx + 1];
    if (value === undefined || value.startsWith('--')) {
      console.error(`corpus-eval: для ${name} требуется значение`);
      process.exit(2);
    }
    return value;
  }
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq !== undefined) {
    const value = eq.slice(name.length + 1);
    if (!value) {
      console.error(`corpus-eval: для ${name} требуется значение`);
      process.exit(2);
    }
    return value;
  }
  return undefined;
}
function percentFlag(name) {
  const raw = optionValue(name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    console.error(`corpus-eval: ${name} должен быть числом 0..100, получено "${raw}"`);
    process.exit(2);
  }
  return n;
}

// P2-36.2 (остаток): группы одинаковых текстов — не независимые наблюдения корпуса.
if (hasFlag('--clone-groups')) {
  const groups = cloneGroupsOf(items);
  const records = groups.reduce((sum, g) => sum + g.ids.length, 0);
  console.log(
    `## Clone groups (P2-36.2): групп=${groups.length}, записей=${records}, кейсов всего=${items.length}`,
  );
  for (const g of groups) {
    console.log(
      `- n=${g.ids.length} ids=${g.ids.join(',')} expects=[${g.expects.join(', ')}] text=${JSON.stringify(g.text.slice(0, 80))}`,
    );
  }
  console.log('');
}
const failPrecision = percentFlag('--fail-under-precision');
const failRecall = percentFlag('--fail-under-recall');
let gateFailed = false;

// P1-60: фиксированное dev/test-разбиение основного корпуса ДО evaluate/донастройки.
// dev используется для гейта и выбора эвристик; test публикуется отдельно и в гейте не участвует.
const holdout = holdoutSplit(items, 0.7);
console.log(
  `Hold-out (P1-60): dev=${holdout.dev.length}, test=${holdout.test.length} (sha256(text), devRatio=0.7); гейт считается по dev, test — только отчёт`,
);
console.log('');

for (const stemmed of [false, true]) {
  for (const [splitName, splitRows] of [
    ['dev', holdout.dev],
    ['test', holdout.test],
  ]) {
    const { stats, misses } = evaluate(splitRows, stemmed);
    console.log(`### ${splitName} stemmed=${stemmed}`);
    console.log('');
    console.log('| Правило | TP | FP | FN | Precision | Recall |');
    console.log('|---|---:|---:|---:|---:|---:|');
    let totTp = 0;
    let totFp = 0;
    let totFn = 0;
    for (const rule of RULES) {
      const s = stats.get(rule);
      totTp += s.tp;
      totFp += s.fp;
      totFn += s.fn;
      console.log(
        `| ${rule} | ${s.tp} | ${s.fp} | ${s.fn} | ${fmtPercent(s.tp, s.tp + s.fp)} | ${fmtPercent(s.tp, s.tp + s.fn)} |`,
      );
    }
    console.log(
      `| **Micro** | ${totTp} | ${totFp} | ${totFn} | ${fmtPercent(totTp, totTp + totFp)} | ${fmtPercent(totTp, totTp + totFn)} |`,
    );
    // Гейт (P2-8/F-25.2/P1-60) применяется только к dev в production-режиме stemmed=true.
    if (splitName === 'dev' && stemmed === true) {
      const precision = totTp + totFp === 0 ? 100 : (totTp / (totTp + totFp)) * 100;
      const recall = totTp + totFn === 0 ? 100 : (totTp / (totTp + totFn)) * 100;
      if (failPrecision !== undefined && precision < failPrecision) {
        console.error(`corpus-eval: dev micro precision ${precision.toFixed(1)}% < ${failPrecision}%`);
        gateFailed = true;
      }
      if (failRecall !== undefined && recall < failRecall) {
        console.error(`corpus-eval: dev micro recall ${recall.toFixed(1)}% < ${failRecall}%`);
        gateFailed = true;
      }
      for (const rule of RULES) {
        const s = stats.get(rule);
        const pDen = s.tp + s.fp;
        const rDen = s.tp + s.fn;
        if (failPrecision !== undefined && pDen > 0) {
          const p = (s.tp / pDen) * 100;
          if (p < failPrecision) {
            console.error(`corpus-eval: dev ${rule} precision ${p.toFixed(1)}% < ${failPrecision}%`);
            gateFailed = true;
          }
        }
        if (failRecall !== undefined && rDen > 0) {
          const r = (s.tp / rDen) * 100;
          if (r < failRecall) {
            console.error(`corpus-eval: dev ${rule} recall ${r.toFixed(1)}% < ${failRecall}%`);
            gateFailed = true;
          }
        }
      }
    }
    console.log('');
    if (misses.length) {
      console.log(`Ошибки (${splitName}, ${misses.length}):`);
      for (const m of misses) {
        console.log(`- ${m.id}: expected=${m.expect ?? 'null'} predicted=[${m.predicted.join(', ')}]`);
      }
      console.log('');
    }
  }
}

// P1-59.2: внешний размеченный сет (включая правила 009/021/025/030/034/035),
// провенанс честно указывается в поле source; отчёт информационный, в dev-гейт не входит.
const externalLabeledPath = optionValue('--external-labeled');
if (externalLabeledPath !== undefined) {
  const abs = resolve(externalLabeledPath);
  if (!existsSync(abs)) {
    console.error(`corpus-eval: внешний размеченный файл не найден: ${abs}`);
    process.exit(2);
  }
  const extItems = readFileSync(abs, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
  const { stats } = evaluate(extItems, true, true);
  console.log(`## Внешний размеченный сет (P1-59.2): кейсов=${extItems.length}`);
  console.log('');
  console.log('| Правило | TP | FP | FN | Precision | Recall |');
  console.log('|---|---:|---:|---:|---:|---:|');
  for (const rule of RULES) {
    const s = stats.get(rule);
    if (s.tp + s.fp + s.fn === 0) continue;
    console.log(
      `| ${rule} | ${s.tp} | ${s.fp} | ${s.fn} | ${fmtPercent(s.tp, s.tp + s.fp)} | ${fmtPercent(s.tp, s.tp + s.fn)} |`,
    );
  }
  console.log('');
  console.log('Примечание: нижняя граница recall (разметка не покрывает все правила); не сертификация.');
  console.log('');
}

// P2-36: независимый внешний корпус ReqEval (NLP4RE 2020, CC BY 4.0) —
// аннотация неоднозначных местоимений, не используется для обучения sa-kit.
// Путь к клону https://github.com/frieden84/nlp4re-reqeval (или каталог с data/*.tsv).
const reqEvalArg = optionValue('--reqeval-dir');
const reqEvalDir = reqEvalArg
  ? resolve(reqEvalArg)
  : join(repoRoot, '..', 'nlp4re-reqeval');
const reqEvalFiles = ['data/training.tsv', 'data/test.tsv']
  .map((rel) => join(reqEvalDir, rel))
  .filter((p) => existsSync(p));
if (reqEvalArg !== undefined) {
  if (!existsSync(reqEvalDir)) {
    console.error(`corpus-eval: каталог ReqEval не найден: ${reqEvalDir}`);
    process.exit(2);
  }
  if (reqEvalFiles.length === 0) {
    console.error(
      `corpus-eval: в каталоге ReqEval нет data/training.tsv или data/test.tsv: ${reqEvalDir}`,
    );
    process.exit(2);
  }
}
if (reqEvalFiles.length === 0) {
  console.log(
    'Внешний корпус ReqEval не найден (--reqeval-dir <path-to-nlp4re-reqeval>); внешний гейт пропущен.',
  );
} else {
  const config = structuredClone(DEFAULT_CONFIG);
  config.dictionaries.languages = ['en'];
  const rows = reqEvalFiles.flatMap((file) =>
    readFileSync(file, 'utf8')
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.split('\t'))
      .filter((cols) => cols.length >= 3 && (cols[2] === 'NOCUOUS' || cols[2] === 'INNOCUOUS'))
      .map((cols) => ({
        id: `${cols[0]}`,
        text: cols[1].replaceAll(/<\/?referential>/g, ''),
        nocuous: cols[2] === 'NOCUOUS',
      })),
  );
  const reported = new Set();
  let tp = 0;
  let fp = 0;
  let fn = 0;
  const misses = [];
  for (const row of rows) {
    // Несколько строк ReqEval referential на одну и ту же фразу дедуплицируем:
    // если хоть одна разметка NOCUOUS — предложение неоднозначно.
    const report = runStructural([{ path: 'external.md', source: row.text }], config);
    const hit = report.files[0]?.diagnostics.some((d) => d.ruleId === 'SA-STR-018') ?? false;
    const key = `${row.text}|${row.nocuous}`;
    if (reported.has(key)) continue;
    reported.add(key);
    if (hit && row.nocuous) tp++;
    else if (hit && !row.nocuous) {
      fp++;
      misses.push(`FP ${row.id}`);
    } else if (!hit && row.nocuous) {
      fn++;
      misses.push(`FN ${row.id}`);
    }
  }
  const p = fmtPercent(tp, tp + fp);
  const r = fmtPercent(tp, tp + fn);
  console.log(`## ReqEval (внешний, 018: местоимение в начале, ${rows.length} разметок)`);
  console.log(`TP=${tp} FP=${fp} FN=${fn} Precision=${p} Recall=${r}`);
  if (misses.length) console.log(`Ошибки ReqEval (${misses.length}): ${misses.slice(0, 12).join(', ')}`);
  // Информационный отчёт без провала основного гейта: 018 намеренно узкое правило
  // (только местоимение в начале предложения), тогда как ReqEval размечает любой
  // неоднозначный announces в предложении.
}

// P2-36: независимый размеченный корпус INCOSE (Zenodo 18771450, CC BY 4.0, 2026-02-25) —
// original_requirements.csv с бинарными метками нарушений INCOSE GtWR v4 (R01…R38).
// Маппинг на правила sa-kit намеренно консервативный/приблизительный: определения
// INCOSE шире (например R07&08 включает escape clauses, R18 — любой «and»), поэтому
// это информационный отчёт о границах покрытия, а не строгий per-rule gate.
const incoseArg = optionValue('--incose-csv');
const INCOSE_MAP = {
  'R07&08': 'SA-STR-006', // vague terms + escape clauses → словари туманных слов (EN)
  // R09/R26/R32 сюда не маппим: широкий словарь 006 даёт на них P=4–11% (FP от всех
  // прочих туманных слов) — такая метрика вводит в заблуждение; R09-фразы при этом
  // уже входят в словарь и покрываются R07&08-метрикой выше.
  // R19 (combinators: любой and/or, включая перечисления) не маппим на 017: правило
  // ловит только двусмысленную конструкцию «и/или», а не обычные союзы (TP=0).
  R10: 'SA-STR-031', // superfluous infinitives → be able/capable/try to (SA-STR-031)
  R16: 'SA-STR-032', // negative statements → shall not / never (SA-STR-032)
  R35: 'SA-STR-033', // indefinite temporal dependencies → as soon as possible / immediately
  R24: 'SA-STR-018', // pronouns → местоимение в начале предложения
  R33: 'SA-STR-030', // range of values → единица без допуска
  R18: 'SA-STR-028', // single thought → составное требование (только ≥2 модальности)
};
if (incoseArg !== undefined) {
  const incosePath = resolve(incoseArg);
  if (!existsSync(incosePath)) {
    console.error(`corpus-eval: файл INCOSE CSV не найден: ${incosePath}`);
    process.exit(2);
  }
  const raw = readFileSync(incosePath, 'utf8').trim().split(/\r?\n/);
  const header = raw[0].split(',');
  const config = structuredClone(DEFAULT_CONFIG);
  config.dictionaries.languages = ['en'];
  const rows = raw.slice(1).map((line) => {
    // CSV с кавычками: минимальный парсер для полей id,text и меток 0/1.
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = !quoted;
      } else if (ch === ',' && !quoted) {
        cells.push(cur);
        cur = '';
      } else cur += ch;
    }
    cells.push(cur);
    return cells;
  });
  // P2-36.2: hold-out протокол — разбиение фиксируется sha256(текст) ДО донастройки;
  // dev (70%) и test (30%) считаются и публикуются раздельно.
  const incoseRows = rows
    .map((cells) => ({
      cells,
      text: (cells[header.indexOf('text')] ?? '').trim(),
    }))
    .filter((r) => r.text);
  const holdout = holdoutSplit(incoseRows, 0.7);
  console.log('## INCOSE GtWR v4 (внешний, приблизительный маппинг)');
  console.log(`Hold-out (P2-36.2): dev=${holdout.dev.length}, test=${holdout.test.length} (sha256(text), devRatio=0.7)`);
  for (const [splitName, splitRows] of [
    ['dev', holdout.dev],
    ['test', holdout.test],
  ]) {
    console.log(`### INCOSE ${splitName}`);
    for (const [col, rule] of Object.entries(INCOSE_MAP)) {
      const ci = header.indexOf(col);
      if (ci < 0) continue;
      let tp = 0;
      let fp = 0;
      let fn = 0;
      for (const { cells, text } of splitRows) {
        if (cells[ci] === undefined) continue;
        const expected = cells[ci] === '1';
        const report = runStructural([{ path: 'incose.md', source: text }], config);
        const predicted =
          report.files[0]?.diagnostics.some((d) => d.ruleId === rule) ?? false;
        if (predicted && expected) tp++;
        else if (predicted && !expected) fp++;
        else if (!predicted && expected) fn++;
      }
      console.log(
        `${col} → ${rule}: TP=${tp} FP=${fp} FN=${fn} Precision=${fmtPercent(tp, tp + fp)} Recall=${fmtPercent(tp, tp + fn)}`,
      );
    }
  }
}

// P2-36.1/F-33.1: третий независимый корпус PROMISE_exp (Lima et al., SBES 2019) —
// 969 требований из 47 проектов с разметкой F/PE/A/SE/...; информационный отчёт
// без провала основного gate: маппинг приблизительный (не все NFR имеют числовой порог).
const promiseArg = optionValue('--promise-csv');
if (promiseArg !== undefined) {
  const promisePath = resolve(promiseArg);
  if (!existsSync(promisePath)) {
    console.error(`corpus-eval: файл PROMISE CSV не найден: ${promisePath}`);
    process.exit(2);
  }
  const rows = parsePromiseCsv(readFileSync(promisePath, 'utf8'));
  const config = structuredClone(DEFAULT_CONFIG);
  config.dictionaries.languages = ['en'];
  const evaluatePromise = (splitRows) => {
    const out = { nfr: 0, func: 0, tp: 0, fp: 0, fn: 0, d30: 0, d6: 0, byRule: {} };
    for (const row of splitRows) {
      const isNfr = row.cls !== 'F';
      const src = `---\nid: ${isNfr ? 'NFR-001' : 'FR-001'}\ntype: ${isNfr ? 'nfr' : 'prd'}\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Формулировка\n\n${row.text}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
      const diags = (runStructural([{ path: 'promise.md', source: src }], config).files[0]?.diagnostics ?? []).map(
        (d) => d.ruleId,
      );
      const hit034 = diags.includes('SA-STR-034');
      if (isNfr) out.nfr++;
      else out.func++;
      if (hit034 && isNfr) out.tp++;
      else if (hit034 && !isNfr) out.fp++;
      else if (!hit034 && isNfr) out.fn++;
      if (diags.includes('SA-STR-030')) out.d30++;
      if (diags.includes('SA-STR-006')) out.d6++;
      for (const ruleId of new Set(diags.filter((id) => id.startsWith('SA-STR-')))) {
        out.byRule[ruleId] = (out.byRule[ruleId] ?? 0) + 1;
      }
    }
    return out;
  };
  const holdout = holdoutSplit(rows, 0.7);
  console.log('## PROMISE_exp (внешний, информационный; SA-STR-034 ~ NFR-измеримость)');
  console.log(`Hold-out (P2-36.2): dev=${holdout.dev.length}, test=${holdout.test.length}`);
  let allStats = null;
  for (const [name, splitRows] of [
    ['all', rows],
    ['dev', holdout.dev],
    ['test', holdout.test],
  ]) {
    const s = evaluatePromise(splitRows);
    if (name === 'all') allStats = s;
    console.log(
      `### PROMISE ${name}: NFR=${s.nfr} F=${s.func} | SA-STR-034 TP=${s.tp} FP=${s.fp} FN=${s.fn} P=${fmtPercent(s.tp, s.tp + s.fp)} R=${fmtPercent(s.tp, s.tp + s.fn)} | справочно 030=${s.d30} 006=${s.d6}`,
    );
  }
  // F-33.4: внешний профиль частот срабатываний Structural-правил (проверка на массовые FP).
  const profile = Object.entries(allStats?.byRule ?? {})
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, n]) => `${id}=${n}`)
    .join(', ');
  console.log(`### PROMISE профиль Structural-правил (969 req): ${profile || '—'}`);
  console.log(
    'Примечание: маппинг приблизительный — не каждый NFR из PROMISE_exp содержит числовой порог; частота срабатываний правил не является precision/recall (внешняя разметка не покрывает Structural-правила), метрика не gate и не сертификация.',
  );
  console.log('');
}

if (gateFailed) process.exit(1);
