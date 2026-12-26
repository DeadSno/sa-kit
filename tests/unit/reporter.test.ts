import { formatSarif } from '../../src/core/reporter/index.js';
import type { Report } from '../../src/core/types/index.js';

describe('formatSarif', () => {
  it('включает fixes из suggestion семантической диагностики', () => {
    const report: Report = {
      schemaVersion: 1,
      files: [
        {
          path: 'a.md',
          id: 'US-001',
          score: 97,
          diagnostics: [
            {
              ruleId: 'SA-SEM-003',
              severity: 'warn',
              message: 'Неизмеримо',
              range: { start: { line: 3, column: 10 }, end: { line: 3, column: 25 } },
              source: 'semantic',
              suggestion: 'отвечать за p95 < 300 мс',
            },
          ],
        },
      ],
      summary: { errors: 0, warnings: 1, infos: 0, score: 97 },
      exitCode: 0,
    };
    const sarif = formatSarif(report) as {
      runs: { results: Record<string, unknown>[] }[];
    };
    const result = sarif.runs[0]?.results[0] ?? {};
    const fixes = result.fixes as {
      artifactChanges: { replacements: { insertedContent: { text: string } }[] }[];
    }[];
    expect(fixes?.[0]?.artifactChanges[0]?.replacements[0]?.insertedContent.text).toBe(
      'отвечать за p95 < 300 мс',
    );
  });
});
