import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { listRuleDefinitions } from '../rules/index.js';
import { SEMANTIC_RULES } from '../semantic/prompts.js';

export const RuleSeverityOverride = z.enum(['error', 'warn', 'info', 'off']);
export type RuleSeverityOverride = z.infer<typeof RuleSeverityOverride>;

export const SemanticMode = z.enum(['off', 'host', 'direct', 'agent']);
export type SemanticMode = z.infer<typeof SemanticMode>;

/** Декларативное кастомное правило (rule-пак): без кода, только regex/заголовок. */
export const CustomRuleSchema = z.strictObject({
  id: z.string().regex(/^SA-CUS-\d{3}$/, 'ID кастомного правила: SA-CUS-NNN'),
  title: z.string().min(1),
  kind: z
    .enum([
      'pattern',
      'required-heading',
      'required-field',
      'required-section',
      'section-order',
      // F-31.2: согласованность валют и лимитов в одном требовании.
      'money-consistency',
      // P2-95: формат поля, диапазон значения с единицей, обязательная связь.
      'field-pattern',
      'value-range',
      'required-relation',
      // F-41: кросс-документные кардинальности связей и graph-политики поверх индекса.
      'cross-doc',
      'graph-policy',
      'required-tokens',
    ])
    .default('pattern'),
  pattern: z.string().default(''),
  /** F-31.5: имя frontmatter-поля для kind=required-field. */
  field: z.string().min(1).optional(),
  /**
   * P1-62: для kind=required-relation — засчитывать упоминания ID в тексте
   * (прозе) документа. По умолчанию (undefined/false) связь обязан объявить
   * сам документ в frontmatter.relations; прозовое упоминание связью не считается.
   */
  allowTextMentions: z.boolean().optional(),
  /**
   * P1-63: единица измерения для kind=value-range (обязательна там): диапазон
   * min..max задан в этой единице; значения в тексте матчат только свою
   * размерность, с конверсией внутри неё (1500 мс при unit=с → 1.5).
   */
  unit: z.string().min(1).optional(),
  /**
   * F-41: для kind=cross-doc/graph-policy — тип связи графа (implements|supersedes|
   * depends-on|related|covers|verifies|derives|conflicts-with|refines|references);
   * без значения — любая связь.
   */
  relation: z.string().min(1).optional(),
  /** F-41 (cross-doc): регулярка ID целевой стороны связи (обязательна). */
  targetPattern: z.string().min(1).optional(),
  /** F-41: направление подсчёта связей — исходящие от документа (default) или входящие. */
  direction: z.enum(['outgoing', 'incoming']).optional(),
  /** F-41: минимум связей на выбранный узел (cross-doc default 1; graph-policy — только если задано). */
  minCount: z.number().int().min(0).optional(),
  /** F-41: максимум связей на выбранный узел; если задан — превышение диагностируется. */
  maxCount: z.number().int().min(0).optional(),
  /** F-41 (graph-policy): запрещать циклы выбранного типа связей (default true). */
  forbidCycles: z.boolean().optional(),
  /** F-49.1: обязательные регулярки-токены для kind=required-tokens (все должны встретиться). */
  tokens: z.array(z.string().min(1)).min(1).optional(),
  /**
   * F-49.1: правило применяется только к документам, где эта регулярка
   * встречается (доменная адресация: например, только платёжные требования).
   */
  whenPattern: z.string().min(1).optional(),
  message: z.string().min(1),
  severity: z.enum(['error', 'warn', 'info']).default('warn'),
  types: z.array(z.enum(['user-story', 'use-case', 'prd', 'nfr'])).optional(),
});
export type CustomRuleConfig = z.infer<typeof CustomRuleSchema>;

export const PackFileSchema = z.strictObject({
  name: z.string().optional(),
  rules: z.array(CustomRuleSchema),
  /** F-50.1: версия пака независимо от релиза sa-kit (например, "1.2.0"). */
  version: z.string().min(1).optional(),
  /**
   * F-50.1: требуемая версия ядра — точная "0.0.5", диапазон ">=0.0.5" или
   * caret "^0.0.5" (та же мажорная); проверяется при `packs install`.
   */
  coreVersion: z.string().min(1).optional(),
});
export type PackFile = z.infer<typeof PackFileSchema>;

