import {
  buildElicitationKit,
  DEFAULT_CONFIG,
  ELICITATION_STAGES,
  formatElicitationKit,
  runStructural,
} from '../../src/core/index.js';
import { registryKindFromHeading } from '../../src/core/rules/helpers.js';

describe('F-51.1: elicitation kits, RACI и журнал конфликтов', () => {
  it('кит собирается для всех 7 доменов и всех 6 сценариев', () => {
    for (const domain of [
      'bank',
      'insurance',
      'telecom',
      'aspice',
      'iec62304',
      'gost',
      'ecommerce',
    ]) {
      for (const stage of ELICITATION_STAGES) {
        const kit = buildElicitationKit(domain, stage);
        expect(kit.domainRules.length, `${domain}/${stage}`).toBeGreaterThan(0);
        expect(kit.steps.length).toBeGreaterThan(0);
        expect(formatElicitationKit(kit)).toContain('Шаги:');
      }
    }
    expect(() => buildElicitationKit('nope', 'workshop')).toThrow(/Неизвестный домен/);
    expect(buildElicitationKit('bank', 'workshop').questions.join(' ')).toContain('лимит');
  });

  it('registryKindFromHeading распознаёт RACI, конфликты, STRIDE и FMEA (F-79)', () => {
    expect(registryKindFromHeading('Матрица RACI')).toBe('raci');
    expect(registryKindFromHeading('Журнал конфликтов требований')).toBe('conflict');
    expect(registryKindFromHeading('Реестр STRIDE')).toBe('stride');
    expect(registryKindFromHeading('Таблица угроз STRIDE')).toBe('stride');
    expect(registryKindFromHeading('Реестр FMEA')).toBe('fmea');
  });

  it('elicitation kit содержит сценарии STRIDE (DFD) и FMEA (NFR)', () => {
    const stride = buildElicitationKit('bank', 'stride');
    expect(stride.steps.join(' ')).toContain('DFD');
    expect(formatElicitationKit(stride)).toContain('STRIDE');
    const fmea = buildElicitationKit('iec62304', 'fmea');
    expect(fmea.steps.join(' ')).toContain('NFR');
    expect(ELICITATION_STAGES).toContain('stride');
    expect(ELICITATION_STAGES).toContain('fmea');
  });

  const regDoc = (fm: string, heading: string, body = 'См. FR-001.'): string =>
    `---\nid: FR-901\ntype: prd\ntitle: Реестр\nstatus: draft\n${fm}---\n\n# Реестр\n\n## ${heading}\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run035 = (src: string) =>
    (
      runStructural([{ path: 'reg.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-035');

  it('SA-STR-035 проверяет RACI (owner + роли + деятельность) и конфликты (owner + ссылка)', () => {
    const badRaci = run035(regDoc('registry: raci\n', 'Матрица RACI'));
    expect(badRaci.some((d) => d.message.includes('владелец'))).toBe(true);
    expect(badRaci.some((d) => d.message.includes('роли RACI'))).toBe(true);
    const goodRaci = run035(
      regDoc(
        'registry: raci\nowner: Аналитик\nactivity: Анализ требований\nresponsible: BA\naccountable: PO\nconsulted: QA\ninformed: Dev\n',
        'Матрица RACI',
      ),
    );
    expect(goodRaci).toEqual([]);

    const badConflict = run035(
      regDoc('registry: conflict\nowner: PO\n', 'Журнал конфликтов', 'Не описано.'),
    );
    expect(
      badConflict.some((d) => d.message.includes('нет ссылки на конфликтующие требования')),
    ).toBe(true);
    const goodConflict = run035(
      regDoc(
        'registry: conflict\nowner: PO\nstatus: open\n',
        'Журнал конфликтов',
        'Конфликт FR-001 и FR-002 по лимиту.',
      ),
    );
    expect(goodConflict).toEqual([]);
  });

  // F-79: STRIDE/FMEA реестры — владелец и привязка (DFD/требование/NFR).
  it('SA-STR-035 проверяет STRIDE/FMEA во frontmatter и таблицах', () => {
    // frontmatter: нет владельца и связей
    const badStrideFm = run035(regDoc('registry: stride\n', 'Реестр STRIDE', 'Угроза подделки.'));
    expect(badStrideFm.some((d) => d.message.includes('Реестр (stride): не указан владелец'))).toBe(
      true,
    );
    expect(
      badStrideFm.some((d) =>
        d.message.includes('угроза без связи с требованием или элементом DFD'),
      ),
    ).toBe(true);

    // frontmatter: владелец + ссылка на требование → чисто
    const goodStrideFm = run035(
      regDoc(
        'registry: stride\nowner: Security\nstatus: open\n',
        'Реестр STRIDE',
        'Угроза Tampering для FR-007.',
      ),
    );
    expect(goodStrideFm).toEqual([]);

    const badFmeaFm = run035(regDoc('registry: fmea\n', 'Реестр FMEA', 'Отказ таймаута.'));
    expect(badFmeaFm.some((d) => d.message.includes('Реестр (fmea): не указан владелец'))).toBe(
      true,
    );
    expect(badFmeaFm.some((d) => d.message.includes('строка без связи с требованием/NFR'))).toBe(
      true,
    );
    const goodFmeaFm = run035(
      regDoc(
        'registry: fmea\nowner: QA\nstatus: open\n',
        'Реестр FMEA',
        'Отказ при таймауте NFR-002.',
      ),
    );
    expect(goodFmeaFm).toEqual([]);

    // Табличный STRIDE: строка без владельца/связи → две диагностики; полная строка → чисто.
    const strideTable = (row: string) =>
      regDoc(
        '',
        'Реестр STRIDE',
        ['| Угроза | Класс | DFD | Владелец | Связь |', '|---|---|---|---|---|', row].join('\n'),
      );
    const badRow = run035(strideTable('| Подделка | Spoofing | P1 |  |  |'));
    expect(badRow.some((d) => d.message.includes('не указан владелец'))).toBe(true);
    expect(badRow.some((d) => d.message.includes('угроза без связи'))).toBe(true);

    const goodRow = run035(strideTable('| Подделка | Spoofing | DFD:P1 | SecOps | FR-007 |'));
    expect(goodRow).toEqual([]);

    // Табличный FMEA с NFR-ссылкой и владельцем → чисто.
    const fmeaTable = run035(
      regDoc(
        '',
        'Реестр FMEA',
        ['| Отказ | Владелец | Связь |', '|---|---|---|', '| Таймаут шлюза | QA | NFR-002 |'].join(
          '\n',
        ),
      ),
    );
    expect(fmeaTable).toEqual([]);
  });
});
