import {
  buildEarsDecisionTable,
  compileEarsStatement,
  generateEarsTestCases,
} from '../../src/core/index.js';

describe('F-43.1: EARS-компилятор', () => {
  it('разбирает шаблоны ubiquitous/event/state/unwanted/optional (RU/EN)', () => {
    expect(
      compileEarsStatement(
        'Когда пользователь вводить пароль, система должна открыть страницу.',
        'US-001',
      ),
    ).toMatchObject({
      type: 'event-driven',
      trigger: 'пользователь вводить пароль',
      negated: false,
    });
    expect(compileEarsStatement('The system shall respond within 2 seconds.')).toMatchObject({
      type: 'ubiquitous',
      action: 'respond within 2 seconds',
    });
    expect(
      compileEarsStatement('Пока сессия активна, система должна сохранять черновик.'),
    ).toMatchObject({
      type: 'state-driven',
      condition: 'сессия активна',
    });
    expect(
      compileEarsStatement('Если ввод пустой, система не должна сохранять форму.'),
    ).toMatchObject({
      type: 'unwanted',
      negated: true,
    });
    expect(
      compileEarsStatement('Там, где сеть недоступна, система должна показывать ошибку.'),
    ).toMatchObject({
      type: 'optional',
    });
    expect(compileEarsStatement('Просто текст без модальности')).toBeNull();
  });

  it('таблица решений: строки и незаполненные комбинации детерминированы', () => {
    const statements = [
      compileEarsStatement(
        'Когда пользователь вводит пароль, система должна открыть страницу.',
        'US-001',
      ),
      compileEarsStatement(
        'Когда пользователь вводит пин-код, система должна открыть страницу.',
        'US-002',
      ),
    ].filter((s) => s !== null);
    const table = buildEarsDecisionTable(statements);
    expect(table.conditionLabels).toEqual([
      'пользователь вводит пароль',
      'пользователь вводит пин-код',
    ]);
    expect(table.rows).toHaveLength(2);
    expect(table.missingCombinations).toHaveLength(2);
  });

  it('генерация TC: when→позитив, if+negation→негатив, ubiquitous→базовый', () => {
    const stmts = [
      compileEarsStatement(
        'Когда пользователь вводит пароль, система должна открыть страницу.',
        'US-001',
      ),
      compileEarsStatement('Если ввод пустой, система не должна сохранять форму.', 'US-002'),
      compileEarsStatement('The system shall log every access.', 'US-003'),
    ];
    for (const s of stmts) expect(s).not.toBeNull();
    const tests = generateEarsTestCases(stmts.filter((s) => s !== null));
    expect(tests.map((t) => t.id)).toEqual(['TC-EARS-001', 'TC-EARS-002', 'TC-EARS-003']);
    expect(tests[0]?.outcome).toContain('открыть страницу');
    expect(tests[1]?.outcome).toContain('не выполняет');
    expect(tests[2]?.given).toBe('Система в рабочем состоянии');
  });
});
