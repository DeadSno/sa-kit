import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';

export const RuleSeverityOverride = z.enum(['error', 'warn', 'info', 'off']);
export type RuleSeverityOverride = z.infer<typeof RuleSeverityOverride>;

export const SemanticMode = z.enum(['off', 'host', 'direct', 'agent']);
export type SemanticMode = z.infer<typeof SemanticMode>;

/** Декларативное кастомное правило (rule-пак): без кода, только regex/заголовок. */
export const CustomRuleSchema = z.object({
  id: z.string().regex(/^SA-CUS-\d{3}$/, 'ID кастомного правила: SA-CUS-NNN'),
  title: z.string().min(1),
  kind: z.enum(['pattern', 'required-heading']).default('pattern'),
  pattern: z.string().min(1),
  message: z.string().min(1),
  severity: z.enum(['error', 'warn', 'info']).default('warn'),
  types: z.array(z.enum(['user-story', 'use-case', 'prd', 'nfr'])).optional(),
});
export type CustomRuleConfig = z.infer<typeof CustomRuleSchema>;

export const PackFileSchema = z.object({
  name: z.string().optional(),
  rules: z.array(CustomRuleSchema),
});
export type PackFile = z.infer<typeof PackFileSchema>;

const UNSAFE_PATTERNS: { re: RegExp; reason: string }[] = [
  { re: /\\[1-9]/, reason: 'обратные ссылки запрещены (риск ReDoS)' },
  {
    re: /\([^)]*[*+?][^)]*\)\s*(?:[*+]|\{\d)/,
    reason: 'вложенные квантификаторы (включая {n,m})',
  },
  {
    re: /\([^)]*\|[^)]*\)\s*(?:[*+]|\{\d)/,
    reason: 'альтернация под внешним квантификатором (включая {n,m})',
  },
  { re: /[*+]\?[*+]/, reason: 'соседние квантификаторы' },
];

export function assertSafePattern(pattern: string, ruleId: string, sourcePath: string): void {
  if (pattern.length > 500) {
    throw new Error(`Правило ${ruleId} в ${sourcePath}: паттерн длиннее 500 символов`);
  }
  for (const { re, reason } of UNSAFE_PATTERNS) {
    if (re.test(pattern)) {
      throw new Error(`Правило ${ruleId} в ${sourcePath}: небезопасный паттерн (${reason})`);
    }
  }
}

export function validateCustomRules(rules: CustomRuleConfig[], sourcePath: string): void {
  const seen = new Set<string>();
  for (const rule of rules) {
    if (seen.has(rule.id)) {
      throw new Error(`Дубликат кастомного правила ${rule.id} в ${sourcePath}`);
    }
    seen.add(rule.id);
    assertSafePattern(rule.pattern, rule.id, sourcePath);
    try {
      new RegExp(rule.pattern, 'iu');
    } catch (err) {
      throw new Error(
        `Правило ${rule.id} в ${sourcePath}: некорректная регулярка (${err instanceof Error ? err.message : String(err)})`,
      );
    }
  }
}

