import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { Command } from 'commander';
import { parse as parseYaml } from 'yaml';
import {
  detectImportFormat,
  formatJira,
  formatReqif,
  type ImportFile,
  importDocx,
  importDoorstop,
  importHtml,
  importOpenApi,
  importPdf,
  importReqif,
  importSphinxNeeds,
  importStrictDoc,
  importXlsx,
  type PdfDecodeQuality,
  parseReqif,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * P2-102: маркерная валидация входов импорта. Толерантные парсеры на мусоре
 * возвращают 0 документов, и import завершался exit 0 «успешно» — теперь
 * не похожий на формат вход — явная ошибка (exit 2), а валидный пустой
 * (ReqIF с корнем без SPEC-OBJECT, needs.json с versions) остаётся 0 документов.
 */
function parseReqifChecked(source: string, file: string): ReturnType<typeof parseReqif> {
  if (!/<(?:[A-Za-z_][\w.-]*:)?REQ-IF[\s>]/.test(source)) {
    throw new Error(`Файл ${file} не похож на ReqIF: отсутствует корневой элемент REQ-IF`);
  }
  const items = parseReqif(source);
  if (items.length === 0 && /<SPEC-OBJECT(?=[\s>])/.test(source)) {
    throw new Error(
      `Файл ${file}: не разобран ни один SPEC-OBJECT — вероятно, битый или оборванный XML`,
    );
  }
  return items;
}

function assertStrictDocLike(source: string, file: string): void {
  if (!/^\s*\[[A-Z_-]+\]\s*$/m.test(source)) {
    throw new Error(
      `Файл ${file} не похож на StrictDoc: нет блоков [DOCUMENT]/[REQUIREMENT] (или файл пуст)`,
    );
  }
}

function assertSphinxNeedsLike(raw: unknown, file: string): void {
  const root = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as object) : null;
  if (!root || !('versions' in root || 'needs' in root)) {
    throw new Error(
      `Файл ${file} не похож на sphinx-needs: ожидается объект с полями versions/needs (needs.json)`,
    );
  }
}

