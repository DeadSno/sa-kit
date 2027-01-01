import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { Command } from 'commander';
import { z } from 'zod';
import {
  CORE_VERSION,
  PackFileSchema,
  packCompatibilityError,
  validateCustomRules,
} from '../../core/index.js';
import type { CliIo } from '../io.js';
import {
  buildCorpusScaffold,
  buildPackScaffold,
  defaultCorpusPath,
  evaluatePackCorpus,
  loadPackCases,
} from '../pack-test.js';

/** F-50.2: index-манифест каталога community-паков. */
export const CommunityPackIndexSchema = z.strictObject({
  schemaVersion: z.literal(1),
  updated: z.string().optional(),
  description: z.string().optional(),
  packs: z.array(
    z.strictObject({
      name: z.string().regex(/^[a-z][a-z0-9-]*$/),
      version: z.string().min(1),
      coreVersion: z.string().min(1).optional(),
      /** F-81.2: минимальная версия ядра (X.Y.Z) — отдельная от диапазона coreVersion. */
      minCoreVersion: z
        .string()
        .regex(/^\d+\.\d+\.\d+$/)
        .optional(),
      /** F-81.2: путь к golden/anti-корпусу пака относительно каталога index-файла. */
      corpus: z.string().min(1).optional(),
      /** Путь к JSON пака относительно каталога index-файла. */
      path: z.string().min(1),
      description: z.string().optional(),
    }),
  ),
});
export type CommunityPackIndex = z.infer<typeof CommunityPackIndexSchema>;
export type CommunityPackIndexEntry = CommunityPackIndex['packs'][number];

/**
 * F-81.2: совместимость записи индекса с ядром: учитываются и диапазон
 * `coreVersion`, и минимальная версия `minCoreVersion` (как `>=X.Y.Z`).
 */
export function indexEntryCompatibilityError(
  entry: Pick<CommunityPackIndexEntry, 'coreVersion' | 'minCoreVersion'>,
  coreVersion: string,
): string | null {
  const rangeErr = entry.coreVersion
    ? packCompatibilityError({ rules: [], coreVersion: entry.coreVersion }, coreVersion)
    : null;
  if (rangeErr) return rangeErr;
  if (entry.minCoreVersion) {
    return packCompatibilityError(
      { rules: [], coreVersion: `>=${entry.minCoreVersion}` },
      coreVersion,
    );
  }
  return null;
}

