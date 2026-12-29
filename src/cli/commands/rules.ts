import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  buildExternalMetrics,
  buildRuleProvenance,
  formatDomainMetrics,
  formatExternalMetrics,
  formatRuleProvenance,
  listRuleDefinitions,
  loadDomainMetrics,
  SEMANTIC_RULES,
  translateRuleTitle,
  workspaceFor,
} from '../../core/index.js';
import type { CliIo } from '../io.js';

/** P2-70.3: команда `rules` вынесена из cli/index.ts в отдельный модуль. */
export function registerRulesCommand(program: Command, io: CliIo): void {
  program
    .command('rules')
    .description('Список правил')
    .option('--config <path>', 'путь к sa-kit.config.json (для locale)')
    .option('--format <format>', 'text|json', 'text')
    .option(
      '--provenance [path]',
      'показать происхождение валидации по корпусу (по умолчанию spec/corpus/labeled.jsonl; P2-36.3)',
    )
    .option(
      '--external-metrics',
      'вместе с --provenance: precision и нижняя граница recall на внешних/живых кейсах (P2-36.3)',
    )
    .option(
      '--domain-metrics [path]',
      'показать метрики точности доменных профилей (по умолчанию spec/corpus/domain-labeled.jsonl; F-31.4)',
    )
    .action((opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const hasProvenance = opts.provenance !== undefined && opts.provenance !== false;
        const hasDomainMetrics = opts.domainMetrics !== undefined && opts.domainMetrics !== false;
        if (opts.externalMetrics === true && !hasProvenance) {
          io.fail('--external-metrics используется только вместе с --provenance');
          return;
        }
        if (hasProvenance && hasDomainMetrics) {
          io.fail('--provenance и --domain-metrics взаимоисключающие: укажите один режим');
          return;
        }
        const locale = workspaceFor(process.cwd(), opts.config as string | undefined).getConfig()
          .locale;
        const all = [
          ...listRuleDefinitions().map((r) => ({
            ...r,
            title: translateRuleTitle(r.id, r.title, locale),
            layer: 'structural',
          })),
          ...SEMANTIC_RULES.map((r) => ({
            id: r.id,
            title: translateRuleTitle(r.id, r.title, locale),
            defaultSeverity: 'warn' as const,
            layer: 'semantic',
          })),
        ];
        if (opts.domainMetrics !== undefined && opts.domainMetrics !== false) {
          const corpusPath = resolve(
            process.cwd(),
            typeof opts.domainMetrics === 'string' && opts.domainMetrics
              ? opts.domainMetrics
              : 'spec/corpus/domain-labeled.jsonl',
          );
          if (!existsSync(corpusPath)) {
            io.fail(`Доменный корпус метрик не найден: ${corpusPath}`);
            return;
          }
          const report = loadDomainMetrics(corpusPath);
          if (report.skippedLines > 0) {
            io.err(
              `sa-kit: предупреждение: пропущено битых строк доменного корпуса: ${report.skippedLines}`,
            );
          }
          if (opts.format === 'json') io.log(JSON.stringify(report, null, 2));
          else io.log(formatDomainMetrics(report));
          return;
        }
        if (opts.provenance !== undefined && opts.provenance !== false) {
          const corpusPath = resolve(
            process.cwd(),
            typeof opts.provenance === 'string' && opts.provenance
              ? opts.provenance
              : 'spec/corpus/labeled.jsonl',
          );
          if (!existsSync(corpusPath)) {
            io.fail(`Корпус provenance не найден: ${corpusPath}`);
            return;
          }
          const provenanceText = readFileSync(corpusPath, 'utf8');
          const provenance = buildRuleProvenance(provenanceText);
          if (provenance.skippedLines > 0) {
            io.err(
              `sa-kit: предупреждение: пропущено битых строк корпуса: ${provenance.skippedLines}`,
            );
          }
          const external =
            opts.externalMetrics === true ? buildExternalMetrics(provenanceText) : null;
          if (opts.format === 'json') {
            io.log(
              JSON.stringify(
                {
                  ...provenance,
                  ...(external ? { externalMetrics: external } : {}),
                  rules: all.map((r) => ({ ...r, provenance: provenance.byRule[r.id] ?? null })),
                },
                null,
                2,
              ),
            );
          } else {
            io.log(
              formatRuleProvenance(
                provenance,
                all.map((r) => r.id),
              ),
            );
            if (external) io.log(formatExternalMetrics(external));
          }
          return;
        }
        if (opts.format === 'json') io.log(JSON.stringify(all, null, 2));
        else for (const r of all) io.log(`${r.id} [${r.layer}] (${r.defaultSeverity}) ${r.title}`);
      } catch (err) {
        // P2-78: ошибки конфига/чтения корпуса — как у остальных команд (exit 2, без stack trace).
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
