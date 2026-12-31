import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** P2-120.1: зафиксированный baseline перформанс-гейта и его presence в CI. */
describe('P2-120.1: perf gate baseline', () => {
  const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

  it('baseline содержит 120 файлов, допуск 25% и все три метрики', () => {
    const b = JSON.parse(read('scripts/perf-baseline.json')) as {
      schemaVersion: number;
      files: number;
      runs: number;
      tolerancePercent: number;
      metrics: Record<string, number>;
      envBaselines?: Record<string, Record<string, number>>;
    };
    expect(b.schemaVersion).toBe(1);
    expect(b.files).toBe(120);
    expect(b.tolerancePercent).toBe(25);
    expect(b.runs).toBeGreaterThanOrEqual(5);
    for (const m of ['fullMs', 'incrementalUnchangedMs', 'incrementalOneChangedMs']) {
      expect(b.metrics[m], m).toBeGreaterThan(0);
      // Отдельная база для CI ubuntu / Node 22 (реальное измерение на runner).
      expect(b.envBaselines?.['linux|22']?.[m], `linux|22 ${m}`).toBeGreaterThan(0);
    }
  });

  it('CI запускает job perf на Node 22 с гейтом и self-check регрессии', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toContain('Perf regression gate (P2-120)');
    expect(ci).toContain('node-version: 22');
    expect(ci).toContain('node scripts/perf-gate.mjs');
    expect(ci).toContain('node scripts/perf-gate-physical-test.mjs');
  });
});