function loadPackIndex(path: string): CommunityPackIndex {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (err) {
    throw new Error(
      `Не читается индекс паков ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const parsed = CommunityPackIndexSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Некорректный индекс паков ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

/**
 * F-50.1/F-50.2: установка rule-пака из локального файла, реестра (`--from <dir>`)
 * или каталога (`--index <index.json>`); валидация схемы/правил и совместимости
 * с CORE_VERSION до записи.
 */
export function registerPacksCommand(program: Command, io: CliIo): void {
  const packs = program.command('packs').description('Управление rule-паками (F-50)');
  packs
    .command('list')
    .description('Показать каталог community-паков из index-манифеста (F-50.2)')
    .option('--index <path>', 'путь к index-манифесту', 'spec/packs/community-index.json')
    .option('--format <format>', 'text|json', 'text')
    .action((opts) => {
      try {
        const index = loadPackIndex(resolve(process.cwd(), String(opts.index)));
        const entries = index.packs.map((p) => ({
          ...p,
          compatible: indexEntryCompatibilityError(p, CORE_VERSION) === null,
        }));
        if (opts.format === 'json') {
          io.log(JSON.stringify({ coreVersion: CORE_VERSION, packs: entries }, null, 2));
        } else {
          io.log(`Каталог паков (ядро sa-kit ${CORE_VERSION}):`);
          for (const p of entries) {
            io.log(
              `- ${p.name}@${p.version} [${p.compatible ? 'совместим' : 'несовместим'}]${p.description ? `: ${p.description}` : ''}`,
            );
          }
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
  packs
    .command('install')
    .description('Установить rule-пак из локального файла или реестра (--from)')
    .argument('<source>', 'путь к .json пака либо имя[@version] из реестра --from')
    .option('--from <dir>', 'каталог локального реестра с файлами <name>.json')
    .option('--index <path>', 'index-манифест каталога community-паков (F-50.2)')
    .option('--dest <dir>', 'каталог установки (по умолчанию packs/)', 'packs')
    .option('--force', 'перезаписать уже установленный пак')
    .action((source: string, opts) => {
      try {
        const cwd = process.cwd();
        let sourcePath: string;
        let requestedVersion: string | undefined;
        const indexArg = typeof opts.index === 'string' && opts.index ? opts.index : undefined;
        if (indexArg !== undefined) {
          const index = loadPackIndex(resolve(cwd, indexArg));
          const at = source.lastIndexOf('@');
          const name = at > 0 ? source.slice(0, at) : source;
          requestedVersion = at > 0 ? source.slice(at + 1) : undefined;
          const entry = index.packs.find(
            (p) =>
              p.name === name && (requestedVersion === undefined || p.version === requestedVersion),
          );
          if (!entry) {
            io.fail(`Пак «${source}» не найден в индексе ${indexArg}`);
            return;
          }
          const compatErr = indexEntryCompatibilityError(entry, CORE_VERSION);
          if (compatErr) {
            io.fail(
              `Пак ${entry.name}@${entry.version} несовместим с ядром sa-kit ${CORE_VERSION}: ${compatErr}`,
            );
            return;
          }
          sourcePath = resolve(cwd, dirname(indexArg), entry.path);
        } else if (source.endsWith('.json') || existsSync(resolve(cwd, source))) {
          sourcePath = resolve(cwd, source);
        } else {
          const at = source.lastIndexOf('@');
          const name = at > 0 ? source.slice(0, at) : source;
          requestedVersion = at > 0 ? source.slice(at + 1) : undefined;
          if (typeof opts.from !== 'string' || !opts.from) {
            io.fail('Для установки по имени укажите --from <каталог-реестр> с файлом <name>.json');
            return;
          }
          if (!/^[a-z][a-z0-9-]*$/.test(name)) {
            io.fail(`Некорректное имя пака «${name}»: строчные буквы, цифры, дефис`);
            return;
          }
          sourcePath = resolve(cwd, opts.from, `${name}.json`);
        }
        if (!existsSync(sourcePath)) {
          io.fail(`Файл пака не найден: ${sourcePath}`);
          return;
        }
        let raw: unknown;
        try {
          raw = JSON.parse(readFileSync(sourcePath, 'utf8')) as unknown;
        } catch (err) {
          io.fail(
            `Не читается rule-pack ${sourcePath}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        const parsed = PackFileSchema.safeParse(raw);
        if (!parsed.success) {
          const issues = parsed.error.issues
            .map((i) => `  ${i.path.join('.')}: ${i.message}`)
            .join('\n');
          io.fail(`Некорректный rule-pack ${sourcePath}:\n${issues}`);
          return;
        }
        const pack = parsed.data;
        validateCustomRules(pack.rules, sourcePath);
        if (requestedVersion !== undefined) {
          if (!pack.version) {
            io.fail(
              `Пак ${sourcePath} не объявляет version — запрошена версия ${requestedVersion}`,
            );
            return;
          }
          if (pack.version !== requestedVersion) {
            io.fail(
              `Версия пака ${pack.version} не совпадает с запрошенной ${requestedVersion} (${sourcePath})`,
            );
            return;
          }
        }
        const compat = packCompatibilityError(pack, CORE_VERSION);
        if (compat) {
          io.fail(`Пак ${sourcePath} несовместим с ядром sa-kit ${CORE_VERSION}: ${compat}`);
          return;
        }
        const destDir = resolve(cwd, String(opts.dest ?? 'packs'));
        const fileName = `${(pack.name ?? basename(sourcePath, '.json')).replace(/\.json$/i, '')}.json`;
        const dest = resolve(destDir, fileName);
        if (existsSync(dest) && opts.force !== true) {
          io.fail(`Пак уже установлен: ${dest} (используйте --force для перезаписи)`);
          return;
        }
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, `${JSON.stringify(pack, null, 2)}\n`, 'utf8');
        io.log(
          `Пак установлен: ${dest} (правил: ${pack.rules.length}${pack.version ? `, версия пака ${pack.version}` : ''})`,
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });

  // F-81.1: packs test — P/R-гейт пака по golden/anti-корпусу в формате labeled.jsonl.
  packs
    .command('test')
    .description('Проверить правила пака на golden/anti-кейсах (labeled.jsonl рядом с паком)')
    .argument('<file>', 'путь к .json файлу пака')
    .option('--corpus <path>', 'путь к JSONL-корпусу (по умолчанию <пак>.labeled.jsonl)')
    .option('--format <format>', 'text|json', 'text')
    .option('--min-precision <n>', 'минимальная precision, 0..1 (по умолчанию 1)', '1')
    .option('--min-recall <n>', 'минимальный recall, 0..1 (по умолчанию 1)', '1')
    .action((file: string, opts) => {
      try {
        const cwd = process.cwd();
        const packPath = resolve(cwd, file);
        if (!existsSync(packPath)) {
          io.fail(`Файл пака не найден: ${packPath}`);
          return;
        }
        let raw: unknown;
        try {
          raw = JSON.parse(readFileSync(packPath, 'utf8')) as unknown;
        } catch (err) {
          io.fail(
            `Не читается rule-pack ${packPath}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        const parsed = PackFileSchema.safeParse(raw);
        if (!parsed.success) {
          const issues = parsed.error.issues
            .map((i) => `  ${i.path.join('.')}: ${i.message}`)
            .join('\n');
          io.fail(`Некорректный rule-pack ${packPath}:\n${issues}`);
          return;
        }
        const pack = parsed.data;
        validateCustomRules(pack.rules, packPath);

        const corpusPath = opts.corpus
          ? resolve(cwd, String(opts.corpus))
          : defaultCorpusPath(packPath);
        if (!existsSync(corpusPath)) {
          io.fail(
            `Корпус кейсов не найден: ${corpusPath} (создайте через packs new или укажите --corpus)`,
          );
          return;
        }
        const cases = loadPackCases(corpusPath);
        if (cases.length === 0) {
          io.fail(`Корпус кейсов пуст: ${corpusPath}`);
          return;
        }
        const result = evaluatePackCorpus(pack.rules, cases);
        const minPrecision = Number(opts.minPrecision);
        const minRecall = Number(opts.minRecall);
        if (
          !Number.isFinite(minPrecision) ||
          minPrecision < 0 ||
          minPrecision > 1 ||
          !Number.isFinite(minRecall) ||
          minRecall < 0 ||
          minRecall > 1
        ) {
          io.fail('Пороги --min-precision/--min-recall должны быть числами 0..1');
          return;
        }
        const passed = result.precision >= minPrecision && result.recall >= minRecall;

        if (opts.format === 'json') {
          io.log(
            JSON.stringify({ pack: packPath, corpus: corpusPath, passed, ...result }, null, 2),
          );
        } else {
          io.log(`packs test: ${packPath}`);
          io.log(`корпус: ${corpusPath} (${result.cases} кейсов)`);
          for (const r of result.perRule) {
            const p = r.precision === null ? '—' : `${Math.round(r.precision * 100)}%`;
            const rc = r.recall === null ? '—' : `${Math.round(r.recall * 100)}%`;
            io.log(`  ${r.ruleId}: TP=${r.tp} FP=${r.fp} FN=${r.fn} precision=${p} recall=${rc}`);
          }
          io.log(
            `Итого: TP=${result.tp} FP=${result.fp} FN=${result.fn} precision=${(result.precision * 100).toFixed(1)}% recall=${(result.recall * 100).toFixed(1)}%`,
          );
          for (const m of result.misses.slice(0, 10)) {
            io.log(
              `  ✗ ${m.id}: ожидалось [${m.expected.join(',') || '—'}], предсказано [${m.predicted.join(',') || '—'}]` +
                (m.missing.length ? `; не найдено: ${m.missing.join(',')}` : '') +
                (m.unexpected.length ? `; лишние: ${m.unexpected.join(',')}` : ''),
            );
          }
          if (result.misses.length > 10)
            io.log(`  …и ещё ${result.misses.length - 10} расхождений`);
          io.log(passed ? 'PACK TEST PASS' : 'PACK TEST FAIL');
        }
        if (!passed) process.exitCode = 1;
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });

  // F-81.1: packs new — скаффолд пака и минимального golden/anti-корпуса.
  packs
    .command('new')
    .description('Создать rule-пак и минимальный корпус кейсов рядом с ним')
    .argument('<file>', 'путь к новому .json файлу пака')
    .option('--force', 'перезаписать существующий пак (корпус перезаписывается только с --force)')
    .action((file: string, opts) => {
      try {
        const cwd = process.cwd();
        const packPath = resolve(cwd, file);
        if (existsSync(packPath) && opts.force !== true) {
          io.fail(`Пак уже существует: ${packPath} (используйте --force для перезаписи)`);
          return;
        }
        const name = basename(packPath, '.json');
        const scaffold = buildPackScaffold(name);
        mkdirSync(dirname(packPath), { recursive: true });
        writeFileSync(packPath, `${JSON.stringify(scaffold, null, 2)}\n`, 'utf8');

        const corpusPath = defaultCorpusPath(packPath);
        let corpusWritten = false;
        if (!existsSync(corpusPath) || opts.force === true) {
          const corpus = buildCorpusScaffold();
          writeFileSync(corpusPath, `${corpus.map((c) => JSON.stringify(c)).join('\n')}\n`, 'utf8');
          corpusWritten = true;
        }
        io.log(`Пак создан: ${packPath} (правил: ${scaffold.rules.length})`);
        io.log(
          corpusWritten
            ? `Корпус кейсов: ${corpusPath} (2 кейса: positive/negative)`
            : `Корпус уже существует, не перезаписан: ${corpusPath}`,
        );
        io.log(`Проверьте пак: sa-kit packs test ${file}`);
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
