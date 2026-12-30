import {
  checkKataExercise,
  DEFAULT_CONFIG,
  generateKataExercises,
  KATA_MUTATIONS,
  runStructural,
} from '../../src/core/index.js';

describe('F-53: тренажёр требований (kata)', () => {
  it('детерминирован по seed и не повторяет мутации внутри упражнения', () => {
    const a = generateKataExercises({ seed: 42, level: 3, count: 3 });
    const b = generateKataExercises({ seed: 42, level: 3, count: 3 });
    expect(a).toEqual(b);
    for (const e of a) {
      expect(new Set(e.mutations).size).toBe(e.mutations.length);
      expect(e.mutations).toHaveLength(3);
    }
    const other = generateKataExercises({ seed: 7, level: 3, count: 3 });
    expect(other.map((e) => e.source)).not.toEqual(a.map((e) => e.source));
  });

  it('каждая мутация уровня 1 реально вызывает своё правило в lint', () => {
    for (const mutation of KATA_MUTATIONS) {
      // Подбираем seed, при котором генератор выбрал именно эту мутацию.
      let found: ReturnType<typeof generateKataExercises>[number] | undefined;
      for (let seed = 1; seed <= 60 && !found; seed++) {
        const [exercise] = generateKataExercises({ seed, level: 1, count: 1 });
        if (exercise?.mutations[0] === mutation.id) found = exercise;
      }
      if (!found) throw new Error(`seed для мутации ${mutation.id} не найден`);
      const report = runStructural(
        [{ path: 'kata.md', source: found.source }],
        structuredClone(DEFAULT_CONFIG),
      );
      const actual = (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId);
      const feedback = checkKataExercise(found, actual);
      expect(feedback.passed, mutation.id).toBe(true);
      expect(feedback.found).toEqual(mutation.expectedRuleIds);
    }
  });

  it('F-53.2: несколько мутаций на одном базовом предложении не теряются (seed 3, level 2)', () => {
    const [exercise] = generateKataExercises({ seed: 3, level: 2, count: 1 });
    if (!exercise) throw new Error('нет упражнения');
    expect(exercise.mutations).toHaveLength(2);
    expect(exercise.expectedRuleIds).toContain('SA-STR-006');
    const config = structuredClone(DEFAULT_CONFIG);
    const report = runStructural([{ path: 'kata.md', source: exercise.source }], config);
    const feedback = checkKataExercise(
      exercise,
      (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId),
    );
    expect(feedback.passed).toBe(true);
  });

  it('checkKataExercise: found/missed/passed', () => {
    const [exercise] = generateKataExercises({ seed: 5, level: 2, count: 1 });
    if (!exercise) throw new Error('нет упражнения');
    const ok = checkKataExercise(exercise, exercise.expectedRuleIds);
    expect(ok.passed).toBe(true);
    const partial = checkKataExercise(exercise, exercise.expectedRuleIds.slice(0, -1));
    expect(partial.passed).toBe(false);
    expect(partial.missed).toContain(exercise.expectedRuleIds.at(-1));
  });
});
