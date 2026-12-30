import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import { runStructural, workspaceFor } from '../../core/index.js';
import type { CliIo } from '../io.js';

/**
 * F-61.1: локальная очередь FP/FN для разметки корпуса. Никаких сетей/телеметрии —
 * пользователь сам выгружает кейс и решает, публиковать ли его в корпусе (privacy local-only).
 * Формат JSONL совместим с `node scripts/corpus-eval.mjs --external-labeled <queue>`:
 * поле `document` (сырой Markdown), `expect` (ожидаемые ruleId или null), `id`, `source`.
 */
export function registerCorpusCommand(program: Command, io: CliIo): void {
  program
    .command('fp-fn-report')
    .description('Локальный репорт FP/FN в очередь разметки корпуса (без сети)')
    .option('--input <path>', 'Markdown-файл с требованием (или документом целиком)')
    .option(
      '--expect <ids>',
      'ожидаемые ruleId через запятую либо "none" (для FP-кейса без нарушений)',
      'none',
    )
    .option('--out <path>', 'файл очереди JSONL', 'spec/corpus/fp-fn-queue.jsonl')
    .option('--id <id>', 'ID кейса (по умолчанию FPFN-YYYYMMDD-NNN)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--template', 'напечатать шаблон строки JSONL и выйти')
    .action((opts) => {
      try {
        if (opts.template === true) {
          io.log(
            JSON.stringify({
              id: 'FPFN-YYYYMMDD-001',
              source: 'local-fp-fn',
              document:
                '---\nid: US-900\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nТекст требования.\n',
              expect: ['SA-STR-006'],
              actual: [],
              kind: 'fn',
              note: 'local-only: не публиковать без согласия источника',
            }),
          );
          return;
        }
        if (typeof opts.input !== 'string' || !opts.input) {
          io.fail('--input обязателен (или используйте --template)');
          return;
        }
        const abs = resolve(process.cwd(), opts.input);
        if (!existsSync(abs)) {
          io.fail(`Файл требования не найден: ${abs}`);
          return;
        }
        const document = readFileSync(abs, 'utf8');
        if (Buffer.byteLength(document, 'utf8') > 512_000) {
          io.fail(`Файл требования превышает лимит 512000 байт: ${abs}`);
          return;
        }
        const expectRaw = String(opts.expect ?? 'none').trim();
        const expect =
          expectRaw === 'none' || expectRaw === ''
            ? []
            : expectRaw
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
        const config = workspaceFor(process.cwd(), opts.config as string | undefined).getConfig();
        const report = runStructural([{ path: 'case.md', source: document }], config);
        const actual = [...new Set((report.files[0]?.diagnostics ?? []).map((d) => d.ruleId))];
        const extra = actual.filter((r) => !expect.includes(r));
        const missed = expect.filter((r) => !actual.includes(r));
        const kind =
          extra.length > 0 && missed.length > 0
            ? 'mixed'
            : extra.length > 0
              ? 'fp'
              : missed.length > 0
                ? 'fn'
                : 'ok';
        const id =
          typeof opts.id === 'string' && opts.id
            ? opts.id
            : `FPFN-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-001`;
        const entry = {
          id,
          source: 'local-fp-fn',
          document,
          expect: expect.length > 0 ? expect : null,
          actual,
          kind,
          note: 'local-only: не публиковать без согласия источника',
        };
        const out = resolve(process.cwd(), String(opts.out ?? 'spec/corpus/fp-fn-queue.jsonl'));
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, `${JSON.stringify(entry)}\n`, 'utf8');
        io.log(
          `FP/FN-кейс ${id} записан локально в ${opts.out}: ${kind} (ложных: ${extra.length}, пропущенных: ${missed.length})`,
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
