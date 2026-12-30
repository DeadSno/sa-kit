/**
 * P1-61.4/F-42.3: лёгкий POS/лемматический слой без внешних зависимостей.
 * Не полноценный морфоанализатор: словарные формы (RU_IRREGULAR_LEMMAS —
 * явный словарь словоформ поверх стемминга) + правила отсечения
 * окончаний (EN/RU) + контекстные классы, достаточные для эвристик
 * SA-STR-018/031/032/033 и не ломающие детерминизм.
 */
export interface LexToken {
  word: string;
  lower: string;
  lemma: string;
  /** F-42.1: POS-тег адаптера, если задан (null — эвристика по умолчанию). */
  pos?: string | null;
  start: number;
  end: number;
}

/**
 * F-42.1: интерфейс внешнего POS-адаптера. Реализации могут переопределить
 * эвристики isVerbLike через тег VERB/AUX; отсутствие адаптера — поведение
 * по умолчанию без новых зависимостей.
 */
export interface PosAdapter {
  name: string;
  /** Тегировать все токены текста (word -> POS, напр. VERB/NOUN/ADJ/ADV). */
  tag(text: string, tokens: LexToken[]): Map<string, string>;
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

/**
 * F-42.3: словарь словоформ русского языка (форма → лемма).
 * Покрывает глаголы/существительные требований, у которых стемминг даёт
 * неверную основу («вводит»→«ввод» вместо «ввести», «несут»→«нес» и т.п.).
 * Запись приоритетнее правил окончаний в lemmaOf.
 */
export const RU_WORD_FORM_LEMMAS: Record<string, string> = {
  // ввести / ввод
  вводит: 'ввести',
  вводят: 'ввести',
  вводил: 'ввести',
  вводила: 'ввести',
  вводили: 'ввести',
  ввести: 'ввести',
  // открыть
  открывает: 'открыть',
  открывают: 'открыть',
  открыли: 'открыть',
  открыть: 'открыть',
  // сохранить
  сохраняет: 'сохранить',
  сохраняют: 'сохранить',
  сохранил: 'сохранить',
  сохранила: 'сохранить',
  // показать
  показывает: 'показать',
  показывают: 'показать',
  показал: 'показать',
  // вернуть
  возвращает: 'вернуть',
  возвращают: 'вернуть',
  вернул: 'вернуть',
  // обработать
  обрабатывает: 'обработать',
  обрабатывают: 'обработать',
  обрабатывал: 'обработать',
  // проверить
  проверяет: 'проверить',
  проверяют: 'проверить',
  проверил: 'проверить',
  // отправить
  отправляет: 'отправить',
  отправляют: 'отправить',
  отправил: 'отправить',
  // получить
  получает: 'получить',
  получают: 'получить',
  получил: 'получить',
  // создать
  создаёт: 'создать',
  создают: 'создать',
  создал: 'создать',
  // удалить
  удаляет: 'удалить',
  удаляют: 'удалить',
  удалил: 'удалить',
  // обновить
  обновляет: 'обновить',
  обновляют: 'обновить',
  обновил: 'обновить',
  // отобразить
  отображает: 'отобразить',
  отображают: 'отобразить',
  // уведомить
  уведомляет: 'уведомить',
  уведомляют: 'уведомить',
  уведомил: 'уведомить',
  // блокировать
  блокирует: 'блокировать',
  блокируют: 'блокировать',
  заблокировал: 'блокировать',
  // зафиксировать
  фиксирует: 'зафиксировать',
  фиксируют: 'зафиксировать',
  зафиксировал: 'зафиксировать',
  // существительные требований (неправильные основы)
  операций: 'операция',
  операции: 'операция',
  операция: 'операция',
  требований: 'требование',
  требования: 'требование',
  пользователей: 'пользователь',
  пользователя: 'пользователь',
  пользователю: 'пользователь',
  данных: 'данные',
  данные: 'данные',
  попытки: 'попытка',
  попытке: 'попытка',
  ошибки: 'ошибка',
  ошибку: 'ошибка',
};

/** Лемматизация слова: неправильные EN-формы, затем отсечение частых окончаний. */
export function lemmaOf(word: string): string {
  const w = word.toLowerCase().replaceAll('ё', 'е');
  // F-42.3: явный словарь русских словоформ приоритетнее стемминга ниже.
  if (RU_WORD_FORM_LEMMAS[w]) return RU_WORD_FORM_LEMMAS[w] as string;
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
  // F-42.1: явный тег POS-адаптера приоритетнее словарей.
  if (token.pos === 'VERB' || token.pos === 'AUX') return true;
  if (token.pos) return false;
  if (EN_AUX.has(token.lemma) || EN_VERBS.has(token.lemma)) return true;
  const lower = token.lower;
  if (/^[a-z]+$/.test(lower) && lower.length > 3) {
    if (/(?:ing|ed)$/.test(lower)) return true;
    if (/s$/.test(lower) && !/(?:ss|us|is|ness|ment|tion|sion|ity)$/.test(lower)) return true;
  }
  return false;
}

/** Токенизация с позициями в исходной строке (буквы/цифры/апостроф). */
export function tokenize(text: string, adapter?: PosAdapter): LexToken[] {
  const out: LexToken[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu)) {
    const word = m[0];
    out.push({
      word,
      lower: word.toLowerCase(),
      lemma: lemmaOf(word),
      pos: null,
      start: m.index ?? 0,
      end: (m.index ?? 0) + word.length,
    });
  }
  if (adapter) {
    try {
      const tags = adapter.tag(text, out);
      for (const token of out) {
        const tag = tags.get(token.lower) ?? tags.get(token.word);
        if (tag) token.pos = tag;
      }
    } catch {
      // Адаптер недоступен/ошибся — эвристики по умолчанию (graceful fallback).
    }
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
