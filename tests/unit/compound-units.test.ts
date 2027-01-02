import {
  compoundUnitIssues,
  DEFAULT_CONFIG,
  parseCompoundUnit,
  parseDocument,
  runStructural,
} from '../../src/core/index.js';

// F-63.3: SA-STR-059 — opt-in размерностный анализ составных единиц NFR.

const NFR = (body: string, ac: string) =>
  `---
id: NFR-001
type: nfr
title: Пропускная способность
status: draft
metric: throughput
measurement: throughput
conditions: нормальная нагрузка
window: 5 минут
---

# Пропускная способность

${body}

## Критерии приёмки

- ${ac}

## Негативный сценарий

При деградации система показывает предупреждение.
`;

describe('F-63.3: parseCompoundUnit', () => {
  it('разлагает составные единицы на числитель/знаменатель и размерности', () => {
    expect(parseCompoundUnit('МБ/с')).toMatchObject({ dimension: 'bytes/time' });
    expect(parseCompoundUnit('мс/с')).toMatchObject({
      numerator: 'мс',
      denominator: 'с',
      numDim: 'time',
      denDim: 'time',
      dimension: 'time/time',
    });
    expect(parseCompoundUnit('100 КБ в секунду')).toBeDefined();
    expect(parseCompoundUnit('мбит/с')).toMatchObject({ dimension: 'bytes/time' });
    expect(parseCompoundUnit('RPS')).toMatchObject({ dimension: 'requests/time' });
  });
});

describe('F-63.3: SA-STR-059 (opt-in)', () => {
  const bad = parseDocument(
    'spec/NFR-001.md',
    NFR(
      'Пропускная способность не менее 100 мс/с при нагрузке 1000 RPS.',
      'AC1: Пропускная способность не менее 100 мс/с.',
    ),
  );
  const good = parseDocument(
    'spec/NFR-001.md',
    NFR(
      'Пропускная способность не менее 100 МБ/с при нагрузке 1000 RPS.',
      'AC1: Пропускная способность не менее 100 МБ/с.',
    ),
  );

  it('compoundUnitIssues находит вырожденную единицу и не трогает корректную', () => {
    expect(compoundUnitIssues(bad).some((i) => i.message.includes('Вырожденная'))).toBe(true);
    expect(compoundUnitIssues(good)).toEqual([]);
  });

  it('без opt-in правила нет; с numeric.checkCompoundUnits — warn, good чист', () => {
    const off = runStructural(
      [{ path: 'spec/NFR-001.md', source: bad.source }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(off.files[0]?.diagnostics.some((d) => d.ruleId === 'SA-STR-059')).toBe(false);

    const config = structuredClone(DEFAULT_CONFIG);
    config.numeric.checkCompoundUnits = true;
    const on = runStructural([{ path: 'spec/NFR-001.md', source: bad.source }], config);
    expect(on.files[0]?.diagnostics.some((d) => d.ruleId === 'SA-STR-059')).toBe(true);

    const goodRun = runStructural([{ path: 'spec/NFR-001.md', source: good.source }], config);
    expect(goodRun.files[0]?.diagnostics.some((d) => d.ruleId === 'SA-STR-059')).toBe(false);
  });

  it('несоответствие размерности метрики NFR (задержка в МБ/с)', () => {
    const mismatch = parseDocument(
      'spec/NFR-002.md',
      NFR(
        'Задержка ответа не более 200 МБ/с при нагрузке 1000 RPS.',
        'AC1: Задержка ответа не более 200 мс.',
      ),
    );
    expect(compoundUnitIssues(mismatch).some((i) => i.message.includes('метрики задержки'))).toBe(
      true,
    );
  });
});
