import type { SemanticFinding } from '../types/index.js';

/**
 * F-68.2: калибровка confidence семантических находок против локальной
 * FP/FN-очереди (`fp-fn-report`). Информационная аналитика: confidence-бакеты
 * vs фактические FP/FN на размеченных кейсах — без блокирующих гейтов.
 */

export interface CalibrationCase {
  id?: string;
  /** Сырой Markdown документа кейса. */
  document: string;
  /** Ожидаемые ruleId (SA-SEM-*) либо null/пусто — находок быть не должно. */
  expect: string[] | null;
}

export interface CalibrationBucket {
  label: string;
  predicted: number;
  tp: number;
  fp: number;
  /** tp / predicted; null при пустом бакете. */
  precision: number | null;
}

export interface CalibrationMiss {
  id?: string;
  kind: 'fp' | 'fn';
  ruleId: string;
}

export interface SemanticCalibration {
  cases: number;
  predicted: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  buckets: CalibrationBucket[];
  misses: CalibrationMiss[];
}

const BUCKET_DEFS: { label: string; test: (c?: number) => boolean }[] = [
  { label: '<0.50', test: (c) => c !== undefined && c < 0.5 },
  { label: '0.50–<0.75', test: (c) => c !== undefined && c >= 0.5 && c < 0.75 },
  { label: '0.75–<1.00', test: (c) => c !== undefined && c >= 0.75 && c < 1 },
  { label: '1.00', test: (c) => c === 1 },
  { label: 'н/д (samples=1)', test: (c) => c === undefined },
];

const MAX_MISSES = 20;

/**
 * F-68.2: сверка предсказанных находок (уже прошедших `validateFindings` и
 * слияния голосов) с разметкой кейсов. Совпадение — на уровне ruleId:
 * TP — правило из `expect`, FP — правило вне `expect`,
 * FN — ожидаемое правило без единой предсказанной находки в кейсе.
 */
export function buildSemanticCalibration(
  cases: CalibrationCase[],
  predictedPerCase: SemanticFinding[][],
): SemanticCalibration {
  const buckets: CalibrationBucket[] = BUCKET_DEFS.map((b) => ({
    label: b.label,
    predicted: 0,
    tp: 0,
    fp: 0,
    precision: null,
  }));
  const bucketOf = (c?: number): CalibrationBucket => {
    for (let i = 0; i < BUCKET_DEFS.length; i++) {
      const def = BUCKET_DEFS[i];
      const bucket = buckets[i];
      if (def && bucket && def.test(c)) return bucket;
    }
    return buckets[buckets.length - 1] as CalibrationBucket;
  };

  let predicted = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  const misses: CalibrationMiss[] = [];

  cases.forEach((item, idx) => {
    const expected = new Set(item.expect ?? []);
    const findings = predictedPerCase[idx] ?? [];
    const predictedRules = new Set<string>();
    for (const f of findings) {
      predicted++;
      predictedRules.add(f.ruleId);
      const bucket = bucketOf(f.confidence);
      bucket.predicted++;
      if (expected.has(f.ruleId)) {
        bucket.tp++;
        tp++;
      } else {
        bucket.fp++;
        fp++;
        if (misses.length < MAX_MISSES) {
          misses.push({ ...(item.id ? { id: item.id } : {}), kind: 'fp', ruleId: f.ruleId });
        }
      }
    }
    for (const ruleId of expected) {
      if (!predictedRules.has(ruleId)) {
        fn++;
        if (misses.length < MAX_MISSES) {
          misses.push({ ...(item.id ? { id: item.id } : {}), kind: 'fn', ruleId });
        }
      }
    }
  });

  for (const bucket of buckets) {
    bucket.precision =
      bucket.predicted === 0 ? null : Math.round((bucket.tp / bucket.predicted) * 100) / 100;
  }
  return {
    cases: cases.length,
    predicted,
    tp,
    fp,
    fn,
    precision: tp + fp === 0 ? null : Math.round((tp / (tp + fp)) * 100) / 100,
    recall: tp + fn === 0 ? null : Math.round((tp / (tp + fn)) * 100) / 100,
    buckets: buckets.filter((b) => b.predicted > 0),
    misses,
  };
}

/** Текстовый отчёт калибровки (информационный; exit-код команды всегда 0 при успешном чтении). */
export function formatCalibrationText(cal: SemanticCalibration): string {
  const pct = (v: number | null): string => (v === null ? 'n/a' : `${Math.round(v * 100)}%`);
  const lines = [
    `Калибровка семантики: кейсов ${cal.cases}; предсказано ${cal.predicted} (TP ${cal.tp}, FP ${cal.fp}), пропущено (FN) ${cal.fn}; precision ${pct(cal.precision)}, recall ${pct(cal.recall)}`,
    '',
    'Бакеты confidence (предсказано / TP / FP / precision):',
  ];
  if (cal.buckets.length === 0) lines.push('- (нет предсказаний)');
  for (const b of cal.buckets) {
    lines.push(`- ${b.label}: ${b.predicted} / ${b.tp} / ${b.fp} / ${pct(b.precision)}`);
  }
  if (cal.misses.length > 0) {
    lines.push('', 'Первые расхождения:');
    for (const m of cal.misses) {
      lines.push(`- ${m.id ?? '(без id)'}: ${m.kind} ${m.ruleId}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
