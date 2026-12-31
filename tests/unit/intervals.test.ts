import { DEFAULT_CONFIG, parseDocument, runStructural } from '../../src/core/index.js';
import { extractIntervalConstraints } from '../../src/core/rules/intervals.js';

/** F-63.1: интервальная алгебра и SA-STR-057. */
describe('F-63.1: несовместимость интервалов одного параметра', () => {
  const doc = (id: string, body: string): string =>
    `---\nid: ${id}\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run = (pairs: [string, string][]) =>
    runStructural(
      pairs.map(([id, body], i) => ({ path: `f${i + 1}.md`, source: doc(id, body) })),
      structuredClone(DEFAULT_CONFIG),
    );

  it('парсит операторы ≥/≤/не менее/не более/от..до/± в базовых единицах', () => {
    const parsed = extractIntervalConstraints(
      parseDocument(
        'a.md',
        'Система должна отвечать не менее чем за 100 мс, не более 500 мс, ≥ 2 с, ≤ 3000 мс, от 1 до 4 с, 100 ± 10 мс.',
      ),
    );
    const lows = parsed.map((c) => c.low).filter((v): v is number => v !== undefined);
    const highs = parsed.map((c) => c.high).filter((v): v is number => v !== undefined);
    expect(lows).toContain(0.1); // 100 мс → 0.1 с
    expect(lows).toContain(2); // ≥ 2 с
    expect(lows).toContain(1); // от 1 до 4 с
    expect(lows).toContain(0.09); // 100 ± 10 мс
    expect(highs).toContain(0.5); // не более 500 мс
    expect(highs).toContain(3); // ≤ 3000 мс
    expect(highs).toContain(4); // от 1 до 4 с
    expect(highs).toContain(0.11); // 100 ± 10 мс
  });

  it('несовместимые границы («не менее 100 мс» vs «не более 50 мс») → SA-STR-057, без дубля 043', () => {
    const report = run([
      ['FR-01', 'Система должна отвечать не менее чем за 100 мс.'],
      ['FR-02', 'Система должна отвечать не более чем за 50 мс.'],
    ]);
    const diags = report.files.flatMap((f) =>
      f.diagnostics.map((d) => `${f.path}:${d.ruleId}: ${d.message}`),
    );
    expect(diags.filter((d) => d.includes('SA-STR-057'))).toHaveLength(2);
    expect(diags.some((d) => d.includes('SA-STR-043'))).toBe(false);
    expect(diags.some((d) => d.includes('не менее') && d.includes('не более'))).toBe(true);
  });

  it('совместимые границы и диапазоны 043 не дают ложного SA-STR-057', () => {
    const ok = run([
      ['FR-01', 'Система должна отвечать не менее чем за 100 мс.'],
      ['FR-02', 'Система должна отвечать не более чем за 500 мс.'],
    ]);
    expect(ok.files.flatMap((f) => f.diagnostics).some((d) => d.ruleId === 'SA-STR-057')).toBe(
      false,
    );

    const ranges = run([
      ['FR-01', 'Система должна обрабатывать от 2 до 5 секунд.'],
      ['FR-02', 'Система должна обрабатывать от 3 до 5 секунд.'],
    ]);
    expect(ranges.files.flatMap((f) => f.diagnostics).some((d) => d.ruleId === 'SA-STR-057')).toBe(
      false,
    );
    expect(ranges.files.flatMap((f) => f.diagnostics).some((d) => d.ruleId === 'SA-STR-043')).toBe(
      true,
    );
  });

  it('границы 057: равные пороги, допуск ± и символы ≥/≤ с конверсией единиц', () => {
    const equal = run([
      ['FR-01', 'Система должна отвечать не менее чем за 100 мс.'],
      ['FR-02', 'Система должна отвечать не более чем за 0,1 с.'],
    ]);
    expect(equal.files.flatMap((f) => f.diagnostics).some((d) => d.ruleId === 'SA-STR-057')).toBe(
      false,
    );

    const tolerance = run([
      ['FR-01', 'Система должна отвечать 100 ± 10 мс.'],
      ['FR-02', 'Система должна отвечать не более чем за 105 мс.'],
    ]);
    expect(
      tolerance.files.flatMap((f) => f.diagnostics).some((d) => d.ruleId === 'SA-STR-057'),
    ).toBe(false);

    const symbols = run([
      ['FR-01', 'Система должна отвечать за ≥ 2 с.'],
      ['FR-02', 'Система должна отвечать за ≤ 500 мс.'],
    ]);
    expect(symbols.files.flatMap((f) => f.diagnostics).some((d) => d.ruleId === 'SA-STR-057')).toBe(
      true,
    );
  });
});

/** F-63.2: SA-STR-058 перцентильная консистентность (6 кейсов). */
describe('F-63.2: SA-STR-058 перцентили', () => {
  const doc = (body: string): string =>
    `---\nid: NFR-058\ntype: nfr\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run058 = (body: string) =>
    (
      runStructural([{ path: 'nfr.md', source: doc(body) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-058');

  it('1 (позитив): p50 ≤ 500 мс, p95 ≤ 100 мс, p99 ≤ 50 мс — инверсия порогов', () => {
    const diags = run058('Время ответа: p50 ≤ 500 мс, p95 ≤ 100 мс, p99 ≤ 50 мс.');
    expect(diags.length).toBeGreaterThanOrEqual(2);
    expect(diags.some((d) => d.message.includes('Перцентили p50'))).toBe(true);
  });

  it('2 (негатив): монотонные p50/p95/p99 — чисто', () => {
    expect(run058('Время ответа: p50 ≤ 100 мс, p95 ≤ 500 мс, p99 ≤ 1000 мс.')).toEqual([]);
  });

  it('3 (граница): равные пороги p50 = p95 — чисто', () => {
    expect(run058('Время ответа: p50 ≤ 100 мс, p95 ≤ 100 мс.')).toEqual([]);
  });

  it('4 (позитив): среднее > p95 — диагностика', () => {
    const diags = run058('Время ответа: среднее ≤ 500 мс, p95 ≤ 100 мс.');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('Среднее');
  });

  it('5 (негатив): среднее ≤ p95 — чисто', () => {
    expect(run058('Время ответа: среднее ≤ 100 мс, p95 ≤ 500 мс.')).toEqual([]);
  });

  it('6 (граница): разные размерности и разные окна — ложных срабатываний нет', () => {
    expect(run058('Время ответа: p50 ≤ 500 мс. Память: p95 ≤ 100 МБ.')).toEqual([]);
    expect(run058('Время ответа: p50 ≤ 500 мс. Время ответа: p99 ≤ 50 мс.')).toEqual([]);
  });
});
