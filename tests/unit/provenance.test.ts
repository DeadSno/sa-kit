import {
  buildExternalMetrics,
  buildRuleProvenance,
  cloneGroupsOf,
  formatExternalMetrics,
  formatRuleProvenance,
  holdoutSplit,
  parsePromiseCsv,
} from '../../src/core/index.js';

const CORPUS = [
  JSON.stringify({ id: 'S1', expect: 'SA-STR-001', source: 'synthetic F-25: positive' }),
  JSON.stringify({ id: 'S2', expect: ['SA-STR-001', 'SA-STR-006'], source: 'INCOSE GtWR v4' }),
  JSON.stringify({
    id: 'S3',
    expect: null,
    source: 'synthetic F-33.3 (SA-STR-045): negative-valid',
  }),
  JSON.stringify({
    id: 'S4',
    expect: 'SA-STR-047',
    source: 'synthetic F-30.2 (SA-STR-047): positive',
  }),
].join('\n');

describe('P2-36.2: hold-out разбиение корпуса', () => {
  it('детерминировано по sha256(текст), независимо от порядка строк и сохраняет все элементы', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ id: `S${i}`, text: `Требование №${i}.` }));
    const first = holdoutSplit(rows, 0.7);
    const shuffled = holdoutSplit([...rows].reverse(), 0.7);
    expect(first.dev.length + first.test.length).toBe(rows.length);
    expect(new Set(first.dev.map((r) => r.id))).toEqual(new Set(shuffled.dev.map((r) => r.id)));
    expect(new Set(first.test.map((r) => r.id))).toEqual(new Set(shuffled.test.map((r) => r.id)));
    expect(first.dev.length).toBeGreaterThan(first.test.length);
    // Одинаковый текст всегда в одной группе.
    const firstRow = rows[0] ?? { id: 'S0', text: 'x' };
    const secondRow = rows[1] ?? { id: 'S1', text: 'y' };
    const dup = holdoutSplit([firstRow, firstRow, secondRow], 0.7);
    expect(dup.dev.length + dup.test.length).toBe(3);
  });
});

