import { createHash } from 'node:crypto';
import { DEFAULT_CONFIG } from '../config/index.js';
import { runStructural } from '../validator/index.js';

/**
 * P2-36.3: происхождение валидации правила по размеченному корпусу
 * (`spec/corpus/labeled.jsonl`). Не смешивает gate 100% на собственном
 * синтетическом корпусе с точностью на независимых внешних разметках.
 */

export interface RuleProvenance {
  /** Позитивных кейсов из собственного синтетического корпуса (`source` содержит synthetic). */
  synthetic: number;
  /** Позитивных кейсов с внешним/живым provenenance (source без synthetic). */
  external: number;
  /** Правило не имеет ни одного позитивного кейса в корпусе. */
  none: boolean;
  /** Всего кейсов корпуса с этим ожидаемым правилом. */
  total: number;
  /** Негативных/неRELATED кейсов, где правило не должно было сработать. */
  negatives: number;
}

export interface ProvenanceReport {
  byRule: Record<string, RuleProvenance>;
  totalCases: number;
  externalCases: number;
  syntheticCases: number;
  /** P2-93: битые строки JSONL, не попавшие в подсчёт (не молчат). */
  skippedLines: number;
  note: string;
}

function asRules(expect: unknown): string[] {
  if (expect === null || expect === undefined) return [];
  return (Array.isArray(expect) ? expect : [expect]).filter(
    (x): x is string => typeof x === 'string' && /^SA-(?:STR|SEM)-\d{3}$/.test(x),
  );
}

export interface CorpusCloneGroup {
  /** Нормализованный текст (trim, схлопнутые пробелы, lower-case) — ключ группы. */
  text: string;
  ids: string[];
  /** Разные expect-значения группы (JSON-строка), отсортированы. */
  expects: string[];
}

/** P1-59.1: поля harness, которые меняют ожидаемый результат при том же тексте. */
const CLONE_CONTEXT_KEYS = [
  'section',
  'acceptance',
  'status',
  'noTriad',
  'type',
  'idOverride',
  'fm',
  'glossary',
  'ears',
  'requireBusinessGoal',
  'requireScenarioAspects',
  'requireScenarioBranches',
] as const;

/**
 * P2-36.2/P1-59.1: группы кейсов с одинаковым нормализованным текстом **и**
 * одинаковым контекстом harness (раздел, AC, glossary, frontmatter и т.п.).
 * Раньше сравнивался только текст, из-за чего 14 осмысленно разных кейсов
 * (например, «Этот отчёт…» в нормативном и вне нормативного раздела) ложно
 * попадали в clone-группы; настоящие дубли устранены из `labeled.jsonl`.
 */
export function cloneGroupsOf(
  items: readonly { id?: unknown; text: string; expect?: unknown; [key: string]: unknown }[],
): CorpusCloneGroup[] {
  const byText = new Map<string, CorpusCloneGroup>();
  for (const [idx, item] of items.entries()) {
    const context = CLONE_CONTEXT_KEYS.filter((k) => item[k] !== undefined).map((k) => [
      k,
      item[k],
    ]);
    const key = `${item.text.trim().replace(/\s+/g, ' ').toLowerCase()}\0${JSON.stringify(context)}`;
    const group = byText.get(key) ?? { text: key, ids: [], expects: [] };
    group.ids.push(typeof item.id === 'string' && item.id ? item.id : `#${idx + 1}`);
    const expectKey = JSON.stringify(item.expect ?? null);
    if (!group.expects.includes(expectKey)) group.expects.push(expectKey);
    byText.set(key, group);
  }
  return [...byText.values()]
    .filter((g) => g.ids.length > 1)
    .map((g) => ({ ...g, expects: [...g.expects].sort() }))
    .sort((a, b) => b.ids.length - a.ids.length || (a.ids[0] ?? '').localeCompare(b.ids[0] ?? ''));
}

export interface ExternalRuleMetrics {
  ruleId: string;
  /** Позитивных external-кейсов с этим ожидаемым правилом. */
  positives: number;
  /** Негативных external-кейсов (expect без этого правила), где правило не сработало. */
  negatives: number;
  /** Позитивов, где правило сработало. */
  tp: number;
  /** Негативов, где правило ложно сработало. */
  fp: number;
  /** Позитивов, где правило пропущено. */
  fn: number;
  /** TP/(TP+FP), % — отдельно от gate на синтетике. */
  precision: number | null;
  /** TP/(TP+FN), % — на размеченных external-позитивах (нижняя граница при неполной разметке). */
  recallLowerBound: number | null;
}

