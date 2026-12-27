import {
  DEFAULT_CONFIG,
  type IncrementalState,
  runIncremental,
  runStructural,
} from '../../src/core/index.js';

const DOC = (id: string, body: string): string => `---
id: ${id}
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${body}

## Критерии приёмки

- AC1: Проверяемо.

## Негативный сценарий

Ошибка ввода.
`;

describe('runIncremental (F-02.2)', () => {
  it('неизменённые файлы не перепроверяются, связанные с изменённым попадают в affectedFiles', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const files = [
      { path: 'a.md', source: DOC('US-001', 'Система работает быстро.') },
      { path: 'b.md', source: DOC('US-002', 'См. US-001.') },
      { path: 'c.md', source: DOC('US-003', 'Ничего не упоминает.') },
    ];
    const state: IncrementalState = { hashes: new Map() };
    const first = runIncremental(files, config, state);
    expect(first.changedFiles).toEqual(['a.md', 'b.md', 'c.md']);
    expect(first.report).toEqual(runStructural(files, config));

    // Меняем только a.md; b.md ссылается на US-001 → affected, c.md → unchanged.
    const b = files[1];
    const c = files[2];
    if (!b || !c) throw new Error('нет фикстур');
    const second = runIncremental(
      [{ path: 'a.md', source: DOC('US-001', 'Система работает медленно.') }, b, c],
      config,
      state,
      first.report,
    );
    expect(second.changedFiles).toEqual(['a.md']);
    expect(second.affectedFiles).toEqual(['b.md']);
    expect(second.unchangedFiles).toEqual(['c.md']);
    expect(second.report.files).toHaveLength(3);
    expect(second.report.summary.errors).toBe(0);
  });

  it('P1-40.1: удалённый файл попадает в changedFiles и не остаётся в merged-отчёте', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const a = { path: 'a.md', source: DOC('US-001', 'Система работает быстро.') };
    const b = { path: 'b.md', source: DOC('US-002', 'Ничего не упоминает.') };
    const state: IncrementalState = { hashes: new Map() };
    const first = runIncremental([a, b], config, state);
    expect(first.report.files.map((f) => f.path)).toEqual(['a.md', 'b.md']);

    const second = runIncremental([a], config, state, first.report);
    expect(second.changedFiles).toEqual(['b.md']);
    expect(second.unchangedFiles).toEqual(['a.md']);
    expect(second.report.files.map((f) => f.path)).toEqual(['a.md']);
    expect(state.hashes.has('b.md')).toBe(false);
  });

  it('P1-40.2: traceRequirementIds пробрасываются в частичный пересчёт (SA-STR-024 не пропадает)', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const files = [{ path: 'a.md', source: DOC('US-001', 'Система работает быстро.') }];
    const state: IncrementalState = { hashes: new Map() };
    const first = runIncremental(files, config, state);
    const edited = [{ path: 'a.md', source: DOC('US-001', 'Система работает медленно.') }];
    const second = runIncremental(edited, config, state, first.report, {
      traceRequirementIds: [],
    });
    expect(second.changedFiles).toEqual(['a.md']);
    expect(second.report.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-024');
    // Полный прогон с тем же trace-входом обязан дать тот же SA-STR-024.
    const full = runStructural(edited, config, { traceRequirementIds: [] });
    expect(full.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-024');
  });

  it('P1-40.2: новый файл с тем же ID пересчитывает прежний файл (SA-STR-003 в обоих)', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const a = { path: 'a.md', source: DOC('US-001', 'Система работает быстро.') };
    const state: IncrementalState = { hashes: new Map() };
    const first = runIncremental([a], config, state);
    const b = { path: 'b.md', source: DOC('US-001', 'Совсем другой текст про отчёты.') };
    const second = runIncremental([a, b], config, state, first.report);
    expect(second.changedFiles).toEqual(['b.md']);
    expect(second.affectedFiles).toContain('a.md');
    for (const f of second.report.files) {
      expect(
        f.diagnostics.map((d) => d.ruleId),
        f.path,
      ).toContain('SA-STR-003');
    }
  });
});
