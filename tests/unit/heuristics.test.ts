import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';

const wrap = (body: string): string => `---
id: US-900
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

${body}

## Критерии приёмки

- AC1: Проверяемо.

## Негативный сценарий

Ошибка ввода.
`;

function idsFor(body: string): string[] {
  const report = runStructural(
    [{ path: 'h.md', source: wrap(body) }],
    structuredClone(DEFAULT_CONFIG),
  );
  return report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
}

describe('QuARS-эвристики SA-STR-017…020', () => {
  it('017: «и/или» и and/or', () => {
    expect(idsFor('Система сохраняет черновик и/или отправляет его сразу.')).toContain(
      'SA-STR-017',
    );
    expect(idsFor('The system saves and/or sends the draft.')).toContain('SA-STR-017');
  });

  it('018: местоимение в начале предложения', () => {
    expect(idsFor('Этот отчёт формируется ночами.')).toContain('SA-STR-018');
    expect(idsFor('Отчёт формируется ночами.')).not.toContain('SA-STR-018');
  });

  it('018: вне нормативных разделов не срабатывает, в «Формулировке» — срабатывает', () => {
    const thematic = wrap('## Общие сведения\n\nЭтот отчёт формируется ночами.');
    const reportThematic = runStructural(
      [{ path: 'h.md', source: thematic }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(reportThematic.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-018');

    const formulation = wrap('## Формулировка\n\nЭтот отчёт формируется ночами.');
    expect(idsFor('## Формулировка\n\nЭтот отчёт формируется ночами.')).toContain('SA-STR-018');
    expect(formulation).toContain('Этот отчёт');
  });

  it('006 стемминг: словоформы удобного/современного ловятся только со стеммингом', () => {
    const body = 'Форма подходит для удобного просмотра и современного вида.';
    expect(idsFor(body)).toContain('SA-STR-006');

    const config = structuredClone(DEFAULT_CONFIG);
    config.dictionaries.stemmed = false;
    const report = runStructural([{ path: 'h.md', source: wrap(body) }], config);
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-006');
  });

  it('019: пассивные конструкции', () => {
    expect(idsFor('Должно быть обеспечено сохранение данных.')).toContain('SA-STR-019');
    expect(idsFor('The data will be stored in the database.')).toContain('SA-STR-019');
    expect(idsFor('The system stores data in the database.')).not.toContain('SA-STR-019');
  });

  it('019 (P1-1): подстроки без границ слов не срабатывают', () => {
    expect(idsFor('The software stored the draft locally.')).not.toContain('SA-STR-019');
    expect(idsFor('This performed the nightly job.')).not.toContain('SA-STR-019');
  });

  const storyDoc = (body: string): string => `---
id: US-900
type: user-story
title: T
status: draft
---

# T

${body}

## Критерии приёмки

- AC1: Проверяемо.

## Негативный сценарий

Ошибка ввода.
`;
  const storyIds = (body: string): string[] =>
    runStructural(
      [{ path: 'h.md', source: storyDoc(body) }],
      structuredClone(DEFAULT_CONFIG),
    ).files[0]?.diagnostics.map((d) => d.ruleId) ?? [];

  it('005 (P1-2): границы слов триады — «wanted» и «никак» не закрывают историю', () => {
    expect(storyIds('The system has a wanted list of reports, so that users see them.')).toContain(
      'SA-STR-005',
    );
    expect(storyIds('Никак хочу, чтобы отчёт был готов.')).toContain('SA-STR-005');
    expect(
      storyIds('As a user, I want to export the report so that I can share it.'),
    ).not.toContain('SA-STR-005');
  });

  it('005 (P1-2): триада только в критериях не засчитывается, в разделе «Формулировка» — засчитывается', () => {
    const inAc = storyDoc('Текст без истории.').replace(
      '- AC1: Проверяемо.',
      '- AC1: Как пользователь, я хочу действие, чтобы была польза.',
    );
    const reportAc = runStructural(
      [{ path: 'h.md', source: inAc }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(reportAc.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-005');

    expect(
      storyIds('## Формулировка\n\nКак оператор, я хочу видеть очередь, чтобы планировать смену.'),
    ).not.toContain('SA-STR-005');
  });

  it('005 (P1-2): в коллекции триада под заголовком секции US-* засчитывается', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.collections.enabled = true;
    const source = `# Истории\n\n### US-001\n\nКак оператор, я хочу видеть очередь, чтобы планировать смену.\n\n#### Критерии приёмки\n\n- AC1: Проверяемо.\n\n#### Негативный сценарий\n\nОшибка ввода.\n`;
    const report = runStructural([{ path: 'stories.md', source }], config);
    const ids = report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId));
    expect(ids).not.toContain('SA-STR-005');
  });

  it('018 (P1-3): «IT department» — не местоимение; markup перед It не делает начало предложения', () => {
    expect(idsFor('IT department approves the yearly budget.')).not.toContain('SA-STR-018');
    expect(idsFor('**Важно**It should work after restart.')).not.toContain('SA-STR-018');
    expect(idsFor('It should work after restart.')).toContain('SA-STR-018');
  });

  it('006 (P1-4): allow по стемме подавляет словоформы', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.dictionaries.allow = ['удобный'];
    const report = runStructural(
      [
        {
          path: 'h.md',
          source: wrap('Форма удобного просмотра и удобную сортировку поддерживает.'),
        },
      ],
      config,
    );
    const vague = (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-006');
    expect(vague).toHaveLength(0);

    const control = runStructural(
      [{ path: 'h.md', source: wrap('Форма удобного просмотра поддерживает.') }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(control.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-006');
  });

  it('020: отсылка без цели', () => {
    expect(idsFor('Подробности см. ниже в тексте.')).toContain('SA-STR-020');
  });

  it('F-03: новые термины словаря (тех., канцеляризмы, англицизм)', () => {
    expect(idsFor('Система должна быть масштабируемой при росте аудитории.')).toContain(
      'SA-STR-006',
    );
    expect(idsFor('Платформа рассчитана на высоконагруженный режим.')).toContain('SA-STR-006');
    expect(idsFor('Обработка выполняется в рамках регламента.')).toContain('SA-STR-006');
    expect(idsFor('Система решает задачи в части отчётности.')).toContain('SA-STR-006');
    expect(idsFor('Решение по вопросу доступа принимает администратор.')).toContain('SA-STR-006');
    expect(idsFor('Нужен юзер-френдли интерфейс.')).toContain('SA-STR-006');
  });

  it('чистый текст не триггерит эвристики', () => {
    const ids = idsFor(
      'Система сохраняет черновик и отправляет его после подтверждения пользователем.',
    );
    expect(ids).not.toContain('SA-STR-017');
    expect(ids).not.toContain('SA-STR-018');
    expect(ids).not.toContain('SA-STR-019');
    expect(ids).not.toContain('SA-STR-020');
  });
});
