import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyBaseline,
  createBaseline,
  createSemanticSnapshot,
  diffSemanticSnapshots,
  fingerprintDiagnostic,
  legacyFingerprintDiagnostic,
  saveBaseline,
} from '../../src/core/baseline/index.js';
import { DEFAULT_CONFIG, parseDocument, runStructural } from '../../src/core/index.js';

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
    expect(fingerprintDiagnostic('a.md', d, 0)).toBe(fingerprintDiagnostic('a.md', d, 0));
    expect(fingerprintDiagnostic('a.md', d, 0)).toBe(fingerprintDiagnostic('a.md', d, 0));
    expect(fingerprintDiagnostic('a.md', d, 0)).not.toBe(fingerprintDiagnostic('b.md', d, 0));
    expect(fingerprintDiagnostic('a.md', d, 0)).not.toBe(fingerprintDiagnostic('a.md', d, 1));
  });

  it('P1-7: два одинаковых «быстро» в одном файле получают разные ordinal и подавляются по одному', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const source =
      '---\nid: US-900\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nСистема должна быстро работать и быстро отвечать.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n';
    const report = runStructural([{ path: 'a.md', source }], config);
    const vague = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-006') ?? [];
    expect(vague.length).toBeGreaterThanOrEqual(2);
    const baseline = createBaseline(report);
    expect(baseline.version).toBe(2);
    const countSame = baseline.entries.filter((e) => e.ruleId === 'SA-STR-006').length;
    expect(countSame).toBe(vague.length);
    expect(applyBaseline(report, baseline, config).suppressed).toBe(
      report.summary.errors + report.summary.warnings + report.summary.infos,
    );
    // Удаляем одно из двух «быстро» — второе остаётся подавленным, новое нарушение всплывает.
    const changed = runStructural(
      [{ path: 'a.md', source: source.replace(' и быстро отвечать', ' и отвечать') }],
      config,
    );
    expect(applyBaseline(changed, baseline, config).suppressed).toBeGreaterThan(0);
  });

  it('P1-7: baseline версии 1 сохраняет совместимость', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const report = runStructural([{ path: 'bad.md', source: BAD }], config);
    const d = report.files[0]?.diagnostics[0];
    if (!d) throw new Error('нет диагностики');
    const v1 = {
      version: 1 as const,
      entries: [
        {
          fingerprint: legacyFingerprintDiagnostic('bad.md', d),
          ruleId: d.ruleId,
          path: 'bad.md',
          message: d.message,
        },
      ],
    };
    expect(applyBaseline(report, v1, config).suppressed).toBe(1);
  });

  it('P1-50: fingerprint одинаков для разных написаний пути; старый Windows-baseline подавляет', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const report = runStructural([{ path: 'spec/bad.md', source: BAD }], config);
    const d = report.files[0]?.diagnostics.find((x) => x.ruleId === 'SA-STR-006');
    if (!d) throw new Error('нет диагностики SA-STR-006');
    expect(fingerprintDiagnostic('spec\\bad.md', d, 0)).toBe(
      fingerprintDiagnostic('spec/bad.md', d, 0),
    );
    expect(fingerprintDiagnostic('./spec/bad.md', d, 0)).toBe(
      fingerprintDiagnostic('spec/bad.md', d, 0),
    );
    // Запись старого CLI-baseline: путь с `\`, fingerprint посчитан по старому написанию.
    const msg = d.message.replace(/\s+/g, ' ').trim();
    const legacyBaseline = {
      version: 2 as const,
      entries: [
        {
          fingerprint: createHash('sha256')
            .update(`SA-STR-006|spec\\bad.md|${msg}|0`)
            .digest('hex'),
          ruleId: d.ruleId,
          path: 'spec\\bad.md',
          message: d.message,
        },
      ],
    };
    const applied = applyBaseline(report, legacyBaseline, config);
    expect(applied.suppressed).toBe(1);
    expect(applied.report.files[0]?.diagnostics.some((x) => x.ruleId === 'SA-STR-006')).toBe(false);
  });

  // F-52.1: семантический diff — AC, пороги, NFR-цели, переформулировки.
  it('F-52: diff снимков видит добавленные/удалённые AC, изменённые пороги и переписывание', () => {
    const before = createSemanticSnapshot([
      parseDocument(
        'us.md',
        `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\nСистема отвечает за 2 с.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n- AC2: Показывает ошибку при пустом вводе.\n\n## Негативный сценарий\n\nОшибка.\n`,
      ),
      parseDocument(
        'nfr.md',
        `---\nid: NFR-001\ntype: nfr\ntitle: N\nstatus: draft\nmetric: latency\nmeasurement: p95\nconditions: normal\nwindow: 7d\ntarget: < 200 мс\n---\n\n# N\n\nСистема отвечает за 200 мс.\n`,
      ),
    ]);
    const after = createSemanticSnapshot([
      parseDocument(
        'us.md',
        `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\nСистема отвечает за 5 с при полной нагрузке.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n- AC3: Блокирует учётную запись после трёх попыток.\n\n## Негативный сценарий\n\nОшибка.\n`,
      ),
      parseDocument(
        'nfr.md',
        `---\nid: NFR-001\ntype: nfr\ntitle: N\nstatus: draft\nmetric: latency\nmeasurement: p95\nconditions: normal\nwindow: 7d\ntarget: < 300 мс\n---\n\n# N\n\nСистема отвечает за 300 мс.\n`,
      ),
    ]);
    const diff = diffSemanticSnapshots(before, after);
    expect(diff.acAdded).toEqual([
      { id: 'US-001', ac: 'AC3: Блокирует учётную запись после трёх попыток.' },
    ]);
    expect(diff.acRemoved).toEqual([
      { id: 'US-001', ac: 'AC2: Показывает ошибку при пустом вводе.' },
    ]);
    expect(diff.thresholdsAdded.map((t) => t.threshold)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('time:5'),
        expect.stringContaining('time:0.3'),
      ]),
    );
    expect(diff.nfrTargetsChanged).toEqual([
      { id: 'NFR-001', field: 'target', before: '< 200 мс', after: '< 300 мс' },
    ]);
    // US-001 имеет изменения AC — в rewritten не попадает; NFR без AC — переписан.
    expect(diff.rewritten.map((r) => r.id)).toEqual(['NFR-001']);
    expect(diff.rewritten[0]?.similarity).toBeLessThan(1);
  });

  // F-51.3: scope creep — новые документы без бизнес-цели относительно снимка.
  it('F-51.3: semantic diff помечает новые документы без бизнес-цели как scope creep', () => {
    const before = createSemanticSnapshot([
      parseDocument(
        'us1.md',
        `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nbusinessGoal: увеличить конверсию\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n`,
      ),
    ]);
    const after = createSemanticSnapshot([
      parseDocument(
        'us1.md',
        `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nbusinessGoal: увеличить конверсию\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n`,
      ),
      parseDocument(
        'us2.md',
        `---\nid: US-002\ntype: user-story\ntitle: T2\nstatus: draft\n---\n\n# T2\n\nКак пользователь, я хочу другое действие, чтобы была польза.\n`,
      ),
      parseDocument(
        'us3.md',
        `---\nid: US-003\ntype: user-story\ntitle: T3\nstatus: draft\nsource: заказчик\n---\n\n# T3\n\nКак пользователь, я хочу третье действие, чтобы была польза.\n`,
      ),
    ]);
    const diff = diffSemanticSnapshots(before, after);
    expect(diff.addedDocs).toEqual(['US-002', 'US-003']);
    expect(diff.scopeCreep).toEqual([{ id: 'US-002', path: 'us2.md' }]);
  });

  it('P2-44: saveBaseline пишет атомарно (tmp+rename) и создаёт каталог', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sa-kit-baseline-atomic-'));
    const path = join(dir, 'nested', '.sa-kit-baseline.json');
    saveBaseline(path, { version: 2, entries: [] });
    expect(readdirSync(join(dir, 'nested'))).toEqual(['.sa-kit-baseline.json']);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 2, entries: [] });
  });
});
