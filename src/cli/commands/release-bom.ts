import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  baseId,
  buildReleaseBom,
  formatReleaseBomMd,
  traceRequirements,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-74.3: BOM «спецификация релиза» — требования + версии + статусы + покрытие AC.
 * Собственный срез воркспейса; trace-контур подтягивается опционально (при наличии TC/JUnit).
 */
export function registerReleaseBomCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('release-bom')
    .description('BOM «спецификация релиза»: требования, версии, статусы и покрытие (F-74.3)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'json|md', 'md')
    .option('--output <file>', 'записать в файл вместо stdout')
    .action(async (paths: string[], opts) => {
      try {
        const format = String(opts.format ?? 'md');
        if (format !== 'json' && format !== 'md') {
          io.fail(`Неизвестный формат "${format}": ожидается json|md`);
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = collector.collectDocs(paths, config, cwd, { warnUnmatched: true });
        const requirementIds = [
          ...new Set(
            docs
              .map((d) => (d.frontmatter?.id ? baseId(String(d.frontmatter.id)) : undefined))
              .filter((x): x is string => Boolean(x)),
          ),
        ];
        let trace: Awaited<ReturnType<typeof traceRequirements>> | undefined;
        if (requirementIds.length > 0) {
          trace = await traceRequirements({
            rootDir: cwd,
            requirementIds,
            exclude: config.exclude,
            prefixes: config.ids.prefixes,
            strict: config.trace.strict,
            includeDocs: true,
          });
        }
        const bom = buildReleaseBom(docs, trace);
        const text =
          format === 'json' ? `${JSON.stringify(bom, null, 2)}\n` : formatReleaseBomMd(bom);
        if (typeof opts.output === 'string' && opts.output) {
          const out = resolve(cwd, opts.output);
          mkdirSync(dirname(out), { recursive: true });
          writeFileSync(out, text, 'utf8');
          io.err(`release-bom: записан ${opts.output}`);
        } else {
          io.log(text.trimEnd());
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
