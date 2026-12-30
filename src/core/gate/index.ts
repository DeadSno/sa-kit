import type { BaselineDiffSummary } from '../dashboard/index.js';
import type { QualityMetrics, Report } from '../types/index.js';

/** F-37.2: метрики, где больше — лучше (0..100). */
export const GATE_MIN_METRICS = [
  'completeness',
  'clarity',
  'testability',
  'traceability',
  'consistency',
] as const;
/** F-37.2: метрики-доли, где больше — хуже (0..100). */
export const GATE_MAX_METRICS = ['ambiguityRate', 'duplicateRate'] as const;

export interface GatePolicy {
  minScore?: number;
  /** P2-114.1: порог худшего файла — сравнивается с summary.minScore, не со средним score. */
  minFileScore?: number;
  maxErrors?: number;
  maxWarnings?: number;
  minMetrics?: Partial<Record<(typeof GATE_MIN_METRICS)[number], number>>;
  maxMetrics?: Partial<Record<(typeof GATE_MAX_METRICS)[number], number>>;
  maxNewDiagnostics?: number;
  maxOverdueRegistries?: number;
  /** F-32.2: допустимая просадка score относительно последнего прогона в --history. */
  maxScoreDrop?: number;
  /** F-32.2: допустимая просадка score относительно лучшего прогона в --history. */
  maxScoreDropFromBest?: number;
  /** F-51.2: минимум уникальных approval-ревьюеров. */
  minApprovals?: number;
  /** F-51.2: требовать DoR (готовность требований к работе). */
  requireReady?: boolean;
  /** F-51.2: требовать DoD (готовность к закрытию: gate + approval). */
  requireDone?: boolean;
}

const TOP_LEVEL_KEYS = new Set([
  'minScore',
  'minFileScore',
  'maxErrors',
  'maxWarnings',
  'minMetrics',
  'maxMetrics',
  'maxNewDiagnostics',
  'maxOverdueRegistries',
  'maxScoreDrop',
  'maxScoreDropFromBest',
  'minApprovals',
  'requireReady',
  'requireDone',
]);

function requireScore(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`gate policy: поле "${name}" должно быть числом`);
  }
  if (value < 0 || value > 100) {
    throw new Error(`gate policy: поле "${name}" должно быть в диапазоне 0..100`);
  }
  return value;
}

function requireCount(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`gate policy: поле "${name}" должно быть целым числом`);
  }
  if (value < 0) {
    throw new Error(`gate policy: поле "${name}" не может быть отрицательным`);
  }
  return value;
}

/**
 * F-37.2: валидация декларативной политики гейта. Ошибки называют поле/путь
 * (`minMetrics.testability`), неизвестные ключи отклоняются.
 */
export function validateGatePolicy(raw: unknown): GatePolicy {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('gate policy: ожидается JSON-объект');
  }
  const rec = raw as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      throw new Error(`gate policy: неизвестное поле "${key}"`);
    }
  }
  const out: GatePolicy = {};
  if (rec.minScore !== undefined) out.minScore = requireScore('minScore', rec.minScore);
  if (rec.minFileScore !== undefined)
    out.minFileScore = requireScore('minFileScore', rec.minFileScore);
  if (rec.maxErrors !== undefined) out.maxErrors = requireCount('maxErrors', rec.maxErrors);
  if (rec.maxWarnings !== undefined) {
    out.maxWarnings = requireCount('maxWarnings', rec.maxWarnings);
  }
  if (rec.maxNewDiagnostics !== undefined) {
    out.maxNewDiagnostics = requireCount('maxNewDiagnostics', rec.maxNewDiagnostics);
  }
  if (rec.maxOverdueRegistries !== undefined) {
    out.maxOverdueRegistries = requireCount('maxOverdueRegistries', rec.maxOverdueRegistries);
  }
  if (rec.maxScoreDrop !== undefined)
    out.maxScoreDrop = requireScore('maxScoreDrop', rec.maxScoreDrop);
  if (rec.maxScoreDropFromBest !== undefined) {
    out.maxScoreDropFromBest = requireScore('maxScoreDropFromBest', rec.maxScoreDropFromBest);
  }
  if (rec.minApprovals !== undefined) {
    if (
      typeof rec.minApprovals !== 'number' ||
      !Number.isInteger(rec.minApprovals) ||
      rec.minApprovals < 0
    ) {
      throw new Error('gate policy: поле "minApprovals" должно быть целым числом ≥ 0');
    }
    out.minApprovals = rec.minApprovals;
  }
  if (rec.requireReady !== undefined) {
    if (typeof rec.requireReady !== 'boolean') {
      throw new Error('gate policy: поле "requireReady" должно быть boolean');
    }
    out.requireReady = rec.requireReady;
  }
  if (rec.requireDone !== undefined) {
    if (typeof rec.requireDone !== 'boolean') {
      throw new Error('gate policy: поле "requireDone" должно быть boolean');
    }
    out.requireDone = rec.requireDone;
  }
  if (rec.minMetrics !== undefined) {
    if (!rec.minMetrics || typeof rec.minMetrics !== 'object' || Array.isArray(rec.minMetrics)) {
      throw new Error('gate policy: поле "minMetrics" должно быть объектом');
    }
    const metrics: Partial<Record<(typeof GATE_MIN_METRICS)[number], number>> = {};
    for (const [key, value] of Object.entries(rec.minMetrics as Record<string, unknown>)) {
      if (!(GATE_MIN_METRICS as readonly string[]).includes(key)) {
        throw new Error(
          `gate policy: неизвестная метрика "minMetrics.${key}" (ожидается ${GATE_MIN_METRICS.join('|')})`,
        );
      }
      metrics[key as (typeof GATE_MIN_METRICS)[number]] = requireScore(`minMetrics.${key}`, value);
    }
    out.minMetrics = metrics;
  }
  if (rec.maxMetrics !== undefined) {
    if (!rec.maxMetrics || typeof rec.maxMetrics !== 'object' || Array.isArray(rec.maxMetrics)) {
      throw new Error('gate policy: поле "maxMetrics" должно быть объектом');
    }
    const metrics: Partial<Record<(typeof GATE_MAX_METRICS)[number], number>> = {};
    for (const [key, value] of Object.entries(rec.maxMetrics as Record<string, unknown>)) {
      if (!(GATE_MAX_METRICS as readonly string[]).includes(key)) {
        throw new Error(
          `gate policy: неизвестная метрика "maxMetrics.${key}" (ожидается ${GATE_MAX_METRICS.join('|')})`,
        );
      }
      metrics[key as (typeof GATE_MAX_METRICS)[number]] = requireScore(`maxMetrics.${key}`, value);
    }
    out.maxMetrics = metrics;
  }
  return out;
}

