import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { listRuleDefinitions } from '../rules/index.js';
import { SEMANTIC_RULES } from '../semantic/prompts.js';
import {
  applyDomainProfile,
  type DomainProfileManifest,
  loadDomainProfileManifests,
} from './domains.js';
import { assertSafePattern, validateCustomRules } from './pattern-guard.js';
import { CustomRuleSchema, PackFileSchema, RuleSeverityOverride, SemanticMode } from './schemas.js';

export * from './domains.js';
// P2-117.2: публичный API config/index.ts сохранён реэкспортами по швам.
export * from './expression.js';
export * from './schemas.js';
export { assertSafePattern, validateCustomRules };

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
      /** F-42.1: опциональный POS-адаптер ('wink' требует установленный wink-nlp, иначе fallback). */
      posAdapter: z.enum(['builtin', 'wink']).default('builtin'),
    })
    .default(() => ({
      languages: ['ru' as const, 'en' as const],
      extra: [] as string[],
      allow: [] as string[],
      stemmed: true,
      posAdapter: 'builtin' as const,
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
      // F-45.1: opt-in детект парафразных числовых противоречий в SA-STR-043
      // (один параметр — разные формулировки; детерминированный hash-эмбеддинг).
      paraphraseContradictions: z.boolean().default(false),
    })
    .default(() => ({
      requireBusinessGoal: false,
      requireScenarioAspects: false,
      requireScenarioBranches: false,
      requireAcBoundaries: false,
      paraphraseContradictions: false,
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
      // P2-133: УСТАРЕЛО. Поле принимается только для совместимости конфигов и ни на что
      // не влияет: SA-STR-025 по инвертированному индексу работает на корпусе любого размера
      // (P2-112) и не отключается лимитом; в JSON-схеме помечено deprecated.
      dedupMaxDocs: z.number().int().positive().default(500).meta({
        deprecated: true,
        description:
          'Устарело и не влияет на проверки: SA-STR-025 работает на корпусе любого размера (P2-112); поле сохранено только для совместимости конфигов.',
      }),
      // P2-56: лимит показанных диагностик на правило в документе; сверх лимита — счётчик в notice.
      maxDiagnosticsPerRule: z.number().int().positive().default(20),
      /**
       * P2-114.1: порог худшего файла — exit 1, если minScore (score самого слабого
       * документа) ниже значения. Опционален (нет поля — гейт только по среднему score
       * vs failUnder, как раньше); работает синхронно в CLI-линте и workspace/MCP-пути.
       */
      minFileScore: z.number().int().min(0).max(100).optional(),
      /**
       * F-45.2: opt-in hash-эмбеддинги для SA-STR-025 поверх Jaccard
       * (детерминированный fallback без модели; 'off' по умолчанию).
       */
      embeddingDedup: z.enum(['off', 'hash']).default('off'),
    })
    .default(() => ({
      failUnder: 70,
      dedupMaxDocs: 500,
      maxDiagnosticsPerRule: 20,
      embeddingDedup: 'off' as const,
    })),
  // F-85.1: режим скоринга: file — штраф на файл/документ (дефолт);
  // per-requirement — штраф коллекции нормируется на число требований (ID-секций).
  scoring: z
    .strictObject({
      mode: z.enum(['file', 'per-requirement']).default('file'),
    })
    .default(() => ({ mode: 'file' as const })),
  // Допустимые статусы документов для SA-STR-023 (P1-28.1); кастомные проекты
  // (done/active/ready) задают свой список вместо встроенного.
  statuses: z
    .array(z.string().min(1))
    .min(1)
    .default(['draft', 'in-review', 'approved', 'deprecated', 'superseded']),
  // F-21: EARS-режим (правило SA-STR-026) включается только явно — существующие
  // корпуса не ломаются; шаблон доступен через init --target ears.
  ears: z.strictObject({ enabled: z.boolean().default(false) }).default(() => ({ enabled: false })),
  // P1-68:(opt-in) strict-трассировка — покрытием считаются только структурированные связи.
  trace: z.strictObject({ strict: z.boolean().default(false) }).default(() => ({ strict: false })),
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
      // F-68.1: opt-in self-consistency — число независимых прогонов модели на документ.
      samples: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
      // F-70.1: бюджет справочного контекста промпта (глоссарий/соседи/NFR), символов.
      contextMaxChars: z.number().int().positive().optional(),
    })
    .default(() => ({
      mode: 'off' as const,
      provider: 'openai-compatible' as const,
      apiKeyEnv: 'SA_KIT_LLM_API_KEY',
      args: [],
      timeoutMs: 60000,
      concurrency: 1,
      samples: 1 as const,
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
  // F-67.1: опции глубокого анализа диаграмм состояний (SA-STR-045).
  // F-63.3: opt-in размерностный анализ составных единиц NFR (SA-STR-059).
  numeric: z
    .strictObject({
      checkCompoundUnits: z.boolean().default(false),
    })
    .default(() => ({ checkCompoundUnits: false })),
  diagrams: z
    .strictObject({
      // Каждое terminal-состояние (переход в [*]) должно иметь error-переход (ошибка/exception/…).
      requireErrorExit: z.boolean().default(false),
      // Bounded-достижимость: состояние дальше N переходов от [*] — диагностика; не задано — выключено.
      maxReachabilitySteps: z.number().int().positive().optional(),
    })
    .default(() => ({ requireErrorExit: false })),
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
  // F-57.1: в браузерном бандле process отсутствует — env-оверрайды не применяются.
  const env = typeof process !== 'undefined' ? process.env : undefined;
  if (!env) return next;
  const mode = env.SA_KIT_SEMANTIC_MODE;
  if (mode) {
    // Некорректный env-режим — явная ошибка, а не молчаливый откат к off (P2-27).
    if (!SemanticMode.safeParse(mode).success) {
      throw new Error(
        `Некорректный SA_KIT_SEMANTIC_MODE="${mode}": ожидается один из off, host, direct, agent`,
      );
    }
    next.semantic.mode = mode as SemanticMode;
  }
  if (env.SA_KIT_LLM_MODEL) next.semantic.model = env.SA_KIT_LLM_MODEL;
  if (env.SA_KIT_LLM_BASE_URL) next.semantic.baseUrl = env.SA_KIT_LLM_BASE_URL;
  const privacy = env.SA_KIT_PRIVACY;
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