/** P2-70.3: команды `import` и `export` вынесены из cli/index.ts. */
export function registerExchangeCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  const { collectDocs } = collector;

  program
    .command('import')
    .description(
      'Импортировать требования: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html (формат определяется по --format или расширению)',
    )
    .argument('<file>', 'path к файлу/каталогу источника')
    .option(
      '--format <format>',
      'openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html (по умолчанию — автоопределение)',
    )
    .option('--output <dir>', 'каталог вывода', 'spec')
    .option('--force', 'перезаписывать существующие импортированные документы')
    .action((file: string, opts) => {
      try {
        const abs = resolve(process.cwd(), file);
        let format = (opts.format as string | undefined)?.toLowerCase();
        if (
          format !== undefined &&
          ![
            'openapi',
            'doorstop',
            'strictdoc',
            'sphinx-needs',
            'reqif',
            'docx',
            'xlsx',
            'pdf',
            'html',
          ].includes(format)
        ) {
          io.fail(
            `Неизвестный формат "${format}": ожидается openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html`,
          );
          return;
        }
        if (format === undefined) {
          const isDir = existsSync(abs) && statSync(abs).isDirectory();
          format = detectImportFormat(file, isDir);
        }
        let docs: ReturnType<typeof importOpenApi>;
        // P2-115: качество декодирования PDF для текущего файла (сбрасывается на каждом файле).
        let pdfQuality: PdfDecodeQuality | undefined;
        if (format === 'doorstop') {
          const dir = existsSync(abs) && statSync(abs).isDirectory() ? abs : dirname(abs);
          const tree = readYamlTree(dir);
          if (tree.length === 0) {
            throw new Error(`Doorstop: в ${dir} не найдено YAML-файлов документов`);
          }
          docs = importDoorstop(tree);
          if (docs.length === 0) {
            throw new Error(
              `Doorstop: документы не найдены в ${dir} (YAML есть, но ни один не разобран как документ)`,
            );
          }
        } else if (format === 'strictdoc') {
          let source: string;
          try {
            source = readFileSync(abs, 'utf8');
          } catch (err) {
            io.fail(
              `Не читается StrictDoc ${file}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
          assertStrictDocLike(source, file);
          docs = importStrictDoc(source);
        } else if (format === 'sphinx-needs') {
          let parsed: unknown;
          try {
            parsed = JSON.parse(readFileSync(abs, 'utf8')) as unknown;
          } catch (err) {
            io.fail(
              `Не читается needs.json ${file}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
          assertSphinxNeedsLike(parsed, file);
          docs = importSphinxNeeds(parsed);
        } else if (format === 'reqif') {
          let source: string;
          try {
            source = readFileSync(abs, 'utf8');
          } catch (err) {
            io.fail(
              `Не читается ReqIF ${file}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
          docs = importReqif(parseReqifChecked(source, file));
        } else if (format === 'html') {
          let source: string;
          try {
            source = readFileSync(abs, 'utf8');
          } catch (err) {
            io.fail(
              `Не читается HTML ${file}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
          docs = importHtml(source, basename(abs));
        } else if (format === 'docx' || format === 'xlsx' || format === 'pdf') {
          let buf: Buffer;
          try {
            buf = readFileSync(abs);
          } catch (err) {
            io.fail(
              `Не читается ${format.toUpperCase()} ${file}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
          pdfQuality = undefined;
          const quality: PdfDecodeQuality = {
            totalChars: 0,
            winAnsiChars: 0,
            replacementChars: 0,
            riskyRatio: 0,
          };
          docs =
            format === 'docx'
              ? importDocx(buf, basename(abs))
              : format === 'xlsx'
                ? importXlsx(buf, basename(abs))
                : importPdf(buf, basename(abs), quality);
          if (format === 'pdf') pdfQuality = quality;
        } else {
          let spec: unknown;
          try {
            spec = parseYaml(readFileSync(abs, 'utf8')) as unknown;
          } catch (err) {
            io.fail(
              `Не читается OpenAPI ${file}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
          docs = importOpenApi(spec);
        }
        const outDir = resolve(process.cwd(), opts.output as string);
        mkdirSync(outDir, { recursive: true });
        let written = 0;
        const skipped: string[] = [];
        for (const doc of docs) {
          const target = join(outDir, doc.file);
          // Без --force не затираем отредактированные пользователем документы (P2-15.2).
          if (existsSync(target) && !opts.force) {
            skipped.push(target);
            continue;
          }
          writeFileSync(target, doc.content, 'utf8');
          io.log(`Создан ${target}`);
          written++;
        }
        for (const target of skipped) {
          io.log(`Пропущен (уже существует; перезапись — с --force): ${target}`);
        }
        io.log(
          `import: сгенерировано документов: ${written}${skipped.length > 0 ? `, пропущено: ${skipped.length}` : ''}`,
        );
        // P2-115.1: WinAnsi-fallback без ToUnicode даёт mojibake латиницей —
        // предупреждаем при доле risky-символов выше порога, вместо молчаливого мусора.
        if (pdfQuality && pdfQuality.totalChars > 0) {
          pdfQuality.riskyRatio =
            (pdfQuality.winAnsiChars + pdfQuality.replacementChars) / pdfQuality.totalChars;
          if (pdfQuality.riskyRatio > 0.3) {
            io.err(
              `sa-kit: предупреждение: PDF ${file}: ${Math.round(pdfQuality.riskyRatio * 100)}% текста декодировано WinAnsi без ToUnicode или с промахами CMap (возможен mojibake); проверьте результат импорта`,
            );
          }
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });

  program
    .command('export')
    .description('Экспорт требований: reqif|jira (csv — через lint --format csv)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'reqif|jira', 'reqif')
    .option('--output <file>', 'записать в файл вместо stdout')
    .option('--collections', 'режим коллекций: виртуальные документы по секциям с ID')
    .action((paths: string[], opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'reqif' && format !== 'jira') {
          io.fail(`Неизвестный формат "${format}": ожидается reqif|jira`);
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        if (opts.collections) config.collections.enabled = true;
        const docs = collectDocs(paths, config, cwd, { warnUnmatched: true });
        const text = format === 'reqif' ? formatReqif(docs) : formatJira(docs);
        if (opts.output) {
          const outputPath = resolve(cwd, opts.output as string);
          // Каталог вывода создаём как у saveBaseline (P2-24.3), а не падаем ENOENT.
          mkdirSync(dirname(outputPath), { recursive: true });
          writeFileSync(outputPath, text, 'utf8');
          io.err(`export: записан ${opts.output}`);
        } else {
          io.log(text);
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}

function readYamlTree(dir: string, base = dir): ImportFile[] {
  const out: ImportFile[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      out.push(...readYamlTree(abs, base));
    } else if (/\.ya?ml$/i.test(entry.name)) {
      if (entry.name === 'doorstop.yml' || entry.name === '.doorstop.yml') continue;
      out.push({
        path: abs.slice(base.length + 1).replaceAll('\\', '/'),
        content: readFileSync(abs, 'utf8'),
      });
    }
  }
  return out;
}
