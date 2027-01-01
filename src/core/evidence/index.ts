import { createHash } from 'node:crypto';
import { applyBaseline, type Baseline, fingerprintDiagnostic } from '../baseline/index.js';
import { DOMAIN_PROFILES } from '../config/domains.js';
import type { SaKitConfig } from '../config/index.js';
import { type ApprovalState, evaluateWorkflowGates } from '../review-workflow/index.js';
import { listRuleDefinitions } from '../rules/index.js';
import type { ProvenanceReport } from '../rules/provenance.js';
import { formatTraceCsv } from '../tracer/index.js';
import type { ParsedDocument, Report, TraceReport } from '../types/index.js';

/**
 * F-75: compliance evidence bundle для аудитора — детерминированный ZIP-пакет:
 * матрица трассировки, approval-состояния, baseline-diff, DoR/DoD, provenance
 * правил, manifest с SHA256 каждого артефакта и HTML-оглавление.
 */

export type EvidenceDomain = 'gost' | 'aspice' | 'iec62304';

export const EVIDENCE_DOMAINS: readonly EvidenceDomain[] = ['gost', 'aspice', 'iec62304'];

export interface EvidenceInput {
  domain: EvidenceDomain;
  since?: string;
  config: SaKitConfig;
  report: Report;
  docs: ParsedDocument[];
  trace: TraceReport;
  approval: ApprovalState;
  baseline?: Baseline;
  provenance?: ProvenanceReport;
  /** Текст комментариев ревью (если задан), попадает в approvals.json. */
  reviewSource?: string;
}

export interface EvidenceManifestArtifact {
  path: string;
  sha256: string;
  bytes: number;
}

export interface EvidenceBundle {
  /** Все файлы пакета (включая manifest.json и index.html), готовые к записи в ZIP. */
  files: Map<string, Buffer>;
  manifest: {
    schemaVersion: 1;
    kind: 'sa-kit-evidence-bundle';
    domain: EvidenceDomain;
    since?: string;
    summary: {
      requirements: number;
      score: number;
      errors: number;
      warnings: number;
      coveragePercent: number;
      definitionOfReady: boolean;
      definitionOfDone: boolean;
      suppressed: number;
      newViolations: number;
      resolvedBaseline: number;
    };
    artifacts: EvidenceManifestArtifact[];
  };
}

function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function fingerprintSet(report: Report): Set<string> {
  const out = new Set<string>();
  const ordinals = new Map<string, number>();
  for (const f of report.files) {
    for (const d of f.diagnostics) {
      const key = `${f.path}|${d.ruleId}|${d.message}`;
      const ordinal = ordinals.get(key) ?? 0;
      ordinals.set(key, ordinal + 1);
      out.add(fingerprintDiagnostic(f.path, d, ordinal));
    }
  }
  return out;
}

/** Строит детерминированный набор артефактов доказательной папки. */
export function buildEvidenceBundle(input: EvidenceInput): EvidenceBundle {
  const { config, report, trace, approval, domain, since } = input;
  const gates = evaluateWorkflowGates(report, approval, {
    hasBusinessGoal: true,
  });
  const baseline = input.baseline;
  const applied = baseline ? applyBaseline(report, baseline, config) : undefined;
  const currentFingerprints = fingerprintSet(report);
  const baselineFingerprints = new Set((baseline?.entries ?? []).map((e) => e.fingerprint));
  const suppressed = applied?.suppressed ?? 0;
  const newViolations = [...currentFingerprints].filter(
    (fp) => !baselineFingerprints.has(fp),
  ).length;
  const resolvedBaseline = baseline
    ? [...baselineFingerprints].filter((fp) => !currentFingerprints.has(fp)).length
    : 0;

  const artifacts = new Map<string, string>();

  // 1) Матрица трассировки (CSV, та же схема, что trace --format csv).
  artifacts.set('traceability.csv', formatTraceCsv(trace));

  // 2) Approval-состояния и DoR/DoD.
  artifacts.set(
    'approvals.json',
    `${JSON.stringify(
      {
        approval,
        gates,
        ...(input.reviewSource ? { reviewComments: input.reviewSource } : {}),
      },
      null,
      2,
    )}\n`,
  );

  // 3) Baseline-diff.
  artifacts.set(
    'baseline-diff.json',
    `${JSON.stringify(
      {
        hasBaseline: Boolean(baseline),
        baselineVersion: baseline?.version ?? null,
        baselineEntries: baseline?.entries.length ?? 0,
        suppressed,
        newViolations,
        resolvedBaseline,
      },
      null,
      2,
    )}\n`,
  );

  // 4) DoR/DoD отдельным артефактом для аудитора.
  artifacts.set('dor-dod.json', `${JSON.stringify({ gates, summary: report.summary }, null, 2)}\n`);

  // 5) Provenance правил (каталог + доменный профиль + опционально корпус разметки).
  const domainProfile = DOMAIN_PROFILES[domain];
  artifacts.set(
    'rules-provenance.json',
    `${JSON.stringify(
      {
        domain,
        domainProfileRules: domainProfile.customRules.map((r) => r.id),
        rules: listRuleDefinitions(),
        corpusProvenance: input.provenance ?? null,
      },
      null,
      2,
    )}\n`,
  );

  // 6) HTML-оглавление со ссылками на все артефакты и SHA256.
  const summary = {
    requirements: input.docs.length,
    score: report.summary.score,
    errors: report.summary.errors,
    warnings: report.summary.warnings,
    coveragePercent: trace.coverage.percent,
    definitionOfReady: gates.definitionOfReady,
    definitionOfDone: gates.definitionOfDone,
    suppressed,
    newViolations,
    resolvedBaseline,
  };
  const html = [
    '<!doctype html>',
    '<html lang="ru"><head><meta charset="utf-8">',
    '<title>SA-Kit Evidence Bundle</title>',
    '</head><body>',
    '<h1>SA-Kit — комплект доказательств</h1>',
    `<p>Домен: <strong>${escapeHtml(domain)}</strong>${since ? `; срез: <strong>${escapeHtml(since)}</strong>` : ''}</p>`,
    '<table border="1"><thead><tr><th>Показатель</th><th>Значение</th></tr></thead><tbody>',
    ...Object.entries(summary).map(
      ([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`,
    ),
    '</tbody></table>',
    '<h2>Артефакты</h2><ul>',
    ...[...artifacts.keys()]
      .sort()
      .map((p) => `<li><a href="${escapeHtml(p)}">${escapeHtml(p)}</a></li>`),
    '</ul></body></html>',
    '',
  ].join('\n');

  const files = new Map<string, Buffer>();
  for (const [path, text] of artifacts) files.set(path, Buffer.from(text, 'utf8'));
  files.set('index.html', Buffer.from(html, 'utf8'));

  // Manifest перечисляет SHA256 всех артефактов, кроме самого manifest.json.
  const manifestArtifacts: EvidenceManifestArtifact[] = [...files.keys()].sort().map((path) => {
    const data = files.get(path) as Buffer;
    return {
      path,
      sha256: createHash('sha256').update(data).digest('hex'),
      bytes: data.length,
    };
  });
  const manifest = {
    schemaVersion: 1 as const,
    kind: 'sa-kit-evidence-bundle' as const,
    domain,
    ...(since ? { since } : {}),
    summary,
    artifacts: manifestArtifacts,
  };
  files.set('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
  return { files, manifest };
}