/** F-50.1: проверка совместимости пака с версией ядра; null — совместим. */
export function packCompatibilityError(pack: PackFile, coreVersion: string): string | null {
  const required = pack.coreVersion?.trim();
  if (!required) return null;
  const parse = (v: string): [number, number, number] | null => {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const cmp = (a: [number, number, number], b: [number, number, number]): number =>
    a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const core = parse(coreVersion);
  if (!core) return `некорректная версия ядра «${coreVersion}»`;
  if (required.startsWith('>=')) {
    const want = parse(required.slice(2));
    if (!want) return `некорректное требование coreVersion «${required}» (ожидается >=X.Y.Z)`;
    return cmp(core, want) >= 0
      ? null
      : `пак требует ядро >=${required.slice(2)}, установлена версия ${coreVersion}`;
  }
  if (required.startsWith('^')) {
    const want = parse(required.slice(1));
    if (!want) return `некорректное требование coreVersion «${required}» (ожидается ^X.Y.Z)`;
    return core[0] === want[0] && cmp(core, want) >= 0
      ? null
      : `пак требует ядро ^${required.slice(1)}, установлена версия ${coreVersion}`;
  }
  const want = parse(required);
  if (!want)
    return `некорректное требование coreVersion «${required}» (ожидается X.Y.Z, >=X.Y.Z или ^X.Y.Z)`;
  return cmp(core, want) === 0
    ? null
    : `пак требует ядро версии ${required}, установлена версия ${coreVersion}`;
}

/** F-31.1: внешний манифест доменного профиля (файл JSON из `domainProfiles`). */
export const DomainProfileManifestSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/, 'имя домена: строчные буквы, цифры, дефис'),
  description: z.string().default(''),
  dictionariesExtra: z.array(z.string()).default([]),
  glossaryTerms: z
    .array(
      z.strictObject({
        preferred: z.string().min(1),
        forbidden: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  rules: z.record(z.string(), RuleSeverityOverride).default({}),
  customRules: z.array(CustomRuleSchema).default([]),
  failUnder: z.number().int().min(0).max(100).optional(),
});
export type DomainProfileManifest = z.infer<typeof DomainProfileManifestSchema>;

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
      !rule.pattern
    ) {
      throw new Error(
        `Правило ${rule.id} в ${sourcePath}: pattern обязателен для kind=${rule.kind}`,
      );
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

export function loadPacksIntoConfig(
  config: SaKitConfig,
  baseDir: string,
  deps?: string[],
): SaKitConfig {
  for (const rel of config.packs) {
    const abs = resolve(baseDir, rel);
    deps?.push(abs);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(abs, 'utf8')) as unknown;
    } catch (err) {
      throw new Error(
        `Не читается rule-pack ${abs}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const parsed = PackFileSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `  ${i.path.join('.')}: ${i.message}`)
        .join('\n');
      throw new Error(`Некорректный rule-pack ${abs}:\n${issues}`);
    }
    validateCustomRules(parsed.data.rules, abs);
    const existing = new Set(config.customRules.map((r) => r.id));
    for (const rule of parsed.data.rules) {
      if (existing.has(rule.id)) {
        // P2-81: пак против конфига — осознанный запрет (два владельца одного id),
        // но с подсказкой рабочего обхода через rules-оверлей severity.
        throw new Error(
          `Дубликат кастомного правила ${rule.id} при загрузке пака ${abs}: правило с таким id уже есть в конфиге; чтобы переопределить только severity, используйте rules: { "${rule.id}": "off|warn|error" }, а тело правила задаётся в одном месте`,
        );
      }
      existing.add(rule.id);
    }
    config.customRules.push(...parsed.data.rules);
  }
  return config;
}

/** Слияние raw-конфигов для extends (F-18): объекты рекурсивно, списки — конкатенация с дедупом, остальное — override. */
const CONCAT_ARRAY_KEYS = [
  'include',
  'exclude',
  'extra',
  'allow',
  'languages',
  'presets',
  'packs',
  'customRules',
];
function mergeRawConfig(base: unknown, overlay: unknown, key?: string): unknown {
  if (Array.isArray(base) && Array.isArray(overlay)) {
    if (key === 'customRules') {
      // P2-81: кастомные правила дедупятся по id, потомок (overlay) побеждает —
      // иначе правило родителя с тем же id другим телом падало дубликатом при валидации.
      const out: unknown[] = [];
      const indexById = new Map<string, number>();
      for (const item of [...base, ...overlay]) {
        const rid =
          typeof item === 'object' && item !== null && 'id' in item
            ? String((item as { id: unknown }).id)
            : null;
        if (rid === null) {
          out.push(item);
          continue;
        }
        const at = indexById.get(rid);
        if (at === undefined) {
          indexById.set(rid, out.length);
          out.push(item);
        } else {
          out[at] = item;
        }
      }
      return out;
    }
    if (key && CONCAT_ARRAY_KEYS.includes(key)) {
      const seen = new Set<string>();
      const out: unknown[] = [];
      for (const item of [...base, ...overlay]) {
        const id = typeof item === 'string' ? item : JSON.stringify(item);
        if (!seen.has(id)) {
          seen.add(id);
          out.push(item);
        }
      }
      return out;
    }
    return overlay;
  }
  if (isPlainObject(base) && isPlainObject(overlay)) {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(overlay)) {
      out[k] = k in out ? mergeRawConfig(out[k], v, k) : v;
    }
    return out;
  }
  return overlay;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Перебазирование относительных путей родителя (P2-19.1): packs/include/exclude
 * из extends-конфига должны резолвиться от каталога родителя, а не от корня.
 * Результат — путь относительно каталога конфига-потомка (сохраняет относительную
 * форму, когда родитель рядом, и корректен для вложенных каталогов).
 */
function rebaseConfigPaths(value: unknown, fromDir: string, baseDir: string): unknown {
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = { ...value };
  for (const key of ['packs', 'include', 'exclude'] as const) {
    const arr = out[key];
    if (!Array.isArray(arr)) continue;
    out[key] = arr.map((entry) => {
      if (typeof entry !== 'string') return entry;
      const negated = entry.startsWith('!');
      const body = negated ? entry.slice(1) : entry;
      if (isAbsolute(body)) return entry;
      const abs = resolve(fromDir, body);
      const rel = relative(baseDir, abs).replaceAll('\\', '/') || '.';
      return `${negated ? '!' : ''}${rel}`;
    });
  }
  return out;
}

function resolveExtends(
  raw: unknown,
  baseDir: string,
  stack: Set<string>,
  deps?: string[],
  rootDir?: string,
): unknown {
  if (!isPlainObject(raw)) return raw;
  if (!Array.isArray(raw.extends)) {
    // Файл без extends: свои пути всё равно перебазируем относительно корневого конфига.
    return rebaseConfigPaths(raw, baseDir, rootDir ?? baseDir);
  }
  let merged: unknown = {};
  for (const rel of raw.extends.filter((e): e is string => typeof e === 'string')) {
    const abs = resolve(baseDir, rel);
    if (stack.has(abs)) throw new Error(`Цикл extends в конфиге: ${abs}`);
    let parentRaw: unknown;
    try {
      parentRaw = JSON.parse(readFileSync(abs, 'utf8')) as unknown;
    } catch (err) {
      throw new Error(
        `Не читается extends-конфиг ${abs}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    // Стек пути, а не глобальное множество (P2-19.1): ромб A→B,C; B,C→D — не цикл,
    // D законно посещается дважды по разным веткам.
    if (deps && !deps.includes(abs)) deps.push(abs);
    stack.add(abs);
    let resolvedParent: unknown;
    try {
      resolvedParent = resolveExtends(parentRaw, dirname(abs), stack, deps, rootDir);
    } finally {
      stack.delete(abs);
    }
    merged = mergeRawConfig(merged, resolvedParent);
  }
  const { extends: _ignored, ...rest } = raw;
  // Свои пути — один раз относительно каталога корневого конфига (P2-19.1).
  return mergeRawConfig(merged, rebaseConfigPaths(rest, baseDir, rootDir ?? baseDir));
}

export const SaKitConfigSchema = z.strictObject({
  include: z
    .array(z.string())
    // P2-99: AsciiDoc (.adoc) парсится ядром, поэтому дефолтный сбор включает его
    // наряду с Markdown (явный include пользователя полностью заменяет дефолт).
    .default([
      'spec/**/*.{md,adoc}',
      'requirements/**/*.{md,adoc}',
      'docs/requirements/**/*.{md,adoc}',
    ]),
  exclude: z
    .array(z.string())
    .default(['node_modules/**', 'dist/**', '.git/**', 'coverage/**', '.sa-kit/**']),
  dictionaries: z
    .strictObject({
      languages: z
        .array(z.enum(['ru', 'en', 'de', 'fr', 'es', 'pt', 'uk', 'pl']))
        .default(['ru', 'en']),
      extra: z.array(z.string()).default([]),
      allow: z.array(z.string()).default([]),
      stemmed: z.boolean().default(true),
    })
    .default(() => ({
      languages: ['ru' as const, 'en' as const],
      extra: [] as string[],
      allow: [] as string[],
      stemmed: true,
    })),
  // F-27: глоссарий принятых терминов для SA-STR-029 (синонимы forbidden флагаются).
  glossary: z
    .strictObject({
      terms: z
        .array(
          z.strictObject({
            preferred: z.string().min(1),
            forbidden: z.array(z.string().min(1)).default([]),
          }),
        )
        .default([]),
      // F-34.3: требовать документ registry: term для каждого термина глоссария.
      requireDefinitions: z.boolean().default(false),
    })
    .default(() => ({ terms: [], requireDefinitions: false })),
  // F-30.2/F-33.3: opt-in требования к полноте (SA-STR-047 бизнес-цель, SA-STR-051 аспекты сценариев,
  // SA-STR-054 позитивная/негативная ветки сценария).
  // P1-61.2: эвристические правила можно перевести в рекомендации (info) без error/warn.
  heuristics: z
    .strictObject({ mode: z.enum(['standard', 'advisory']).default('standard') })
    .default(() => ({ mode: 'standard' as const })),
  requirements: z
    .strictObject({
      requireBusinessGoal: z.boolean().default(false),
      requireScenarioAspects: z.boolean().default(false),
      requireScenarioBranches: z.boolean().default(false),
      // F-43.3: opt-in проверка граничных AC (негативная ветка за границей) и
      // полноты given/when/then-триплетов.
      requireAcBoundaries: z.boolean().default(false),
    })
    .default(() => ({
      requireBusinessGoal: false,
      requireScenarioAspects: false,
      requireScenarioBranches: false,
      requireAcBoundaries: false,
    })),
  ids: z
    .strictObject({
      patterns: z.record(z.string(), z.string()).default({}),
      pathConvention: z.boolean().default(false),
      /** P2-94: кастомные префиксы ID → тип документа (например, {"REQ":"prd"}). */
      prefixes: z.record(z.string(), z.enum(['user-story', 'use-case', 'prd', 'nfr'])).default({}),
    })
    .default(() => ({ patterns: {}, pathConvention: false, prefixes: {} })),
  rules: z.record(z.string(), RuleSeverityOverride).default({}),
  thresholds: z
    .strictObject({
      // P2-116.2: настраиваемый кап размера документа; файлы больше капа
      // разрезаются по заголовкам на части до капа вместо полного пропуска.
      maxDocBytes: z
        .number()
        .int()
        .min(1024)
        .max(16 * 1024 * 1024)
        .optional(),
      failUnder: z.number().int().min(0).max(100).default(70),
      // P2-112: историческое поле совместимости — SA-STR-025 по инвертированному
      // индексу не отключается при любом размере корпуса; значение больше не гейтит.
      dedupMaxDocs: z.number().int().positive().default(500),
      // P2-56: лимит показанных диагностик на правило в документе; сверх лимита — счётчик в notice.
      maxDiagnosticsPerRule: z.number().int().positive().default(20),
      /**
       * P2-114.1: порог худшего файла — exit 1, если minScore (score самого слабого
       * документа) ниже значения. Опционален (нет поля — гейт только по среднему score
       * vs failUnder, как раньше); работает синхронно в CLI-линте и workspace/MCP-пути.
       */
      minFileScore: z.number().int().min(0).max(100).optional(),
    })
    .default(() => ({ failUnder: 70, dedupMaxDocs: 500, maxDiagnosticsPerRule: 20 })),
  // Допустимые статусы документов для SA-STR-023 (P1-28.1); кастомные проекты
  // (done/active/ready) задают свой список вместо встроенного.
  statuses: z
    .array(z.string().min(1))
    .min(1)
    .default(['draft', 'in-review', 'approved', 'deprecated', 'superseded']),
  // F-21: EARS-режим (правило SA-STR-026) включается только явно — существующие
  // корпуса не ломаются; шаблон доступен через init --target ears.
  ears: z.strictObject({ enabled: z.boolean().default(false) }).default(() => ({ enabled: false })),
  semantic: z
    .strictObject({
      mode: SemanticMode.default('off'),
      provider: z.enum(['openai-compatible', 'anthropic']).default('openai-compatible'),
      baseUrl: z.string().optional(),
      model: z.string().optional(),
      apiKeyEnv: z.string().default('SA_KIT_LLM_API_KEY'),
      command: z.string().optional(),
      args: z.array(z.string()).default([]),
      timeoutMs: z.number().int().positive().default(60000),
      // P2-14.1: ограниченный параллелизм семантических файлов и общий бюджет.
      concurrency: z.number().int().positive().max(32).default(1),
      budgetMs: z.number().int().positive().optional(),
      maxCalls: z.number().int().positive().optional(),
    })
    .default(() => ({
      mode: 'off' as const,
      provider: 'openai-compatible' as const,
      apiKeyEnv: 'SA_KIT_LLM_API_KEY',
      args: [],
      timeoutMs: 60000,
      concurrency: 1,
    })),
  privacy: z.enum(['local-only', 'standard']).default('local-only'),
  cache: z
    .strictObject({
      enabled: z.boolean().default(true),
      dir: z.string().default('.sa-kit/cache'),
    })
    .default(() => ({ enabled: true, dir: '.sa-kit/cache' })),
  collections: z
    .strictObject({ enabled: z.boolean().default(false) })
    .default(() => ({ enabled: false })),
  presets: z.array(z.enum(['zooticket', 'speckit', 'openspec', 'gost'])).default([]),
  /** F-31.1: доменный профиль (встроенный DOMAIN_PROFILES или внешний манифест), применяется при загрузке конфига. */
  domain: z.string().min(1).optional(),
  /** F-31.1: пути внешних манифестов доменных профилей (JSON) относительно конфига. */
  domainProfiles: z.array(z.string()).default([]),
  customRules: z.array(CustomRuleSchema).default([]),
  packs: z.array(z.string()).default([]),
  extends: z.array(z.string()).default([]),
  /** P2-96: путь к базовому «профилю проекта» (JSON) относительно конфига. */
  profile: z.string().optional(),
  /** P2-94: карта «семантическое поле → ключ шапки-таблицы/метаданных» (id/status/title/type/priority). */
  frontmatterFieldMap: z.record(z.string(), z.string()).default({}),
  locale: z.enum(['ru', 'en']).default('ru'),
});

export type SaKitConfig = z.infer<typeof SaKitConfigSchema> & {
  /**
   * P2-82: манифесты внешних доменных профилей, загруженные для этого конфига
   * (per-config скоуп поверх глобального реестра — изоляция воркспейсов в одном процессе).
   * Не поле JSON-схемы: заполняется loadConfig/loadDomainProfileManifests.
   */
  externalDomainProfiles?: DomainProfileManifest[];
};

export const DEFAULT_CONFIG: SaKitConfig = SaKitConfigSchema.parse({});

export type SaKitPreset = 'zooticket' | 'speckit' | 'openspec' | 'gost';
export const SA_KIT_PRESETS: readonly SaKitPreset[] = ['zooticket', 'speckit', 'openspec', 'gost'];

/** Пресет конвенций ZooTicket (DeadSno/sa-portfolio): коллекции FR, схемы FR-NN/US-NNN/UC-<домен>-NN. */
export function applySaKitPreset(config: SaKitConfig, preset: string): SaKitConfig {
  const next: SaKitConfig = structuredClone(config);
  if (preset === 'zooticket') {
    next.collections.enabled = true;
    next.ids.patterns = {
      'user-story': '^US-\\d{3}$',
      prd: '^FR-\\d{2}$',
      nfr: '^NFR-\\d{2}$',
      'use-case': '^UC(?:-[A-Z]{2,4})?-\\d{2}$',
      ...next.ids.patterns,
    };
    const langs = new Set<string>([...next.dictionaries.languages, 'ru', 'en']);
    next.dictionaries.languages = [...langs] as ('ru' | 'en' | 'de' | 'fr')[];
    return next;
  }
  if (preset === 'speckit') {
    // Spec Kit: specs/<feature>/spec.md без frontmatter; работают словарь и ссылки
    // (триада SA-STR-005 — только для type: user-story, P2-41).
    next.collections.enabled = true;
    next.ids.patterns = { prd: '^FR-\\d{3}$', ...next.ids.patterns };
    next.rules = {
      'SA-STR-001': 'off',
      'SA-STR-002': 'off',
      'SA-STR-004': 'off',
      'SA-STR-007': 'off',
      'SA-STR-008': 'off',
      ...next.rules,
    };
    const langs = new Set<string>([...next.dictionaries.languages, 'en']);
    next.dictionaries.languages = [...langs] as ('ru' | 'en' | 'de' | 'fr')[];
    return next;
  }
  if (preset === 'openspec') {
    // OpenSpec: ### Requirement: … / #### Scenario: … без ID и критериев-заголовков.
    next.collections.enabled = true;
    next.rules = {
      'SA-STR-001': 'off',
      'SA-STR-002': 'off',
      'SA-STR-004': 'off',
      'SA-STR-007': 'off',
      'SA-STR-008': 'off',
      ...next.rules,
    };
    const langs = new Set<string>([...next.dictionaries.languages, 'en']);
    next.dictionaries.languages = [...langs] as ('ru' | 'en' | 'de' | 'fr')[];
    return next;
  }
  if (preset === 'gost') {
    // ГОСТ-стиль: формулировки «Система должна …», без пользовательской триады.
    next.collections.enabled = true;
    next.ids.patterns = { prd: '^FR-\\d{2,3}$', ...next.ids.patterns };
    next.rules = { 'SA-STR-005': 'off', ...next.rules };
    const langs = new Set<string>([...next.dictionaries.languages, 'ru']);
    next.dictionaries.languages = [...langs] as ('ru' | 'en' | 'de' | 'fr')[];
    return next;
  }
  throw new Error(`Неизвестный пресет "${preset}": ожидается ${SA_KIT_PRESETS.join(', ')}`);
}

export type SaKitRole = 'ba' | 'sa' | 'architect' | 'qa' | 'pm';
export const SA_KIT_ROLES: readonly SaKitRole[] = ['ba', 'sa', 'architect', 'qa', 'pm'];

/**
 * F-32.1: ролевые профили линта — оверлеи severity (и порога для PM) поверх конфига;
 * явные `rules` конфига имеют приоритет над профилем.
 */
export const ROLE_PROFILES: Record<
  SaKitRole,
  { description: string; rules: Record<string, RuleSeverityOverride>; failUnder?: number }
> = {
  ba: {
    description: 'Бизнес-аналитик: полнота выявления (триада, негатив, термины)',
    rules: {
      'SA-STR-005': 'error',
      'SA-STR-009': 'error',
      'SA-STR-021': 'warn',
      'SA-STR-029': 'error',
    },
  },
  sa: {
    description: 'Системный аналитик: связи, дубли и измеримость проектирования',
    rules: {
      'SA-STR-010': 'error',
      'SA-STR-025': 'warn',
      'SA-STR-030': 'warn',
      'SA-STR-032': 'warn',
      'SA-STR-033': 'warn',
    },
  },
  architect: {
    description: 'Архитектор: статусы/циклы, дубли, границы значений',
    rules: { 'SA-STR-023': 'error', 'SA-STR-025': 'error', 'SA-STR-030': 'error' },
  },
  qa: {
    description: 'QA: критерии приёмки, измеримость AC, покрытие тестами',
    rules: {
      'SA-STR-007': 'error',
      'SA-STR-008': 'error',
      'SA-STR-021': 'error',
      'SA-STR-024': 'error',
      'SA-STR-031': 'warn',
    },
  },
  pm: {
    description: 'PM: повышенный гейт score (failUnder не ниже 85) и дубли ID',
    rules: { 'SA-STR-003': 'error' },
    failUnder: 85,
  },
};

export type SaKitGate = 'discovery' | 'review' | 'design' | 'test' | 'acceptance' | 'maintenance';
export const SA_KIT_GATES: readonly SaKitGate[] = [
  'discovery',
  'review',
  'design',
  'test',
  'acceptance',
  'maintenance',
];

/** F-32.2: lifecycle-гейты этапов — severity-оверлеи поверх конфига/роли (явные rules сильнее). */
export const LIFECYCLE_GATES: Record<
  SaKitGate,
  { description: string; rules: Record<string, RuleSeverityOverride>; failUnder?: number }
> = {
  discovery: {
    description:
      'Выявление: триада, негатив, термины, реестры (вопросы/допущения с владельцем и сроком)',
    rules: {
      'SA-STR-005': 'error',
      'SA-STR-009': 'error',
      'SA-STR-029': 'error',
      'SA-STR-035': 'error',
    },
  },
  review: {
    description:
      'Согласование: связи, дубли, термины, измеримость NFR, кросс-документные противоречия',
    rules: {
      'SA-STR-010': 'error',
      'SA-STR-025': 'warn',
      'SA-STR-029': 'error',
      'SA-STR-034': 'warn',
      'SA-STR-039': 'error',
    },
  },
  design: {
    description: 'Проектирование: статусы/циклы, дубли, границы, NFR-пороги',
    rules: {
      'SA-STR-023': 'error',
      'SA-STR-025': 'error',
      'SA-STR-030': 'error',
      'SA-STR-034': 'error',
    },
  },
  test: {
    description: 'Тестирование: критерии, измеримость, покрытие AC/TC',
    rules: {
      'SA-STR-007': 'error',
      'SA-STR-008': 'error',
      'SA-STR-021': 'error',
      'SA-STR-024': 'error',
      'SA-STR-036': 'warn',
    },
  },
  acceptance: {
    description: 'Приёмка: измеримость и полное покрытие AC тестами',
    rules: {
      'SA-STR-007': 'error',
      'SA-STR-021': 'error',
      'SA-STR-024': 'error',
      'SA-STR-036': 'error',
    },
  },
  maintenance: {
    description:
      'Сопровождение: дубли ID, supersedes-циклы, дубликаты, противоречия; failUnder ≥ 80',
    rules: {
      'SA-STR-003': 'error',
      'SA-STR-023': 'error',
      'SA-STR-025': 'warn',
      'SA-STR-035': 'warn',
      'SA-STR-039': 'warn',
    },
    failUnder: 80,
  },
};

export function applyLifecycleGate(config: SaKitConfig, gate: string): SaKitConfig {
  if (!(SA_KIT_GATES as readonly string[]).includes(gate)) {
    throw new Error(`Неизвестный гейт "${gate}": ожидается ${SA_KIT_GATES.join(', ')}`);
  }
  const profile = LIFECYCLE_GATES[gate as SaKitGate];
  const next: SaKitConfig = structuredClone(config);
  next.rules = { ...profile.rules, ...next.rules };
  if (profile.failUnder !== undefined) {
    next.thresholds.failUnder = Math.max(next.thresholds.failUnder, profile.failUnder);
  }
  return next;
}

export function applyRoleProfile(config: SaKitConfig, role: string): SaKitConfig {
  if (!(SA_KIT_ROLES as readonly string[]).includes(role)) {
    throw new Error(`Неизвестная роль "${role}": ожидается ${SA_KIT_ROLES.join(', ')}`);
  }
  const profile = ROLE_PROFILES[role as SaKitRole];
  const next: SaKitConfig = structuredClone(config);
  next.rules = { ...profile.rules, ...next.rules };
  if (profile.failUnder !== undefined) {
    next.thresholds.failUnder = Math.max(next.thresholds.failUnder, profile.failUnder);
  }
  return next;
}

export type SaKitDomain =
  'bank' | 'insurance' | 'telecom' | 'aspice' | 'iec62304' | 'gost' | 'ecommerce';
export const SA_KIT_DOMAINS: readonly SaKitDomain[] = [
  'bank',
  'insurance',
  'telecom',
  'aspice',
  'iec62304',
  'gost',
  'ecommerce',
];

/**
 * F-31.1: реестр доменных профилей (манифесты в коде; версионируются с релизом).
 * Профиль — оверлей поверх конфига: словарь, глоссарий, custom-правила (kind
 * required-field/pattern), severity и порог. Явные настройки пользователя сильнее профиля.
 * Профиль НЕ является сертификацией соответствия отраслевому стандарту.
 */
export const DOMAIN_PROFILES: Record<
  SaKitDomain,
  {
    description: string;
    dictionariesExtra: string[];
    glossaryTerms: { preferred: string; forbidden: string[] }[];
    rules: Record<string, RuleSeverityOverride>;
    customRules: CustomRuleConfig[];
    failUnder?: number;
  }
> = {
  bank: {
    description: 'Банк/финтех: деньги, лимиты, комиссии, аудит, 2FA/SCA',
    dictionariesExtra: ['оперативно решить вопрос', 'в кратчайшие сроки'],
    glossaryTerms: [
      { preferred: 'клиент', forbidden: ['пользователь банка'] },
      { preferred: 'комиссия', forbidden: ['сбор за операцию'] },
    ],
    rules: { 'SA-STR-021': 'error', 'SA-STR-030': 'error', 'SA-STR-034': 'warn' },
    customRules: [
      {
        id: 'SA-CUS-910',
        title: 'Регуляторное основание (банк)',
        kind: 'required-field',
        field: 'regulatoryBasis',
        pattern: '',
        message:
          'Нет регуляторного основания (поле regulatoryBasis): закон/норматив для требования',
        severity: 'error',
        types: ['prd', 'nfr'],
      },
      {
        id: 'SA-CUS-911',
        title: 'Аудит операций (банк)',
        kind: 'required-section',
        pattern: 'аудит|журнал операций|audit trail',
        message: 'Нет раздела об аудите/журнале операций (требование F-31.2)',
        severity: 'warn',
      },
      {
        id: 'SA-CUS-912',
        title: 'Согласованность валют и лимитов (банк)',
        kind: 'money-consistency',
        pattern: '',
        message: 'Несогласованные валюты в документе: {currencies} — уточните валюту сумм',
        severity: 'warn',
      },
      {
        id: 'SA-CUS-913',
        title: 'Идемпотентность, 2FA и SCA для платёжных операций (банк)',
        kind: 'required-section',
        pattern: 'идемпотент|2fa|двухфактор|sca|сильная аутентификац',
        message: 'Нет мер идемпотентности, 2FA/SCA (раздел «Идемпотентность и 2FA/SCA»)',
        severity: 'warn',
      },
      {
        // F-31.2 (остаток): негативные доменные сценарии платёжных операций.
        id: 'SA-CUS-914',
        title: 'Негативные сценарии платежей: отказ и оспаривание (банк)',
        kind: 'required-section',
        pattern:
          '(негативн|ошибк|отказ|оспариван|chargeback).*(плат[её]ж|перевод|транзакц|операц)|(плат[её]ж|перевод|транзакц|операц).*(негативн|ошибк|отказ|оспариван|chargeback)',
        message:
          'Нет раздела негативных сценариев платёжных операций: отказ платежа, оспаривание/chargeback, возврат средств (требование F-31.2)',
        severity: 'warn',
      },
      // F-49.1: содержательные проверки платёжного домена (не только наличие раздела).
      {
        id: 'SA-CUS-915',
        title: 'Нормативная база платёжного требования (115-ФЗ/161-ФЗ/PCI DSS)',
        kind: 'required-tokens',
        pattern: '',
        whenPattern: 'PCI DSS|115-ФЗ|161-ФЗ|эквайринг|chargeback|реконсиляц|reconciliation',
        tokens: ['115-ФЗ|161-ФЗ|152-ФЗ|PCI DSS|Положени[ея]|Банк России'],
        message:
          'В платёжном требовании не названа нормативная база (115-ФЗ/161-ФЗ/PCI DSS/акт ЦБ): отсутствует {missing}',
        severity: 'warn',
      },
      {
        id: 'SA-CUS-916',
        title: 'Идемпотентность, сверка и округление в платёжном требовании',
        kind: 'required-tokens',
        pattern: '',
        whenPattern: 'PCI DSS|115-ФЗ|161-ФЗ|эквайринг|chargeback|реконсиляц|reconciliation',
        tokens: [
          'идемпотентн|idempotenc|ключ[а-яё]*\\s+идемпотент',
          'сверк|reconcil|реконсиляц',
          'округлен|rounding',
        ],
        message:
          'Не раскрыты платёжные реквизиты (ключ идемпотентности, reconciliation, rounding modes): отсутствует {missing}',
        severity: 'warn',
      },
      {
        id: 'SA-CUS-917',
        title: 'Иерархия лимитов в платёжном требовании',
        kind: 'required-tokens',
        pattern: '',
        whenPattern:
          'лимит.{0,80}(перевод|сняти|плат[её]ж)|(?:перевод|сняти|плат[её]ж).{0,80}лимит',
        tokens: ['иерарх|уровен|разгранич|client|клиентск|суммарн|агрегир|дневн|месячн'],
        message:
          'Не описана иерархия/агрегация лимитов (разовый, дневной, месячный, уровень клиента): отсутствует {missing}',
        severity: 'warn',
      },
    ],
    failUnder: 80,
  },
  insurance: {
    description: 'Страхование: покрытия, исключения, урегулирование убытков',
    dictionariesExtra: ['в разумные сроки', 'надлежащим образом'],
    glossaryTerms: [{ preferred: 'страхователь', forbidden: ['клиент страховой'] }],
    rules: { 'SA-STR-009': 'error', 'SA-STR-021': 'error' },
    customRules: [
      {
        id: 'SA-CUS-920',
        title: 'Условия покрытия (страхование)',
        kind: 'required-field',
        field: 'insuranceCoverage',
        pattern: '',
        message: 'Нет условий покрытия (поле insuranceCoverage)',
        severity: 'error',
        types: ['prd', 'nfr'],
      },
      {
        id: 'SA-CUS-921',
        title: 'Исключения покрытия (страхование)',
        kind: 'required-section',
        pattern: 'исключен|exclusion',
        message: 'Нет раздела исключений покрытия (требование F-31.2)',
        severity: 'warn',
      },
      {
        // F-31.2 (остаток): негативные доменные сценарии страхования.
        id: 'SA-CUS-922',
        title: 'Отказ в покрытии и споры по убыткам (страхование)',
        kind: 'required-section',
        pattern:
          '(негативн|ошибк|отказ|спор).*(покрыт|страхов|убытк|выплат)|(покрыт|страхов|убытк|выплат).*(негативн|ошибк|отказ|спор)',
        message:
          'Нет раздела негативных сценариев страхования: отказ в покрытии, спор по убытку/выплате (требование F-31.2)',
        severity: 'warn',
      },
    ],
  },
  telecom: {
    description: 'Телеком: SLA, доступность, трафик, протоколы',
    dictionariesExtra: ['качественная связь', 'высокая скорость'],
    glossaryTerms: [{ preferred: 'абонент', forbidden: ['пользователь сети'] }],
    rules: { 'SA-STR-030': 'error', 'SA-STR-034': 'error' },
    customRules: [
      {
        id: 'SA-CUS-930',
        title: 'SLA-цель (телеком)',
        kind: 'required-field',
        field: 'sla',
        pattern: '',
        message: 'Нет SLA-цели (поле sla): доступность/задержка с границей',
        severity: 'warn',
        types: ['prd', 'nfr'],
      },
      {
        id: 'SA-CUS-931',
        title: 'SLA/доступность (телеком)',
        kind: 'required-section',
        // F-31.3: заголовок именно про целевое SLA (не про его измерение — это SA-CUS-933).
        pattern: '^sla|доступност.*sla|availability',
        message: 'Нет раздела SLA/доступности (требование F-31.3)',
        severity: 'warn',
      },
      {
        id: 'SA-CUS-932',
        title: 'Трафик, протоколы, интерфейсы и время (телеком)',
        kind: 'required-section',
        pattern: 'трафик|протокол|интерфейс|время задерж|latency|throughput|protocol',
        message:
          'Нет раздела трафика/протоколов/интерфейсов с временными характеристиками (F-31.3)',
        severity: 'warn',
      },
      {
        // F-31.3 (остаток): связь SLA с измерениями/тестами.
        id: 'SA-CUS-933',
        title: 'Измерение SLA и мониторинг доступности (телеком)',
        kind: 'required-section',
        pattern:
          '(sla|доступност).*(измер|мониторинг|тест|верификац)|(измер|мониторинг|тест|верификац).*(sla|доступност)',
        message:
          'Нет раздела измерения/мониторинга SLA и доступности (связь целевого SLA с измерениями и тестами, F-31.3)',
        severity: 'warn',
      },
    ],
  },
  aspice: {
    description: 'Embedded/ASPICE: ASIL/SIL, безопасность, интерфейсы, верификация',
    dictionariesExtra: ['надлежащим образом', 'своевременно и качественно'],
    glossaryTerms: [],
    rules: { 'SA-STR-034': 'error', 'SA-STR-023': 'error' },
    customRules: [
      {
        id: 'SA-CUS-940',
        title: 'ASIL/SIL (ASPICE)',
        kind: 'required-field',
        field: 'asil',
        pattern: '',
        message: 'Нет ASIL/SIL (поле asil) для требования безопасности',
        severity: 'error',
        types: ['prd', 'nfr'],
      },
      {
        id: 'SA-CUS-942',
        title: 'Интерфейсы и временные ограничения (ASPICE)',
        kind: 'required-section',
        pattern: 'интерфейс|врем[яен]|тайминг| timing|interface|postmarket|постмаркет',
        message: 'Нет раздела интерфейсов/времени/постмаркета (требование F-31.3)',
        severity: 'warn',
      },
      {
        id: 'SA-CUS-941',
        title: 'Безопасность/риски (ASPICE)',
        kind: 'required-section',
        // F-31.3: риск-верификационная связь — SA-CUS-943/952, здесь нужен раздел безопасности.
        pattern: 'безопасност|safety|hazard',
        message: 'Нет раздела безопасности/рисков (требование F-31.3)',
        severity: 'warn',
      },
      {
        // F-31.3 (остаток): связь требований с тестами/верификацией и рисками.
        id: 'SA-CUS-943',
        title: 'Верификация и трассировка требований к тестам (ASPICE)',
        kind: 'required-section',
        pattern:
          '(верификац|тестирован|трассиров).*(тест|требован|риск)|(тест).*(верификац|трассиров)',
        message:
          'Нет раздела верификации/тестирования и трассировки требований к тестам и рискам (F-31.3)',
        severity: 'warn',
      },
    ],
    failUnder: 85,
  },
  iec62304: {
    description: 'Medical/IEC 62304: класс безопасности ПО, риск-контроли, верификация',
    dictionariesExtra: ['безопасно и надёжно', 'надлежащим образом'],
    glossaryTerms: [],
    rules: { 'SA-STR-009': 'error', 'SA-STR-034': 'error' },
    customRules: [
      {
        id: 'SA-CUS-950',
        title: 'Класс безопасности ПО (IEC 62304)',
        kind: 'required-field',
        field: 'safetyClass',
        pattern: '',
        message: 'Нет класса безопасности ПО (поле safetyClass: A/B/C)',
        severity: 'error',
        types: ['prd', 'nfr'],
      },
      {
        id: 'SA-CUS-951',
        title: 'Риск-контроли/верификация (IEC 62304)',
        kind: 'required-section',
        // F-31.3: связь риск-контролей с тестами — SA-CUS-952; здесь раздел рисков/верификации.
        pattern: '^риск.*верификац|верификац.*риск|^risk|risk.*verification|verification.*risk',
        message: 'Нет раздела рисков/верификации (требование F-31.3)',
        severity: 'warn',
      },
      {
        // F-31.3 (остаток): риск-контроли связаны с тестами/верификацией.
        id: 'SA-CUS-952',
        title: 'Связь риск-контролей с верификацией и тестами (IEC 62304)',
        kind: 'required-section',
        pattern: '(риск).*(контрол|тест|верификац)|(контрол|тест|верификац).*(риск)',
        message: 'Нет раздела связи риск-контролей с верификацией и тестами (F-31.3)',
        severity: 'warn',
      },
    ],
    failUnder: 85,
  },
  gost: {
    description: 'Гос/ГОСТ: структура требований, нормативные ссылки, роли',
    dictionariesExtra: ['надлежащим образом', 'соответствующим образом'],
    glossaryTerms: [],
    rules: { 'SA-STR-030': 'warn', 'SA-STR-034': 'warn' },
    customRules: [
      {
        id: 'SA-CUS-960',
        title: 'Ссылка на ГОСТ',
        kind: 'required-field',
        field: 'gostRef',
        pattern: '',
        message: 'Нет ссылки на ГОСТ (поле gostRef)',
        severity: 'warn',
        types: ['prd', 'nfr'],
      },
      {
        id: 'SA-CUS-961',
        title: 'Нормативные ссылки (ГОСТ)',
        kind: 'required-section',
        // F-31.3: испытания по ссылкам — SA-CUS-962; здесь сам раздел нормативных ссылок.
        pattern: '^нормативн|гост',
        message: 'Нет раздела нормативных ссылок (требование F-31.3)',
        severity: 'warn',
      },
      {
        // F-31.3 (остаток): испытания/приёмка связаны с нормативными ссылками.
        id: 'SA-CUS-962',
        title: 'Испытания и приёмка по нормативным ссылкам (ГОСТ)',
        kind: 'required-section',
        pattern:
          '(нормативн|гост).*(испытан|приёмк|приемк|верификац|тест)|(испытан|приёмк|приемк).*(нормативн|гост)',
        message: 'Нет раздела испытаний/приёмки, связанного с нормативными ссылками (F-31.3)',
        severity: 'warn',
      },
    ],
  },
  ecommerce: {
    description: 'E-commerce: цены, скидки, остатки, возвраты, оплата',
    dictionariesExtra: ['быстрая доставка', 'выгодные условия'],
    glossaryTerms: [{ preferred: 'покупатель', forbidden: ['клиент магазина'] }],
    rules: { 'SA-STR-009': 'error', 'SA-STR-021': 'error' },
    customRules: [
      {
        id: 'SA-CUS-970',
        title: 'Условия возврата (e-commerce)',
        kind: 'required-field',
        field: 'returnTerms',
        pattern: '',
        message: 'Нет условий возврата (поле returnTerms)',
        severity: 'warn',
        types: ['prd', 'nfr'],
      },
      {
        id: 'SA-CUS-971',
        title: 'Возвраты и возврат средств (e-commerce)',
        kind: 'required-section',
        pattern: 'возврат|return',
        message: 'Нет раздела возвратов/возврата средств (требование F-31.2)',
        severity: 'warn',
      },
      {
        // F-31.2 (остаток): негативные доменные сценарии e-commerce.
        id: 'SA-CUS-972',
        title: 'Негативные сценарии заказа и оплаты (e-commerce)',
        kind: 'required-section',
        pattern:
          '(негативн|ошибк|отказ|недоступ|отсутств).*(товар|заказ|оплат|доставк|возврат)|(товар|заказ|оплат|доставк|возврат).*(негативн|ошибк|отказ|недоступ|отсутств)',
        message:
          'Нет раздела негативных сценариев заказа/оплаты: недоступность товара, неуспешная оплата, отказ в возврате (требование F-31.2)',
        severity: 'warn',
      },
    ],
  },
};

/** F-31.1: внешние доменные профили, загруженные из манифестов (`domainProfiles`). */
export const EXTERNAL_DOMAIN_PROFILES = new Map<string, DomainProfileManifest>();
/** P2-98: кап глобального реестра (как у прочих долгоживущих кэшей — 256, LRU-эвикция). */
export const EXTERNAL_DOMAIN_PROFILES_MAX = 256;
export function externalDomainProfileCount(): number {
  return EXTERNAL_DOMAIN_PROFILES.size;
}

/**
 * F-31.1/P2-82/P2-98: регистрация внешнего манифеста; имя не должно совпадать со встроенным.
 * Реестр глобальный и служит только fallback'ом для domainTemplateDoc без явных
 * манифестов (публичный API); loadConfig крепит манифесты к конкретному конфигу,
 * а applyDomainProfile ищет только там и во встроенных — иначе профиль одного
 * воркспейса применялся в другом в том же процессе (утечка P2-98).
 * Повторная регистрация с другим содержимым заменяет прежнюю: иначе отредактированный
 * на диске манифест в долгоживущем LSP/MCP навсегда падал бы ошибкой до рестарта.
 * Дубль с разным содержимым внутри одного вызова загрузки — ошибка в loadDomainProfileManifests.
 * Рост ограничен LRU-капом EXTERNAL_DOMAIN_PROFILES_MAX (как REGEX_CACHE).
 */
export function registerDomainProfile(manifest: DomainProfileManifest, sourcePath?: string): void {
  if ((SA_KIT_DOMAINS as readonly string[]).includes(manifest.name)) {
    throw new Error(
      `Некорректный доменный профиль ${sourcePath ?? manifest.name}: имя "${manifest.name}" уже занято встроенным профилем`,
    );
  }
  validateCustomRules(manifest.customRules, sourcePath ?? manifest.name);
  const existing = EXTERNAL_DOMAIN_PROFILES.get(manifest.name);
  if (existing && JSON.stringify(existing) === JSON.stringify(manifest)) {
    // Освежить LRU-позицию повторной регистрацией того же манифеста.
    EXTERNAL_DOMAIN_PROFILES.delete(manifest.name);
    EXTERNAL_DOMAIN_PROFILES.set(manifest.name, existing);
    return;
  }
  EXTERNAL_DOMAIN_PROFILES.delete(manifest.name);
  EXTERNAL_DOMAIN_PROFILES.set(manifest.name, manifest);
  while (EXTERNAL_DOMAIN_PROFILES.size > EXTERNAL_DOMAIN_PROFILES_MAX) {
    const oldest = EXTERNAL_DOMAIN_PROFILES.keys().next().value;
    if (oldest === undefined) break;
    EXTERNAL_DOMAIN_PROFILES.delete(oldest);
  }
}

/** F-31.1: загрузка внешних манифестов доменных профилей из `config.domainProfiles`. */
export function loadDomainProfileManifests(
  config: SaKitConfig,
  baseDir: string,
  deps?: string[],
): DomainProfileManifest[] {
  const loaded: DomainProfileManifest[] = [];
  const knownRuleIds = new Set([
    ...listRuleDefinitions().map((r) => r.id),
    ...SEMANTIC_RULES.map((r) => r.id),
    ...config.customRules.map((r) => r.id),
  ]);
  for (const rel of config.domainProfiles) {
    const abs = resolve(baseDir, rel);
    deps?.push(abs);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(abs, 'utf8')) as unknown;
    } catch (err) {
      throw new Error(
        `Не читается доменный профиль ${abs}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const parsed = DomainProfileManifestSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `  ${i.path.join('.')}: ${i.message}`)
        .join('\n');
      throw new Error(`Некорректный доменный профиль ${abs}:\n${issues}`);
    }
    const manifest = parsed.data;
    for (const rule of manifest.customRules) knownRuleIds.add(rule.id);
    const unknownRules = Object.keys(manifest.rules).filter((id) => !knownRuleIds.has(id));
    if (unknownRules.length > 0) {
      throw new Error(
        `Некорректный доменный профиль ${abs}:\n  rules: неизвестные ID правил: ${unknownRules.join(', ')}`,
      );
    }
    // P2-82: дубль имени с разным содержимым внутри одного конфига — ошибка;
    // тот же манифест дважды — идемпотентно.
    const inCall = loaded.find((m) => m.name === manifest.name);
    if (inCall && JSON.stringify(inCall) !== JSON.stringify(manifest)) {
      throw new Error(
        `Некорректный доменный профиль ${abs}: домен "${manifest.name}" задан дважды разным содержимым в одном конфиге`,
      );
    }
    registerDomainProfile(manifest, abs);
    if (!inCall) loaded.push(manifest);
  }
  if (loaded.length > 0) {
    // P2-82/P2-98: per-config скоуп — applyDomainProfile ищет только здесь и во
    // встроенных; глобальный реестр — лишь fallback публичного domainTemplateDoc.
    config.externalDomainProfiles = loaded;
  }
  return loaded;
}

/**
 * F-31.1/P2-98: скелет документа доменного профиля, генерируемый из манифеста:
 * реквизиты required-field — полями frontmatter, обязательные разделы —
 * заголовками по required-section правилам профиля. Если переданы `manifests`
 * (манифесты загруженного конфига вызывающего), поиск идёт только по ним и
 * встроенным; без них — легаси-fallback в глобальный реестр публичного API
 * (без воркспейс-семантики; CLI init всегда передаёт манифесты своего конфига).
 */
export function domainTemplateDoc(
  domain: string,
  manifests?: readonly DomainProfileManifest[],
): string {
  const profile =
    DOMAIN_PROFILES[domain as SaKitDomain] ??
    (manifests ? manifests.find((m) => m.name === domain) : EXTERNAL_DOMAIN_PROFILES.get(domain));
  if (!profile) {
    const known = [
      ...SA_KIT_DOMAINS,
      ...(manifests ? manifests.map((m) => m.name) : EXTERNAL_DOMAIN_PROFILES.keys()),
    ].join(', ');
    throw new Error(`Неизвестный домен "${domain}": ожидается ${known}`);
  }
  const { fieldLines, sectionTitles } = domainTemplateParts(profile);
  return `---
id: FR-001
type: prd
title: "Требование (${domain})"
status: draft
${fieldLines ? `${fieldLines}\n` : ''}---

# Требование (${domain})

## Формулировка

Система должна выполнять операцию за 2 секунды.

${sectionTitles.map((title) => `## ${title}\n\nТребования и проверки по разделу «${title}».\n`).join('\n')}## Критерии приёмки

- AC1: Операция выполняется и проверяется за 2 секунды.

## Негативный сценарий

При ошибке ввода или недоступности сервиса система возвращает понятную ошибку за 1 секунду.
`;
}

function domainTemplateParts(
  profile: DomainProfileManifest | (typeof DOMAIN_PROFILES)[SaKitDomain],
): {
  fieldLines: string;
  sectionTitles: string[];
} {
  return {
    fieldLines: profile.customRules
      .filter((r) => r.kind === 'required-field' && r.field)
      .map((r) => `${r.field}: <указать значение>`)
      .join('\n'),
    sectionTitles: profile.customRules
      .filter((r) => r.kind === 'required-section')
      .map((r) => r.title.replace(/\s*\([^)]*\)\s*$/, '').trim()),
  };
}

/**
 * F-49.4: связный комплект документов домена BRD → SRS → UC → TC одним прогоном.
 * placeholder-ID (`FR-001`, `FR-002`, `UC-001`, `TC-001`) заменяются вызывающим
 * кодом на свободные ID воркспейса; доменные required-field/required-section
 * включаются в каждый документ, чтобы комплект проходил профиль без ручной правки.
 */
export function domainTemplateSuite(
  domain: string,
  manifests?: readonly DomainProfileManifest[],
): { file: string; content: string }[] {
  const profile =
    DOMAIN_PROFILES[domain as SaKitDomain] ??
    (manifests ? manifests.find((m) => m.name === domain) : EXTERNAL_DOMAIN_PROFILES.get(domain));
  if (!profile) {
    const known = [
      ...SA_KIT_DOMAINS,
      ...(manifests ? manifests.map((m) => m.name) : EXTERNAL_DOMAIN_PROFILES.keys()),
    ].join(', ');
    throw new Error(`Неизвестный домен "${domain}": ожидается ${known}`);
  }
  const { fieldLines, sectionTitles } = domainTemplateParts(profile);
  const fm = (id: string, type: string, title: string, relations: string[] = []): string =>
    [
      '---',
      `id: ${id}`,
      `type: ${type}`,
      `title: ${JSON.stringify(title)}`,
      'status: draft',
      ...(fieldLines ? [fieldLines] : []),
      ...(relations.length > 0 ? ['relations:', ...relations.map((r) => `  - ${r}`)] : []),
      '---',
    ].join('\n');
  const sections = sectionTitles
    .map((t) => `## ${t}\n\nТребования и проверки по разделу «${t}».\n`)
    .join('\n');
  const acAndNegative = `## Критерии приёмки

- AC1: Операция выполняется и проверяется за 2 секунды.

## Негативный сценарий

При ошибке ввода или недоступности сервиса система возвращает понятную ошибку за 1 секунду.
`;
  return [
    {
      file: 'brd.md',
      content: `${fm('FR-001', 'prd', `BRD (${domain})`)}\n\n# BRD (${domain})\n\n## Бизнес-цель\n\nЗаказчик: владелец продукта; цель — описать бизнес-потребность домена «${domain}».\n\n## Формулировка\n\nБизнес требует выполнять операцию домена «${domain}» за 2 секунды.\n\n${sections}${acAndNegative}`,
    },
    {
      file: 'srs.md',
      content: `${fm('FR-002', 'prd', `SRS (${domain})`, ['derives: FR-001'])}\n\n# SRS (${domain})\n\n## Формулировка\n\nСистема должна выполнять операцию за 2 секунды.\n\n${sections}${acAndNegative}`,
    },
    {
      file: 'uc.md',
      content: `${fm('UC-001', 'use-case', `UC (${domain})`, ['refines: FR-002'])}\n\n# UC (${domain})\n\n## Цель\n\nПользователь выполняет операцию домена «${domain}».\n\n## Акторы\n\nПользователь, система.\n\n## Формулировка\n\nКак пользователь, я хочу выполнять операцию, чтобы получить результат.\n\n## Основной поток\n\nШаг 1: пользователь инициирует операцию, система отвечает за 2 с.\n\n## Альтернативный поток и негативный сценарий\n\nПри неверном вводе система возвращает понятную ошибку за 1 с.\n\n${sections}${acAndNegative}`,
    },
    {
      file: 'tc.md',
      content: `${fm('TC-001', 'test-case', `TC (${domain})`, ['verifies: FR-002', 'verifies: UC-001'])}\n\n# TC (${domain})\n\n## Формулировка\n\nТест-кейс проверяет выполнение операции за 2 с и обработку ошибки за 1 с.\n\n${sections}${acAndNegative}`,
    },
  ];
}

export function applyDomainProfile(config: SaKitConfig, domain: string): SaKitConfig {
  // P2-98: только встроенные и манифесты этого конфига — глобальный fallback
  // позволял профилю чужого воркспейса применяться в долгоживущем процессе.
  const profile =
    DOMAIN_PROFILES[domain as SaKitDomain] ??
    config.externalDomainProfiles?.find((m) => m.name === domain);
  if (!profile) {
    const known = [
      ...SA_KIT_DOMAINS,
      ...(config.externalDomainProfiles?.map((m) => m.name) ?? []),
    ].join(', ');
    throw new Error(`Неизвестный домен "${domain}": ожидается ${known}`);
  }
  const next: SaKitConfig = structuredClone(config);
  next.domain = domain;
  next.dictionaries.extra = [
    ...new Set([...profile.dictionariesExtra, ...next.dictionaries.extra]),
  ];
  const glossaryPreferred = new Set(next.glossary.terms.map((t) => t.preferred));
  for (const term of profile.glossaryTerms) {
    if (!glossaryPreferred.has(term.preferred)) next.glossary.terms.push(structuredClone(term));
  }
  const existingCustom = new Set(next.customRules.map((r) => r.id));
  for (const rule of profile.customRules) {
    if (!existingCustom.has(rule.id)) next.customRules.push(structuredClone(rule));
  }
  next.rules = { ...profile.rules, ...next.rules };
  if (profile.failUnder !== undefined) {
    next.thresholds.failUnder = Math.max(next.thresholds.failUnder, profile.failUnder);
  }
  return next;
}

function withPresets(config: SaKitConfig): SaKitConfig {
  let out = config;
  for (const preset of config.presets) out = applySaKitPreset(out, preset);
  return out;
}

/** Автоопределение пресетов по раскладке проекта (когда в конфиге presets пуст). */
export function detectPresets(dir: string): SaKitPreset[] {
  const has = (p: string): boolean => existsSync(join(dir, p));
  const out: SaKitPreset[] = [];
  if (has('.specify')) out.push('speckit');
  if (has('openspec')) out.push('openspec');
  if (has(join('zooticket', 'docs', '01-requirements'))) out.push('zooticket');
  return out;
}

export function findConfigFile(startDir: string): string | null {
  let dir = startDir;
  for (;;) {
    const candidate = join(dir, 'sa-kit.config.json');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * P1-31: токены ID в тексте, графе, трейсере и навигации ищутся встроенным
 * ID_TOKEN_REGEX (US|UC|FR|NFR|TC). Кастомный префикс в ids.patterns создавал бы
 * молча невидимые ссылки/покрытие, поэтому такие паттерны — ошибка конфига.
 */
const BUILTIN_ID_PREFIXES = ['NFR', 'US', 'UC', 'FR', 'TC'] as const;

/** Разбиение по разделителю на верхнем уровне (без учёта вложенных групп, классов и экранирований). */
function splitTopLevel(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inClass = false;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    if (ch === '\\') {
      cur += ch + (s[i + 1] ?? '');
      i++;
      continue;
    }
    if (inClass) {
      cur += ch;
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      cur += ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === sep && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

/** Индекс закрывающей скобки группы, открывающейся в позиции 0 (или -1). */
function matchingParen(s: string): number {
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * P1-51: гарантирует ли начало альтернативы встроенный префикс US|UC|FR|NFR|TC.
 * Литерал префикса (не буква следом) или группа-альтернация, где каждая ветвь
 * рекурсивно гарантирует префикс; опциональный/повторяемый префикс-квантификатор
 * (`?`, `*`, `{0,...}`) гарантии не даёт.
 */
function guaranteesBuiltinPrefix(alt: string, allowedPrefixes: readonly string[]): boolean {
  if (!alt) return false;
  for (const prefix of allowedPrefixes) {
    if (alt.startsWith(prefix)) {
      const next = alt[prefix.length];
      return next === undefined || !/[A-Za-z]/.test(next);
    }
  }
  if (alt.startsWith('(?:') || (alt.startsWith('(') && !alt.startsWith('(?'))) {
    const openLen = alt.startsWith('(?:') ? 3 : 1;
    const close = matchingParen(alt);
    if (close < 0) return false;
    const after = alt.slice(close + 1);
    if (after.startsWith('?') || after.startsWith('*')) return false;
    const quant = /^\{(\d+)(?:,(\d*))?\}/.exec(after);
    if (quant && Number(quant[1]) === 0) return false;
    const inner = alt.slice(openLen, close);
    return splitTopLevel(inner, '|').every((branch) =>
      guaranteesBuiltinPrefix(branch, allowedPrefixes),
    );
  }
  return false;
}

export function assertBuiltinIdPattern(
  type: string,
  raw: string,
  sourcePath: string,
  extraPrefixes: readonly string[] = [],
): void {
  let body = raw;
  if (body.startsWith('^')) body = body.slice(1);
  if (body.endsWith('$') && !body.endsWith('\\$')) body = body.slice(0, -1);
  const allowed = [...BUILTIN_ID_PREFIXES, ...extraPrefixes];
  // Структурная проверка (P1-51/P2-94): каждая верхнеуровневая альтернация обязана
  // гарантировать встроенный или объявленный в ids.prefixes префикс в начале.
  if (!splitTopLevel(body, '|').every((alt) => guaranteesBuiltinPrefix(alt, allowed))) {
    throw new Error(
      `Invalid config ${sourcePath}: ids.patterns["${type}"] не гарантирует префикс ID в начале; кастомный префикс должен быть объявлен в ids.prefixes, поддерживаются встроенные префиксы US|UC|FR|NFR|TC`,
    );
  }
}

export function parseConfig(
  raw: unknown,
  sourcePath: string,
  opts: { skipRulesCheck?: boolean } = {},
): SaKitConfig {
  const result = SaKitConfigSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid config ${sourcePath}:\n${issues}`);
  }
  for (const [prefix, docType] of Object.entries(result.data.ids.prefixes)) {
    if (!/^[A-Z]{2,6}$/.test(prefix)) {
      throw new Error(
        `Invalid config ${sourcePath}: ids.prefixes["${prefix}"] — префикс должен состоять из 2–6 заглавных латинских букв (тип ${docType})`,
      );
    }
    if ((BUILTIN_ID_PREFIXES as readonly string[]).includes(prefix)) {
      throw new Error(
        `Invalid config ${sourcePath}: ids.prefixes["${prefix}"] — встроенный префикс нельзя переопределять`,
      );
    }
  }
  const customPrefixes = Object.keys(result.data.ids.prefixes);
  for (const [type, pattern] of Object.entries(result.data.ids.patterns)) {
    // P2-19.3: тот же ReDoS-гард, что и для кастомных правил, а не только компиляция.
    assertSafePattern(pattern, `ids.patterns["${type}"]`, sourcePath);
    try {
      new RegExp(pattern);
    } catch (err) {
      throw new Error(
        `Invalid config ${sourcePath}: ids.patterns["${type}"] — некорректная регулярка (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    assertBuiltinIdPattern(type, pattern, sourcePath, customPrefixes);
  }
  // Неизвестные ID правил в rules-override — ошибка конфига (P2-19.2).
  // P1-41: loadConfig пропускает эту проверку здесь (skipRulesCheck) и выполняет её
  // после загрузки паков — иначе ID правил из packs ложно считались неизвестными.
  if (!opts.skipRulesCheck) {
    const knownRuleIds = new Set([
      ...listRuleDefinitions().map((r) => r.id),
      ...SEMANTIC_RULES.map((r) => r.id),
      ...result.data.customRules.map((r) => r.id),
    ]);
    const unknownRules = Object.keys(result.data.rules).filter((id) => !knownRuleIds.has(id));
    if (unknownRules.length > 0) {
      throw new Error(
        `Invalid config ${sourcePath}:\n  rules: неизвестные ID правил: ${unknownRules.join(', ')}`,
      );
    }
  }
  return result.data;
}

export function loadConfig(
  cwd: string,
  explicitPath?: string,
): {
  config: SaKitConfig;
  path: string | null;
  detectedPresets: SaKitPreset[];
  /** Все прочитанные файлы конфига (главный + extends + паки) для инвалидации кэшей (P2-19.4). */
  dependencies: string[];
} {
  const path = explicitPath ?? findConfigFile(cwd);
  if (!path) {
    const detectedPresets = detectPresets(cwd);
    const base = structuredClone(DEFAULT_CONFIG);
    base.presets = [...detectedPresets];
    return {
      config: applyEnvOverrides(withPresets(base)),
      path: null,
      detectedPresets,
      dependencies: [],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (err) {
    throw new Error(
      `Cannot read config ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const dependencies: string[] = [resolve(path)];
  // P2-96: единый «профиль проекта» — базовый слой поверх main-конфига
  // (main-поля и --role/--domain/--gate из CLI остаются приоритетнее профиля).
  let effectiveRaw: unknown = raw;
  let profileRole: string | undefined;
  let profileGate: string | undefined;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const maybeProfile = (raw as Record<string, unknown>).profile;
    if (typeof maybeProfile === 'string') {
      const profilePath = resolve(dirname(path), maybeProfile);
      dependencies.push(profilePath);
      let profileRaw: unknown;
      try {
        profileRaw = JSON.parse(readFileSync(profilePath, 'utf8')) as unknown;
      } catch (err) {
        throw new Error(
          `Не читается профиль проекта ${profilePath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!profileRaw || typeof profileRaw !== 'object' || Array.isArray(profileRaw)) {
        throw new Error(`Профиль проекта ${profilePath}: ожидается объект JSON`);
      }
      const { role, gate, ...profileFields } = profileRaw as Record<string, unknown>;
      if (role !== undefined) {
        if (typeof role !== 'string')
          throw new Error(`Профиль проекта ${profilePath}: role должен быть строкой`);
        profileRole = role;
      }
      if (gate !== undefined) {
        if (typeof gate !== 'string')
          throw new Error(`Профиль проекта ${profilePath}: gate должен быть строкой`);
        profileGate = gate;
      }
      const { profile: _profile, ...mainFields } = raw as Record<string, unknown>;
      effectiveRaw = mergeRawConfig(profileFields, mainFields);
    }
  }
  const parsed = parseConfig(
    resolveExtends(
      effectiveRaw,
      dirname(path),
      new Set([resolve(path)]),
      dependencies,
      dirname(path),
    ),
    path,
    // P1-41: rules-override проверяем после загрузки паков (ниже, unknownAfterPacks).
    { skipRulesCheck: true },
  );
  validateCustomRules(parsed.customRules, path);
  const withPacks = loadPacksIntoConfig(parsed, dirname(path), dependencies);
  // F-31.1: внешние доменные профили регистрируем до проверки rules-override.
  const externalManifests = loadDomainProfileManifests(withPacks, dirname(path), dependencies);
  // ID правил из паков тоже допустимы в rules-override (P2-19.2).
  const allRuleIds = new Set([
    ...listRuleDefinitions().map((r) => r.id),
    ...SEMANTIC_RULES.map((r) => r.id),
    ...withPacks.customRules.map((r) => r.id),
    ...externalManifests.flatMap((m) => m.customRules.map((r) => r.id)),
  ]);
  const unknownAfterPacks = Object.keys(withPacks.rules).filter((id) => !allRuleIds.has(id));
  if (unknownAfterPacks.length > 0) {
    throw new Error(
      `Invalid config ${path}:\n  rules: неизвестные ID правил: ${unknownAfterPacks.join(', ')}`,
    );
  }
  const detectedPresets = parsed.presets.length === 0 ? detectPresets(dirname(path)) : [];
  if (detectedPresets.length > 0) withPacks.presets = [...detectedPresets];
  let withDomain = withPacks.domain
    ? applyDomainProfile(withPresets(withPacks), withPacks.domain)
    : withPresets(withPacks);
  if (profileRole) withDomain = applyRoleProfile(withDomain, profileRole);
  if (profileGate) withDomain = applyLifecycleGate(withDomain, profileGate);
  return {
    config: applyEnvOverrides(withDomain),
    path,
    detectedPresets,
    dependencies,
  };
}

export function applyEnvOverrides(config: SaKitConfig): SaKitConfig {
  const next: SaKitConfig = structuredClone(config);
  const mode = process.env.SA_KIT_SEMANTIC_MODE;
  if (mode) {
    // Некорректный env-режим — явная ошибка, а не молчаливый откат к off (P2-27).
    if (!SemanticMode.safeParse(mode).success) {
      throw new Error(
        `Некорректный SA_KIT_SEMANTIC_MODE="${mode}": ожидается один из off, host, direct, agent`,
      );
    }
    next.semantic.mode = mode as SemanticMode;
  }
  if (process.env.SA_KIT_LLM_MODEL) next.semantic.model = process.env.SA_KIT_LLM_MODEL;
  if (process.env.SA_KIT_LLM_BASE_URL) next.semantic.baseUrl = process.env.SA_KIT_LLM_BASE_URL;
  const privacy = process.env.SA_KIT_PRIVACY;
  if (privacy) {
    if (privacy !== 'local-only' && privacy !== 'standard') {
      throw new Error(
        `Некорректный SA_KIT_PRIVACY="${privacy}": ожидается local-only или standard`,
      );
    }
    next.privacy = privacy;
  }
  return next;
}

export function configToJsonSchema(): unknown {
  return z.toJSONSchema(SaKitConfigSchema);
}
