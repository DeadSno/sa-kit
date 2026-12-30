import { DEFAULT_CONFIG, mergeDiagnostics, runStructural } from '../../src/core/index.js';
import type { Diagnostic, Report } from '../../src/core/types/index.js';

/** F-85.1: scoring.mode file | per-requirement. */
describe('F-85.1: режим скоринга per-requirement', () => {
  const warns: Diagnostic[] = [1, 2, 3].map((i) => ({
    ruleId: 'SA-STR-006',
    severity: 'warn',
    message: `Слово-туман ${i}`,
    range: { start: { line: i, column: 1 }, end: { line: i, column: 10 } },
    source: 'structural',
  }));

  const collectionReport = (requirementCount: number): Report => ({
    schemaVersion: 1,
    files: [
      {
        path: 'collection.md',
        id: null,
        score: 100,
        diagnostics: [],
        requirementCount,
      },
    ],
    summary: { errors: 0, warnings: 0, infos: 0, score: 100 },
    exitCode: 0,
  });

  it('дефолт — file; режим помечается в summary', () => {
    expect(DEFAULT_CONFIG.scoring.mode).toBe('file');
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.thresholds.failUnder = 95;
    const fileMode = mergeDiagnostics(collectionReport(30), 'collection.md', warns, cfg);
    // 3 warn = штраф 9 → score 91 < 95 → гейт провален.
    expect(fileMode.summary.score).toBe(91);
    expect(fileMode.exitCode).toBe(1);
    expect(fileMode.summary.scoringMode).toBe('file');

    const perReqCfg = structuredClone(cfg);
    perReqCfg.scoring.mode = 'per-requirement';
    const perReq = mergeDiagnostics(collectionReport(30), 'collection.md', warns, perReqCfg);
    // Штраф 9 / 30 требований = 0.3 → score 100; гейт пройден.
    expect(perReq.summary.score).toBe(100);
    expect(perReq.exitCode).toBe(0);
    expect(perReq.summary.scoringMode).toBe('per-requirement');
  });

  it('обычный документ (requirementCount=1) не меняет score между режимами', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    const fileMode = mergeDiagnostics(collectionReport(1), 'collection.md', warns, cfg);
    const perReqCfg = structuredClone(cfg);
    perReqCfg.scoring.mode = 'per-requirement';
    const perReq = mergeDiagnostics(collectionReport(1), 'collection.md', warns, perReqCfg);
    expect(perReq.summary.score).toBe(fileMode.summary.score);
    expect(perReq.summary.score).toBe(91);
  });

  it('runStructural: неразвёрнутая коллекция из 30 ID-секций получает requirementCount=30', () => {
    const sections = Array.from(
      { length: 30 },
      (_, i) =>
        `### FR-${String(i + 1).padStart(3, '0')} — Требование ${i + 1}\n\nТекст требования.`,
    ).join('\n\n');
    const source = `# Коллекция требований\n\n${sections}\n`;
    const report = runStructural(
      [{ path: 'collection.md', source }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.files).toHaveLength(1);
    expect(report.files[0]?.requirementCount).toBe(30);
  });
});
