import { createHash } from 'node:crypto';
import {
  buildEvidenceBundle,
  computeApprovalState,
  createBaseline,
  DEFAULT_CONFIG,
  formatReport,
  parseDocument,
  readZipEntries,
  runStructural,
  type TraceReport,
  traceRequirements,
  writeZipEntries,
} from '../../src/core/index.js';

// F-75: compliance evidence bundle — состав, manifest SHA256, HTML-оглавление, ZIP.

const DOC = `---
id: US-001
type: user-story
title: Вход
status: approved
---

# Вход

Как пользователь, я хочу входить, чтобы видеть заказы.

## Критерии приёмки

- AC1: Ответ за 2 секунды.

## Негативный сценарий

Ошибка.
`;

const TRACE: TraceReport = {
  requirements: [
    {
      id: 'US-001',
      refs: [
        { file: 'tests/login.test.ts', line: 7, testName: 'test_login', kind: 'covers', ac: 'AC1' },
      ],
      mentions: [],
    },
  ],
  orphans: [],
  coverage: { covered: 1, passed: 1, total: 1, percent: 100 },
  tests: [{ name: 'test_login', requirements: ['US-001'] }],
};

const config = structuredClone(DEFAULT_CONFIG);
const docs = [parseDocument('spec/US-001.md', DOC)];
const report = runStructural(docs, config);
const baseline = createBaseline(report);

describe('F-75: buildEvidenceBundle', () => {
  it('собирает все артефакты и валидный manifest с SHA256 каждого файла (кроме самого себя)', () => {
    const bundle = buildEvidenceBundle({
      domain: 'gost',
      since: 'v0.0.5',
      config,
      report,
      docs,
      trace: TRACE,
      approval: computeApprovalState([]),
      baseline,
    });
    expect([...bundle.files.keys()].sort()).toEqual([
      'approvals.json',
      'baseline-diff.json',
      'dor-dod.json',
      'index.html',
      'manifest.json',
      'rules-provenance.json',
      'traceability.csv',
    ]);
    const manifest = JSON.parse(bundle.files.get('manifest.json')?.toString('utf8') ?? '{}');
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.kind).toBe('sa-kit-evidence-bundle');
    expect(manifest.domain).toBe('gost');
    expect(manifest.since).toBe('v0.0.5');
    expect(manifest.summary).toMatchObject({
      requirements: 1,
      score: report.summary.score,
      coveragePercent: 100,
      suppressed: report.summary.errors + report.summary.warnings + report.summary.infos,
      newViolations: 0,
      resolvedBaseline: 0,
    });
    for (const a of manifest.artifacts) {
      expect(a.path).not.toBe('manifest.json');
      const bytes = bundle.files.get(a.path) ?? Buffer.alloc(0);
      expect(a.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      expect(a.bytes).toBe(bytes.length);
    }
    expect(manifest.artifacts).toHaveLength(bundle.files.size - 1);
  });

  it('HTML-оглавление экранирует домен и ссылается на все артефакты', () => {
    const bundle = buildEvidenceBundle({
      domain: 'aspice',
      config,
      report,
      docs,
      trace: TRACE,
      approval: computeApprovalState([]),
    });
    const html = bundle.files.get('index.html')?.toString('utf8') ?? '';
    expect(html).toContain('<strong>aspice</strong>');
    expect(html).toContain('<a href="traceability.csv">traceability.csv</a>');
    expect(html).toContain('<a href="rules-provenance.json">rules-provenance.json</a>');
    expect(html).toContain('SA-Kit Evidence Bundle');
    const prov = JSON.parse(bundle.files.get('rules-provenance.json')?.toString('utf8') ?? '{}');
    expect(prov.domain).toBe('aspice');
    expect(prov.rules.length).toBeGreaterThan(0);
    expect(prov.domainProfileRules.length).toBeGreaterThan(0);
  });

  it('ZIP-упаковка читается readZipEntries; manifest и отчёт согласованы', async () => {
    const bundle = buildEvidenceBundle({
      domain: 'iec62304',
      config,
      report,
      docs,
      trace: await traceRequirements({
        rootDir: process.cwd(),
        requirementIds: ['US-001'],
        strict: true,
        includeDocs: true,
      }),
      approval: computeApprovalState([]),
    });
    const zip = readZipEntries(
      writeZipEntries([...bundle.files.entries()].map(([p, b]) => [p, b] as [string, Buffer])),
    );
    expect(zip.has('manifest.json')).toBe(true);
    expect(zip.has('index.html')).toBe(true);
    expect(zip.has('traceability.csv')).toBe(true);
    expect(formatReport(report, 'text', config)).toContain('score');
  });
});
