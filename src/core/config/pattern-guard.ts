import { parseExpression } from './expression.js';
import type { CustomRuleConfig } from './schemas.js';

/** P2-117.2: ReDoS-гард паттернов и валидация кастомных правил. */

const UNSAFE_PATTERNS: { re: RegExp; reason: string }[] = [
  {
    // P1-43: `{` внутри группы тоже квантификатор — `(a{1,2})+$` не должен проходить.
    re: /\([^)]*[*+?{][^)]*\)\s*(?:[*+]|\{\d)/,
    reason: 'вложенные квантификаторы (включая {n,m}) под внешним квантификатором',
  },
  {
    re: /\([^)]*\|[^)]*\)\s*(?:[*+]|\{\d)/,
    reason: 'альтернация под внешним квантификатором (включая {n,m})',
  },
  {
    // P1-43: квантификатор сразу за квантификатором (`a{2,3}+`, `a*+`); ленивые
    // `*?`/`+?`/`??` не трогаем (второй символ — `?`, не `*`/`+`).
    re: /[*+}][*+]/,
    reason: 'соседние квантификаторы',
  },
];

/**
 * P2-80: маска паттерна для плоских проверок — экранированные последовательности
 * и классы символов сворачиваются в один атом-заменитель `x`, чтобы `\*+`,
 * `[\1]`, `[*+]` не флагались как квантификаторы/обратные ссылки. Структура
 * групп и квантификаторов вне классов/экранирований сохраняется.
 */
function maskPatternForFlatChecks(pattern: string): string {
  let out = '';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i] as string;
    if (ch === '\\') {
      out += 'x';
      i += 2;
      continue;
    }
    if (ch === '[') {
      i++;
      if (pattern[i] === '^') i++;
      if (pattern[i] === ']') i++;
      while (i < pattern.length && pattern[i] !== ']') {
        if (pattern[i] === '\\') i++;
        i++;
      }
      i++;
      out += 'x';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** P2-80: обратная ссылка — `\1`…`\9` вне класса; в классе `\1` — octal-литерал. */
function hasBackreference(pattern: string): boolean {
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i] as string;
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (next && next >= '1' && next <= '9') return true;
      i += 2;
      continue;
    }
    if (ch === '[') {
      i++;
      if (pattern[i] === '^') i++;
      if (pattern[i] === ']') i++;
      while (i < pattern.length && pattern[i] !== ']') {
        if (pattern[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }
    i++;
  }
  return false;
}

interface PatternScan {
  /** Внутри последовательности есть квантификатор (на любой глубине). */
  quantified: boolean;
  /** На этом уровне есть альтернация `|`. */
  alternation: boolean;
  /** Внутри есть вложенная группа. */
  hasGroup: boolean;
  /** Найдена небезопасная вложенная группа (P1-56) на любой глубине. */
  unsafe: boolean;
}

/** Повторяющийся ли квантификатор в позиции i (`*`, `+`, `{n,m}` с максимумом > 1). */
function isRepeatingQuantifierAt(pattern: string, i: number): boolean {
  const ch = pattern[i];
  if (ch === '*' || ch === '+') return true;
  if (ch !== '{') return false;
  const m = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(i));
  if (!m) return false;
  if (m[2] === undefined) return Number(m[1]) > 1;
  return m[2] === '' || Number(m[2]) > 1;
}

/** Квантификатор `{n}`, `{n,}`, `{n,m}` в позиции i (иначе `{` — литерал). */
function braceQuantifierAt(pattern: string, i: number): boolean {
  return /^\{\d+(?:,\d*)?\}/.test(pattern.slice(i));
}

/**
 * Рекурсивный скан последовательности регулярки до закрывающей скобки (или конца).
 * Возвращает сводку и индекс после разобранного участка. Экранирования и классы
 * символов пропускаются как литералы.
 */
