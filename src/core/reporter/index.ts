import { fingerprintDiagnostic } from '../baseline/index.js';
import type { SaKitConfig } from '../config/index.js';
import { listRuleDefinitions } from '../rules/index.js';
import { SEMANTIC_RULES } from '../semantic/index.js';
import { CORE_VERSION, type Report, type Severity } from '../types/index.js';

export type ReportFormat = 'text' | 'json' | 'sarif' | 'html' | 'badge' | 'csv';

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
  if (s.metrics) {
    const m = s.metrics;
    lines.push(
      `Метрики: completeness=${m.completeness} clarity=${m.clarity} testability=${m.testability} traceability=${m.traceability ?? 'n/a'} consistency=${m.consistency}`,
    );
  }
  lines.push(
    `\nИтого: errors=${s.errors} warnings=${s.warnings} infos=${s.infos} score=${s.score} exit=${report.exitCode}`,
  );
  return lines.join('\n');
}

export function formatSarif(report: Report, config?: SaKitConfig): unknown {
  const allRules = [
    ...listRuleDefinitions(),
    ...SEMANTIC_RULES.map((r) => ({
      id: r.id,
      title: r.title,
      defaultSeverity: 'warn' as const,
    })),
    ...(config?.customRules.map((r) => ({
      id: r.id,
      title: r.title,
      defaultSeverity: r.severity,
    })) ?? []),
  ];
  const ruleIds = new Set(report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId)));
  const sarifRules = allRules
    .filter((r) => ruleIds.has(r.id) || r.id.startsWith('SA-STR-') || r.id.startsWith('SA-SEM-'))
    .map((r) => ({
      id: r.id,
      name: r.id.replace(/[^A-Za-z0-9_]/g, '_'),
      shortDescription: { text: r.title },
      fullDescription: { text: r.title },
      defaultConfiguration: { level: r.defaultSeverity === 'error' ? 'error' : 'warning' },
      helpUri: 'https://github.com/DeadSno/sa-kit#readme',
    }));
  // SARIF artifactLocation.uri не допускает фрагмент (#FR-01); диапазон строки
  // сохраняется через region/partialFingerprints.
  const uriOf = (path: string): string => (path.split('#')[0] ?? path).replace(/\\/g, '/');
  const ordinals = new Map<string, number>();
  const fingerprintOf = (path: string, ruleId: string, message: string): string => {
    const key = `${ruleId}|${path}|${message.replace(/\s+/g, ' ').trim()}`;
    const ordinal = ordinals.get(key) ?? 0;
    ordinals.set(key, ordinal + 1);
    return fingerprintDiagnostic(
      path,
      { ruleId, message } as Report['files'][number]['diagnostics'][number],
      ordinal,
    );
  };
  const results = report.files.flatMap((f) =>
    f.diagnostics.map((d) => {
      const uri = uriOf(f.path);
      return {
        ruleId: d.ruleId,
        level: d.severity === 'error' ? 'error' : d.severity === 'warn' ? 'warning' : 'note',
        message: { text: d.message },
        partialFingerprints: { 'sa-kit/v2': fingerprintOf(f.path, d.ruleId, d.message) },
        ...(d.suggestion
          ? {
              fixes: [
                {
                  artifactChanges: [
                    {
                      artifactLocation: { uri },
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
              artifactLocation: { uri },
              region: {
                startLine: d.range.start.line,
                startColumn: d.range.start.column,
                endLine: d.range.end.line,
                endColumn: d.range.end.column,
              },
            },
          },
        ],
      };
    }),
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

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function formatHtml(report: Report): string {
  const s = report.summary;
  const metrics = s.metrics
    ? `<tr><td>completeness</td><td>${s.metrics.completeness}</td></tr><tr><td>clarity</td><td>${s.metrics.clarity}</td></tr><tr><td>testability</td><td>${s.metrics.testability}</td></tr><tr><td>traceability</td><td>${s.metrics.traceability ?? 'n/a'}</td></tr><tr><td>consistency</td><td>${s.metrics.consistency}</td></tr>`
    : '';
  const files = report.files
    .map((f) => {
      const rows = f.diagnostics
        .map(
          (d) =>
            `<tr><td>${d.range.start.line}:${d.range.start.column}</td><td>${escapeHtml(d.severity)}</td><td>${escapeHtml(d.ruleId)}</td><td>${escapeHtml(d.message)}</td></tr>`,
        )
        .join('\n');
      return `<h2>${escapeHtml(f.path)}${f.id ? ` [${escapeHtml(f.id)}]` : ''} — score ${f.score}</h2><table><thead><tr><th>Поз.</th><th>Severity</th><th>Правило</th><th>Сообщение</th></tr></thead><tbody>${rows}</tbody></table>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>SA-Kit отчёт</title><style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse;margin-bottom:1.5rem}td,th{border:1px solid #ccc;padding:.3rem .6rem;text-align:left}h2{font-size:1rem}</style></head>
<body><h1>SA-Kit — отчёт</h1>
<p>errors=${s.errors} warnings=${s.warnings} infos=${s.infos} score=${s.score} exit=${report.exitCode}</p>
${metrics ? `<table>${metrics}</table>` : ''}
${files}
</body></html>`;
}

/** Компактный SVG-бейдж с процентом score (F-14.2). */
export function formatBadge(report: Report): string {
  const score = report.summary.score;
  const color =
    score >= 90 ? '#4c1' : score >= 70 ? '#dfb317' : score >= 50 ? '#fe7d37' : '#e05d44';
  const label = 'sa-kit score';
  const value = String(score);
  const labelW = label.length * 6 + 10;
  const valueW = value.length * 6 + 10;
  const total = labelW + valueW;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img" aria-label="${label}: ${value}"><rect width="${labelW}" height="20" fill="#555"/><rect x="${labelW}" width="${valueW}" height="20" fill="${color}"/><text x="${labelW / 2}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">${label}</text><text x="${labelW + valueW / 2}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">${value}</text></svg>`;
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** CSV-диагностики для spreadsheet-обработки (F-13.1). */
export function formatCsv(report: Report): string {
  const lines = ['path,line,column,severity,ruleId,message'];
  for (const f of report.files) {
    for (const d of f.diagnostics) {
      lines.push(
        [
          csvCell(f.path),
          d.range.start.line,
          d.range.start.column,
          d.severity,
          d.ruleId,
          csvCell(d.message),
        ].join(','),
      );
    }
  }
  return lines.join('\n');
}

export function formatReport(report: Report, format: ReportFormat, config?: SaKitConfig): string {
  switch (format) {
    case 'json':
      return JSON.stringify(report, null, 2);
    case 'sarif':
      return JSON.stringify(formatSarif(report, config), null, 2);
    case 'html':
      return formatHtml(report);
    case 'badge':
      return formatBadge(report);
    case 'csv':
      return formatCsv(report);
    default:
      return formatText(report);
  }
}
