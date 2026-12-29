import { readFileSync } from 'node:fs';
import { applyDomainProfile, DEFAULT_CONFIG, type SaKitConfig } from '../config/index.js';
import { runStructural } from '../validator/index.js';

/**
 * F-31.4: метрики точности доменных профилей на размеченном корпусе
 * (`spec/corpus/domain-labeled.jsonl`): golden (ожидается 0 доменных нарушений)
 * и anti (ожидается конкретное SA-CUS-* правило). Это не сертификация, а
 * внутренняя проверка детерминированных проверок профиля.
 */
export interface DomainMetricsRow {
  domain: string;
  cases: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
}

export interface DomainMetricsReport {
  byDomain: DomainMetricsRow[];
  /** P2-93: битые/неполные строки JSONL, не попавшие в метрики. */
  skippedLines: number;
  note: string;
}

interface DomainCase {
  domain: string;
  case: 'golden' | 'anti';
  expect?: string;
  text: string;
}

/**
 * P2-98: `baseConfig` — рабочий конфиг вызывающего (с его внешними манифестами);
 * раньше метрики применяли профиль к DEFAULT_CONFIG и опирались на глобальный
 * реестр, что в долгоживущем процессе смешивало профили разных воркспейсов.
 * Без baseConfig — встроенные домены на дефолтном конфиге.
 */
export function buildDomainMetrics(
  labeledJsonl: string,
  baseConfig?: SaKitConfig,
): DomainMetricsReport {
  const byDomain = new Map<string, DomainMetricsRow>();
  let skippedLines = 0;
  for (const rawLine of labeledJsonl.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    let row: DomainCase;
    try {
      row = JSON.parse(rawLine) as DomainCase;
    } catch {
      skippedLines++;
      continue;
    }
    if (!row.domain || !row.text) {
      skippedLines++;
      continue;
    }
    let entry = byDomain.get(row.domain);
    if (!entry) {
      entry = {
        domain: row.domain,
        cases: 0,
        tp: 0,
        fp: 0,
        fn: 0,
        precision: null,
        recall: null,
      };
      byDomain.set(row.domain, entry);
    }
    entry.cases++;
    const config = applyDomainProfile(structuredClone(baseConfig ?? DEFAULT_CONFIG), row.domain);
    const report = runStructural([{ path: 'domain.md', source: row.text }], config);
    const predicted = new Set(
      (report.files[0]?.diagnostics ?? [])
        .map((d) => d.ruleId)
        .filter((id) => /^SA-CUS-9\d{2}$/.test(id)),
    );
    const expected = row.expect ? new Set([row.expect]) : new Set<string>();
    for (const rule of predicted) {
      if (expected.has(rule)) entry.tp++;
      else entry.fp++;
    }
    for (const rule of expected) {
      if (!predicted.has(rule)) entry.fn++;
    }
  }
  const rows = [...byDomain.values()].sort((a, b) => a.domain.localeCompare(b.domain));
  for (const entry of rows) {
    entry.precision =
      entry.tp + entry.fp === 0 ? null : Math.round((entry.tp / (entry.tp + entry.fp)) * 100);
    entry.recall =
      entry.tp + entry.fn === 0 ? null : Math.round((entry.tp / (entry.tp + entry.fn)) * 100);
  }
  return {
    byDomain: rows,
    skippedLines,
    note: 'внутренняя точность детерминированных доменных правил на golden/анти-кейсах; не является сертификацией',
  };
}

export function formatDomainMetrics(report: DomainMetricsReport): string {
  return [
    ...report.byDomain.map(
      (r) =>
        `${r.domain}: cases=${r.cases} TP=${r.tp} FP=${r.fp} FN=${r.fn} P=${r.precision ?? '—'}% R=${r.recall ?? '—'}%`,
    ),
    ...(report.skippedLines > 0 ? [`Пропущено битых строк корпуса: ${report.skippedLines}`] : []),
    `Примечание: ${report.note}`,
  ].join('\n');
}

/** Загрузить размеченный доменный корпус из файла (для CLI). */
export function loadDomainMetrics(path: string, baseConfig?: SaKitConfig): DomainMetricsReport {
  return buildDomainMetrics(readFileSync(path, 'utf8'), baseConfig);
}
