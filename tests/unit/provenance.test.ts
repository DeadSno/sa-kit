import { buildRuleProvenance, formatRuleProvenance } from '../../src/core/index.js';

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
