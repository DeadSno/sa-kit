import type { Command } from 'commander';
import {
  buildElicitationKit,
  ELICITATION_STAGES,
  type ElicitationStage,
  formatElicitationKit,
} from '../../core/index.js';
import type { CliIo } from '../io.js';

/** F-51.1: elicitation kits по доменам (воркшоп/интервью/RACI/журнал конфликтов). */
export function registerElicitationCommand(program: Command, io: CliIo): void {
  program
    .command('elicitation')
    .description(
      'Elicitation kit по домену: воркшоп, интервью, RACI или журнал конфликтов (F-51.1)',
    )
    .requiredOption('--domain <name>', 'доменный профиль')
    .option('--stage <stage>', `сценарий: ${ELICITATION_STAGES.join('|')}`, 'workshop')
    .option('--format <format>', 'text|json', 'text')
    .action((opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const stage = opts.stage as ElicitationStage;
        if (!ELICITATION_STAGES.includes(stage)) {
          io.fail(`Неизвестный сценарий "${stage}": ожидается ${ELICITATION_STAGES.join('|')}`);
          return;
        }
        const kit = buildElicitationKit(String(opts.domain), stage);
        io.log(format === 'json' ? JSON.stringify(kit, null, 2) : formatElicitationKit(kit));
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
