import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  assessDocument,
  buildSemanticCalibration,
  type CalibrationCase,
  formatCalibrationText,
  type SemanticFinding,
  workspaceFor,
} from '../../core/index.js';
import type { CliIo } from '../io.js';
import { resolveSemanticProvider } from '../semantic-provider.js';

/**
 * F-68.2: калибровка confidence семантики против локальной FP/FN-очереди
 * (`fp-fn-report`): confidence-бакеты vs фактические FP/FN. Информационная
 * команда — exit 0 при успешном чтении очереди, ошибки входа → exit 2.
 */

interface QueueEntry {
  id?: string;
  document?: string;
  text?: string;
  section?: string | null;
  expect?: string[] | string | null;
  [key: string]: unknown;
}

/** Та же сборка документа, что в pack-test/corpus-eval (совместимость корпусов). */
function documentOf(entry: QueueEntry): string | null {
  if (typeof entry.document === 'string' && entry.document.trim()) return entry.document;
  if (typeof entry.text !== 'string') return null;
  const section = entry.section ? `\n\n## ${entry.section}\n` : '\n';
  return `---\nid: US-900\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n${section}\n${entry.text}\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
}

function expectOf(entry: QueueEntry): string[] | null {
  if (Array.isArray(entry.expect)) return entry.expect.map((x) => String(x)).filter(Boolean);
  if (typeof entry.expect === 'string' && entry.expect.trim()) return [entry.expect.trim()];
  return null;
}

export function registerSemanticCalibrateCommand(program: Command, io: CliIo): void {
  program
    .command('semantic-calibrate')
    .description(
      'Калибровка confidence семантики по FP/FN-очереди: бакеты vs фактические FP/FN (F-68.2)',
    )
    .option('--queue <path>', 'файл FP/FN-очереди JSONL', 'spec/corpus/fp-fn-queue.jsonl')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--semantic <mode>', 'direct|agent (по умолчанию — semantic.mode из конфига)')
    .option('--model <model>', 'модель для --semantic direct')
    .option('--base-url <url>', 'base URL OpenAI-совместимого провайдера')
    .option('--agent-command <cmd>', 'команда CLI-агента для --semantic agent')
    .option('--format <format>', 'text|json', 'text')
    .action(async (opts) => {
      try {
        const format = String(opts.format ?? 'text');
        if (format !== 'text' && format !== 'json') {
          io.fail(`Неизвестный формат "${format}": ожидается text|json`);
          return;
        }
        const cwd = process.cwd();
        const queuePath = resolve(cwd, String(opts.queue ?? 'spec/corpus/fp-fn-queue.jsonl'));
        if (!existsSync(queuePath)) {
          io.fail(`Очередь FP/FN не найдена: ${opts.queue} (создайте через fp-fn-report)`);
          return;
        }
        const cases: CalibrationCase[] = [];
        const lines = readFileSync(queuePath, 'utf8').split(/\r?\n/);
        lines.forEach((line, idx) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          let entry: QueueEntry;
          try {
            entry = JSON.parse(trimmed) as QueueEntry;
          } catch {
            throw new Error(`Строка ${idx + 1} очереди ${opts.queue}: не JSON`);
          }
          const document = documentOf(entry);
          if (!document) {
            throw new Error(
              `Строка ${idx + 1} очереди ${opts.queue}: нет поля document (и нет text для сборки)`,
            );
          }
          cases.push({
            ...(entry.id ? { id: String(entry.id) } : {}),
            document,
            expect: expectOf(entry),
          });
        });
        if (cases.length === 0) {
          io.fail(`Очередь FP/FN пуста: ${opts.queue}`);
          return;
        }

        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const mode = (opts.semantic as string | undefined) ?? config.semantic.mode;
        const provider = await resolveSemanticProvider(mode, config, {
          ...(typeof opts.model === 'string' ? { model: opts.model } : {}),
          ...(typeof opts.baseUrl === 'string' ? { baseUrl: opts.baseUrl } : {}),
          ...(typeof opts.agentCommand === 'string' ? { command: opts.agentCommand } : {}),
        });
        if (!provider) {
          io.fail(
            'Для semantic-calibrate нужен провайдер: укажите --semantic direct|agent или semantic.mode в конфиге',
          );
          return;
        }

        const predictedPerCase: SemanticFinding[][] = [];
        for (const item of cases) {
          const result = await assessDocument(
            provider,
            { path: 'case.md', source: item.document },
            { samples: config.semantic.samples },
          );
          predictedPerCase.push(result.findings);
        }
        const calibration = buildSemanticCalibration(cases, predictedPerCase);
        io.log(
          format === 'json'
            ? JSON.stringify(calibration, null, 2)
            : formatCalibrationText(calibration).trimEnd(),
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
