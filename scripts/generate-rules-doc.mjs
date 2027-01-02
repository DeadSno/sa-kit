#!/usr/bin/env node
/**
 * P2-126.1/F-83: генератор docs/RULES.md и структурированного каталога
 * src/core/rules/catalog-data.ts из реестра правил (listRuleDefinitions /
 * SEMANTIC_RULES) и размеченных фикстур корпуса.
 * Примеры для правил, которых нет в корпусе, заданы в CURATED и проверяются
 * физическим прогоном runStructural при генерации.
 * Использование: npm run build && node scripts/generate-rules-doc.mjs
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  RULES_DOC_BASE,
  SEMANTIC_RULES,
  listRuleDefinitions,
  runStructural,
  translateRuleTitle,
} from '../dist/index.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const corpus = ['labeled', 'external-labeled'].flatMap((name) =>
  readFileSync(join(repoRoot, 'spec', 'corpus', `${name}.jsonl`), 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => ({ ...JSON.parse(line), corpusName: name })),
);

/** Те же сборка документа и конфиг, что в scripts/corpus-eval.mjs. */
function docFor(item) {
  const section = item.section ? `\n\n## ${item.section}\n` : '\n';
  const status = item.status ?? 'draft';
  const fmExtra = `${item.supersedes ? `supersedes: ${item.supersedes}\n` : ''}${
    item.fm
      ? `${Object.entries(item.fm)
          .map(([k, v]) => `${k}: ${v}\n`)
          .join('')}`
      : ''
  }`;
  const triad =
    item.noTriad === true ? '' : 'Как пользователь, я хочу действие, чтобы была польза.\n\n';
  const ac = item.acceptance ?? '- AC1: Отвечает за 2 секунды.';
  return `---\nid: ${item.idOverride ?? 'US-900'}\ntype: ${item.type ?? 'user-story'}\ntitle: T\nstatus: ${status}\n${fmExtra}---\n\n# T\n\n${triad}${section}\n${item.text}\n\n## Критерии приёмки\n\n${ac}\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
}
function configFor(item) {
  const c = structuredClone(DEFAULT_CONFIG);
  c.ears.enabled = item.ears === true;
  if (item.glossary) c.glossary = item.glossary;
  if (item.requireBusinessGoal) c.requirements.requireBusinessGoal = true;
  if (item.requireScenarioAspects) c.requirements.requireScenarioAspects = true;
  if (item.requireScenarioBranches) c.requirements.requireScenarioBranches = true;
  return c;
}
function inputsFor(item) {
  return Array.isArray(item.documents)
    ? item.documents.map((src, i) => ({ path: `ext${i + 1}.md`, source: src }))
    : [
        {
          path: 'corpus.md',
          source: typeof item.document === 'string' ? item.document : docFor(item),
        },
      ];
}

const evaluated = corpus.map((item) => {
  const report = runStructural(inputsFor(item), configFor(item));
  const predicted = new Set((report.files[0]?.diagnostics ?? []).map((d) => d.ruleId));
  const expected = item.expect == null ? [] : Array.isArray(item.expect) ? item.expect : [item.expect];
  return { item, predicted, expected };
});
const clean = evaluated.filter((e) => e.expected.length === 0 && e.predicted.size === 0);

/** Дополнительные конфиг-ключи, влияющие на правило (помимо базового rules[id]). */
const CONFIG_KEYS = {
  'SA-STR-006': ['dictionaries.stemmed', 'dictionaries.languages', 'dictionaries.allow', 'dictionaries.extra'],
  'SA-STR-015': ['ids.pathConvention'],
  'SA-STR-018': ['dictionaries.posAdapter'],
  'SA-STR-023': ['statuses'],
  'SA-STR-025': ['thresholds.embeddingDedup: "hash"'],
  'SA-STR-026': ['ears.enabled'],
  'SA-STR-027': ['ears.enabled'],
  'SA-STR-029': ['glossary.terms[].forbidden'],
  'SA-STR-038': ['glossary.requireDefinitions'],
  'SA-STR-043': ['requirements.paraphraseContradictions'],
  'SA-STR-047': ['requirements.requireBusinessGoal'],
  'SA-STR-051': ['requirements.requireScenarioAspects'],
  'SA-STR-054': ['requirements.requireScenarioBranches'],
  'SA-STR-056': ['requirements.requireAcBoundaries'],
};

const doc = (opts = {}) => {
  const {
    id = 'FR-001',
    type = 'prd',
    fmExtra = '',
    body = 'Система должна сохранять заявку не позднее чем за ≤ 2 с.',
    ac = '- AC1: Заявка сохраняется за ≤ 2 с.',
    negative = 'При ошибке система показывает сообщение об ошибке.',
    h1 = true,
    acHeading = true,
    negativeHeading = true,
  } = opts;
  return `---
id: ${id}
type: ${type}
title: Заявка
status: draft
${fmExtra}---

${h1 ? '# Заявка\n\n' : ''}## Формулировка

${body}

${acHeading ? `## Критерии приёмки\n\n${ac}\n\n` : ''}${
    negativeHeading ? `## Негативный сценарий\n\n${negative}\n` : ''
  }`;
};

const GOOD_DOC = doc();
const pairDoc = (id, body) =>
  doc({
    id,
    body,
    ac: '- AC1: за 2 с.',
    negative: '',
    negativeHeading: false,
  });

/** Верифицируемые примеры для правил, не покрытых размеченным корпусом. */
const CURATED = {
  'SA-STR-001': {
    bad: [GOOD_DOC.replace('id: FR-001\n', '')],
    good: [GOOD_DOC],
  },
  'SA-STR-002': {
    bad: [doc({ id: 'BAD-001' })],
    good: [GOOD_DOC],
  },
  'SA-STR-003': {
    bad: [GOOD_DOC, GOOD_DOC],
    badPaths: ['FR-001.md', 'copy.md'],
    good: [GOOD_DOC, GOOD_DOC.replaceAll('FR-001', 'FR-002')],
    goodPaths: ['FR-001.md', 'FR-002.md'],
  },
  'SA-STR-004': {
    bad: [
      `---
id: FR-001
type: prd
---

# Заявка

## Формулировка

Система должна сохранять заявку не позднее чем за ≤ 2 с.

## Критерии приёмки

- AC1: Заявка сохраняется за ≤ 2 с.

## Негативный сценарий

При ошибке система показывает сообщение об ошибке.
`,
    ],
    good: [GOOD_DOC],
  },
  'SA-STR-007': {
    bad: [doc({ acHeading: false })],
    good: [GOOD_DOC],
  },
  'SA-STR-008': {
    bad: [doc({ ac: 'Каждый запрос проверяется вручную.' })],
    good: [GOOD_DOC],
  },
  'SA-STR-011': {
    bad: [doc({ body: 'Система должна показывать [схему](missing-schema.md) при ошибке.' })],
    good: [GOOD_DOC],
  },
  'SA-STR-013': {
    bad: [
      `---
id: FR-001
type: [prd
---

# Заявка

## Формулировка

Система должна сохранять заявку не позднее чем за ≤ 2 с.

## Критерии приёмки

- AC1: Заявка сохраняется за ≤ 2 с.

## Негативный сценарий

При ошибке система показывает сообщение об ошибке.
`,
    ],
    good: [GOOD_DOC],
  },
  'SA-STR-014': {
    bad: [doc({ h1: false })],
    good: [GOOD_DOC],
  },
  'SA-STR-015': {
    bad: [GOOD_DOC],
    badPaths: ['notes.md'],
    config: { ids: { pathConvention: true } },
    good: [GOOD_DOC],
    goodPaths: ['FR-001.md'],
    goodConfig: { ids: { pathConvention: true } },
  },
  'SA-STR-016': {
    bad: [doc({ type: 'unknown-type' })],
    good: [GOOD_DOC],
  },
  'SA-STR-024': {
    bad: [GOOD_DOC],
    opts: { traceRequirementIds: [] },
    good: [GOOD_DOC],
    goodOpts: { traceRequirementIds: ['FR-001'] },
  },
  'SA-STR-036': {
    bad: [GOOD_DOC],
    opts: { traceCoveredAcIds: [] },
    good: [GOOD_DOC],
    goodOpts: { traceCoveredAcIds: ['FR-001.AC1'] },
  },
  'SA-STR-039': {
    bad: [
      pairDoc('FR-01', 'Система должна сохранять журнал входов в базу данных.'),
      pairDoc('FR-02', 'Система не должна сохранять журнал входов в базу данных.'),
    ],
    badPaths: ['a.md', 'b.md'],
    good: [
      pairDoc('FR-01', 'Система должна сохранять журнал входов в базу данных.'),
      pairDoc('FR-02', 'Система должна сохранять журнал входов в базу данных.'),
    ],
    goodPaths: ['a.md', 'b.md'],
  },
  'SA-STR-043': {
    bad: [
      pairDoc('FR-01', 'Система должна отвечать от 2 до 5 секунд.'),
      pairDoc('FR-02', 'Система должна отвечать от 3 до 5 секунд.'),
    ],
    badPaths: ['a.md', 'b.md'],
    good: [
      pairDoc('FR-01', 'Система должна отвечать от 2 до 5 секунд.'),
      pairDoc('FR-02', 'Система должна отвечать от 2000 до 5000 мс.'),
    ],
    goodPaths: ['a.md', 'b.md'],
  },
  'SA-STR-056': {
    bad: [doc({ ac: '- AC1: Система принимает не более 100 запросов в секунду.' })],
    config: { requirements: { requireAcBoundaries: true } },
    good: [
      doc({
        negative:
          'При превышении лимита система отказывает в сохранении и показывает сообщение об ошибке.',
      }),
    ],
    goodConfig: { requirements: { requireAcBoundaries: true } },
  },
  'SA-STR-057': {
    bad: [
      doc({ id: 'FR-001', body: 'Система должна отвечать не менее чем за 100 мс.' }),
      doc({ id: 'FR-002', body: 'Система должна отвечать не более чем за 50 мс.' }),
    ],
    badPaths: ['a.md', 'b.md'],
    good: [
      doc({ id: 'FR-001', body: 'Система должна отвечать не менее чем за 100 мс.' }),
      doc({ id: 'FR-002', body: 'Система должна отвечать не более чем за 500 мс.' }),
    ],
    goodPaths: ['a.md', 'b.md'],
  },
  'SA-STR-058': {
    bad: [doc({ body: 'Время ответа: p50 ≤ 500 мс, p95 ≤ 100 мс, p99 ≤ 50 мс.' })],
    good: [doc({ body: 'Время ответа: p50 ≤ 100 мс, p95 ≤ 500 мс, p99 ≤ 1000 мс.' })],
  },
  'SA-STR-059': {
    config: { numeric: { checkCompoundUnits: true } },
    goodConfig: { numeric: { checkCompoundUnits: true } },
    bad: [
      doc({
        id: 'NFR-001',
        type: 'nfr',
        body: 'Пропускная способность не менее 100 мс/с при нагрузке 1000 RPS.',
        ac: '- AC1: Пропускная способность не менее 100 мс/с.',
      }),
    ],
    good: [
      doc({
        id: 'NFR-001',
        type: 'nfr',
        body: 'Пропускная способность не менее 100 МБ/с при нагрузке 1000 RPS.',
        ac: '- AC1: Пропускная способность не менее 100 МБ/с.',
      }),
    ],
  },
};

/** Иллюстративные примеры для семантических правил (проверяются host-моделью, не runStructural). */
const SEMANTIC_EXAMPLES = {
  'SA-SEM-001': {
    bad: 'Система обрабатывает заявку быстро или в течение рабочего дня, по усмотрению оператора.',
    good: 'Система сохраняет заявку в течение 2 с после подтверждения пользователем.',
  },
  'SA-SEM-002': {
    bad: 'AC1: Заявка отклоняется при сумме > 10000 ₽; в описании: заявка одобряется при любой сумме.',
    good: 'AC1: Заявка отклоняется при сумме > 10000 ₽; описание: заявки свыше 10000 ₽ требуют согласования.',
  },
  'SA-SEM-003': {
    bad: 'Пользователь должен иметь удобный интерфейс.',
    good: 'Интерфейс показывает статус заявки не позднее чем через 2 с.',
  },
  'SA-SEM-004': {
    bad: 'При ошибке система завершает работу.',
    good: 'При тайм-ауте система повторяет запрос до 3 раз и показывает сообщение об ошибке.',
  },
  'SA-SEM-005': {
    bad: 'Система обрабатывает 1 млн заявок за 1 с на одном сервере.',
    good: 'Система обрабатывает до 100 заявок в секунду на кластере из 4 узлов.',
  },
  'SA-SEM-006': {
    bad: 'FR-01: сессия пользователя истекает через 15 мин; FR-02: сессия пользователя действует 60 мин.',
    good: 'FR-01 и FR-02: сессия пользователя истекает через 15 мин при отсутствии активности.',
  },
  'SA-SEM-007': {
    bad: 'Система должна использовать Kafka для сохранения заявок.',
    good: 'Система должна сохранять заявку и возвращать подтверждение не позднее чем за 2 с.',
  },
};

function makeConfig(overrides) {
  const c = structuredClone(DEFAULT_CONFIG);
  if (overrides) {
    for (const [section, values] of Object.entries(overrides)) {
      c[section] = { ...(c[section] ?? {}), ...values };
    }
  }
  return c;
}
function filesOf(sources, paths) {
  return sources.map((source, i) => ({
    path: paths?.[i] ?? `FR-${String(i + 1).padStart(3, '0')}.md`,
    source,
  }));
}
function fence(text) {
  const marker = text.includes('```') ? '~~~~' : '```';
  return `${marker}text\n${text.trimEnd()}\n${marker}`;
}
function labelFiles(files) {
  return files
    .map((f, i) =>
      files.length > 1 || f.path !== 'FR-001.md' ? `# ${f.path}\n${f.source.trimEnd()}` : f.source.trimEnd(),
    )
    .join('\n\n---\n\n');
}

