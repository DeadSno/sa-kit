import {
  collectAssertions,
  computeMutationScore,
  generateRequirementMutations,
  normativeStatement,
  parseDocument,
} from '../../src/core/index.js';

// F-66: детерминированный мутатор и mutation score.

const REQ = parseDocument(
  'spec/FR-002.md',
  `---
id: FR-002
type: prd
title: Операция
status: draft
---

# Операция

## Формулировка

Система должна выполнять операцию не более чем за 2 секунды.

## Критерии приёмки

- AC1: Операция выполняется за 2 секунды.

## Негативный сценарий

Ошибка.
`,
);

const TC = parseDocument(
  'spec/TC-001.md',
  `---
id: TC-001
type: test-case
title: Тест операции
status: draft
relations:
  - verifies: FR-002
---

# Тест операции

Тест-кейс проверяет выполнение операции за 2 с.
`,
);

describe('F-66.1: детерминированный мутатор', () => {
  it('нормативная формулировка и ассерты AC/TC извлекаются', () => {
    expect(normativeStatement(REQ).text).toContain('не более чем за 2 секунды');
    const assertions = collectAssertions(REQ, [REQ, TC]);
    expect(assertions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'ac', id: 'FR-002.AC1', value: 2, dim: 'time' }),
        expect.objectContaining({ source: 'tc', id: 'TC-001', value: 2, dim: 'time' }),
      ]),
    );
  });

  it('генерирует 4 вида мутаций и детерминирован по seed', () => {
    const a = generateRequirementMutations(REQ, { seed: 7 });
    const b = generateRequirementMutations(REQ, { seed: 7 });
    expect(a).toEqual(b);
    const kinds = new Set(a.map((m) => m.kind));
    expect(kinds).toEqual(
      new Set(['number-delta', 'unit-swap', 'modality-negation', 'threshold-boundary']),
    );
    expect(a.every((m) => m.from !== m.to)).toBe(true);
    expect(generateRequirementMutations(REQ, { seed: 42 })).not.toEqual(a);
  });

  it('документ без чисел/модальности не мутируется', () => {
    const empty = parseDocument('spec/x.md', '# X\n\nПросто заголовок без требований.\n');
    expect(generateRequirementMutations(empty)).toEqual([]);
  });
});

describe('F-66.2: mutation score', () => {
  it('связанные AC/TC убивают все мутации → score 100', () => {
    const res = computeMutationScore([REQ], [REQ, TC], { seed: 7 });
    expect(res.total).toBeGreaterThanOrEqual(4);
    expect(res.survived).toEqual([]);
    expect(res.score).toBe(100);
    expect(res.killed.some((m) => m.kind === 'number-delta')).toBe(true);
    expect(res.killed.some((m) => m.kind === 'unit-swap')).toBe(true);
    expect(res.killed.some((m) => m.kind === 'modality-negation')).toBe(true);
  });

  it('без TC и AC мутации выживают → score <100; добавление TC поднимает до 100', () => {
    const bare = parseDocument(
      'spec/FR-003.md',
      `---
id: FR-003
type: prd
title: Операция
status: draft
---

# Операция

Система должна выполнять операцию за 2 секунды.
`,
    );
    const without = computeMutationScore([bare], [bare], { seed: 7 });
    expect(without.score).toBeLessThan(100);
    expect(without.survived.length).toBeGreaterThan(0);

    const withTc = parseDocument(
      'spec/TC-002.md',
      '---\nid: TC-002\ntype: test-case\ntitle: T\nstatus: draft\nrelations:\n  - verifies: FR-003\n---\n\n# T\n\nПроверка за 2 с.\n',
    );
    const withAssertions = computeMutationScore([bare], [bare, withTc], { seed: 7 });
    expect(withAssertions.score).toBe(100);
    expect(withAssertions.survived).toEqual([]);
  });
});
