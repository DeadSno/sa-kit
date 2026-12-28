import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  appendDraftProposals,
  atomicWriteTextFileSync,
  validateDraftProposal,
} from '../../core/index.js';
import type { CliIo } from '../io.js';

/** P2-70.3: команда `draft-apply` вынесена из cli/index.ts. */
export function registerDraftCommand(program: Command, io: CliIo): void {
  program
    .command('draft-apply')
    .description(
      'Применить подтверждённые черновики в документ (diff, запись только с --yes; F-36.2)',
    )
    .argument('<path>', 'документ .md внутри проекта')
    .requiredOption(
      '--proposal <file>',
      'JSON-файл черновиков: {"items":[{text, evidenceQuote}]} или массив',
    )
    .option('--doc-hash <hash>', 'sha256 исходного текста документа (защита TOCTOU)')
    .option('--yes', 'записать изменения атомарно (без флага — только показать diff)')
    .option('--json', 'вывести результат в JSON')
    .action((docPath: string, opts) => {
      try {
        const cwd = process.cwd();
        const abs = resolve(cwd, docPath);
        if (!existsSync(abs)) {
          io.fail(`Файл не найден: ${abs}`);
          return;
        }
        const source = readFileSync(abs, 'utf8');
        if (typeof opts.docHash === 'string' && opts.docHash) {
          const actual = createHash('sha256').update(source).digest('hex');
          if (actual !== opts.docHash) {
            io.fail('docHash не совпадает: документ изменился после подготовки черновика');
            return;
          }
        }
        let raw: unknown;
        try {
          raw = JSON.parse(readFileSync(resolve(cwd, opts.proposal as string), 'utf8')) as unknown;
        } catch (err) {
          io.fail(
            `Не читается proposal ${opts.proposal}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        const proposal = Array.isArray(raw) ? { items: raw } : raw;
        const validated = validateDraftProposal(proposal, source);
        if (validated.proposals.length === 0) {
          io.fail(
            `Нет валидных пунктов для применения${validated.dropped.length > 0 ? ` (отброшено: ${validated.dropped.join('; ')})` : ''}`,
          );
          return;
        }
        const applied = appendDraftProposals(source, validated.proposals);
        const changed = applied.source !== source;
        if (opts.json === true) {
          // P2-75: запись должна происходить и в --json режиме, до вывода результата.
          if (opts.yes === true) atomicWriteTextFileSync(abs, applied.source);
          io.log(
            JSON.stringify(
              {
                applied: opts.yes === true,
                changed,
                added: applied.added,
                dropped: validated.dropped,
              },
              null,
              2,
            ),
          );
          return;
        }
        for (const p of validated.proposals) io.log(`+ ${p.text.split('\n')[0]}`);
        if (validated.dropped.length > 0) {
          io.err(`sa-kit: отброшено пунктов: ${validated.dropped.length}`);
        }
        if (opts.yes !== true) {
          io.log(
            `Diff выше не применён (dry-run): добавьте --yes для атомарной записи (${applied.added} пунктов).`,
          );
          return;
        }
        atomicWriteTextFileSync(abs, applied.source);
        io.log(`Применено пунктов: ${applied.added} → ${abs}`);
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
