import {
  buildElicitationKit,
  DEFAULT_CONFIG,
  ELICITATION_STAGES,
  formatElicitationKit,
  runStructural,
} from '../../src/core/index.js';
import { registryKindFromHeading } from '../../src/core/rules/helpers.js';

describe('F-51.1: elicitation kits, RACI и журнал конфликтов', () => {
  it('кит собирается для всех 7 доменов и всех 4 сценариев', () => {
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

  it('registryKindFromHeading распознаёт RACI и конфликты', () => {
    expect(registryKindFromHeading('Матрица RACI')).toBe('raci');
    expect(registryKindFromHeading('Журнал конфликтов требований')).toBe('conflict');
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
});
