import { buildDoc, type ImportedMarkdownDoc, type ImportFile } from './index.js';
import { readZipEntries } from './office.js';

/**
 * F-55.1/F-55.2: лёгкие импортеры текстовых нотаций и форматов —
 * reStructuredText (.rst), Org mode (.org), Typst (.typ), RTF (.rtf),
 * ODT (.odt) и Obsidian vault. Без внешних зависимостей: построчные
 * конвертеры в Markdown + ZIP-ридер офисных форматов.
 */

export type TextMarkupFormat = 'rst' | 'org' | 'typ' | 'rtf' | 'odt';

const decodeEntities = (s: string): string =>
  s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

const typeFromUid = (id: string): string =>
  /^US-/.test(id) ? 'user-story' : /^UC-/.test(id) ? 'use-case' : /^NFR-/.test(id) ? 'nfr' : 'prd';

interface MarkupSection {
  title: string;
  depth: number;
  lines: string[];
}

/** Разбить документ на секции по заголовкам Markdown-подобного вида. */
function splitSections(markdown: string, title: string): MarkupSection[] {
  const lines = markdown.split(/\r?\n/);
  const sections: MarkupSection[] = [{ title, depth: 1, lines: [] }];
  for (const line of lines) {
    const h = /^(#{1,6})\s+(.+)$/.exec(line);
    if (h?.[1] && h[2] && h[1].length <= 3) {
      sections.push({ title: h[2].trim(), depth: h[1].length, lines: [] });
    } else {
      sections[sections.length - 1]?.lines.push(line);
    }
  }
  return sections.filter((s) => s.title || s.lines.some((l) => l.trim()));
}

/** Построить документы из разметки: ID-секции разводятся, иначе один документ. */
export function buildDocsFromMarkdown(
  markdown: string,
  fileName: string,
  titleFallback: string,
): ImportedMarkdownDoc[] {
  const sections = splitSections(markdown, titleFallback);
  const idRe = /^((?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6})\b\s*(.*)$/;
  const withIds = sections.filter((s) => idRe.test(s.title));
  const used = new Set<string>();
  const normId = (raw: string): string => {
    let id = raw;
    let n = 1;
    while (used.has(id)) id = `${raw}-${++n}`;
    used.add(id);
    return id;
  };
  if (withIds.length > 0) {
    return withIds.map((s) => {
      const m = idRe.exec(s.title);
      const rawId = m?.[1] ?? 'FR-001';
      const id = normId(rawId);
      return buildDoc({
        id,
        type: typeFromUid(id),
        title: m?.[2]?.trim() || s.title,
        body: s.lines.join('\n'),
        status: 'draft',
        provenance: fileName,
      });
    });
  }
  const first = sections[0];
  return [
    buildDoc({
      id: normId('FR-001'),
      type: 'prd',
      title: first?.title || titleFallback,
      body: markdown,
      status: 'draft',
      provenance: fileName,
    }),
  ];
}

/** reStructuredText → Markdown (подзаголовки подчёркиванием, списки, literal-блоки, code-block). */
export function rstToMarkdown(source: string): string {
  const lines = source.split(/\r?\n/);
  const out: string[] = [];
  const underlineLevel = new Map<string, number>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const next = lines[i + 1] ?? '';
    if (line.trim() && /^([=\-~^"#_*+])\1{2,}$/.test(next.trim()) && next.trim().length >= 3) {
      const ch = next.trim()[0] ?? '=';
      if (!underlineLevel.has(ch)) underlineLevel.set(ch, underlineLevel.size + 1);
      const level = Math.min(6, underlineLevel.get(ch) ?? 1);
      out.push(`${'#'.repeat(level)} ${line.trim()}`, '');
      i++;
      continue;
    }
    if (/^\.\.\s+code-block::\s*(\S+)?/.test(line)) {
      const lang = /^\.\.\s+code-block::\s*(\S+)?/.exec(line)?.[1] ?? '';
      out.push('```' + lang);
      i++;
      while (
        i < lines.length &&
        (/^\s{4}/.test(lines[i] ?? '') || (lines[i] ?? '').trim() === '')
      ) {
        out.push((lines[i] ?? '').replace(/^ {4}/, ''));
        if ((lines[i] ?? '').trim() !== '') {
          // продолжаем до конца блока
        }
        i++;
      }
      i--;
      out.push('```', '');
      continue;
    }
    if (/^\.\.\s/.test(line)) continue; // комментарии/директивы пропускаем
    let converted = line
      .replace(/\*\*([^*]+)\*\*/g, '**$1**')
      .replace(/``([^`]+)``/g, '`$1`')
      .replace(/`([^`<]+)__?/g, '$1');
    if (/^\s*[-*+]\s+/.test(converted)) converted = converted.replace(/^\s*[-*+]\s+/, '- ');
    out.push(converted);
  }
  return out.join('\n');
}

/** Org mode → Markdown (* заголовки, #+BEGIN_SRC, списки). */
export function orgToMarkdown(source: string): string {
  const out: string[] = [];
  let inSrc = false;
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*#\+BEGIN_SRC\s+(\S+)?/i.test(line)) {
      const lang = /^\s*#\+BEGIN_SRC\s+(\S+)?/i.exec(line)?.[1] ?? '';
      out.push('```' + lang);
      inSrc = true;
      continue;
    }
    if (/^\s*#\+END_SRC/i.test(line)) {
      out.push('```', '');
      inSrc = false;
      continue;
    }
    if (inSrc) {
      out.push(line);
      continue;
    }
    const heading = /^(\*+)\s+(.+)$/.exec(line);
    if (heading?.[1] && heading[2]) {
      out.push(`${'#'.repeat(Math.min(6, heading[1].length))} ${heading[2].trim()}`, '');
      continue;
    }
    if (/^\s*#\+/.test(line)) continue;
    if (/^\s*[-+]\s+/.test(line)) {
      out.push(line.replace(/^\s*[-+]\s+/, '- '));
      continue;
    }
    out.push(
      line
        .replace(/\*([^*]+)\*/g, '**$1**')
        .replace(/_([^_]+)_/g, '*$1*')
        .replace(/~([^~]+)~/g, '`$1`'),
    );
  }
  return out.join('\n');
}

/** Typst → Markdown (= заголовки, *bold*, _italic_, code-блоки, пропуск #figure/#import). */
export function typToMarkdown(source: string): string {
  const out: string[] = [];
  let inCode = false;
  for (const line of source.split(/\r?\n/)) {
    if (!inCode && /^```/.test(line.trim())) {
      out.push(line.trim());
      inCode = true;
      continue;
    }
    if (inCode) {
      out.push(line);
      if (/^```/.test(line.trim())) inCode = false;
      continue;
    }
    const heading = /^(={1,6})\s+(.+)$/.exec(line);
    if (heading?.[1] && heading[2]) {
      out.push(`${'#'.repeat(heading[1].length)} ${heading[2].trim()}`, '');
      continue;
    }
    if (/^\s*#(import|include|figure|linebreak|pagebreak)\b/.test(line)) continue;
    if (/^\s*\/\/\/\//.test(line)) continue;
    out.push(line.replace(/\*([^*]+)\*/g, '**$1**').replace(/_([^_]+)_/g, '*$1*'));
  }
  return out.join('\n');
}

/** Минимальный RTF-парсер: управляющие слова, \'xx (cp1252), \par → абзацы. */
export function rtfToText(source: string): string {
  let out = '';
  let i = 0;
  const skipGroup = (pos: number): number => {
    let depth = 0;
    let j = pos;
    while (j < source.length) {
      const ch = source[j] ?? '';
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return j + 1;
      } else if (ch === '\\') j++;
      j++;
    }
    return j;
  };
  while (i < source.length) {
    const ch = source[i] as string;
    if (ch === '{') {
      // Группа назначения (\*\...) или шрифтовая таблица — пропускаем целиком.
      const next = source.slice(i + 1, i + 24);
      if (/^\\\*/.test(next) || /^\\(fonttbl|colortbl|stylesheet|info|pict)\b/.test(next)) {
        i = skipGroup(i);
        continue;
      }
      i++;
      continue;
    }
    if (ch === '}') {
      i++;
      continue;
    }
    if (ch === '\\') {
      const hex = /^\\'([0-9a-fA-F]{2})/.exec(source.slice(i));
      if (hex?.[1]) {
        out += Buffer.from([parseInt(hex[1], 16)]).toString('latin1');
        i += 4;
        continue;
      }
      const word = /^\\([a-z]+)(-?\d+)? ?/i.exec(source.slice(i));
      if (word) {
        const name = word[1]?.toLowerCase();
        if (name === 'par' || name === 'line') out += '\n\n';
        else if (name === 'tab') out += '\t';
        else if (name === 'cell') out += ' | ';
        else if (name === 'row') out += '\n';
        else if (name === 'u') {
          const num = Number(word[2] ?? 0);
          if (num !== 0) out += String.fromCodePoint(num < 0 ? num + 65536 : num);
          // P1-67: после \uN по спецификации RTF идёт один запасной символ
          // ('?' или \'xx) — пропускаем, иначе в тексте остаются лишние '?'.
          const after = source.slice(i + word[0].length);
          const hexFallback = /^\\'[0-9a-fA-F]{2}/.exec(after);
          const skip = hexFallback?.[0]?.length ?? (after.length > 0 ? 1 : 0);
          i += word[0].length + skip;
          continue;
        }
        i += word[0].length;
        continue;
      }
      // Экранированный символ \{ \} \\ или \~
      out += source[i + 1] ?? '';
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l, idx, arr) => l !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n')
    .trim();
}

/** ODT (ZIP + content.xml) → текст абзацев/заголовков. */
export function extractOdtLines(buffer: Buffer): { depth?: number; text: string }[] {
  const entries = readZipEntries(buffer);
  const content = entries.get('content.xml');
  if (!content) throw new Error('Не ODT: отсутствует content.xml в архиве');
  const showXml = content.toString('utf8');
  const out: { depth?: number; text: string }[] = [];
  const blockRe = /<text:(h|p)([^>]*)>([\s\S]*?)<\/text:\1>/g;
  for (let m = blockRe.exec(showXml); m !== null; m = blockRe.exec(showXml)) {
    const kind = (m[1] ?? '').toLowerCase();
    const text = decodeEntities((m[3] ?? '').replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    if (kind === 'h') {
      const level = /text:outline-level=["']?(\d+)/.exec(m[2] ?? '')?.[1];
      out.push({ depth: level ? Number(level) : 2, text });
    } else {
      out.push({ text });
    }
  }
  return out;
}

/** Универсальная точка входа текстовая-нотация → документы требований. */
export function importTextMarkup(
  source: string,
  fileName: string,
  format: TextMarkupFormat,
): ImportedMarkdownDoc[] {
  if (format === 'rtf') {
    const text = rtfToText(source);
    if (!text) throw new Error(`Не удалось извлечь текст из RTF ${fileName}`);
    return buildDocsFromMarkdown(text, fileName, fileName.replace(/\.[^.]+$/, ''));
  }
  let markdown: string;
  if (format === 'rst') markdown = rstToMarkdown(source);
  else if (format === 'org') markdown = orgToMarkdown(source);
  else if (format === 'typ') markdown = typToMarkdown(source);
  else throw new Error(`Формат ${format} обрабатывается отдельно (ODT — бинарный)`);
  if (!markdown.trim()) throw new Error(`Не удалось извлечь текст из ${fileName}`);
  return buildDocsFromMarkdown(markdown, fileName, fileName.replace(/\.[^.]+$/, ''));
}

/** Импорт ODT (бинарный ZIP). */
export function importOdt(buffer: Buffer, fileName = 'document.odt'): ImportedMarkdownDoc[] {
  const lines = extractOdtLines(buffer);
  if (lines.length === 0) throw new Error(`Не удалось извлечь текст из ODT ${fileName}`);
  const markdown = lines
    .map((l) => (l.depth !== undefined ? `${'#'.repeat(Math.min(6, l.depth))} ${l.text}` : l.text))
    .join('\n\n');
  return buildDocsFromMarkdown(markdown, fileName, fileName.replace(/\.[^.]+$/, ''));
}

/**
 * F-55.1 (остаток): Obsidian vault — Markdown-файлы с wiki-ссылками вида [[FR-001|текст]].
 * Каждая заметка становится документом; wiki-ссылки превращаются в `Связанные требования`.
 */
export function importObsidianVault(files: ImportFile[]): ImportedMarkdownDoc[] {
  const used = new Set<string>();
  const normId = (raw: string): string => {
    const cleaned = raw.replace(/[^\p{L}\p{N}-]/gu, '');
    let id = cleaned || 'FR-001';
    let n = 1;
    while (used.has(id)) id = `${cleaned}-${++n}`;
    used.add(id);
    return id;
  };
  const docs: ImportedMarkdownDoc[] = [];
  for (const file of files) {
    const path = file.path;
    const isMd = /\.(?:md|markdown)$/i.test(path);
    if (!isMd) continue;
    const titleMatch = /^#\s+(.+)$/m.exec(file.content);
    const title =
      titleMatch?.[1]?.trim() ||
      path
        .split('/')
        .pop()
        ?.replace(/\.(?:md|markdown)$/i, '') ||
      path;
    const idMatch = /\b((?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6})\b/.exec(
      `${title}\n${file.content}`,
    );
    const id = normId(idMatch?.[1] ?? `FR-${String(docs.length + 1).padStart(3, '0')}`);
    const links = [
      ...new Set(
        [...file.content.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((w) =>
          (w[1] ?? '').trim(),
        ),
      ),
    ].filter(Boolean);
    const body = file.content
      .replace(
        /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g,
        (_m, target: string, alias?: string) => (alias ? alias : target),
      )
      .replace(/^---[\s\S]*?^---$/m, '')
      .trim();
    docs.push(
      buildDoc({
        id,
        type: typeFromUid(id),
        title,
        body,
        status: 'draft',
        ...(links.length > 0 ? { links } : {}),
        provenance: path,
      }),
    );
  }
  return docs;
}
