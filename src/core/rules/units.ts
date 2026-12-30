// P1-63.2/F-44.2: общий слой единиц измерения — ранее локальный unitInfo
// SA-STR-043 (structure.ts). Размерность + коэффициент к базовой единице
// размерности; правила (043, value-range, …) переиспользуют его вместо дублей.

/** Исходник единиц для regex чисел с единицей (порядок важен: длинные раньше коротких). */
export const UNIT_SRC =
  '%|процент(?:а|ов)?|percent(?:s)?|мкс|мксек(?:унд[а-яё]*)?|µs|us|microseconds?|мс|ms|миллисекунд[а-яё]*|milliseconds?|сек(?:унд[а-яё]*)?|sec(?:ond[s]?)?|с|s|мин(?:ут[а-яё]*)?|min(?:ute[s]?)?|час(?:а|ов)?|ч|h|hours?|нед(?:ел[ьяи]|ель|ями|ей)?|week?s?|дн(?:я|ей|ь)?|день|дня|дней|сут(?:ки|ок)|days?|байт[а-яё]*|bytes?|кб|kb|килобайт[а-яё]*|мб|mb|мегабайт[а-яё]*|гб|gb|гигабайт[а-яё]*|тб|tb|терабайт[а-яё]*|мбит\\/с|мбит\\s+в\\s+секунду|mbps|гбит\\/с|гбит\\s+в\\s+секунду|gbps|гц|кгц|мгц|hz|khz|mhz|руб(?:\\.|лей|ля|ль)?|₽|rub|usd|\\$|eur|€|запрос(?:ов|а)?\\s+в\\s+секунду|rps|qps|tps|кг|kg|грамм[а-яё]*|grams?|g|тонн[а-яё]*|tons?|мм|mm|см|cm|метр[а-яё]*|met(?:er|re)s?|км|km|м|m|квт|kw|вт|watts?|ватт[а-яё]*|вольт[а-яё]*|volts?|кв|пользовател[а-яё]*|users?|sessions?|сесси[я-яё]*|req\\/s|request\\/s';

