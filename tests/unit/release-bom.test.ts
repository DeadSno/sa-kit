import {
  buildReleaseBom,
  formatReleaseBomMd,
  parseDocument,
  type TraceReport,
} from '../../src/core/index.js';

// F-74.3: BOM «спецификация релиза» (версии, статусы, покрытие AC).

const FR = parseDocument(
  'spec/FR-001.md',
  `---
id: FR-001
type: prd
title: Оплата | отчёт
status: approved
version: 2
priority: must
---

# Оплата

Система обязана проводить оплату за 2 секунды.

## Критерии приёмки

- AC1: Ответ за 2 секунды.
- AC2: Чек формируется за 1 секунду.

## Негативный сценарий

Ошибка оплаты.
`,
);

const US = parseDocument(
  'spec/US-001.md',
  `---
id: US-001
type: user-story
title: Вход
status: draft
---

# Вход

Как пользователь, я хочу входить, чтобы видеть заказы.

## Критерии приёмки

- AC1: Вход за 2 секунды.

## Негативный сценарий

Неверный пароль.
`,
);

const TRACE: TraceReport = {
  requirements: [
    {
      id: 'FR-001',
      refs: [
        { file: 'tests/pay.test.ts', line: 12, testName: 'test_pay', kind: 'covers', ac: 'AC1' },
        {
          file: 'tests/pay.test.ts',
          line: 20,
          testName: 'test_pay_ignored',
          kind: 'mention',
          ac: 'AC2',
        },
      ],
      mentions: [],
    },
  ],
  orphans: [],
  coverage: { covered: 1, passed: 1, total: 3, percent: 33 },
  tests: [{ name: 'test_pay', requirements: ['FR-001'] }],
};

describe('F-74.3: buildReleaseBom', () => {
  it('собирает версии/статусы/приоритеты и покрытие AC по trace (mention не считается)', () => {
    const bom = buildReleaseBom([US, FR], TRACE);
    expect(bom.version).toBe(1);
    expect(bom.entries.map((e) => e.id)).toEqual(['FR-001', 'US-001']);
    expect(bom.entries[0]).toMatchObject({
      id: 'FR-001',
      type: 'prd',
      status: 'approved',
      version: '2',
      priority: 'must',
      path: 'spec/FR-001.md',
      ac: { total: 2, measurable: 2, covered: 1 },
      tests: ['test_pay'],
    });
    expect(bom.entries[1]?.ac).toEqual({ total: 1, measurable: 1, covered: 0 });
    expect(bom.summary).toMatchObject({
      requirements: 2,
      acTotal: 3,
      acMeasurable: 3,
      acCovered: 1,
      coveragePercent: 33,
      byStatus: { approved: 1, draft: 1 },
      byType: { prd: 1, 'user-story': 1 },
    });
  });

  it('без trace покрытие нулевое, но структура BOM сохранена', () => {
    const bom = buildReleaseBom([FR]);
    expect(bom.summary.coveragePercent).toBe(0);
    expect(bom.entries[0]?.ac.covered).toBe(0);
    expect(bom.entries[0]?.tests).toEqual([]);
  });

  it('formatReleaseBomMd экранирует пайпы и выводит таблицу с итогами', () => {
    const md = formatReleaseBomMd(buildReleaseBom([US, FR], TRACE));
    expect(md).toContain('# Спецификация релиза (BOM)');
    expect(md).toContain('Требований: 2');
    expect(md).toContain(
      '| FR-001 | prd | Оплата \\| отчёт | approved | 2 | must | 2/2/1 | test_pay |',
    );
    expect(md).toContain('| US-001 | user-story | Вход | draft |  |  | 1/1/0 |  |');
  });
});
