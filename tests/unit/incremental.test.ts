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
});
