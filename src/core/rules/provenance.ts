import { createHash } from 'node:crypto';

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

/**
 * P2-36.2 (остаток): группы кейсов с одинаковым нормализованным текстом.
 * Одинаковый текст при разных разметках/шаблонных добавках harness — не независимые
 * наблюдения: группы публикуются отдельно (scripts/corpus-eval.mjs --clone-groups),
 * чтобы цифры корпуса не выдавались за независимые кейсы.
 */
export function cloneGroupsOf(
  items: readonly { id?: unknown; text: string; expect?: unknown }[],
): CorpusCloneGroup[] {
  const byText = new Map<string, CorpusCloneGroup>();
  for (const [idx, item] of items.entries()) {
    const key = item.text.trim().replace(/\s+/g, ' ').toLowerCase();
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

/** Подсчёт provenance по строкам JSONL размеченного корпуса. */
export function buildRuleProvenance(labeledJsonl: string): ProvenanceReport {
  const byRule: Record<string, RuleProvenance> = {};
  let totalCases = 0;
  let externalCases = 0;
  let syntheticCases = 0;
  for (const rawLine of labeledJsonl.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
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
export function formatRuleProvenance(report: ProvenanceReport, ruleIds?: string[]): string {
  const ids = ruleIds ?? Object.keys(report.byRule).sort();
  const lines = [
    `Корпус: кейсов ${report.totalCases} (внешних/живых ${report.externalCases}, синтетических ${report.syntheticCases})`,
    ...ids.map((id) => {
      const p = report.byRule[id];
      if (!p) return `${id}: нет разметки (none)`;
      return `${id}: synthetic(${p.synthetic}) external(${p.external})${p.none ? ' none' : ''} negatives(${p.negatives})`;
    }),
    `Примечание: ${report.note}`,
  ];
  return `${lines.join('\n')}\n`;
}