describe('P2-36.2: группы одинаковых текстов корпуса (clone groups)', () => {
  it('группирует нормализованно одинаковые тексты, сортирует по размеру и не берёт одиночки', () => {
    const groups = cloneGroupsOf([
      { id: 'S1', text: 'Система платит.', expect: 'SA-STR-021' },
      { id: 'S2', text: '  система   платит. ', expect: null },
      { id: 'S3', text: 'Система платит.', expect: 'SA-STR-021' },
      { id: 'S4', text: 'Другой текст.', expect: null },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.ids).toEqual(['S1', 'S2', 'S3']);
    expect(groups[0]?.expects).toEqual(['"SA-STR-021"', 'null']);
    expect(cloneGroupsOf([{ text: 'один' }])).toEqual([]);
  });

  it('P1-59.1: одинаковый текст в разном контексте harness — не дубликат наблюдения', () => {
    const groups = cloneGroupsOf([
      { id: 'C13', text: 'Этот отчёт формируется ночами.', section: 'Формулировка' },
      { id: 'C14', text: 'Этот отчёт формируется ночами.', section: 'Общие сведения' },
      { id: 'S119', text: 'Отчёт будет осуществляться автоматически.' },
      { id: 'S133', text: 'Отчёт будет осуществляться автоматически.' },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.ids).toEqual(['S119', 'S133']);
  });
});

describe('P2-36.1: парсер PROMISE_exp CSV', () => {
  it('разбирает кавычки, экранированные кавычки и классы; пустые строки пропускает', () => {
    const rows = parsePromiseCsv(
      [
        'ProjectID,RequirementText,_class_',
        '1,"The system shall refresh every 60 seconds.",PE',
        '2,"The ""system"" shall be available 99% of the time.",A',
        '3,,F',
      ].join('\n'),
    );
    expect(rows).toEqual([
      { text: 'The system shall refresh every 60 seconds.', cls: 'PE', project: '1' },
      { text: 'The "system" shall be available 99% of the time.', cls: 'A', project: '2' },
    ]);
    expect(() => parsePromiseCsv('a,b\n1,2')).toThrow(/RequirementText\/class/);
  });
});

describe('P2-36.3: метрики на внешних/живых кейсах отдельно от gate', () => {
  it('считает precision и нижнюю границу recall только по external-кейсам, игнорируя synthetic', () => {
    const corpus = [
      JSON.stringify({
        id: 'C1',
        text: 'Система работает быстро.',
        expect: 'SA-STR-006',
        source: 'sa-portfolio a.md:1',
      }),
      JSON.stringify({
        id: 'C2',
        text: 'Система должна отвечать за 2 секунды.',
        expect: null,
        source: 'sa-portfolio b.md:1',
      }),
      JSON.stringify({
        id: 'S1',
        text: 'Система работает быстро.',
        expect: 'SA-STR-006',
        source: 'synthetic F-25: positive',
      }),
    ].join('\n');
    const report = buildExternalMetrics(corpus);
    expect(report.totalExternalCases).toBe(2);
    const r006 = report.byRule.find((r) => r.ruleId === 'SA-STR-006');
    expect(r006).toMatchObject({
      positives: 1,
      negatives: 0,
      tp: 1,
      fp: 0,
      fn: 0,
      precision: 100,
      recallLowerBound: 100,
    });
    expect(formatExternalMetrics(report)).toContain('SA-STR-006: external(+1/-0)');
    expect(report.note).toContain('нижняя граница');
    expect(report.skippedLines).toBe(0);
  });

  it('P2-93: битые строки JSONL считаются в skippedLines, а не пропадают молча', () => {
    const corpus = [
      JSON.stringify({
        id: 'C1',
        text: 'Система работает быстро.',
        expect: 'SA-STR-006',
        source: 'sa-portfolio a.md:1',
      }),
      '{broken json',
      JSON.stringify({ id: 'C2', expect: null, source: 'sa-portfolio b.md:1' }),
    ].join('\n');
    const provenance = buildRuleProvenance(corpus);
    // Распарсенные строки (даже без text) в total попадают; пропускается только битый JSON.
    expect(provenance.totalCases).toBe(2);
    expect(provenance.skippedLines).toBe(1);
    expect(formatRuleProvenance(provenance)).toContain('Пропущено битых строк корпуса: 1');
    const external = buildExternalMetrics(corpus);
    expect(external.totalExternalCases).toBe(1);
    // Битый JSON + внешняя строка без text.
    expect(external.skippedLines).toBe(2);
    expect(formatExternalMetrics(external)).toContain('Пропущено битых строк корпуса: 2');
  });
});

describe('P2-36.3: per-rule provenance валидации', () => {
  it('отделяет synthetic/external/none и не приравнивает gate 100% к точности', () => {
    const report = buildRuleProvenance(CORPUS);
    expect(report.byRule['SA-STR-001']).toMatchObject({
      synthetic: 1,
      external: 1,
      none: false,
      total: 2,
    });
    expect(report.byRule['SA-STR-006']).toMatchObject({ synthetic: 0, external: 1 });
    expect(report.byRule['SA-STR-045']).toMatchObject({
      synthetic: 0,
      external: 0,
      none: true,
      negatives: 1,
    });
    expect(report.byRule['SA-STR-047']?.synthetic).toBe(1);
    expect(report.externalCases).toBe(1);
    expect(report.syntheticCases).toBe(3);
    expect(report.note).toContain('не является оценкой precision/recall');
    const text = formatRuleProvenance(report, ['SA-STR-001', 'SA-STR-045', 'SA-STR-036']);
    expect(text).toContain('SA-STR-001: synthetic(1) external(1)');
    expect(text).toContain('SA-STR-045: synthetic(0) external(0) none negatives(1)');
    expect(text).toContain('SA-STR-036: нет разметки (none)');
  });
});
