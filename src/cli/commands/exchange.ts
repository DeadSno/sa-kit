import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { Command } from 'commander';
import { parse as parseYaml } from 'yaml';
import {
  buildTestManagementExport,
  detectImportFormat,
  formatDocx,
  formatJira,
  formatReqif,
  type ImportFile,
  importDocx,
  importDoorstop,
  importHtml,
  importObsidianVault,
  importOdt,
  importOpenApi,
  importPdf,
  importReqif,
  importSphinxNeeds,
  importStrictDoc,
  importTextMarkup,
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
/**
 * P1-64: токенизация COMMANDLINE с поддержкой кавычек (`"..."`, `'...'`),
 * чтобы пути с пробелами (в т.ч. `{file}` внутри кавычек) не рвались на argv.
 */
export function splitCommandLine(raw: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i] as string;
    const next = raw[i + 1];
    if (
      ch === '\\' &&
      next !== undefined &&
      (next === '"' || next === "'" || (quote !== null && next === '\\'))
    ) {
      // Экранирование кавычек/бэкслеша; одиночный '\' в Windows-путях не трогаем.
      cur += next;
      i++;
    } else if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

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
export function registerTestManagementCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('export-tests')
    .description('Экспорт тест-кейсов (AC) в TestIT или Allure TestOps (F-54.2)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--target <target>', 'testit|allure-testops', 'testit')
    .option('--project-id <id>', 'projectId целевого проекта')
    .option('--suite-id <id>', 'suiteId (только Allure TestOps)')
    .option('--out <path>', 'записать JSON в файл')
    .action((opts) => {
      try {
        const target = opts.target as 'testit' | 'allure-testops';
        if (!['testit', 'allure-testops'].includes(target)) {
          io.fail(`Неизвестный target "${target}": ожидается testit|allure-testops`);
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        const docs = collector.collectDocs([], config, cwd);
        const text = buildTestManagementExport(docs, {
          target,
          ...(typeof opts.projectId === 'string' ? { projectId: opts.projectId } : {}),
          ...(typeof opts.suiteId === 'string' ? { suiteId: opts.suiteId } : {}),
        });
        if (typeof opts.out === 'string' && opts.out) {
          const out = resolve(cwd, opts.out);
          mkdirSync(dirname(out), { recursive: true });
          writeFileSync(out, `${text}\n`, 'utf8');
          io.err(`sa-kit: экспорт тест-кейсов записан: ${opts.out} (target=${target})`);
        } else {
          io.log(text);
        }
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}

export function registerExchangeCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  const { collectDocs } = collector;

  program
    .command('import')
    .description(
      'Импортировать требования: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian (формат определяется по --format или расширению)',
    )
    .argument('<file>', 'path к файлу/каталогу источника')
    .option(
      '--format <format>',
      'openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian (по умолчанию — автоопределение)',
    )
    .option('--output <dir>', 'каталог вывода', 'spec')
    .option('--force', 'перезаписывать существующие импортированные документы')
    .option(
      '--ocr-cmd <cmd>',
      'внешняя команда OCR для скан-PDF (opt-in; {file} — путь к временному файлу, stdout — текст)',
    )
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
            'rst',
            'org',
            'typ',
            'rtf',
            'odt',
            'obsidian',
          ].includes(format)
        ) {
          io.fail(
            `Неизвестный формат "${format}": ожидается openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian`,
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
        } else if (format === 'rst' || format === 'org' || format === 'typ' || format === 'rtf') {
          let source: string;
          try {
            source = readFileSync(abs, 'utf8');
          } catch (err) {
            io.fail(
              `Не читается ${format.toUpperCase()} ${file}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
          docs = importTextMarkup(source, basename(abs), format);
        } else if (format === 'odt') {
          let buf: Buffer;
          try {
            buf = readFileSync(abs);
          } catch (err) {
            io.fail(`Не читается ODT ${file}: ${err instanceof Error ? err.message : String(err)}`);
            return;
          }
          docs = importOdt(buf, basename(abs));
        } else if (format === 'obsidian') {
          const vaultFiles: ImportFile[] = [];
          const walk = (dir: string): void => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
              const full = join(dir, entry.name);
              if (entry.isDirectory()) walk(full);
              else if (/\.(?:md|markdown)$/i.test(entry.name)) {
                vaultFiles.push({
                  path: relative(process.cwd(), full).replaceAll('\\', '/'),
                  content: readFileSync(full, 'utf8'),
                });
              }
            }
          };
          if (!existsSync(abs) || !statSync(abs).isDirectory()) {
            io.fail(`Obsidian vault должен быть каталогом: ${file}`);
            return;
          }
          walk(abs);
          docs = importObsidianVault(vaultFiles);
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
          // P2-115.3: opt-in OCR-хук для скан-PDF и рискованного WinAnsi-декодирования.
          const ocrCmd = typeof opts.ocrCmd === 'string' && opts.ocrCmd ? opts.ocrCmd : undefined;
          const makeOcrHook = (): ((buffer: Buffer) => string | null) => {
            return (buffer: Buffer) => {
              const tmpFile = resolve(
                process.cwd(),
                `.sa-kit-ocr-${process.pid}-${randomUUID()}.pdf`,
              );
              try {
                writeFileSync(tmpFile, buffer);
                const raw = ocrCmd as string;
                const tokens = splitCommandLine(raw);
                const argv = tokens.some((a) => a.includes('{file}'))
                  ? tokens.map((a) => a.replaceAll('{file}', tmpFile))
                  : [...tokens, tmpFile];
                const [exe, ...rest] = argv;
                const r = spawnSync(exe as string, rest, { encoding: 'utf8', windowsHide: true });
                return r.status === 0 && r.stdout ? r.stdout : null;
              } catch {
                return null;
              } finally {
                try {
                  rmSync(tmpFile, { force: true });
                } catch {}
              }
            };
          };
          if (format === 'pdf' && ocrCmd) {
            try {
              docs = importPdf(buf, basename(abs), quality, makeOcrHook());
            } catch {
              // Фолбэк на встроенный ридер без хука даст честную ошибку ниже.
              docs = importPdf(buf, basename(abs), quality);
            }
          } else {
            docs =
              format === 'docx'
                ? importDocx(buf, basename(abs))
                : format === 'xlsx'
                  ? importXlsx(buf, basename(abs))
                  : importPdf(buf, basename(abs), quality);
          }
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
    .description('Экспорт требований: reqif|jira|docx (csv — через lint --format csv)')
    .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--format <format>', 'reqif|jira|docx', 'reqif')
    .option(
      '--output <file>',
      'записать в файл вместо stdout (для docx — файл .docx, по умолчанию requirements.docx)',
    )
    .option('--collections', 'режим коллекций: виртуальные документы по секциям с ID')
    .action((paths: string[], opts) => {
      try {
        const format = opts.format as string;
        if (format !== 'reqif' && format !== 'jira' && format !== 'docx') {
          io.fail(`Неизвестный формат "${format}": ожидается reqif|jira|docx`);
          return;
        }
        const cwd = process.cwd();
        const config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        if (opts.collections) config.collections.enabled = true;
        const docs = collectDocs(paths, config, cwd, { warnUnmatched: true });
        if (format === 'docx') {
          // F-92.1: DOCX — бинарный ZIP-пакет, в stdout его не выводим: без --output
          // пишем в requirements.docx (как trace --format xlsx пишет trace.xlsx).
          const outName = (opts.output as string | undefined) ?? 'requirements.docx';
          const outputPath = resolve(cwd, outName);
          mkdirSync(dirname(outputPath), { recursive: true });
          writeFileSync(outputPath, formatDocx(docs));
          io.err(`export: записан ${outName} (docx, документов: ${docs.length})`);
          return;
        }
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
