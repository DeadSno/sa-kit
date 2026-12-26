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

  it('020: отсылка без цели', () => {
    expect(idsFor('Подробности см. ниже в тексте.')).toContain('SA-STR-020');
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
