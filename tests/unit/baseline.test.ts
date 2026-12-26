import {
  applyBaseline,
  createBaseline,
  fingerprintDiagnostic,
} from '../../src/core/baseline/index.js';
import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';

const BAD = `---
type: user-story
title: Плохая история
---

# Плохая история

Пользователь должен быстро входить.
`;

describe('baseline', () => {
  it('подавляет известные нарушения и не трогает новые', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const report = runStructural([{ path: 'bad.md', source: BAD }], config);
    expect(report.summary.errors).toBeGreaterThan(0);

    const baseline = createBaseline(report);
    expect(baseline.entries.length).toBe(
      report.summary.errors + report.summary.warnings + report.summary.infos,
    );

    const applied = applyBaseline(report, baseline, config);
    expect(applied.suppressed).toBeGreaterThan(0);
    expect(applied.report.summary.errors).toBe(0);
    expect(applied.report.exitCode).toBe(0);

    const withNew = runStructural(
      [
        { path: 'bad.md', source: BAD },
        { path: 'new.md', source: BAD.replace('# Плохая история', '# Новая история') },
      ],
      config,
    );
    const appliedWithNew = applyBaseline(withNew, baseline, config);
    expect(appliedWithNew.report.summary.errors).toBeGreaterThan(0);
  });

  it('fingerprint стабилен для одинаковых нарушений', () => {
    const d = {
      ruleId: 'SA-STR-001',
      severity: 'error' as const,
      message: 'Нет идентификатора',
      range: { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } },
      source: 'structural' as const,
    };
    expect(fingerprintDiagnostic('a.md', d)).toBe(fingerprintDiagnostic('a.md', d));
    expect(fingerprintDiagnostic('a.md', d)).not.toBe(fingerprintDiagnostic('b.md', d));
  });
});
