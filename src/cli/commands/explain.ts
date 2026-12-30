import type { Command } from 'commander';
import { findRuleCatalogEntry, workspaceFor } from '../../core/index.js';
import type { CliIo } from '../io.js';

/** F-83: `sa-kit explain <rule>` — справка по правилу из единого каталога (docs/RULES.md). */
export function registerExplainCommand(program: Command, io: CliIo): void {
  program
    .command('explain <rule>')
    .description('Показать справку по правилу (описание, примеры, конфиг-ключ)')
    .option('--config <path>', 'путь к sa-kit.config.json (для locale)')
    .option('--format <format>', 'text|json', 'text')
    .action((ruleId: string, opts: { config?: string; format: string }) => {
      const format = opts.format;
      if (format !== 'text' && format !== 'json') {
        io.fail(`Неизвестный формат "${format}": ожидается text|json`);
        return;
      }
      const entry = findRuleCatalogEntry(ruleId);
      if (!entry) {
        io.fail(`Неизвестное правило "${ruleId}": используйте sa-kit rules`);
        return;
      }
      let locale: 'ru' | 'en' = 'ru';
      try {
        locale = workspaceFor(process.cwd(), opts.config).getConfig().locale;
      } catch {
        locale = 'ru';
      }
      const title = locale === 'en' ? entry.titleEn : entry.titleRu;
      const description = locale === 'en' ? entry.descriptionEn : entry.descriptionRu;
      if (format === 'json') {
        io.log(
          JSON.stringify(
            {
              id: entry.id,
              title,
              description,
              locale,
              type: entry.layer,
              defaultSeverity: entry.defaultSeverity,
              configKey: entry.configKey,
              relatedKeys: entry.relatedKeys,
              anchor: entry.anchor,
              helpUri: entry.helpUri,
              bad: entry.bad,
              good: entry.good,
            },
            null,
            2,
          ),
        );
        return;
      }
      const labels =
        locale === 'en'
          ? {
              type: 'Type',
              configKey: 'Config key',
              related: 'Related config keys',
              help: 'Help',
            }
          : {
              type: 'Тип',
              configKey: 'Конфиг-ключ',
              related: 'Связанные конфиг-ключи',
              help: 'Справка',
            };
      const lines = [
        `${entry.id} — ${title}`,
        `${labels.type}: ${locale === 'en' ? (entry.layer === 'semantic' ? 'semantic (host model)' : 'structural') : entry.layer === 'semantic' ? 'семантическое (host-модель)' : 'структурное'}; severity: ${entry.defaultSeverity}`,
        `${labels.configKey}: \`${entry.configKey}\`${entry.configKey.startsWith('rules[') ? ' ("off" | "warn" | "error")' : ''}`,
      ];
      if (entry.relatedKeys.length > 0) {
        lines.push(`${labels.related}: ${entry.relatedKeys.map((k) => `\`${k}\``).join(', ')}`);
      }
      lines.push(
        `${labels.help}: ${entry.helpUri}`,
        '',
        `Bad (${entry.bad.source}):`,
        '',
        entry.bad.text,
        '',
        `Good (${entry.good.source}):`,
        '',
        entry.good.text,
      );
      io.log(lines.join('\n'));
    });
}