export interface ExternalMetricsReport {
  byRule: ExternalRuleMetrics[];
  totalExternalCases: number;
  /** P2-93: битые/неполные внешние строки, исключённые из метрик. */
  skippedLines: number;
  note: string;
}

const pct = (num: number, den: number): number | null =>
  den === 0 ? null : Math.round((num / den) * 100);

/**
 * P2-36.3 (остаток): precision на внешних/живых кейсах и нижняя граница recall
 * отдельно от gate 100% на собственном (в основном синтетическом) корпусе.
 * Внешний корпус намеренно размечен не по всем правилам (часть expect=null —
 * это не суммарный recall, а лишь нижняя граница для правил с external-позитивами).
 */
export function buildExternalMetrics(labeledJsonl: string): ExternalMetricsReport {
  const items: { text: string; expect: string[] }[] = [];
  let skippedLines = 0;
  for (const rawLine of labeledJsonl.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      skippedLines++;
      continue;
    }
    const source = String(row.source ?? '');
    if (!source || /synthetic/i.test(source)) continue;
    if (typeof row.text !== 'string') {
      skippedLines++;
      continue;
    }
    items.push({ text: row.text, expect: asRules(row.expect) });
  }
  const totalExternalCases = items.length;
  const byRule = new Map<string, ExternalRuleMetrics>();
  const ensure = (ruleId: string): ExternalRuleMetrics => {
    let entry = byRule.get(ruleId);
    if (!entry) {
      entry = {
        ruleId,
        positives: 0,
        negatives: 0,
        tp: 0,
        fp: 0,
        fn: 0,
        precision: null,
        recallLowerBound: null,
      };
      byRule.set(ruleId, entry);
    }
    return entry;
  };
  for (const item of items) {
    // F-25: harness подставляет общий шаблон документа — воспроизводим его здесь.
    const section = `\n\n## Формулировка\n${item.text}\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
    const source = `---\nid: US-900\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n${section}`;
    const predicted = new Set(
      (
        runStructural([{ path: 'external.md', source }], structuredClone(DEFAULT_CONFIG)).files[0]
          ?.diagnostics ?? []
      ).map((d) => d.ruleId),
    );
    const expected = new Set(item.expect);
    for (const ruleId of new Set([...expected, ...predicted])) {
      if (!/^SA-(?:STR|SEM)-\d{3}$/.test(ruleId)) continue;
      const entry = ensure(ruleId);
      const isExp = expected.has(ruleId);
      const isPred = predicted.has(ruleId);
      if (isExp) {
        entry.positives++;
        if (isPred) entry.tp++;
        else entry.fn++;
      } else {
        entry.negatives++;
        if (isPred) entry.fp++;
      }
    }
  }
  const rows = [...byRule.values()]
    .sort((a, b) => a.ruleId.localeCompare(b.ruleId))
    .map((entry) => ({
      ...entry,
      precision: pct(entry.tp, entry.tp + entry.fp),
      recallLowerBound: pct(entry.tp, entry.tp + entry.fn),
    }));
  return {
    byRule: rows,
    totalExternalCases,
    skippedLines,
    note: 'precision/recall на внешних/живых кейсах отдельно от gate на синтетике; recall — нижняя граница (внешняя разметка не покрывает все правила), не сертификация',
  };
}

/** Подсчёт provenance по строкам JSONL размеченного корпуса. */
export function buildRuleProvenance(labeledJsonl: string): ProvenanceReport {
  const byRule: Record<string, RuleProvenance> = {};
  let totalCases = 0;
  let externalCases = 0;
  let syntheticCases = 0;
  let skippedLines = 0;
  for (const rawLine of labeledJsonl.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      skippedLines++;
      continue;
    }
    totalCases++;
    const source = String(row.source ?? '');
    const external = source !== '' && !/synthetic/i.test(source);
    if (external) externalCases++;
    else syntheticCases++;
    const expected = asRules(row.expect);
    const ensure = (ruleId: string): RuleProvenance => {
      let entry = byRule[ruleId];
      if (!entry) {
        entry = { synthetic: 0, external: 0, none: false, total: 0, negatives: 0 };
        byRule[ruleId] = entry;
      }
      return entry;
    };
    for (const ruleId of expected) {
      const entry = ensure(ruleId);
      entry.total++;
      if (external) entry.external++;
      else entry.synthetic++;
    }
    // Негативный кейс для правила: текст содержит его имя в source (negative-*),
    // но expect его не требует — например "negative-state-valid".
    const mentioned = source.match(/SA-STR-\d{3}/g) ?? [];
    for (const ruleId of new Set(mentioned)) {
      if (expected.includes(ruleId)) continue;
      const entry = ensure(ruleId);
      entry.negatives++;
    }
  }
  for (const entry of Object.values(byRule)) {
    entry.none = entry.synthetic + entry.external === 0;
  }
  return {
    byRule,
    totalCases,
    externalCases,
    syntheticCases,
    skippedLines,
    note: 'gate 100% измеряется на собственном корпусе (в основном синтетика) и не является оценкой precision/recall на независимых требованиях',
  };
}

/**
 * P2-36.2: фиксированное dev/test-разбиение корпуса по sha256(текст) до донастройки.
 * Один и тот же текст всегда попадает в одну группу (даже при перестановке строк CSV),
 * доля dev задаётся `devRatio` (по умолчанию 0.7). Правила и словари разрешается
 * донастраивать только по dev; test-метрики публикуются отдельно и не используются
 * для выбора эвристик.
 */
export function holdoutSplit<T extends { text: string }>(
  items: T[],
  devRatio = 0.7,
): { dev: T[]; test: T[] } {
  const threshold = Math.round(devRatio * 0x100000000);
  const dev: T[] = [];
  const test: T[] = [];
  for (const item of items) {
    const digest = createHash('sha256').update(item.text).digest();
    const bucket = digest.readUInt32BE(0);
    (bucket < threshold ? dev : test).push(item);
  }
  return { dev, test };
}

/** Текстовое представление provenance для `sa-kit rules --provenance`. */
/**
 * P2-36.1/F-33.1: разбор PROMISE_exp CSV (Lima et al., SBES 2019; колонки
 * ProjectID,RequirementText,_class_) с минимальным CSV-парсером (кавычки/экранирование).
 */
export interface PromiseRow {
  text: string;
  cls: string;
  project: string;
}

export function parsePromiseCsv(raw: string): PromiseRow[] {
  const lines = raw.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const header = splitCsvLine(lines[0] ?? '');
  const textIdx = header.findIndex((h) => /requirement|text/i.test(h));
  const clsIdx = header.findIndex((h) => /class|label/i.test(h));
  const projIdx = header.findIndex((h) => /project/i.test(h));
  if (textIdx < 0 || clsIdx < 0) {
    throw new Error('PROMISE CSV: отсутствуют колонки RequirementText/class');
  }
  const out: PromiseRow[] = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const cells = splitCsvLine(line);
    const text = (cells[textIdx] ?? '').trim();
    const cls = (cells[clsIdx] ?? '').trim().toUpperCase();
    if (!text || !cls) continue;
    out.push({ text, cls, project: projIdx >= 0 ? (cells[projIdx] ?? '').trim() : '' });
  }
  return out;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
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
}

/** Текстовое представление внешних метрик для `sa-kit rules --provenance --external-metrics`. */
export function formatExternalMetrics(report: ExternalMetricsReport): string {
  return [
    `Внешних/живых кейсов: ${report.totalExternalCases}`,
    ...(report.skippedLines > 0 ? [`Пропущено битых строк корпуса: ${report.skippedLines}`] : []),
    ...report.byRule.map(
      (r) =>
        `${r.ruleId}: external(+${r.positives}/-${r.negatives}) TP=${r.tp} FP=${r.fp} FN=${r.fn} P=${r.precision ?? '—'}% R-нижняя=${r.recallLowerBound ?? '—'}%`,
    ),
    `Примечание: ${report.note}`,
  ].join('\n');
}

export function formatRuleProvenance(report: ProvenanceReport, ruleIds?: string[]): string {
  const ids = ruleIds ?? Object.keys(report.byRule).sort();
  const lines = [
    `Корпус: кейсов ${report.totalCases} (внешних/живых ${report.externalCases}, синтетических ${report.syntheticCases})`,
    ...(report.skippedLines > 0 ? [`Пропущено битых строк корпуса: ${report.skippedLines}`] : []),
    ...ids.map((id) => {
      const p = report.byRule[id];
      if (!p) return `${id}: нет разметки (none)`;
      return `${id}: synthetic(${p.synthetic}) external(${p.external})${p.none ? ' none' : ''} negatives(${p.negatives})`;
    }),
    `Примечание: ${report.note}`,
  ];
  return `${lines.join('\n')}\n`;
}
