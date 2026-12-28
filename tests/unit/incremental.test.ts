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

  it('P1-48.1: включение trace без изменения файла даёт SA-STR-024; появление покрытия его снимает', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const files = [{ path: 'a.md', source: DOC('US-001', 'Система работает быстро.') }];
    const state: IncrementalState = { hashes: new Map() };
    const first = runIncremental(files, config, state);
    expect(first.report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-024');

    // changed=0, но trace включён с пустым покрытием → 024 появляется.
    const second = runIncremental(files, config, state, first.report, {
      traceRequirementIds: [],
    });
    expect(second.changedFiles).toEqual([]);
    expect(second.report.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-024');

    // Тест с US-001 появился: изменился только trace-контекст → 024 исчезает.
    const third = runIncremental(files, config, state, second.report, {
      traceRequirementIds: ['US-001'],
    });
    expect(third.changedFiles).toEqual([]);
    expect(third.report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-024');

    // Выключение trace → 024 исчезает обратно (как в полном прогоне без trace).
    const fourth = runIncremental(files, config, state, third.report);
    expect(fourth.report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-024');
  });

  it('P2-66.2: корневой файл коллекции с affected-секцией не числится unchanged', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.collections.enabled = true;
    const coll = {
      path: 'coll.md',
      source:
        '# Требования\n\n### FR-01\n\nСистема должна показывать слоты.\n\n### FR-02\n\nСистема должна рассчитывать сумму. См. US-001.\n',
    };
    const other = { path: 'other.md', source: DOC('US-001', 'Текст про US-001.') };
    const state: IncrementalState = { hashes: new Map() };
    const first = runIncremental([coll, other], config, state);
    const editedOther = { path: 'other.md', source: DOC('US-001', 'Текст про US-001 изменён.') };
    const second = runIncremental([coll, editedOther], config, state, first.report);
    expect(second.affectedFiles).toContain('coll.md#FR-02');
    expect(second.unchangedFiles).not.toContain('coll.md');
  });

  it('P2-63: inline-code упоминание ID влияет на affected в инкрементальном прогоне', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const a = { path: 'a.md', source: DOC('US-001', 'Система работает быстро.') };
    const b = { path: 'b.md', source: DOC('US-002', 'См. `US-001` в примерах кода.') };
    const state: IncrementalState = { hashes: new Map() };
    const first = runIncremental([a, b], config, state);
    const editedA = { path: 'a.md', source: DOC('US-001', 'Система работает медленно.') };
    const second = runIncremental([editedA, b], config, state, first.report);
    expect(second.affectedFiles).toContain('b.md');
  });

  it('P1-48.2: удаление/создание файла по markdown-ссылке помечает ссылающийся документ affected', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const a = {
      path: 'a.md',
      source: DOC('US-001', 'Подробности: [other](other.md).'),
    };
    const other = {
      path: 'other.md',
      source: DOC('US-002', 'Ничего не упоминает.'),
    };
    const state: IncrementalState = { hashes: new Map() };
    const first = runIncremental([a, other], config, state);

    const afterDelete = runIncremental([a], config, state, first.report);
    expect(afterDelete.changedFiles).toEqual(['other.md']);
    expect(afterDelete.affectedFiles).toContain('a.md');

    const afterCreate = runIncremental([a, other], config, state, afterDelete.report);
    expect(afterCreate.changedFiles).toEqual(['other.md']);
    expect(afterCreate.affectedFiles).toContain('a.md');
  });
});