function verifyCurated(id, entry) {
  const badFiles = filesOf(entry.bad, entry.badPaths);
  const badReport = runStructural(badFiles, makeConfig(entry.config), entry.opts);
  const badRules = badReport.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId));
  if (!badRules.includes(id)) {
    throw new Error(`CURATED bad для ${id} не вызвал правило; получено: ${badRules.join(', ') || 'нет'}`);
  }
  const goodFiles = filesOf(entry.good, entry.goodPaths);
  const goodReport = runStructural(goodFiles, makeConfig(entry.goodConfig), entry.goodOpts);
  const goodRules = goodReport.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId));
  if (goodRules.includes(id)) {
    throw new Error(`CURATED good для ${id} всё ещё вызывает правило`);
  }
}

const structural = listRuleDefinitions();
const semantic = SEMANTIC_RULES.map((r) => ({
  id: r.id,
  title: r.title,
  defaultSeverity: 'warn',
  configKey: 'semantic.mode',
  semantic: true,
}));

const fmtSource = (source) =>
  source
    .replace(/(labeled|external-labeled)\.jsonl/, '`$1.jsonl`')
    .replace('runStructural', '`runStructural`');

const catalog = [];
const sections = [];
for (const r of [...structural, ...semantic]) {
  if (!r.semantic && !CURATED[r.id]) {
    const bad = evaluated.find((e) => e.expected.includes(r.id) && e.predicted.has(r.id));
    if (!bad) throw new Error(`нет примера bad для ${r.id}: добавьте в CURATED`);
  }
  if (!r.semantic && CURATED[r.id]) verifyCurated(r.id, CURATED[r.id]);

  const extraKeys = CONFIG_KEYS[r.id] ?? [];
  const configKey = r.semantic ? 'semantic.mode' : `rules["${r.id}"]`;
  const configKeys = [
    r.semantic ? `\`${configKey}\`` : `\`${configKey}\` (\`"off" | "warn" | "error"\`)`,
    ...extraKeys.map((k) => `\`${k}\``),
  ];
  const anchor = r.id.toLowerCase();
  let badEx;
  let goodEx;
  if (r.semantic) {
    const ex = SEMANTIC_EXAMPLES[r.id];
    badEx = { text: ex.bad, source: 'иллюстрация' };
    goodEx = { text: ex.good, source: 'иллюстрация' };
  } else if (CURATED[r.id]) {
    const entry = CURATED[r.id];
    badEx = {
      text: labelFiles(filesOf(entry.bad, entry.badPaths)),
      source: 'верифицированный прогон runStructural',
    };
    goodEx = {
      text: labelFiles(filesOf(entry.good, entry.goodPaths)),
      source: 'верифицированный прогон runStructural',
    };
  } else {
    const bad = evaluated.find((e) => e.expected.includes(r.id) && e.predicted.has(r.id));
    const sameSection = clean.find((e) => e.item.section === bad.item.section);
    const good = sameSection ?? clean[0];
    badEx = {
      text: bad.item.text || (inputsFor(bad.item)[0]?.source ?? ''),
      source: bad.item.text
        ? `корпус ${bad.item.corpusName}.jsonl, кейс ${bad.item.id}, секция «${bad.item.section ?? 'преамбула'}»`
        : `корпус ${bad.item.corpusName}.jsonl, кейс ${bad.item.id}, документ целиком`,
    };
    goodEx = {
      text: good.item.text || (inputsFor(good.item)[0]?.source ?? ''),
      source: `корпус ${good.item.corpusName}.jsonl, кейс ${good.item.id}, без нарушений`,
    };
  }
  catalog.push({
    id: r.id,
    titleRu: r.title,
    titleEn: translateRuleTitle(r.id, r.title, 'en'),
    defaultSeverity: r.defaultSeverity,
    layer: r.semantic ? 'semantic' : 'structural',
    configKey,
    relatedKeys: extraKeys,
    descriptionRu: r.title,
    descriptionEn: translateRuleTitle(r.id, r.title, 'en'),
    anchor,
    helpUri: `${RULES_DOC_BASE}#${anchor}`,
    bad: badEx,
    good: goodEx,
  });

  const lines = [
    `<a id="${anchor}"></a>`,
    `### ${r.id} — ${r.title}`,
    '',
    `- **Тип:** ${r.semantic ? 'семантическое (host-модель)' : 'структурное'}; **severity по умолчанию:** \`${r.defaultSeverity}\``,
    `- **Конфиг-ключ:** ${configKeys.join('; ')}`,
  ];
  if (extraKeys.length > 0) {
    lines.push(`- **Связанные конфиг-ключи:** ${extraKeys.map((k) => `\`${k}\``).join(', ')}.`);
  }
  lines.push(
    '',
    `- **Bad (${fmtSource(badEx.source)}):**`,
    '',
    fence(badEx.text),
    '',
    `- **Good (${fmtSource(goodEx.source)}):**`,
    '',
    fence(goodEx.text),
    '',
  );
  sections.push(lines.join('\n'));
}

const catalogOut = join(repoRoot, 'src', 'core', 'rules', 'catalog-data.ts');
writeFileSync(
  catalogOut,
  `import type { RuleCatalogEntry } from './catalog.js';\n\n` +
    `/** Сгенерировано scripts/generate-rules-doc.mjs — не редактировать вручную. */\n` +
    `export const RULE_CATALOG_DATA: RuleCatalogEntry[] = ${JSON.stringify(catalog, null, 2)};\n`,
  'utf8',
);
const fmt = spawnSync(
  process.execPath,
  [
    join(repoRoot, 'node_modules', '@biomejs', 'biome', 'bin', 'biome'),
    'format',
    '--write',
    catalogOut,
  ],
  { cwd: repoRoot, encoding: 'utf8' },
);
if (fmt.status !== 0) throw new Error(`biome format catalog-data: ${fmt.stderr || fmt.stdout}`);

const header = `# Каталог правил SA-Kit

Сгенерирован \`node scripts/generate-rules-doc.mjs\` из реестра правил (\`listRuleDefinitions\`,
\`SEMANTIC_RULES\`) и размеченных фикстур \`spec/corpus/labeled.jsonl\` /
\`spec/corpus/external-labeled.jsonl\`. Не редактировать вручную: при расхождении реестра
или корпуса перегенерируйте файл (гейт актуальности — \`tests/unit/docs.test.ts\`).

- Структурных правил: ${structural.length}; семантических: ${semantic.length}.
- Якорь раздела совпадает с нижним регистром ID: \`#${'sa-str-021'}\` и используется в
  \`helpUri\` SARIF (\`${RULES_DOC_BASE}#sa-str-021\`).
- Кастомные правила (\`SA-CUS-*\`) задаются в конфиге \`customRules\` / rule-паках и
  ссылаются на корень README.
- Примеры «Bad/Good» из корпуса берутся из размеченных кейсов (подтверждены прогоном
  \`runStructural\` с конфигом кейса); для правил без кейсов в корпусе примеры верифицируются
  тем же прогоном при генерации; семантические примеры иллюстративны (проверяются host-моделью).

---

`;
const outPath = join(repoRoot, 'docs', 'RULES.md');
writeFileSync(outPath, `${header}${sections.join('\n---\n\n')}`, 'utf8');
console.log(
  `generate-rules-doc: ${catalog.length} правил → ${outPath}, ${catalogOut}`,
);
