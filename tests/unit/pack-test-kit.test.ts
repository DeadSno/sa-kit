import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCorpusScaffold,
  buildPackScaffold,
  defaultCorpusPath,
  evaluatePackCorpus,
  loadPackCases,
} from '../../src/cli/pack-test.js';

/** F-81.1: P/R-гейт пака по golden/anti-корпусу. */
describe('F-81.1: pack test kit', () => {
  it('скаффолд пака и корпуса согласованы: positive содержит паттерн, negative — нет', () => {
    const pack = buildPackScaffold('demo');
    const corpus = buildCorpusScaffold();
    expect(pack.rules).toHaveLength(1);
    expect(pack.rules[0]?.id).toBe('SA-CUS-001');
    expect(pack.rules[0]?.pattern).toBe('TODO');
    expect(corpus).toHaveLength(2);
    const pos = corpus.find((c) => c.id === 'POS-1');
    const neg = corpus.find((c) => c.id === 'NEG-1');
    expect(pos?.text).toContain('TODO');
    expect(pos?.expect).toBe('SA-CUS-001');
    expect(neg?.text).not.toContain('TODO');
    expect(neg?.expect).toBeNull();
    expect(defaultCorpusPath(join('packs', 'demo.json'))).toBe(join('packs', 'demo.labeled.jsonl'));
  });

  it('идеальный корпус даёт precision/recall 1 без расхождений', () => {
    const pack = buildPackScaffold('demo');
    const result = evaluatePackCorpus(pack.rules, buildCorpusScaffold());
    expect(result.cases).toBe(2);
    expect(result.tp).toBe(1);
    expect(result.fp).toBe(0);
    expect(result.fn).toBe(0);
    expect(result.precision).toBe(1);
    expect(result.recall).toBe(1);
    expect(result.misses).toHaveLength(0);
  });

  it('anti-кейс с паттерном — FP и precision < 1; пропущенный positive — FN и recall < 1', () => {
    const pack = buildPackScaffold('demo');
    const withFp = evaluatePackCorpus(pack.rules, [
      ...buildCorpusScaffold(),
      { id: 'FP-1', text: 'Здесь тоже есть TODO.', expect: null },
    ]);
    expect(withFp.fp).toBeGreaterThan(0);
    expect(withFp.precision).toBeLessThan(1);
    expect(withFp.misses.some((m) => m.id === 'FP-1' && m.unexpected.includes('SA-CUS-001'))).toBe(
      true,
    );

    const withFn = evaluatePackCorpus(pack.rules, [
      { id: 'FN-1', text: 'Чистый текст без маркера.', expect: 'SA-CUS-001' },
    ]);
    expect(withFn.fn).toBe(1);
    expect(withFn.recall).toBe(0);
    expect(withFn.misses[0]?.missing).toContain('SA-CUS-001');
  });

  it('loadPackCases читает JSONL и даёт понятную ошибку на битой строке', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sa-kit-packcases-'));
    try {
      const good = join(dir, 'good.labeled.jsonl');
      writeFileSync(good, `${JSON.stringify({ id: 'a', text: 'x', expect: null })}\n\n`, 'utf8');
      expect(loadPackCases(good)).toHaveLength(1);

      const bad = join(dir, 'bad.labeled.jsonl');
      writeFileSync(bad, `${JSON.stringify({ id: 'a' })}\n{not json}\n`, 'utf8');
      expect(() => loadPackCases(bad)).toThrow(/строка 2/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