/** Информация о единице: размерность и коэффициент к базовой единице размерности. */
export function unitInfo(rawUnit: string): { dim: string; factor: number } | undefined {
  const u = rawUnit.toLowerCase().replaceAll('ё', 'е').replace(/\./g, '').trim();
  if (u === '%' || /^процент/.test(u) || /^percent/.test(u)) return { dim: 'percent', factor: 1 };
  if (u === 'мкс' || /^мксек/.test(u) || u === 'µs' || u === 'us' || /^microsecond/.test(u))
    return { dim: 'time', factor: 0.000001 };
  if (u === 'мс' || u === 'ms' || /^миллисекунд/.test(u) || /^millisecond/.test(u))
    return { dim: 'time', factor: 0.001 };
  if (u === 'с' || u === 's' || /^сек/.test(u) || /^sec/.test(u)) return { dim: 'time', factor: 1 };
  if (/^мин/.test(u) || /^min/.test(u)) return { dim: 'time', factor: 60 };
  if (u === 'ч' || u === 'h' || /^час/.test(u) || /^hour/.test(u))
    return { dim: 'time', factor: 3600 };
  if (/^(?:нед|week)/.test(u)) return { dim: 'time', factor: 604800 };
  if (/^(?:дн|день|дня|дней|сут|day)/.test(u)) return { dim: 'time', factor: 86400 };
  if (/^(?:байт|byte)/.test(u)) return { dim: 'bytes', factor: 1 };
  if (u === 'кб' || u === 'kb' || /^килобайт/.test(u)) return { dim: 'bytes', factor: 1024 };
  if (u === 'мб' || u === 'mb' || /^мегабайт/.test(u)) return { dim: 'bytes', factor: 1024 ** 2 };
  if (u === 'гб' || u === 'gb' || /^гигабайт/.test(u)) return { dim: 'bytes', factor: 1024 ** 3 };
  if (u === 'тб' || u === 'tb' || /^терабайт/.test(u)) return { dim: 'bytes', factor: 1024 ** 4 };
  if (u === '₽' || u === 'rub' || /^руб/.test(u)) return { dim: 'rub', factor: 1 };
  if (u === '$' || u === 'usd') return { dim: 'usd', factor: 1 };
  if (u === '€' || u === 'eur') return { dim: 'eur', factor: 1 };
  if (u === 'rps' || u === 'qps' || u === 'tps' || /в\s+секунду/.test(u))
    return { dim: 'rps', factor: 1 };
  if (/^(?:мбит|mbps)/.test(u)) return { dim: 'bps', factor: 1_000_000 };
  if (/^(?:гбит|gbps)/.test(u)) return { dim: 'bps', factor: 1_000_000_000 };
  if (u === 'гц' || u === 'hz') return { dim: 'freq', factor: 1 };
  if (u === 'кгц' || u === 'khz') return { dim: 'freq', factor: 1000 };
  if (u === 'мгц' || u === 'mhz') return { dim: 'freq', factor: 1_000_000 };
  // P1-63.2: масса (база кг), длина (база м), электричество — дополнено против
  // старого whitelist value-range (кг/м/см/В/Вт), теперь с конверсией внутри размерности.
  if (u === 'кг' || u === 'kg') return { dim: 'mass', factor: 1 };
  if (u === 'г' || u === 'g' || /^грамм/.test(u) || /^gram/.test(u))
    return { dim: 'mass', factor: 0.001 };
  if (u === 'т' || /^тонн/.test(u) || /^ton/.test(u)) return { dim: 'mass', factor: 1000 };
  if (u === 'мм' || u === 'mm') return { dim: 'length', factor: 0.001 };
  if (u === 'см' || u === 'cm') return { dim: 'length', factor: 0.01 };
  if (u === 'м' || u === 'm' || /^метр/.test(u) || /^met(?:er|re)s?$/.test(u))
    return { dim: 'length', factor: 1 };
  if (u === 'км' || u === 'km') return { dim: 'length', factor: 1000 };
  if (u === 'квт' || u === 'kw') return { dim: 'power', factor: 1000 };
  if (u === 'вт' || u === 'w' || /^ватт/.test(u) || /^watt/.test(u))
    return { dim: 'power', factor: 1 };
  if (u === 'кв') return { dim: 'volt', factor: 1000 };
  if (u === 'в' || u === 'v' || /^вольт/.test(u) || /^volt/.test(u))
    return { dim: 'volt', factor: 1 };
  // F-45.1: пользователи/сессии — одна размерность в разных формулировках.
  if (/^пользовател/.test(u) || u === 'user' || u === 'users') return { dim: 'users', factor: 1 };
  if (/^сесси/.test(u) || u === 'session' || u === 'sessions')
    return { dim: 'sessions', factor: 1 };
  return undefined;
}

/** Каноническое имя неизвестной единицы для сравнения «как есть» (users ↔ user). */
export function canonicalUnit(rawUnit: string): string {
  let u = rawUnit.toLowerCase().replaceAll('ё', 'е').replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (u.length > 3 && u.endsWith('s') && !u.includes('/')) u = u.slice(0, -1);
  return u;
}

/**
 * Единица всегда с размерностью: известная — из unitInfo, неизвестная — собственная
 * размерность по каноническому имени (совпадение только с такой же единицей).
 */
export function resolveUnit(rawUnit: string): { dim: string; factor: number } {
  return unitInfo(rawUnit) ?? { dim: `unit:${canonicalUnit(rawUnit)}`, factor: 1 };
}

/**
 * P1-63.2: значение в единицах `toUnit`, либо undefined при разных размерностях
 * (1500 мс → 1.5 при toUnit='с'; 600 кг при toUnit='мс' → undefined, не нарушение).
 */
export function convertValue(value: number, fromUnit: string, toUnit: string): number | undefined {
  const from = resolveUnit(fromUnit);
  const to = resolveUnit(toUnit);
  if (from.dim !== to.dim) return undefined;
  return (value * from.factor) / to.factor;
}
