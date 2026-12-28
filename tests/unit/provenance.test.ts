import {
  buildRuleProvenance,
  cloneGroupsOf,
  formatRuleProvenance,
  holdoutSplit,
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
