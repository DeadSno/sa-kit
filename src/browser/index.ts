/**
 * F-57.1: браузерно-безопасная точка входа ядра SA-Kit.
 * Экспортирует детерминированную структурную проверку (parser + rules + validator)
 * без Node IO; собирается в `dist/browser/sa-kit-browser.js` с alias-ами на
 * `src/browser/shims.ts`. Семантика/импорт бинарных форматов остаются в Node-каналах.
 */

import { DEFAULT_CONFIG, type SaKitConfig, SaKitConfigSchema } from '../core/config/index.js';
import { buildRequirementGraph } from '../core/graph/index.js';
import { parseDocument } from '../core/parser/index.js';
import { RULES } from '../core/rules/index.js';
import { SEMANTIC_RULES } from '../core/semantic/prompts.js';
import type { Report } from '../core/types/index.js';
import { type InputFile, runStructural, scoreFor } from '../core/validator/index.js';
import { clearVirtualFiles, registerVirtualFiles, sha256 } from './shims.js';

export type { InputFile, Report, SaKitConfig };
export {
  buildRequirementGraph,
  clearVirtualFiles,
  DEFAULT_CONFIG,
  parseDocument,
  RULES,
  registerVirtualFiles,
  SaKitConfigSchema,
  SEMANTIC_RULES,
  scoreFor,
  sha256,
};

export interface LintTextOptions {
  /** Имя файла в отчёте (по умолчанию `requirement.md`). */
  fileName?: string;
  /** Переопределения полей конфига (валидируются SaKitConfigSchema). */
  configOverrides?: Record<string, unknown>;
  /** Дополнительные документы в виртуальной FS для проверки ссылок. */
  virtualFiles?: Record<string, string>;
}

/** Линт одного требования/документа прямо в браузере. */
export function lintText(text: string, opts: LintTextOptions = {}): Report {
  const fileName = opts.fileName ?? 'requirement.md';
  if (opts.virtualFiles) registerVirtualFiles(opts.virtualFiles);
  const config: SaKitConfig = opts.configOverrides
    ? SaKitConfigSchema.parse({ ...DEFAULT_CONFIG, ...opts.configOverrides })
    : DEFAULT_CONFIG;
  return runStructural([{ path: fileName, source: text }], config);
}

/** Линт набора документов (каждый — `{path, source}`) в браузере. */
export function lintDocuments(
  files: InputFile[],
  opts: { configOverrides?: Record<string, unknown>; virtualFiles?: Record<string, string> } = {},
): Report {
  if (opts.virtualFiles) registerVirtualFiles(opts.virtualFiles);
  const config: SaKitConfig = opts.configOverrides
    ? SaKitConfigSchema.parse({ ...DEFAULT_CONFIG, ...opts.configOverrides })
    : DEFAULT_CONFIG;
  return runStructural(files, config);
}

export const version = '0.0.5';
