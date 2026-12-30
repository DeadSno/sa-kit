/**
 * F-53: тренажёр требований (kata). Детерминированный генератор испорченных
 * требований: мутации по правилам → lint → score/feedback как упражнение.
 * Seed фиксирует выбор — упражнение воспроизводимо.
 */

export type KataMutation =
  | 'vague-words'
  | 'no-triad'
  | 'unmeasurable-ac'
  | 'no-negative'
  | 'bad-id'
  | 'compound-requirement'
  | 'technology-as-requirement';

export const KATA_MUTATIONS: { id: KataMutation; expectedRuleIds: string[]; hint: string }[] = [
  {
    id: 'vague-words',
    expectedRuleIds: ['SA-STR-006'],
    hint: 'непроверяемые слова-туманы',
  },
  {
    id: 'no-triad',
    expectedRuleIds: ['SA-STR-005'],
    hint: 'нет триады «роль → хочу → чтобы»',
  },
  {
    id: 'unmeasurable-ac',
    expectedRuleIds: ['SA-STR-021'],
    hint: 'AC без измеримого критерия',
  },
  {
    id: 'no-negative',
    expectedRuleIds: ['SA-STR-009'],
    hint: 'нет негативного сценария',
  },
  {
    id: 'bad-id',
    expectedRuleIds: ['SA-STR-002'],
    hint: 'ID не соответствует типу документа',
  },
  {
    id: 'compound-requirement',
    expectedRuleIds: ['SA-STR-028'],
    hint: 'несколько модальностей в одном предложении',
  },
  {
    id: 'technology-as-requirement',
    expectedRuleIds: ['SA-STR-055'],
    hint: 'технология под видом требования',
  },
];

const BASE_DOC = `---
id: US-001
type: user-story
title: Вход в систему
status: draft
---

# Вход в систему

Как пользователь, я хочу входить в систему по паролю, чтобы видеть свои заказы.

Система должна открывать главную страницу после ввода верного пароля за 2 с.

## Критерии приёмки

- AC1: При верном пароле открывается главная страница за 2 с.
- AC2: После третьей неверной попытки учётная запись блокируется на 15 мин.

## Негативный сценарий

При пустом пароле форма показывает ошибку «Заполните пароль».
`;

const BASE_STATEMENT =
  'Система должна открывать главную страницу после ввода верного пароля за 2 с.';

/** Вставка дополнительного нормативного предложения, если базовое уже заменено другой мутацией. */
function replaceOrAppend(source: string, extraSentence: string): string {
  if (source.includes(BASE_STATEMENT)) return source.replace(BASE_STATEMENT, extraSentence);
  const marker = '## Критерии приёмки';
  return source.replace(marker, `${extraSentence}\n\n${marker}`);
}

function applyMutation(source: string, mutation: KataMutation): string {
  switch (mutation) {
    case 'vague-words':
      return replaceOrAppend(
        source,
        'Система должна быстро и удобно открывать главную страницу после ввода верного пароля.',
      );
    case 'no-triad':
      return source.replace(
        'Как пользователь, я хочу входить в систему по паролю, чтобы видеть свои заказы.\n\n',
        '',
      );
    case 'unmeasurable-ac':
      return source.replace(
        '- AC1: При верном пароле открывается главная страница за 2 с.',
        '- AC1: Интерфейс будет приятным и понятным.',
      );
    case 'no-negative':
      return source.replace(
        '## Негативный сценарий\n\nПри пустом пароле форма показывает ошибку «Заполните пароль».\n',
        '',
      );
    case 'bad-id':
      return source.replace('id: US-001', 'id: XX-001');
    case 'compound-requirement':
      return replaceOrAppend(
        source,
        'Система должна открывать главную страницу и должна запоминать устройство пользователя.',
      );
    case 'technology-as-requirement':
      return replaceOrAppend(
        source,
        'Система должна использовать Redis для хранения сессий входа.',
      );
  }
}

/** Детерминированный RNG (mulberry32) — один seed даёт одно упражнение. */
export function kataRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface KataExercise {
  index: number;
  seed: number;
  level: number;
  mutations: KataMutation[];
  expectedRuleIds: string[];
  hints: string[];
  source: string;
}

/**
 * Упражнения уровня: 1 — одна мутация, 2 — две, 3 — три (без повторов в одном упражнении).
 */
export function generateKataExercises(opts: {
  seed?: number;
  level?: number;
  count?: number;
}): KataExercise[] {
  const seed = opts.seed ?? 1;
  const level = Math.min(3, Math.max(1, Math.floor(opts.level ?? 1)));
  const count = Math.max(1, Math.floor(opts.count ?? 1));
  const rng = kataRng(seed);
  const exercises: KataExercise[] = [];
  for (let i = 0; i < count; i++) {
    const pool = [...KATA_MUTATIONS];
    const chosen: (typeof KATA_MUTATIONS)[number][] = [];
    for (let k = 0; k < level; k++) {
      const idx = Math.floor(rng() * pool.length);
      const picked = pool.splice(idx, 1)[0];
      if (picked) chosen.push(picked);
    }
    let source = BASE_DOC;
    for (const m of chosen) source = applyMutation(source, m.id);
    exercises.push({
      index: i,
      seed,
      level,
      mutations: chosen.map((m) => m.id),
      expectedRuleIds: [...new Set(chosen.flatMap((m) => m.expectedRuleIds))],
      hints: chosen.map((m) => m.hint),
      source,
    });
  }
  return exercises;
}

export interface KataFeedback {
  found: string[];
  missed: string[];
  passed: boolean;
}

/** Сверка ответов обучающегося (diagnostics его lint-прогона) с ожидаемыми нарушениями. */
export function checkKataExercise(
  exercise: KataExercise,
  actualRuleIds: Iterable<string>,
): KataFeedback {
  const actual = new Set(actualRuleIds);
  const found = exercise.expectedRuleIds.filter((r) => actual.has(r));
  const missed = exercise.expectedRuleIds.filter((r) => !actual.has(r));
  return { found, missed, passed: missed.length === 0 };
}
