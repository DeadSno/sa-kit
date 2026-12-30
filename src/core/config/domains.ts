import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { listRuleDefinitions } from '../rules/index.js';
import { SEMANTIC_RULES } from '../semantic/prompts.js';
import type { SaKitConfig } from './index.js';
import { validateCustomRules } from './pattern-guard.js';
import type { CustomRuleConfig } from './schemas.js';
import { CustomRuleSchema, RuleSeverityOverride } from './schemas.js';

/** P2-117.2: доменный слой (манифесты, внешние профили, генераторы шаблонов). */

export const DomainProfileManifestSchema = z.strictObject({
  schemaVersion: z.number().int().positive().optional(),
  version: z.string().min(1).optional(),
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

import aspiceJson from './domains/aspice.json';
// P2-117.1: встроенные доменные профили — версионируемые JSON-манифесты
// (данные рядом с кодом, статический импорт встраивается в сборку без runtime-fs).
import bankJson from './domains/bank.json';
import ecommerceJson from './domains/ecommerce.json';
import gostJson from './domains/gost.json';
import iec62304Json from './domains/iec62304.json';
import insuranceJson from './domains/insurance.json';
import telecomJson from './domains/telecom.json';

const DOMAIN_MANIFEST_RAW: Record<SaKitDomain, unknown> = {
  bank: bankJson,
  insurance: insuranceJson,
  telecom: telecomJson,
  aspice: aspiceJson,
  iec62304: iec62304Json,
  gost: gostJson,
  ecommerce: ecommerceJson,
};

/**
 * F-31.1/P2-117.1: реестр доменных профилей из версионируемых JSON-манифестов
 * (проверка схемой при загрузке). Профиль — оверлей поверх конфига: словарь,
 * глоссарий, custom-правила, severity и порог. Профиль НЕ является сертификацией.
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
> = Object.fromEntries(
  Object.entries(DOMAIN_MANIFEST_RAW).map(([name, raw]) => {
    const parsed = DomainProfileManifestSchema.parse(raw);
    return [
      name,
      {
        description: parsed.description,
        dictionariesExtra: parsed.dictionariesExtra,
        glossaryTerms: parsed.glossaryTerms,
        rules: parsed.rules,
        customRules: parsed.customRules,
        ...(parsed.failUnder !== undefined ? { failUnder: parsed.failUnder } : {}),
      },
    ];
  }),
) as Record<
  SaKitDomain,
  {
    description: string;
    dictionariesExtra: string[];
    glossaryTerms: { preferred: string; forbidden: string[] }[];
    rules: Record<string, RuleSeverityOverride>;
    customRules: CustomRuleConfig[];
    failUnder?: number;
  }
>;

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
      .map((r) => {
        // Поля с форматом (SA-CUS-955 A/B/C, SA-CUS-940 ASIL) — валидный пример значения,
        // чтобы сгенерированный шаблон проходил доменный профиль без ручной правки.
        const sample =
          r.field === 'safetyClass' ? 'B' : r.field === 'asil' ? 'D' : '<указать значение>';
        return `${r.field}: ${sample}`;
      })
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
  const suite = [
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
  // F-49.3: для домена gost комплект дополняется генератором ТЗ по ГОСТ Р 34.602-2009.
  if (domain === 'gost') {
    suite.push({
      file: 'tz.md',
      content: `${fm('FR-003', 'prd', 'ТЗ (ГОСТ Р 34.602-2009)', ['derives: FR-002'])}\n\n# ТЗ (ГОСТ Р 34.602-2009)\n\n## Введение\n\nТехническое задание разработано по ГОСТ Р 34.602-2009.\n\n## Назначение и цель разработки\n\nЦель: создать систему для домена «gost» с измеримыми требованиями.\n\n## Требования к системе\n\nСистема должна выполнять операцию за 2 секунды; модель процессов IDEF0 и модели данных IDEF1X.\n\n## Стадии разработки\n\nСтадии: эскизный проект, технический проект, испытания и приёмка; экспертиза ТЗ.\n\n${sections}${acAndNegative}`,
    });
  }
  return suite;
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
