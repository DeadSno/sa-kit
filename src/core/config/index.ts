import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const RuleSeverityOverride = z.enum(['error', 'warn', 'info', 'off']);
export type RuleSeverityOverride = z.infer<typeof RuleSeverityOverride>;

export const SemanticMode = z.enum(['off', 'host', 'direct', 'agent']);
export type SemanticMode = z.infer<typeof SemanticMode>;

export const SaKitConfigSchema = z.object({
  include: z
    .array(z.string())
    .default(['spec/**/*.md', 'requirements/**/*.md', 'docs/requirements/**/*.md']),
  exclude: z
    .array(z.string())
    .default(['node_modules/**', 'dist/**', '.git/**', 'coverage/**', '.sa-kit/**']),
  dictionaries: z
    .object({
      languages: z.array(z.enum(['ru', 'en'])).default(['ru', 'en']),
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
    .object({ failUnder: z.number().int().min(0).max(100).default(70) })
    .default(() => ({ failUnder: 70 })),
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
    next.dictionaries.languages = [...langs] as ('ru' | 'en')[];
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
    next.dictionaries.languages = [...langs] as ('ru' | 'en')[];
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
    next.dictionaries.languages = [...langs] as ('ru' | 'en')[];
    return next;
  }
  if (preset === 'gost') {
    // ГОСТ-стиль: формулировки «Система должна …», без пользовательской триады.
    next.collections.enabled = true;
    next.ids.patterns = { prd: '^FR-\\d{2,3}$', ...next.ids.patterns };
    next.rules = { 'SA-STR-005': 'off', ...next.rules };
    const langs = new Set<string>([...next.dictionaries.languages, 'ru']);
    next.dictionaries.languages = [...langs] as ('ru' | 'en')[];
    return next;
  }
  throw new Error(`Неизвестный пресет "${preset}": ожидается ${SA_KIT_PRESETS.join(', ')}`);
}

function withPresets(config: SaKitConfig): SaKitConfig {
  let out = config;
  for (const preset of config.presets) out = applySaKitPreset(out, preset);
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
  return result.data;
}

export function loadConfig(
  cwd: string,
  explicitPath?: string,
): { config: SaKitConfig; path: string | null } {
  const path = explicitPath ?? findConfigFile(cwd);
  if (!path) return { config: applyEnvOverrides(DEFAULT_CONFIG), path: null };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (err) {
    throw new Error(
      `Cannot read config ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return { config: applyEnvOverrides(withPresets(parseConfig(raw, path))), path };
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
