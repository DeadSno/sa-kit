import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';
import {
  canonicalRegistryStatus,
  registryKindFromHeading,
  registryStatusIssue,
} from '../../src/core/rules/helpers.js';

// F-76.2: реестр запросов на изменение (change request, CR) — вид `cr`
// со статусной машиной proposed→approved→implemented→verified и проверками SA-STR-035.

const NOW = new Date(2026, 5, 15, 12, 0, 0);

function crDoc(frontmatter: string, body = 'Текст запроса на изменение.'): string {
  return `---
id: FR-700
type: prd
title: CR
${frontmatter}---

# CR

${body}

## Критерии приёмки

- AC1: изменение применяется за 2 секунды.

## Негативный сценарий

При ошибке изменения система сохраняет прежнюю версию.
`;
}

function cr035(source: string): string[] {
  const report = runStructural([{ path: 'cr.md', source }], structuredClone(DEFAULT_CONFIG), {
    now: NOW,
  });
  return (report.files[0]?.diagnostics ?? [])
    .filter((d) => d.ruleId === 'SA-STR-035')
    .map((d) => d.message);
}

describe('F-76.2: registryKindFromHeading для change-request', () => {
  it('распознаёт CR-заголовки и не принимает «Историю изменений» за реестр', () => {
    expect(registryKindFromHeading('Реестр CR')).toBe('cr');
    expect(registryKindFromHeading('CR-запросы')).toBe('cr');
    expect(registryKindFromHeading('Change requests')).toBe('cr');
    expect(registryKindFromHeading('Реестр запросов на изменение')).toBe('cr');
    expect(registryKindFromHeading('Журнал изменений')).toBe('cr');
    expect(registryKindFromHeading('Реестр изменений')).toBe('cr');
    // Обычная секция истории/списка изменений без слов «реестр/журнал/запрос» — не CR.
    expect(registryKindFromHeading('История изменений')).toBeUndefined();
    expect(registryKindFromHeading('Журнал конфликтов требований')).toBe('conflict');
  });
});

describe('F-76.2: статусная машина CR', () => {
  it('канонические статусы и синонимы RU/EN', () => {
    expect(canonicalRegistryStatus('cr', 'proposed')).toBe('proposed');
    expect(canonicalRegistryStatus('cr', 'Предложен')).toBe('proposed');
    expect(canonicalRegistryStatus('cr', 'одобрено')).toBe('approved');
    expect(canonicalRegistryStatus('cr', 'implemented')).toBe('implemented');
    expect(canonicalRegistryStatus('cr', 'реализована')).toBe('implemented');
    expect(canonicalRegistryStatus('cr', 'verified')).toBe('verified');
    expect(canonicalRegistryStatus('cr', 'проверено')).toBe('verified');
    expect(canonicalRegistryStatus('cr', 'неизвестно')).toBeUndefined();
  });

  it('допускает последовательную цепочку и возврат, но запрещает перескоки', () => {
    // Штатная цепочка.
    expect(registryStatusIssue('cr', 'approved', 'proposed')).toBeUndefined();
    expect(registryStatusIssue('cr', 'implemented', 'approved')).toBeUndefined();
    expect(registryStatusIssue('cr', 'verified', 'implemented')).toBeUndefined();
    // Перескок через approved.
    expect(registryStatusIssue('cr', 'implemented', 'proposed')).toMatch(/недопустимый переход/);
    // Из verified нельзя сразу в approved (только reopen в proposed).
    expect(registryStatusIssue('cr', 'approved', 'verified')).toMatch(/недопустимый переход/);
    // Неизвестный статус.
    expect(registryStatusIssue('cr', 'done-ish')).toMatch(/неизвестный статус/);
  });
});

describe('F-76.2: SA-STR-035 для CR', () => {
  it('frontmatter: владелец обязателен; плохой переход и просрочка подсвечиваются', () => {
    const noOwner = crDoc('registry: cr\nstatus: proposed\n');
    expect(cr035(noOwner).some((m) => m.includes('Реестр (cr)') && m.includes('владелец'))).toBe(
      true,
    );

    const bad = crDoc(
      [
        'registry: cr',
        'owner: anna',
        'status: implemented',
        'previousStatus: proposed',
        'due: 2020-01-01',
        '',
      ].join('\n'),
    );
    const msgs = cr035(bad);
    expect(
      msgs.some((m) => m.includes('недопустимый переход') && m.includes('proposed → implemented')),
    ).toBe(true);
    expect(msgs.some((m) => m.includes('просрочен'))).toBe(true);
  });

  it('корректная CR-запись (verified после implemented, владелец, просроченный due) без SA-STR-035', () => {
    const good = crDoc(
      [
        'registry: cr',
        'owner: anna',
        'status: verified',
        'previousStatus: implemented',
        'due: 2020-01-01',
        '',
      ].join('\n'),
    );
    expect(cr035(good)).toEqual([]);
  });

  it('табличный CR-реестр: колонка владельца обязательна, статусы проверяются', () => {
    const tableNoOwner = crDoc(
      '',
      [
        '## Реестр запросов на изменение',
        '',
        '| ID | Запрос | Срок | Статус |',
        '| --- | --- | --- | --- |',
        '| CR-1 | Обновить API | 2099-01-01 | proposed |',
        '',
      ].join('\n'),
    );
    const noOwnerMsgs = cr035(tableNoOwner);
    expect(
      noOwnerMsgs.some((m) => m.includes('Реестр (cr') && m.includes('нет колонки владельца')),
    ).toBe(true);

    const tableWithOwner = crDoc(
      '',
      [
        '## Реестр запросов на изменение',
        '',
        '| ID | Владелец | Срок | Статус |',
        '| --- | --- | --- | --- |',
        '| CR-1 | anna | 2099-01-01 | approved |',
        '',
      ].join('\n'),
    );
    expect(cr035(tableWithOwner)).toEqual([]);
  });
});
