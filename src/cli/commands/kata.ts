import type { Command } from 'commander';
import {
  checkKataExercise,
  generateKataExercises,
  runStructural,
  workspaceFor,
} from '../../core/index.js';
import type { CliIo } from '../io.js';

/**
 * F-53: тренажёр требований — генерация упражнений (мутации документа) и,
 * с `--self-check`, автоматическая обратная связь: упражнение линтится ядром
 * и сверяется с ожидаемыми нарушениями.
 */
export function registerKataCommand(program: Command, io: CliIo): void {
  program
    .command('kata')
    .description('Тренажёр требований: испорченные документы для поиска нарушений')
    .option('--seed <n>', 'сид генератора (воспроизводимость)', '1')
    .option('--level <n>', 'уровень 1|2|3 (число мутаций в упражнении)', '1')
    .option('--count <n>', 'число упражнений', '1')
    .option('--index <n>', 'индекс упражнения для --self-check', '0')
    .option('--reveal', 'показать ожидаемые правила и подсказки')
    .option('--self-check', 'пролинтовать упражнение ядром и показать обратную связь')
    .option('--format <format>', 'text|json', 'text')
    .action((opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const level = Number(opts.level);
        const count = Number(opts.count);
        const seed = Number(opts.seed);
        const index = Number(opts.index);
        if (!Number.isInteger(level) || level < 1 || level > 3) {
          io.fail('--level должен быть целым числом 1..3');
          return;
        }
        if (!Number.isInteger(count) || count < 1 || count > 20) {
          io.fail('--count должен быть целым числом 1..20');
          return;
        }
        if (!Number.isInteger(seed)) {
          io.fail('--seed должен быть целым числом');
          return;
        }
        const exercises = generateKataExercises({ seed, level, count });
        if (opts.selfCheck === true) {
          if (!Number.isInteger(index) || index < 0 || index >= exercises.length) {
            io.fail(`--index вне диапазона 0..${exercises.length - 1}`);
            return;
          }
          const exercise = exercises[index] as (typeof exercises)[number];
          const config = workspaceFor(process.cwd()).getConfig();
          const report = runStructural([{ path: 'kata.md', source: exercise.source }], config);
          const actual = (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId);
          const feedback = checkKataExercise(exercise, actual);
          if (format === 'json') {
            io.log(
              JSON.stringify(
                {
                  index: exercise.index,
                  seed: exercise.seed,
                  level: exercise.level,
                  mutations: exercise.mutations,
                  expectedRuleIds: exercise.expectedRuleIds,
                  actualRuleIds: [...new Set(actual)],
                  found: feedback.found,
                  missed: feedback.missed,
                  passed: feedback.passed,
                },
                null,
                2,
              ),
            );
          } else {
            io.log(
              feedback.passed
                ? `Упражнение ${exercise.index} (seed ${exercise.seed}, уровень ${exercise.level}): все ожидаемые нарушения найдены (${feedback.found.join(', ')})`
                : `Упражнение ${exercise.index}: пропущены нарушения: ${feedback.missed.join(', ')} (подсказки: ${exercise.hints.join('; ')})`,
            );
          }
          if (!feedback.passed) process.exitCode = 1;
          return;
        }
        if (format === 'json') {
          io.log(
            JSON.stringify(
              exercises.map((e) => ({
                index: e.index,
                source: e.source,
                ...(opts.reveal === true
                  ? { mutations: e.mutations, expectedRuleIds: e.expectedRuleIds, hints: e.hints }
                  : {}),
              })),
              null,
              2,
            ),
          );
          return;
        }
        for (const e of exercises) {
          io.log(`=== Упражнение ${e.index} (seed ${e.seed}, уровень ${e.level}) ===`);
          io.log(e.source);
          if (opts.reveal === true) {
            io.log(`Ожидаемые нарушения: ${e.expectedRuleIds.join(', ')}`);
            io.log(`Подсказки: ${e.hints.join('; ')}`);
          } else {
            io.log(
              'Найдите нарушения: sa-kit lint <файл> покажет диагностики; --reveal покажет ответ.',
            );
          }
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
