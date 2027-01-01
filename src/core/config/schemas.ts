import { z } from 'zod';

/** P2-117.2: базовые Zod-схемы конфига (правила, паки, режимы). */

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
      // F-80.1: безопасный mini-expression язык по frontmatter/датам.
      'expression',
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
