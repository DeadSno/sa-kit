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
