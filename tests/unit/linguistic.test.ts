import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';
import { isVerbLike, lemmaOf, tokenize } from '../../src/core/rules/lexicon.js';

// P1-61: граничные лингвистические улучшения SA-STR-028/034 (INCOSE R18/R33)
const doc = (text: string, type = 'user-story', id = 'US-900'): string => `---
id: ${id}
type: ${type}
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${text}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

function rulesFor(source: string): string[] {
  const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
  return (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId);
}

describe('P1-61: лингвистические проверки составности и NFR-нормативности', () => {
  it('SA-STR-028 ловит два признака под одной модальностью, но не перечисление объектов', () => {
    expect(rulesFor(doc('The system shall be portable and waterproof.'))).toContain('SA-STR-028');
    expect(rulesFor(doc('The interface should be modern and easy to use.'))).toContain(
      'SA-STR-028',
    );
    expect(rulesFor(doc('The system shall store logs and send notifications.'))).not.toContain(
      'SA-STR-028',
    );
    expect(rulesFor(doc('The system shall respond within 2 seconds.'))).not.toContain('SA-STR-028');
  });

  it('SA-STR-034 ловит безмодальную нормативность NFR «are defined by»', () => {
    expect(
      rulesFor(doc('The allowable levels are defined by the regulator.', 'nfr', 'NFR-900')),
    ).toContain('SA-STR-034');
    expect(rulesFor(doc('Availability shall be at least 99.9%.', 'nfr', 'NFR-900'))).not.toContain(
      'SA-STR-034',
    );
    expect(
      rulesFor(doc('The allowable levels are defined by the regulator.', 'prd', 'FR-900')),
    ).not.toContain('SA-STR-034');
  });

  it('P2-97: SA-STR-009 и подписи реестров понимают de/fr', () => {
    const de = doc('Bei Fehler gibt das System den Code 400 zurück.');
    expect(rulesFor(de)).not.toContain('SA-STR-009');
    const fr = doc("En cas d'erreur, le système retourne le code 400.");
    expect(rulesFor(fr)).not.toContain('SA-STR-009');
    const noNegative = doc('Das System verarbeitet die Anfrage.').replace(
      '## Негативный сценарий\n\nОшибка ввода.',
      '',
    );
    expect(rulesFor(noNegative)).toContain('SA-STR-009');
    const registry = `---\nid: US-901\ntype: user-story\ntitle: T\nstatus: draft\nregistry: risk\n---\n\n# T\n\n- R-1: Verantwortlich: anna, Frist: 2020-01-01, Status: open\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    expect(rulesFor(registry)).toContain('SA-STR-035');
  });

  it('P1-61.2: heuristics.mode=advisory переводит эвристики в info, явный override сильнее', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.heuristics = { mode: 'advisory' };
    const src = doc('Система работает быстро.').replace(
      'Обработка занимает не более 2 секунд.',
      'Система обрабатывает заявку.',
    );
    const report = runStructural([{ path: 'a.md', source: src }], cfg);
    const diags = report.files[0]?.diagnostics ?? [];
    const heuristic = diags.find((d) => d.ruleId === 'SA-STR-006');
    expect(heuristic?.severity).toBe('info');
    const hard = diags.find((d) => d.ruleId === 'SA-STR-021');
    expect(hard?.severity).not.toBe('info');
    cfg.rules = { 'SA-STR-006': 'error' };
    const override = runStructural([{ path: 'a.md', source: src }], cfg);
    expect(override.files[0]?.diagnostics.find((d) => d.ruleId === 'SA-STR-006')?.severity).toBe(
      'error',
    );
  });

  it('P1-61.4: POS-слой — местоимение-подлежащее в середине предложения, expletive/объект не флагаются', () => {
    expect(rulesFor(doc('The report is generated and it is stored by the service.'))).toContain(
      'SA-STR-018',
    );
    expect(rulesFor(doc('The system shall validate it before saving.'))).not.toContain(
      'SA-STR-018',
    );
    expect(rulesFor(doc('The system ensures that it is possible to recover.'))).not.toContain(
      'SA-STR-018',
    );
  });

  it('P1-61.4: POS/лексемные варианты SA-STR-031/032/033', () => {
    expect(rulesFor(doc('The service is able to process orders.'))).toContain('SA-STR-031');
    expect(rulesFor(doc('The service has the ability to process orders.'))).toContain('SA-STR-031');
    expect(rulesFor(doc('The service is not allowed to store data.'))).toContain('SA-STR-032');
    expect(rulesFor(doc('The service shall never drop orders.'))).toContain('SA-STR-032');
    expect(rulesFor(doc('The service responds without delay.'))).toContain('SA-STR-033');
    expect(rulesFor(doc('The service responds within 2 seconds.'))).not.toContain('SA-STR-033');
  });

  // F-42.1: POS-адаптер за интерфейсом; wink без пакета — graceful fallback на builtin.
  it('F-42.1: loadPosAdapter и POS-теги приоритетнее эвристик', async () => {
    const { loadPosAdapter } = await import('../../src/core/index.js');
    const builtin = loadPosAdapter('builtin');
    expect(builtin.available).toBe(true);
    const missing = loadPosAdapter('wink', () => {
      throw new Error('Cannot find module wink-nlp');
    });
    expect(missing.available).toBe(false);
    expect(missing.adapter.name).toBe('builtin');
    const fake = {
      name: 'fake',
      tag: () =>
        new Map([
          ['frobnicate', 'VERB'],
          ['process', 'NOUN'],
        ]),
    };
    const tokens = tokenize('frobnicate process', fake);
    expect(tokens[0]).toMatchObject({ lower: 'frobnicate', pos: 'VERB' });
    expect(tokens[1]?.pos).toBe('NOUN');
    expect(isVerbLike(tokens[0] as never)).toBe(true);
    expect(isVerbLike(tokens[1] as never)).toBe(false);
  });

  it('P1-61.4: lemmaOf/ tokenize обрабатывают EN/RU словоформы', () => {
    expect(lemmaOf('processes')).toBe('process');
    expect(lemmaOf('storing')).toBe('stor');
    expect(lemmaOf('is')).toBe('be');
    expect(tokenize('The system processes it.').map((t) => t.lower)).toEqual([
      'the',
      'system',
      'processes',
      'it',
    ]);
  });

  // F-42.3: русская лемматизация словарём вместо стемминга для словоформ требований.
  it('F-42.3: RU_WORD_FORM_LEMMAS приоритетнее правил окончаний', () => {
    expect(lemmaOf('вводит')).toBe('ввести');
    expect(lemmaOf('вводят')).toBe('ввести');
    expect(lemmaOf('открывает')).toBe('открыть');
    expect(lemmaOf('обрабатывают')).toBe('обработать');
    expect(lemmaOf('операций')).toBe('операция');
    expect(tokenize('Система обрабатывает ввод.').map((t) => t.lemma)).toContain('обработать');
  });
});
