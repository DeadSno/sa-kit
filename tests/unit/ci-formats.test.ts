import { DEFAULT_CONFIG, formatReport } from '../../src/core/index.js';
import { formatCiReport } from '../../src/core/reporter/ci-formats.js';
import type { Report } from '../../src/core/types/index.js';

/** F-90.1: конвертеры SARIF-отчёта в GitLab Code Quality / CodeClimate / Sonar. */
describe('F-90.1: CI-форматы отчёта', () => {
  const report: Report = {
    schemaVersion: 1,
    files: [
      {
        path: 'spec/a.md#FR-01',
        id: 'FR-01',
        score: 80,
        diagnostics: [
          {
            ruleId: 'SA-STR-001',
            severity: 'error',
            message: 'Нет идентификатора',
            range: { start: { line: 3, column: 1 }, end: { line: 3, column: 10 } },
            source: 'structural',
          },
          {
            ruleId: 'SA-STR-021',
            severity: 'warn',
            message: 'AC без измеримого критерия',
            range: { start: { line: 12, column: 1 }, end: { line: 12, column: 40 } },
            source: 'structural',
          },
          {
            ruleId: 'SA-STR-012',
            severity: 'info',
            message: 'Найден TODO',
            range: { start: { line: 20, column: 1 }, end: { line: 20, column: 8 } },
            source: 'structural',
          },
        ],
      },
    ],
    summary: { errors: 1, warnings: 1, infos: 1, score: 80 },
    exitCode: 1,
  };

  it('gitlab-codequality: массив issue с fingerprint, severity и путём без #фрагмента', () => {
    const parsed = JSON.parse(formatCiReport(report, 'gitlab-codequality')) as Array<
      Record<string, unknown>
    >;
    expect(parsed).toHaveLength(3);
    const first = parsed[0] as {
      check_name: string;
      severity: string;
      fingerprint: string;
      location: { path: string; lines: { begin: number } };
    };
    expect(first.check_name).toBe('SA-STR-001');
    expect(first.severity).toBe('major');
    expect(first.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(first.location.path).toBe('spec/a.md');
    expect(first.location.lines.begin).toBe(3);
    const warn = parsed[1] as { severity: string };
    const info = parsed[2] as { severity: string };
    expect(warn.severity).toBe('minor');
    expect(info.severity).toBe('info');
    // Нет CodeClimate-полей type/categories в GitLab-схеме.
    expect(parsed[0]).not.toHaveProperty('type');
    expect(parsed[0]).not.toHaveProperty('categories');
  });

  it('codeclimate: issue с type/categories и диапазоном строк', () => {
    const parsed = JSON.parse(formatCiReport(report, 'codeclimate')) as Array<
      Record<string, unknown>
    >;
    expect(parsed).toHaveLength(3);
    const first = parsed[0] as {
      type: string;
      categories: string[];
      location: { lines: { begin: number; end: number } };
    };
    expect(first.type).toBe('issue');
    expect(first.categories).toEqual(['Style']);
    expect(first.location.lines).toEqual({ begin: 3, end: 3 });
    const warn = parsed[1] as { location: { lines: { begin: number; end: number } } };
    expect(warn.location.lines).toEqual({ begin: 12, end: 12 });
  });

  it('sonar: Generic Issue Import с engineId, severity и textRange', () => {
    const parsed = JSON.parse(formatCiReport(report, 'sonar')) as {
      issues: Array<Record<string, unknown>>;
    };
    expect(parsed.issues).toHaveLength(3);
    const first = parsed.issues[0] as {
      engineId: string;
      ruleId: string;
      severity: string;
      type: string;
      primaryLocation: {
        filePath: string;
        textRange: { startLine: number; endLine: number };
      };
    };
    expect(first.engineId).toBe('sa-kit');
    expect(first.ruleId).toBe('SA-STR-001');
    expect(first.severity).toBe('CRITICAL');
    expect(first.type).toBe('CODE_SMELL');
    expect(first.primaryLocation.filePath).toBe('spec/a.md');
    expect(first.primaryLocation.textRange).toEqual({ startLine: 3, endLine: 3 });
    const warn = parsed.issues[1] as { severity: string };
    const info = parsed.issues[2] as { severity: string };
    expect(warn.severity).toBe('MAJOR');
    expect(info.severity).toBe('INFO');
  });

  it('translate применяется к сообщениям; formatReport отдаёт все три формата', () => {
    const translated = formatCiReport(report, 'gitlab-codequality', () => 'TRANSLATED');
    expect(translated).toContain('TRANSLATED');
    const enConfig = structuredClone(DEFAULT_CONFIG);
    enConfig.locale = 'en';
    for (const fmt of ['gitlab-codequality', 'codeclimate', 'sonar'] as const) {
      const out = formatReport(report, fmt, enConfig);
      expect(() => JSON.parse(out)).not.toThrow();
    }
  });
});
