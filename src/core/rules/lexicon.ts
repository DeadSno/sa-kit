/**
 * P1-61.4: лёгкий POS/лемматический слой без внешних зависимостей.
 * Не полноценный морфоанализатор: словарные формы + правила отсечения
 * окончаний (EN/RU) + контекстные классы, достаточные для эвристик
 * SA-STR-018/031/032/033 и не ломающие детерминизм.
 */
export interface LexToken {
  word: string;
  lower: string;
  lemma: string;
  start: number;
  end: number;
}

const IRREGULAR_EN: Record<string, string> = {
  is: 'be',
  are: 'be',
  was: 'be',
  were: 'be',
  been: 'be',
  being: 'be',
  am: 'be',
  has: 'have',
  have: 'have',
  had: 'have',
  does: 'do',
  do: 'do',
  did: 'do',
  done: 'do',
  goes: 'go',
  went: 'go',
  gone: 'go',
  says: 'say',
  said: 'say',
};

/** Лемматизация слова: неправильные EN-формы, затем отсечение частых окончаний. */
export function lemmaOf(word: string): string {
  const w = word.toLowerCase().replaceAll('ё', 'е');
  if (IRREGULAR_EN[w]) return IRREGULAR_EN[w] as string;
  if (/^[a-z]+$/.test(w)) {
    for (const suffix of ['ingly', 'edly', 'ing', 'ied', 'ies', 'ed', 'es', 's']) {
      if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
        const stem = w.slice(0, -suffix.length);
        if (suffix === 'ies' || suffix === 'ied') return `${stem}y`;
        return stem;
      }
    }
    return w;
  }
  if (/^[а-я]+$/.test(w)) {
    for (const suffix of [
      'ениями',
      'аниями',
      'ениях',
      'аниях',
      'ение',
      'ание',
      'ение',
      'ется',
      'ются',
      'ать',
      'ять',
      'ить',
      'еть',
      'ыть',
      'ого',
      'его',
      'ому',
      'ему',
      'ыми',
      'ими',
      'ами',
      'ями',
      'ой',
      'ей',
      'ый',
      'ий',
      'ая',
      'яя',
      'ое',
      'ее',
      'ые',
      'ие',
      'ов',
      'ев',
      'ам',
      'ям',
      'ах',
      'ях',
      'ет',
      'ёт',
      'ит',
      'ат',
      'ят',
      'ут',
      'ют',
      'а',
      'я',
      'о',
      'е',
      'ы',
      'и',
      'у',
      'ю',
      'ь',
    ]) {
      if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
        return w.slice(0, -suffix.length);
      }
    }
  }
  return w;
}

const EN_AUX = new Set([
  'be',
  'have',
  'do',
  'shall',
  'must',
  'should',
  'will',
  'can',
  'may',
  'might',
  'could',
  'would',
]);

const EN_VERBS = new Set([
  'process',
  'store',
  'validate',
  'return',
  'display',
  'show',
  'send',
  'manage',
  'keep',
  'support',
  'allow',
  'require',
  'include',
  'contain',
  'generate',
  'create',
  'delete',
  'update',
  'read',
  'write',
  'fetch',
  'check',
  'report',
  'notify',
  'handle',
  'use',
  'provide',
  'enable',
  'disable',
  'prevent',
  'accept',
  'reject',
  'log',
  'encrypt',
  'hash',
  'verify',
  'authenticate',
  'authorize',
  'calculate',
  'compute',
  'schedule',
  'run',
  'start',
  'stop',
  'receive',
  'deliver',
  'sync',
  'persist',
  'retrieve',
  'list',
  'render',
  'route',
  'cache',
  'index',
  'archive',
  'monitor',
  'collect',
  'export',
  'import',
  'become',
  'equal',
  'fail',
  'pass',
  'exist',
  'belong',
  'appear',
  'remain',
  'change',
  'move',
  'open',
  'close',
  'load',
  'save',
]);

/** Грубая проверка «токен похож на глагол/вспомогательный глагол» (EN, контекстное). */
export function isVerbLike(token: LexToken): boolean {
  if (EN_AUX.has(token.lemma) || EN_VERBS.has(token.lemma)) return true;
  const lower = token.lower;
  if (/^[a-z]+$/.test(lower) && lower.length > 3) {
    if (/(?:ing|ed)$/.test(lower)) return true;
    if (/s$/.test(lower) && !/(?:ss|us|is|ness|ment|tion|sion|ity)$/.test(lower)) return true;
  }
  return false;
}

/** Токенизация с позициями в исходной строке (буквы/цифры/апостроф). */
export function tokenize(text: string): LexToken[] {
  const out: LexToken[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu)) {
    const word = m[0];
    out.push({
      word,
      lower: word.toLowerCase(),
      lemma: lemmaOf(word),
      start: m.index ?? 0,
      end: (m.index ?? 0) + word.length,
    });
  }
  return out;
}

/** Является ли позиция началом предложения/строки (без учёта пробелов). */
export function isSentenceStart(text: string, pos: number): boolean {
  let i = pos - 1;
  while (i >= 0 && /\s/.test(text[i] ?? '')) i--;
  if (i < 0) return true;
  return /[.!?…;:\n]/.test(text[i] ?? '');
}