function scanPatternSeq(pattern: string, start: number): { scan: PatternScan; next: number } {
  const scan: PatternScan = {
    quantified: false,
    alternation: false,
    hasGroup: false,
    unsafe: false,
  };
  let i = start;
  while (i < pattern.length) {
    const ch = pattern[i] as string;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      i++;
      if (pattern[i] === '^') i++;
      if (pattern[i] === ']') i++;
      while (i < pattern.length && pattern[i] !== ']') {
        if (pattern[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === ')') return { scan, next: i + 1 };
    if (ch === '(') {
      const inner = scanPatternSeq(pattern, i + 1);
      const after = pattern[inner.next];
      const quantified =
        after === '*' ||
        after === '+' ||
        after === '?' ||
        (after === '{' && braceQuantifierAt(pattern, inner.next));
      // P1-56: повторяющаяся группа с вложенным квантификатором/альтернацией/группой — ReDoS.
      // Опциональная группа (`?`, `{0,1}`) повторов не создаёт и разрешена.
      if (
        isRepeatingQuantifierAt(pattern, inner.next) &&
        (inner.scan.hasGroup || inner.scan.quantified || inner.scan.alternation)
      ) {
        scan.unsafe = true;
      }
      if (inner.scan.unsafe) scan.unsafe = true;
      scan.hasGroup = true;
      if (quantified) scan.quantified = true;
      if (inner.scan.quantified || inner.scan.alternation) scan.quantified = true;
      if (inner.scan.alternation) scan.alternation = true;
      i = inner.next;
      continue;
    }
    if (ch === '|') {
      scan.alternation = true;
      i++;
      continue;
    }
    if (ch === '*' || ch === '+' || ch === '?') {
      scan.quantified = true;
      i++;
      continue;
    }
    if (ch === '{' && braceQuantifierAt(pattern, i)) {
      scan.quantified = true;
      i++;
      continue;
    }
    i++;
  }
  return { scan, next: i };
}

/**
 * P1-56: группа под квантификатором, внутри которой есть вложенная группа,
 * квантификатор или альтернация (`((a)*)*`, `((a|aa))+`, `((a+))+`) — классический
 * ReDoS. Плоские regex-проверки выше вложенность не видели (`[^)]*` останавливался
 * на первой `)`), поэтому паттерн разбирается структурно.
 */
function hasUnsafeQuantifiedGroup(pattern: string): boolean {
  return scanPatternSeq(pattern, 0).scan.unsafe;
}

export function assertSafePattern(pattern: string, ruleId: string, sourcePath: string): void {
  if (pattern.length > 500) {
    throw new Error(`Правило ${ruleId} в ${sourcePath}: паттерн длиннее 500 символов`);
  }
  if (hasBackreference(pattern)) {
    throw new Error(
      `Правило ${ruleId} в ${sourcePath}: небезопасный паттерн (обратные ссылки запрещены (риск ReDoS))`,
    );
  }
  const masked = maskPatternForFlatChecks(pattern);
  for (const { re, reason } of UNSAFE_PATTERNS) {
    if (re.test(masked)) {
      throw new Error(`Правило ${ruleId} в ${sourcePath}: небезопасный паттерн (${reason})`);
    }
  }
  // P1-56: структурный разбор — вложенные группы под повторяющимся квантификатором
  // плоские проверки выше не видят из-за первой `)`.
  if (hasUnsafeQuantifiedGroup(pattern)) {
    throw new Error(
      `Правило ${ruleId} в ${sourcePath}: небезопасный паттерн (повторяющаяся группа с вложенным квантификатором/альтернацией/группой — риск ReDoS)`,
    );
  }
}

export function validateCustomRules(rules: CustomRuleConfig[], sourcePath: string): void {
  const seen = new Set<string>();
  for (const rule of rules) {
    if (seen.has(rule.id)) {
      throw new Error(`Дубликат кастомного правила ${rule.id} в ${sourcePath}`);
    }
    seen.add(rule.id);
    // F-31.5: required-field без имени поля — ошибка манифеста, а не молчаливое правило.
    if (rule.kind === 'required-field' && !rule.field) {
      throw new Error(`Правило ${rule.id} в ${sourcePath}: kind=required-field требует поле field`);
    }
    // P2-111.3: money-consistency не использует pattern (как required-field не использует
    // pattern, а поле field) — требовать его было ложным барьером для CLI-паков.
    // F-41: у cross-doc/graph-policy pattern — необязательная регулярка исходной стороны.
    if (
      rule.kind !== 'required-field' &&
      rule.kind !== 'money-consistency' &&
      rule.kind !== 'cross-doc' &&
      rule.kind !== 'graph-policy' &&
      rule.kind !== 'required-tokens' &&
      rule.kind !== 'expression' &&
      !rule.pattern
    ) {
      throw new Error(
        `Правило ${rule.id} в ${sourcePath}: pattern обязателен для kind=${rule.kind}`,
      );
    }
    // F-80.1: выражение разбирается ограниченным парсером (без eval/Function),
    // лимиты длины/узлов/глубины/токенов проверяются на этапе загрузки пака.
    if (rule.kind === 'expression') {
      try {
        parseExpression(rule.pattern);
      } catch (err) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      continue;
    }
    if (rule.kind === 'section-order') {
      const parts = rule.pattern
        .split('>')
        .map((p) => p.trim())
        .filter(Boolean);
      const list =
        parts.length >= 2
          ? parts
          : rule.pattern
              .split('|')
              .map((p) => p.trim())
              .filter(Boolean);
      if (list.length < 2) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: kind=section-order требует минимум 2 раздела через «>»`,
        );
      }
      for (const part of list) {
        // P0-21: части section-order исполняются как регулярки по заголовкам —
        // тот же ReDoS-гард, что для остальных видов (был обход через continue ниже).
        assertSafePattern(part, rule.id, sourcePath);
        try {
          // codeql[js/regex-injection] только проверка синтаксиса, результат выбрасывается, перед этим assertSafePattern
          new RegExp(part, 'iu');
        } catch (err) {
          throw new Error(
            `Правило ${rule.id} в ${sourcePath}: некорректная регулярка раздела «${part}» (${err instanceof Error ? err.message : String(err)})`,
          );
        }
      }
      continue;
    }
    // F-41: валидация кросс-документных/graph-политик — цели, связи и границы кардинальности.
    if (rule.kind === 'cross-doc' || rule.kind === 'graph-policy') {
      const RELATIONS = [
        'implements',
        'supersedes',
        'depends-on',
        'related',
        'covers',
        'verifies',
        'derives',
        'conflicts-with',
        'refines',
        'references',
      ];
      if (rule.relation && !RELATIONS.includes(rule.relation)) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: неизвестный тип связи «${rule.relation}» (ожидается: ${RELATIONS.join('|')})`,
        );
      }
      if (
        rule.minCount !== undefined &&
        rule.maxCount !== undefined &&
        rule.minCount > rule.maxCount
      ) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: minCount (${rule.minCount}) больше maxCount (${rule.maxCount})`,
        );
      }
      if (rule.kind === 'cross-doc') {
        if (!rule.targetPattern) {
          throw new Error(
            `Правило ${rule.id} в ${sourcePath}: kind=cross-doc требует targetPattern (регулярку ID целевой стороны)`,
          );
        }
        assertSafePattern(rule.targetPattern, rule.id, sourcePath);
        try {
          new RegExp(rule.targetPattern, 'u');
        } catch (err) {
          throw new Error(
            `Правило ${rule.id} в ${sourcePath}: некорректная регулярка targetPattern «${rule.targetPattern}» (${err instanceof Error ? err.message : String(err)})`,
          );
        }
      }
      // pattern исходной стороны (если задан) компилируется ниже общим путём.
    }
    if (rule.kind === 'value-range') {
      if (!/^\d+(?:[.,]\d+)?\.\.\d+(?:[.,]\d+)?$/.test(rule.pattern.trim())) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: value-range требует диапазон «min..max», получено «${rule.pattern}»`,
        );
      }
      // P1-63.3: единица обязательна — без неё диапазон матчил любое число
      // с любой единицей из whitelist (600 кг при «под мс» диапазоне).
      if (!rule.unit?.trim()) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: kind=value-range требует поле unit (единицу измерения диапазона, напр. unit: "мс")`,
        );
      }
      if (!/^[\p{L}%][\p{L}\p{M}%/ .-]*$/u.test(rule.unit.trim()) || rule.unit.trim().length > 30) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: некорректная единица измерения «${rule.unit}» (ожидается слово/символ единицы до 30 символов)`,
        );
      }
    }
    if (rule.kind === 'required-tokens') {
      if (!rule.tokens || rule.tokens.length === 0) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: kind=required-tokens требует непустой массив tokens`,
        );
      }
      for (const token of rule.tokens) assertSafePattern(token, rule.id, sourcePath);
    }
    if (rule.whenPattern) {
      assertSafePattern(rule.whenPattern, rule.id, sourcePath);
      try {
        new RegExp(rule.whenPattern, 'iu');
      } catch (err) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: некорректная регулярка whenPattern «${rule.whenPattern}» (${err instanceof Error ? err.message : String(err)})`,
        );
      }
    }
    if (rule.pattern) {
      assertSafePattern(rule.pattern, rule.id, sourcePath);
      try {
        // codeql[js/regex-injection] только проверка синтаксиса, результат выбрасывается, перед этим assertSafePattern
        new RegExp(rule.pattern, 'iu');
      } catch (err) {
        throw new Error(
          `Правило ${rule.id} в ${sourcePath}: некорректная регулярка (${err instanceof Error ? err.message : String(err)})`,
        );
      }
    }
  }
}
