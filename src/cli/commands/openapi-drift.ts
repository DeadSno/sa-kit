import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { parse as parseYaml } from 'yaml';
import { detectOpenApiDrift, workspaceFor } from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/** F-55.3: сверка OpenAPI-спецификации с требованиями воркспейса (drift-детект). */
export function registerOpenApiDriftCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('openapi-drift')
    .description('Проверить расхождение OpenAPI-спецификации и требований (F-55.3)')
    .argument('<spec>', 'путь к OpenAPI 3.x YAML/JSON')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'text|json', 'text')
    .option('--fail-on-drift', 'exit 1, если найдено расхождение')
    .action((specArg: string, opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const cwd = process.cwd();
        const specPath = resolve(cwd, specArg);
        if (!existsSync(specPath)) {
          io.fail(`OpenAPI-спецификация не найдена: ${specPath}`);
          return;
        }
        let spec: unknown;
        try {
          spec = parseYaml(readFileSync(specPath, 'utf8')) as unknown;
        } catch (err) {
          io.fail(
            `Не читается OpenAPI ${specArg}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const reqDocs = collector.collectDocs([], config, cwd).map((d) => ({
          path: d.path,
          content: d.source,
        }));
        const drift = detectOpenApiDrift(spec, reqDocs);
        if (format === 'json') {
          io.log(JSON.stringify(drift, null, 2));
        } else {
          const lines = [`Операций OpenAPI: ${drift.operations}`];
          lines.push('Операции без актуального требования:');
          if (drift.uncovered.length === 0) lines.push('- (нет)');
          for (const u of drift.uncovered) {
            lines.push(
              `- ${u.method} ${u.path} (${u.id}): ${
                u.reason === 'no-mention'
                  ? 'нет требования/упоминания'
                  : `в требовании не описаны коды ${(u.missingCodes ?? []).join(', ')}`
              }`,
            );
          }
          lines.push('Требования на отсутствующие в спецификации операции:');
          if (drift.staleRequirements.length === 0) lines.push('- (нет)');
          for (const s of drift.staleRequirements) {
            lines.push(`- ${s.id}: ${s.ref}`);
          }
          io.log(lines.join('\n'));
        }
        const hasDrift = drift.uncovered.length > 0 || drift.staleRequirements.length > 0;
        if (opts.failOnDrift === true && hasDrift) process.exitCode = 1;
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
