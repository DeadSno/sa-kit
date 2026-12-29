import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';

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
});
