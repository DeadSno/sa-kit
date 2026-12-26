import { listRuleDefinitions } from '../rules/index.js';
import { CORE_VERSION, type Report, type Severity } from '../types/index.js';

export type ReportFormat = 'text' | 'json' | 'sarif';

const ANSI: Record<Severity, string> = { error: '31', warn: '33', info: '36' };

function useColor(): boolean {
  return Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
}

function paint(sev: Severity, s: string): string {
  return useColor() ? `\u001b[${ANSI[sev]}m${s}\u001b[0m` : s;
}

export function formatText(report: Report): string {
  const lines: string[] = [];
  for (const file of report.files) {
    const header = `${file.path}${file.id ? ` [${file.id}]` : ''} — score ${file.score}`;
    lines.push(header);
    for (const d of file.diagnostics) {
      lines.push(
        `  ${file.path}:${d.range.start.line}:${d.range.start.column} ${paint(d.severity, d.severity)} ${d.ruleId} ${d.message}`,
      );
    }
  }
  const s = report.summary;
  lines.push(
    `\nИтого: errors=${s.errors} warnings=${s.warnings} infos=${s.infos} score=${s.score} exit=${report.exitCode}`,
  );
  return lines.join('\n');
}

export function formatSarif(report: Report): unknown {
  const rules = listRuleDefinitions();
  const ruleIds = new Set(report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId)));
  const sarifRules = rules
    .filter((r) => ruleIds.has(r.id))
    .map((r) => ({
      id: r.id,
      name: r.id.replace(/[^A-Za-z0-9_]/g, '_'),
      shortDescription: { text: r.title },
      fullDescription: { text: r.title },
      helpUri: 'https://github.com/DeadSno/sa-kit#readme',
    }));
  const results = report.files.flatMap((f) =>
    f.diagnostics.map((d) => ({
      ruleId: d.ruleId,
      level: d.severity === 'error' ? 'error' : d.severity === 'warn' ? 'warning' : 'note',
      message: { text: d.message },
      ...(d.suggestion
        ? {
            fixes: [
              {
                artifactChanges: [
                  {
                    artifactLocation: { uri: f.path.replace(/\\/g, '/') },
                    replacements: [
                      {
                        deletedRegion: {
                          startLine: d.range.start.line,
                          startColumn: d.range.start.column,
                          endLine: d.range.end.line,
                          endColumn: d.range.end.column,
                        },
                        insertedContent: { text: d.suggestion },
                      },
                    ],
                  },
                ],
              },
            ],
          }
        : {}),
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: f.path.replace(/\\/g, '/') },
            region: {
              startLine: d.range.start.line,
              startColumn: d.range.start.column,
              endLine: d.range.end.line,
              endColumn: d.range.end.column,
            },
          },
        },
      ],
    })),
  );
  return {
    $schema:
      'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'sa-kit',
            version: CORE_VERSION,
            informationUri: 'https://github.com/DeadSno/sa-kit',
            rules: sarifRules,
          },
        },
        results,
      },
    ],
  };
}

export function formatReport(report: Report, format: ReportFormat): string {
  switch (format) {
    case 'json':
      return JSON.stringify(report, null, 2);
    case 'sarif':
      return JSON.stringify(formatSarif(report), null, 2);
    default:
      return formatText(report);
  }
}
