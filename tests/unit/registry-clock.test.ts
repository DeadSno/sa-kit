import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';
import { registryDueIssue } from '../../src/core/rules/helpers.js';

// P2-86: часы правил инъецируются в runStructural({ now }) и registryDueIssue;
// граница due == today детерминированно проверяется фиксированной датой.

const NOW = new Date(2026, 5, 15, 12, 0, 0);

const DOC = (fmExtra: string, body = 'Текст записи.') => `---
id: US-960
type: prd
title: Запись реестра
status: draft
${fmExtra}---
# Запись

${body}

## Критерии приёмки

- AC1: за 2 с.

## Негативный сценарий

Ошибка.
`;

function dueIssues(source: string): string[] {
  const report = runStructural([{ path: 'reg.md', source }], structuredClone(DEFAULT_CONFIG), {
    now: NOW,
  });
  return (report.files[0]?.diagnostics ?? [])
    .filter((d) => d.ruleId === 'SA-STR-035' && d.message.includes('просрочен'))
    .map((d) => d.message);
}

describe('часы реестров (P2-86)', () => {
  it('registryDueIssue: due == today не просрочен, due == yesterday просрочен', () => {
    expect(registryDueIssue('2026-06-15', 'open', NOW)).toBeUndefined();
    expect(registryDueIssue('2026-06-14', 'open', NOW)).toMatch(/просрочен/);
    expect(registryDueIssue('2026-06-14', 'closed', NOW)).toBeUndefined();
  });

  it('F-76.2: CR — verified терминальный для due, а proposed с прошедшим сроком просрочен', () => {
    expect(registryDueIssue('2026-06-14', 'proposed', NOW)).toMatch(/просрочен/);
    expect(registryDueIssue('2026-06-14', 'implemented', NOW)).toMatch(/просрочен/);
    expect(registryDueIssue('2026-06-14', 'verified', NOW)).toBeUndefined();
    expect(registryDueIssue('2026-06-14', 'проверено', NOW)).toBeUndefined();
  });

  it('все 4 пути SA-STR-035 (frontmatter, таблица, список, подзаголовок) уважают now', () => {
    const variants: [string, (due: string) => string][] = [
      ['frontmatter', (due) => DOC(`registry: risk\nowner: anna\ndue: ${due}\n`)],
      [
        'таблица',
        (due) =>
          DOC(
            '',
            `## Реестр рисков\n\n| ID | Описание | Владелец | Срок | Статус |\n| --- | --- | --- | --- | --- |\n| R-1 | Риск | anna | ${due} | open |`,
          ),
      ],
      [
        'список',
        (due) => DOC('', `## Реестр рисков\n\n- R-1: владелец: anna, срок: ${due}, статус: open`),
      ],
      [
        'подзаголовок',
        (due) =>
          DOC('', `## Реестр рисков\n\n### R-1 Риск\n\nВладелец: anna\nСрок: ${due}\nСтатус: open`),
      ],
    ];
    for (const [name, make] of variants) {
      expect(dueIssues(make('2026-06-15')), `${name}: due == today`).toEqual([]);
      expect(dueIssues(make('2026-06-14')), `${name}: due == yesterday`).not.toEqual([]);
    }
  });
});
