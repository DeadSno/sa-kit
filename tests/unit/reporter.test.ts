import {
  DEFAULT_CONFIG,
  formatCsv,
  formatHtml,
  formatSarif,
  formatText,
} from '../../src/core/index.js';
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

  it('P1-8: полный реестр правил, чистый URI без фрагмента и partialFingerprints', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [
      {
        id: 'SA-CUS-001',
        title: 'Запрет',
        kind: 'pattern',
        pattern: 'TODO',
        message: 'Нельзя',
        severity: 'warn',
      },
    ];
    const report: Report = {
      schemaVersion: 1,
      files: [
        {
          path: 'fr.md#FR-01',
          id: 'FR-01',
          score: 90,
          diagnostics: [
            {
              ruleId: 'SA-STR-006',
              severity: 'warn',
              message: 'Слово-туман «быстро»',
              range: { start: { line: 3, column: 1 }, end: { line: 3, column: 10 } },
              source: 'structural',
            },
            {
              ruleId: 'SA-CUS-001',
              severity: 'warn',
              message: 'Нельзя',
              range: { start: { line: 4, column: 1 }, end: { line: 4, column: 10 } },
              source: 'structural',
            },
          ],
        },
      ],
      summary: { errors: 0, warnings: 2, infos: 0, score: 90 },
      exitCode: 0,
    };
    const sarif = formatSarif(report, config) as {
      runs: {
        tool: { driver: { rules: { id: string }[] } };
        results: { partialFingerprints: Record<string, string>; locations: unknown[] }[];
      }[];
    };
    const ruleIds = sarif.runs[0]?.tool.driver.rules.map((r) => r.id) ?? [];
    expect(ruleIds).toContain('SA-STR-006');
    expect(ruleIds).toContain('SA-SEM-003');
    expect(ruleIds).toContain('SA-CUS-001');
    const results = sarif.runs[0]?.results ?? [];
    expect(results[0]?.partialFingerprints['sa-kit/v2']).toHaveLength(64);
    expect(results[0]?.partialFingerprints['sa-kit/v2']).not.toBe(
      results[1]?.partialFingerprints['sa-kit/v2'],
    );
    const loc = results[0]?.locations[0] as {
      physicalLocation: { artifactLocation: { uri: string } };
    };
    expect(loc.physicalLocation.artifactLocation.uri).toBe('fr.md');
  });

  it('F-19.2/19.3: locale en переводит сообщения, ru по умолчанию не меняется', () => {
    const report: Report = {
      schemaVersion: 1,
      files: [
        {
          path: 'a.md',
          id: null,
          score: 90,
          diagnostics: [
            {
              ruleId: 'SA-STR-001',
              severity: 'error',
              message: 'Нет идентификатора: заполните поле "id" во frontmatter, например US-042',
              range: { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } },
              source: 'structural',
            },
          ],
        },
      ],
      summary: { errors: 1, warnings: 0, infos: 0, score: 90 },
      exitCode: 1,
    };
    const en = formatText(report, 'en');
    const ru = formatText(report, 'ru');
    expect(en).toContain('Missing identifier');
    expect(en).toContain('Total:');
    expect(ru).toContain('Нет идентификатора');
    expect(ru).toContain('Итого:');
  });
});

describe('formatCsv / formatHtml (P2-22)', () => {
  const reportWith = (message: string): Report => ({
    schemaVersion: 1,
    files: [
      {
        path: 'a.md',
        id: 'US-001',
        score: 97,
        diagnostics: [
          {
            ruleId: 'SA-CUS-001',
            severity: 'warn',
            message,
            range: { start: { line: 1, column: 1 }, end: { line: 1, column: 4 } },
            source: 'structural',
          },
        ],
      },
    ],
    summary: {
      errors: 0,
      warnings: 1,
      infos: 0,
      score: 97,
      metrics: {
        completeness: 100,
        clarity: 98,
        testability: 50,
        traceability: null,
        consistency: 100,
      },
    },
    exitCode: 0,
  });

  it('CSV: формульные ячейки нейтрализуются префиксом, \\r — в кавычках', () => {
    for (const dangerous of ['=2+5', '+cmd', '-cmd', '@SUM(A1)', '  =cmd', '\t=cmd']) {
      const csv = formatCsv(reportWith(dangerous));
      expect(csv).toContain(`,'${dangerous}`);
    }
    const withCr = formatCsv(reportWith('a\rb'));
    expect(withCr).toContain('"a\rb"');
    expect(formatCsv(reportWith('обычное сообщение'))).toContain(',обычное сообщение');
  });

  it('HTML: lang, заголовок и шапка по локали отчёта', () => {
    const en = formatHtml(reportWith('x'), 'en');
    expect(en).toContain('<html lang="en">');
    expect(en).toContain('<title>SA-Kit report</title>');
    expect(en).toContain('<th>Pos.</th>');
    expect(en).toContain('<th>Rule</th>');
    expect(en).toContain('<th>Message</th>');
    expect(en).toContain('<td>completeness</td>');
    expect(en).not.toContain('Поз.');
    expect(en).not.toContain('SA-Kit отчёт');

    const ru = formatHtml(reportWith('x'), 'ru');
    expect(ru).toContain('<html lang="ru">');
    expect(ru).toContain('<th>Поз.</th>');
    expect(ru).toContain('<th>Правило</th>');
    expect(ru).toContain('<td>Полнота</td>');
  });
});
