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
      /** Путь к JSON пака относительно каталога index-файла. */
      path: z.string().min(1),
      description: z.string().optional(),
    }),
  ),
});
export type CommunityPackIndex = z.infer<typeof CommunityPackIndexSchema>;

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
          compatible:
            packCompatibilityError(
              { rules: [], ...(p.coreVersion ? { coreVersion: p.coreVersion } : {}) },
              CORE_VERSION,
            ) === null,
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
          const compatErr = packCompatibilityError(
            { rules: [], ...(entry.coreVersion ? { coreVersion: entry.coreVersion } : {}) },
            CORE_VERSION,
          );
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
}