export function loadPacksIntoConfig(config: SaKitConfig, baseDir: string): SaKitConfig {
  for (const rel of config.packs) {
    const abs = resolve(baseDir, rel);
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
        throw new Error(`Дубликат кастомного правила ${rule.id} при загрузке пака ${abs}`);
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

function resolveExtends(raw: unknown, baseDir: string, seen: Set<string>): unknown {
  if (!isPlainObject(raw) || !Array.isArray(raw.extends)) return raw;
  let merged: unknown = {};
  for (const rel of raw.extends.filter((e): e is string => typeof e === 'string')) {
    const abs = resolve(baseDir, rel);
    if (seen.has(abs)) throw new Error(`Цикл extends в конфиге: ${abs}`);
    seen.add(abs);
    let parentRaw: unknown;
    try {
      parentRaw = JSON.parse(readFileSync(abs, 'utf8')) as unknown;
    } catch (err) {
      throw new Error(
        `Не читается extends-конфиг ${abs}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const resolvedParent = resolveExtends(parentRaw, dirname(abs), seen);
    merged = mergeRawConfig(merged, resolvedParent);
  }
  const { extends: _ignored, ...rest } = raw;
  return mergeRawConfig(merged, rest);
}

export const SaKitConfigSchema = z.object({
  include: z
    .array(z.string())
    .default(['spec/**/*.md', 'requirements/**/*.md', 'docs/requirements/**/*.md']),
  exclude: z
    .array(z.string())
    .default(['node_modules/**', 'dist/**', '.git/**', 'coverage/**', '.sa-kit/**']),
  dictionaries: z
    .object({
      languages: z.array(z.enum(['ru', 'en', 'de', 'fr'])).default(['ru', 'en']),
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
  ids: z
    .object({
      patterns: z.record(z.string(), z.string()).default({}),
      pathConvention: z.boolean().default(false),
    })
    .default(() => ({ patterns: {}, pathConvention: false })),
  rules: z.record(z.string(), RuleSeverityOverride).default({}),
  thresholds: z
    .object({
      failUnder: z.number().int().min(0).max(100).default(70),
      dedupMaxDocs: z.number().int().positive().default(500),
    })
    .default(() => ({ failUnder: 70, dedupMaxDocs: 500 })),
  // Допустимые статусы документов для SA-STR-023 (P1-28.1); кастомные проекты
  // (done/active/ready) задают свой список вместо встроенного.
  statuses: z
    .array(z.string().min(1))
    .min(1)
    .default(['draft', 'in-review', 'approved', 'deprecated', 'superseded']),
  semantic: z
    .object({
      mode: SemanticMode.default('off'),
      provider: z.enum(['openai-compatible', 'anthropic']).default('openai-compatible'),
      baseUrl: z.string().optional(),
      model: z.string().optional(),
      apiKeyEnv: z.string().default('SA_KIT_LLM_API_KEY'),
      command: z.string().optional(),
      args: z.array(z.string()).default([]),
      timeoutMs: z.number().int().positive().default(60000),
    })
    .default(() => ({
      mode: 'off' as const,
      provider: 'openai-compatible' as const,
      apiKeyEnv: 'SA_KIT_LLM_API_KEY',
      args: [],
      timeoutMs: 60000,
    })),
  privacy: z.enum(['local-only', 'standard']).default('local-only'),
  cache: z
    .object({
      enabled: z.boolean().default(true),
      dir: z.string().default('.sa-kit/cache'),
    })
    .default(() => ({ enabled: true, dir: '.sa-kit/cache' })),
  collections: z
    .object({ enabled: z.boolean().default(false) })
    .default(() => ({ enabled: false })),
  presets: z.array(z.enum(['zooticket', 'speckit', 'openspec', 'gost'])).default([]),
  customRules: z.array(CustomRuleSchema).default([]),
  packs: z.array(z.string()).default([]),
  extends: z.array(z.string()).default([]),
  locale: z.enum(['ru', 'en']).default('ru'),
});

export type SaKitConfig = z.infer<typeof SaKitConfigSchema>;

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
    // Spec Kit: specs/<feature>/spec.md без frontmatter; работают словарь, триада EN и ссылки.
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

export function parseConfig(raw: unknown, sourcePath: string): SaKitConfig {
  const result = SaKitConfigSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid config ${sourcePath}:\n${issues}`);
  }
  for (const [type, pattern] of Object.entries(result.data.ids.patterns)) {
    try {
      new RegExp(pattern);
    } catch (err) {
      throw new Error(
        `Invalid config ${sourcePath}: ids.patterns["${type}"] — некорректная регулярка (${err instanceof Error ? err.message : String(err)})`,
      );
    }
  }
  return result.data;
}

export function loadConfig(
  cwd: string,
  explicitPath?: string,
): { config: SaKitConfig; path: string | null; detectedPresets: SaKitPreset[] } {
  const path = explicitPath ?? findConfigFile(cwd);
  if (!path) {
    const detectedPresets = detectPresets(cwd);
    const base = structuredClone(DEFAULT_CONFIG);
    base.presets = [...detectedPresets];
    return { config: applyEnvOverrides(withPresets(base)), path: null, detectedPresets };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (err) {
    throw new Error(
      `Cannot read config ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const parsed = parseConfig(resolveExtends(raw, dirname(path), new Set([resolve(path)])), path);
  validateCustomRules(parsed.customRules, path);
  const withPacks = loadPacksIntoConfig(parsed, dirname(path));
  const detectedPresets = parsed.presets.length === 0 ? detectPresets(dirname(path)) : [];
  if (detectedPresets.length > 0) withPacks.presets = [...detectedPresets];
  return { config: applyEnvOverrides(withPresets(withPacks)), path, detectedPresets };
}

export function applyEnvOverrides(config: SaKitConfig): SaKitConfig {
  const next: SaKitConfig = structuredClone(config);
  const mode = process.env.SA_KIT_SEMANTIC_MODE;
  if (mode && SemanticMode.safeParse(mode).success) {
    next.semantic.mode = mode as SemanticMode;
  }
  if (process.env.SA_KIT_LLM_MODEL) next.semantic.model = process.env.SA_KIT_LLM_MODEL;
  if (process.env.SA_KIT_LLM_BASE_URL) next.semantic.baseUrl = process.env.SA_KIT_LLM_BASE_URL;
  if (process.env.SA_KIT_PRIVACY === 'local-only' || process.env.SA_KIT_PRIVACY === 'standard') {
    next.privacy = process.env.SA_KIT_PRIVACY;
  }
  return next;
}

export function configToJsonSchema(): unknown {
  return z.toJSONSchema(SaKitConfigSchema);
}
