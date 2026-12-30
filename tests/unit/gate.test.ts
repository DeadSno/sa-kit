import { evaluateGatePolicy, validateGatePolicy } from '../../src/core/index.js';

describe('F-32.2: история в gate-политике', () => {
  it('maxScoreDrop и maxScoreDropFromBest считают просадку к последнему/лучшему прогону', () => {
    const report = baseReport({ score: 85 });
    const history = [{ score: 100 }, { score: 90 }, { score: 88 }];
    const pass = evaluateGatePolicy(
      report,
      { maxScoreDrop: 5, maxScoreDropFromBest: 20 },
      { history },
    );
    expect(pass.passed).toBe(true);
    expect(pass.checks.find((c) => c.field === 'maxScoreDrop')?.actual).toBe(3);
    expect(pass.checks.find((c) => c.field === 'maxScoreDropFromBest')?.actual).toBe(15);
    const fail = evaluateGatePolicy(
      report,
      { maxScoreDrop: 2, maxScoreDropFromBest: 10 },
      { history },
    );
    expect(fail.violations.map((v) => v.field)).toEqual(['maxScoreDrop', 'maxScoreDropFromBest']);
    expect(() => evaluateGatePolicy(report, { maxScoreDrop: 5 })).toThrow(/требует историю/);
    expect(() => validateGatePolicy({ maxScoreDrop: -1 })).toThrow(/0\.\.100/);
  });
});

const baseReport = (
  over: {
    score?: number;
    minScore?: number;
    errors?: number;
    warnings?: number;
    metrics?: Record<string, number> | null;
  } = {},
) =>
  ({
    schemaVersion: 1 as const,
    files: [],
    summary: {
      errors: over.errors ?? 0,
      warnings: over.warnings ?? 0,
      infos: 0,
      score: over.score ?? 100,
      minScore: over.minScore ?? over.score ?? 100,
      ...(over.metrics === null
        ? { metrics: null }
        : {
            metrics: {
              completeness: 100,
              clarity: 100,
              testability: 80,
              traceability: 70,
              consistency: 100,
              ambiguityRate: 5,
              duplicateRate: 0,
              nfrCompleteness: null,
              ...over.metrics,
            },
          }),
    },
    exitCode: 0 as const,
  }) as unknown as Parameters<typeof evaluateGatePolicy>[0];

describe('P2-114.1: gate minFileScore смотрит худший файл (minScore), не средний score', () => {
  it('средний score проходит, худший файл — нет; валидация поля', () => {
    const report = baseReport({ score: 90, minScore: 0 });
    const evaluation = evaluateGatePolicy(report, { minScore: 80, minFileScore: 50 });
    expect(evaluation.passed).toBe(false);
    expect(evaluation.violations.map((v) => v.field)).toEqual(['minFileScore']);
    expect(evaluation.violations[0]?.actual).toBe(0);
    expect(evaluateGatePolicy(report, { minFileScore: 0 }).passed).toBe(true);
    expect(() => validateGatePolicy({ minFileScore: 120 })).toThrow(/minFileScore.*0\.\.100/);
    expect(validateGatePolicy({ minFileScore: 50 }).minFileScore).toBe(50);
  });
});

describe('F-37.2: декларативные политики гейта', () => {
  it('validateGatePolicy: валидная политика, ошибки называют поле/путь', () => {
    const policy = validateGatePolicy({
      minScore: 80,
      maxErrors: 0,
      minMetrics: { testability: 70 },
      maxMetrics: { ambiguityRate: 10 },
    });
    expect(policy.minScore).toBe(80);
    expect(policy.minMetrics?.testability).toBe(70);
    expect(() => validateGatePolicy(null)).toThrow(/ожидается JSON-объект/);
    expect(() => validateGatePolicy({ minScore: 120 })).toThrow(/minScore.*0\.\.100/);
    expect(() => validateGatePolicy({ maxErrors: -1 })).toThrow(/maxErrors/);
    expect(() => validateGatePolicy({ maxErrors: 1.5 })).toThrow(/maxErrors.*целым/);
    expect(() => validateGatePolicy({ unknownField: 1 })).toThrow(
      /неизвестное поле "unknownField"/,
    );
    expect(() => validateGatePolicy({ minMetrics: { nope: 50 } })).toThrow(/minMetrics\.nope/);
    expect(() => validateGatePolicy({ maxMetrics: { testability: 50 } })).toThrow(
      /maxMetrics\.testability/,
    );
  });

  it('evaluateGatePolicy: проверки score/errors/warnings/метрик и нарушения', () => {
    const report = baseReport({ score: 75, errors: 2, warnings: 5 });
    const pass = evaluateGatePolicy(report, { minScore: 70, maxErrors: 2, maxWarnings: 5 });
    expect(pass.passed).toBe(true);
    expect(pass.violations).toEqual([]);
    expect(pass.checks.map((c) => c.field)).toEqual(['minScore', 'maxErrors', 'maxWarnings']);

    const fail = evaluateGatePolicy(report, {
      minScore: 80,
      maxErrors: 0,
      maxWarnings: 1,
      minMetrics: { testability: 90, traceability: 70 },
      maxMetrics: { ambiguityRate: 1, duplicateRate: 10 },
    });
    expect(fail.passed).toBe(false);
    expect(fail.violations.map((v) => v.field)).toEqual([
      'minScore',
      'maxErrors',
      'maxWarnings',
      'minMetrics.testability',
      'maxMetrics.ambiguityRate',
    ]);
    expect(fail.violations[0]?.message).toContain('score 75 < 80');
    expect(fail.violations[3]?.actual).toBe(80);
    expect(fail.checks.find((c) => c.field === 'minMetrics.traceability')?.passed).toBe(true);
    expect(fail.checks.find((c) => c.field === 'maxMetrics.duplicateRate')?.passed).toBe(true);
  });

  it('evaluateGatePolicy: null-метрика — нарушение; baseline и реестры подключаются опциями', () => {
    const noMetrics = baseReport({ metrics: null });
    const failMetric = evaluateGatePolicy(noMetrics, { minMetrics: { testability: 50 } });
    expect(failMetric.passed).toBe(false);
    expect(failMetric.violations[0]?.actual).toBeNull();
    expect(failMetric.violations[0]?.message).toContain('нет данных');

    expect(() => evaluateGatePolicy(baseReport(), { maxNewDiagnostics: 0 })).toThrow(
      /требует baseline/,
    );
    const withBaseline = evaluateGatePolicy(
      baseReport(),
      { maxNewDiagnostics: 1 },
      {
        baselineDiff: {
          newDiagnostics: [
            { path: 'a.md', ruleId: 'SA-STR-006', message: 'x' },
            { path: 'b.md', ruleId: 'SA-STR-009', message: 'y' },
          ],
          resolved: [],
          suppressed: 0,
        },
      },
    );
    expect(withBaseline.passed).toBe(false);
    expect(withBaseline.violations[0]?.field).toBe('maxNewDiagnostics');
    expect(withBaseline.violations[0]?.actual).toBe(2);

    expect(() => evaluateGatePolicy(baseReport(), { maxOverdueRegistries: 0 })).toThrow(
      /требует данные реестров/,
    );
    const overdue = evaluateGatePolicy(
      baseReport(),
      { maxOverdueRegistries: 1 },
      {
        overdueRegistries: 2,
      },
    );
    expect(overdue.passed).toBe(false);
    expect(overdue.violations[0]).toMatchObject({
      field: 'maxOverdueRegistries',
      actual: 2,
      threshold: 1,
    });
  });
});