export interface GateCheck {
  field: string;
  actual: number | null;
  threshold: number;
  passed: boolean;
  message: string;
}

export interface GateEvaluation {
  passed: boolean;
  checks: GateCheck[];
  violations: GateCheck[];
}

export interface GateEvaluationOptions {
  baselineDiff?: BaselineDiffSummary;
  overdueRegistries?: number;
  /** F-32.2: история `lint --history` (JSONL → parseHistory().entries). */
  history?: { score: number }[];
  /** F-51.2: статус approval ревьюеров (для minApprovals / requireDone). */
  approval?: { approvals: string[]; status: string };
  /** F-51.2: флаги DoR/DoD (для requireReady / requireDone). */
  workflowGates?: { definitionOfReady: boolean; definitionOfDone: boolean };
}

/** F-37.2: вычисление декларативной политики гейта по отчёту lint. */
export function evaluateGatePolicy(
  report: Report,
  policy: GatePolicy,
  opts: GateEvaluationOptions = {},
): GateEvaluation {
  const checks: GateCheck[] = [];
  const add = (
    field: string,
    actual: number | null,
    threshold: number,
    passed: boolean,
    message: string,
  ): void => {
    checks.push({ field, actual, threshold, passed, message });
  };
  const summary = report.summary;
  if (policy.minScore !== undefined) {
    const ok = summary.score >= policy.minScore;
    add(
      'minScore',
      summary.score,
      policy.minScore,
      ok,
      `minScore: score ${summary.score} ${ok ? '>=' : '<'} ${policy.minScore}`,
    );
  }
  if (policy.minFileScore !== undefined) {
    // P2-114.1: худший файл (summary.minScore), а не средний score: политика minScore
    // выше сравнивает среднее и катастрофический файл не видит.
    const actual = summary.minScore ?? null;
    const ok = actual !== null && actual >= policy.minFileScore;
    add(
      'minFileScore',
      actual,
      policy.minFileScore,
      ok,
      `minFileScore: худший файл ${actual === null ? 'нет данных' : actual} ${ok ? '>=' : '<'} ${policy.minFileScore}`,
    );
  }
  if (policy.maxErrors !== undefined) {
    const actual = summary.errors ?? 0;
    const ok = actual <= policy.maxErrors;
    add(
      'maxErrors',
      actual,
      policy.maxErrors,
      ok,
      `maxErrors: ошибок ${actual} ${ok ? '<=' : '>'} ${policy.maxErrors}`,
    );
  }
  if (policy.maxWarnings !== undefined) {
    const actual = summary.warnings ?? 0;
    const ok = actual <= policy.maxWarnings;
    add(
      'maxWarnings',
      actual,
      policy.maxWarnings,
      ok,
      `maxWarnings: предупреждений ${actual} ${ok ? '<=' : '>'} ${policy.maxWarnings}`,
    );
  }
  const metrics: Partial<QualityMetrics> | null | undefined = summary.metrics;
  for (const [key, threshold] of Object.entries(policy.minMetrics ?? {})) {
    if (threshold === undefined) continue;
    const raw = metrics ? metrics[key as keyof QualityMetrics] : undefined;
    const actual = typeof raw === 'number' ? raw : null;
    const ok = actual !== null && actual >= threshold;
    add(
      `minMetrics.${key}`,
      actual,
      threshold,
      ok,
      `minMetrics.${key}: ${actual === null ? 'нет данных' : actual} ${ok ? '>=' : '<'} ${threshold}`,
    );
  }
  for (const [key, threshold] of Object.entries(policy.maxMetrics ?? {})) {
    if (threshold === undefined) continue;
    const raw = metrics ? metrics[key as keyof QualityMetrics] : undefined;
    const actual = typeof raw === 'number' ? raw : null;
    const ok = actual !== null && actual <= threshold;
    add(
      `maxMetrics.${key}`,
      actual,
      threshold,
      ok,
      `maxMetrics.${key}: ${actual === null ? 'нет данных' : actual} ${ok ? '<=' : '>'} ${threshold}`,
    );
  }
  if (policy.maxNewDiagnostics !== undefined) {
    if (!opts.baselineDiff) {
      throw new Error('gate policy: maxNewDiagnostics требует baseline (--baseline <path>)');
    }
    const actual = opts.baselineDiff.newDiagnostics.length;
    const ok = actual <= policy.maxNewDiagnostics;
    add(
      'maxNewDiagnostics',
      actual,
      policy.maxNewDiagnostics,
      ok,
      `maxNewDiagnostics: новых диагностик ${actual} ${ok ? '<=' : '>'} ${policy.maxNewDiagnostics}`,
    );
  }
  if (policy.maxOverdueRegistries !== undefined) {
    if (opts.overdueRegistries === undefined) {
      throw new Error('gate policy: maxOverdueRegistries требует данные реестров воркспейса');
    }
    const actual = opts.overdueRegistries;
    const ok = actual <= policy.maxOverdueRegistries;
    add(
      'maxOverdueRegistries',
      actual,
      policy.maxOverdueRegistries,
      ok,
      `maxOverdueRegistries: просроченных записей ${actual} ${ok ? '<=' : '>'} ${policy.maxOverdueRegistries}`,
    );
  }
  const addScoreDrop = (
    field: 'maxScoreDrop' | 'maxScoreDropFromBest',
    threshold: number,
    reference: number | undefined,
  ): void => {
    if (reference === undefined) {
      throw new Error(`gate policy: ${field} требует историю (--history <path>)`);
    }
    const actual = Math.max(0, Math.round((reference - summary.score) * 100) / 100);
    const ok = actual <= threshold;
    add(
      field,
      actual,
      threshold,
      ok,
      `${field}: просадка score ${actual} ${ok ? '<=' : '>'} ${threshold} (в истории: ${reference})`,
    );
  };
  if (policy.maxScoreDrop !== undefined) {
    const last = opts.history?.[opts.history.length - 1]?.score;
    addScoreDrop('maxScoreDrop', policy.maxScoreDrop, last);
  }
  if (policy.maxScoreDropFromBest !== undefined) {
    const best =
      opts.history && opts.history.length > 0
        ? Math.max(...opts.history.map((h) => h.score))
        : undefined;
    addScoreDrop('maxScoreDropFromBest', policy.maxScoreDropFromBest, best);
  }
  // F-51.2: review workflow — approval и DoR/DoD в декларативной политике гейта.
  if (policy.minApprovals !== undefined) {
    const actual = opts.approval?.approvals.length ?? 0;
    const ok = actual >= policy.minApprovals;
    add(
      'minApprovals',
      actual,
      policy.minApprovals,
      ok,
      `minApprovals: подтверждений ${actual} ${ok ? '>=' : '<'} ${policy.minApprovals}`,
    );
  }
  if (policy.requireReady === true) {
    const ok = opts.workflowGates?.definitionOfReady === true;
    add(
      'definitionOfReady',
      ok ? 1 : 0,
      1,
      ok,
      `definitionOfReady (DoR): ${ok ? 'готово' : 'не готово'}`,
    );
  }
  if (policy.requireDone === true) {
    const ok = opts.workflowGates?.definitionOfDone === true;
    add(
      'definitionOfDone',
      ok ? 1 : 0,
      1,
      ok,
      `definitionOfDone (DoD): ${ok ? 'готово' : 'не готово'}`,
    );
  }
  const violations = checks.filter((c) => !c.passed);
  return { passed: violations.length === 0, checks, violations };
}
