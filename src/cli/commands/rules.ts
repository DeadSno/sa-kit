import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  buildExternalMetrics,
  buildRuleProvenance,
  type CustomRuleConfig,
  formatDomainMetrics,
  formatExternalMetrics,
  formatRuleProvenance,
  listRuleDefinitions,
  loadDomainMetrics,
  SEMANTIC_RULES,
  translateRuleTitle,
  validateCustomRules,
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
    // P2-95.2: генератор rule-пака из одного правила (dry-run в stdout или --write).
    .option('--pack-init <path>', 'сгенерировать rule-пак из одного правила (dry-run, без --write)')
    .option('--write', 'с --pack-init: записать JSON-файл на диск')
    .option('--rule-id <id>', 'id правила для --pack-init', 'SA-CUS-001')
    .option('--rule-title <title>', 'title правила для --pack-init', 'Новое правило')
    .option(
      '--kind <kind>',
      'kind правила для --pack-init (pattern|required-heading|required-field|required-section|section-order|money-consistency|field-pattern|value-range|required-relation|cross-doc|graph-policy)',
      'pattern',
    )
    .option('--pattern <pattern>', 'pattern правила для --pack-init', 'TODO')
    .option(
      '--message <message>',
      'сообщение правила для --pack-init',
      'Нарушение правила: {match}',
    )
    .option('--severity <severity>', 'severity правила для --pack-init (error|warn|info)', 'warn')
    .option('--field <field>', 'поле frontmatter для required-field/field-pattern')
    .option('--unit <unit>', 'единица измерения для value-range (P1-63)')
    .option(
      '--allow-text-mentions',
      'для required-relation: засчитывать упоминания ID в тексте (P1-62)',
    )
    .option('--target-pattern <pattern>', 'для cross-doc: регулярка ID целевой стороны (F-41)')
    .option('--relation <relation>', 'для cross-doc/graph-policy: тип связи (F-41)')
    .option('--direction <direction>', 'для cross-doc/graph-policy: outgoing|incoming (F-41)')
    .option('--min-count <n>', 'для cross-doc/graph-policy: минимум связей на узел (F-41)')
    .option('--max-count <n>', 'для cross-doc/graph-policy: максимум связей на узел (F-41)')
    .option('--forbid-cycles', 'для graph-policy: запрещать циклы связей (F-41)')
    .action((opts) => {
      try {
        if (typeof opts.packInit === 'string' && opts.packInit) {
          const rule: CustomRuleConfig = {
            id: opts.ruleId as string,
            title: opts.ruleTitle as string,
            kind: opts.kind as CustomRuleConfig['kind'],
            pattern: opts.pattern as string,
            message: opts.message as string,
            severity: opts.severity as CustomRuleConfig['severity'],
            ...(typeof opts.field === 'string' && opts.field ? { field: opts.field } : {}),
            ...(typeof opts.unit === 'string' && opts.unit ? { unit: opts.unit } : {}),
            ...(opts.allowTextMentions === true ? { allowTextMentions: true } : {}),
            ...(typeof opts.targetPattern === 'string' && opts.targetPattern
              ? { targetPattern: opts.targetPattern }
              : {}),
            ...(typeof opts.relation === 'string' && opts.relation
              ? { relation: opts.relation }
              : {}),
            ...(typeof opts.direction === 'string' && opts.direction
              ? { direction: opts.direction }
              : {}),
            ...(typeof opts.minCount === 'string' && opts.minCount
              ? { minCount: Number(opts.minCount) }
              : {}),
            ...(typeof opts.maxCount === 'string' && opts.maxCount
              ? { maxCount: Number(opts.maxCount) }
              : {}),
            ...(opts.forbidCycles === true ? { forbidCycles: true } : {}),
          };
          const target = resolve(process.cwd(), opts.packInit);
          validateCustomRules([rule], target);
          const pack = { name: basename(target).replace(/\.json$/i, ''), rules: [rule] };
          const text = `${JSON.stringify(pack, null, 2)}\n`;
          if (opts.write === true) {
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, text, 'utf8');
            io.log(`rule-pack записан: ${opts.packInit}`);
          } else {
            io.log(text);
          }
          return;
        }
        if (opts.write === true) {
          io.fail('--write используется только с --pack-init');
          return;
        }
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
        const workspaceConfig = workspaceFor(
          process.cwd(),
          opts.config as string | undefined,
        ).getConfig();
        const locale = workspaceConfig.locale;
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
          // P2-98: манифесты доменных профилей рабочего конфига — без глобального реестра.
          const report = loadDomainMetrics(corpusPath, workspaceConfig);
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
