import { RULES_DOC_BASE } from '../types/index.js';
import { RULE_CATALOG_DATA } from './catalog-data.js';

/** Пример правила (фрагмент документа/формулировка) и источник примера. */
export interface RuleExample {
  text: string;
  source: string;
}

export interface RuleCatalogEntry {
  id: string;
  titleRu: string;
  titleEn: string;
  defaultSeverity: 'error' | 'warn' | 'info';
  layer: 'structural' | 'semantic';
  /** Основной конфиг-ключ управления правилом. */
  configKey: string;
  /** Связанные ключи, влияющие на срабатывание. */
  relatedKeys: string[];
  descriptionRu: string;
  descriptionEn: string;
  anchor: string;
  helpUri: string;
  bad: RuleExample;
  good: RuleExample;
}

/**
 * F-83: единый каталог правил (генерируется `scripts/generate-rules-doc.mjs`
 * из реестра и размеченных фикстур корпуса) — источник для `docs/RULES.md`
 * и CLI `sa-kit explain <rule>`.
 */
export const RULE_CATALOG: readonly RuleCatalogEntry[] = RULE_CATALOG_DATA;

export function findRuleCatalogEntry(ruleId: string): RuleCatalogEntry | undefined {
  const id = ruleId.trim().toUpperCase();
  return RULE_CATALOG.find((e) => e.id === id);
}

export { RULES_DOC_BASE };
