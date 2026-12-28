import type { SaKitConfig } from '../config/index.js';
import type { WorkspaceIndex } from '../ids/index.js';
import type { Diagnostic, ParsedDocument, Severity, SourceRange } from '../types/index.js';

export interface RuleContext {
  doc: ParsedDocument;
  config: SaKitConfig;
  index: WorkspaceIndex;
  /** Корень воркспейса для ограничения проверок локальных ссылок (MCP content-режим). */
  rootDir?: string;
  /** Покрытые тестами ID из tracer (F-06.4); undefined — проверка отключена. */
  traceCoveredIds?: Set<string>;
  /** F-30.5: покрытые AC-токены (`US-001.AC1`) из tracer; undefined — AC-проверка отключена. */
  traceCoveredAcIds?: Set<string>;
  /** P2-86: часы правил (граница due == today в реестрах); undefined — текущее время. */
  now?: Date;
}

export interface RuleDef {
  id: string;
  title: string;
  defaultSeverity: Severity;
  types?: string[];
  check: (ctx: RuleContext) => Diagnostic[];
}

/**
 * P2-70.3: реестр определений для `diag` (единственный источник severity —
 * RuleDef.defaultSeverity). Регистрируется при сборке RULES до первого вызова check.
 */
let ruleRegistry: readonly RuleDef[] = [];
export function registerRuleRegistry(defs: readonly RuleDef[]): void {
  ruleRegistry = defs;
}

/** Единственный источник severity для встроенных правил — RuleDef.defaultSeverity. */
export function diag(
  ruleId: string,
  message: string,
  range: SourceRange,
  override?: Severity,
): Diagnostic {
  const severity =
    override ??
    ruleRegistry.find((r) => r.id === ruleId)?.defaultSeverity ??
    (ruleId.startsWith('SA-SEM-') ? 'warn' : 'error');
  return { ruleId, severity, message, range, source: 'structural' };
}

/**
 * P2-56: единый лимит показанных диагностик на правило. Вхождения сверх лимита
 * считаются, а не теряются: в конце — одна info-диагностика с полным счётчиком.
 */
export interface DiagCapState {
  limit: number;
  total: number;
  shown: number;
}

export function diagCap(config: SaKitConfig): DiagCapState {
  return { limit: config.thresholds.maxDiagnosticsPerRule ?? 20, total: 0, shown: 0 };
}

export function countCapped(state: DiagCapState, out: Diagnostic[], make: () => Diagnostic): void {
  state.total++;
  if (state.shown < state.limit) {
    out.push(make());
    state.shown++;
  }
}

export function finishDiagCap(
  state: DiagCapState,
  out: Diagnostic[],
  ruleId: string,
  range: SourceRange,
): void {
  if (state.total > state.limit) {
    out.push(
      diag(
        ruleId,
        `Показаны первые ${state.limit} из ${state.total} вхождений: остальные скрыты лимитом thresholds.maxDiagnosticsPerRule`,
        range,
        'info',
      ),
    );
  }
}
