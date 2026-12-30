import { createHash } from 'node:crypto';
import type { Heading, Link, Root, Text, Yaml } from 'mdast';
import { remark } from 'remark';
import remarkFrontmatter from 'remark-frontmatter';
import { parse as parseYaml } from 'yaml';
import { headingIdRegex, type IdPrefixMap, idTokenRegex } from '../ids/index.js';
import type {
  Frontmatter,
  HeadingRef,
  LinkRef,
  ParsedDocument,
  SourceRange,
  TextPosition,
  TextSegment,
} from '../types/index.js';

const processor = remark().use(remarkFrontmatter, ['yaml']);

/**
 * Позиции mdast (micromark) уже в UTF-16 code units — как JS-строки, LSP/редакторы
 * и fixer (offsetOf). Проверено на эмодзи (P2-13): конверсия не нужна, единицу
 * фиксируют регрессионные тесты с эмодзи перед заменяемым фрагментом.
 */
function rangeOf(node: { position?: { start: TextPosition; end: TextPosition } }): SourceRange {
  const pos = node.position;
  if (!pos) return { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } };
  return {
    start: { line: pos.start.line, column: pos.start.column },
    end: { line: pos.end.line, column: pos.end.column },
  };
}

function descendantText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { type?: string; value?: string; children?: unknown[] };
  if (n.type === 'text' || n.type === 'inlineCode') return n.value ?? '';
  if (Array.isArray(n.children)) return n.children.map(descendantText).join('');
  return '';
}

function parseFrontmatter(tree: Root): { fm: Frontmatter | null; error: string | null } {
  const first = tree.children[0];
  if (first?.type !== 'yaml') return { fm: null, error: null };
  const yamlNode = first as Yaml;
  let raw: unknown;
  try {
    raw = parseYaml(yamlNode.value);
  } catch (err) {
    return {
      fm: null,
      error: `YAML frontmatter не парсится: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (raw === null || raw === undefined) return { fm: {}, error: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { fm: null, error: 'Frontmatter должен быть объектом YAML' };
  }
  const obj = raw as Record<string, unknown>;
  const fm: Frontmatter = { ...obj };
  for (const key of ['id', 'type', 'title', 'status', 'priority', 'supersedes'] as const) {
    const v = obj[key];
    if (v !== undefined && typeof v !== 'string') {
      return { fm: null, error: `Поле frontmatter "${key}" должно быть строкой` };
    }
  }
  const lint = obj.lint as { disable?: unknown } | undefined;
  if (lint && typeof lint === 'object' && Array.isArray(lint.disable)) {
    fm.lint = { disable: lint.disable.filter((x): x is string => typeof x === 'string') };
  }
  return { fm, error: null };
}

const PREFIX_TYPE: Record<string, string> = {
  US: 'user-story',
  UC: 'use-case',
  FR: 'prd',
  NFR: 'nfr',
};
function typeByIdPrefix(id: string, prefixes?: IdPrefixMap): string | undefined {
  if (prefixes) {
    const m = id.match(/^([A-Z]{2,6})-/);
    if (m?.[1] && prefixes[m[1]]) return prefixes[m[1]];
  }
  const m = id.match(/^(US|UC|FR|NFR)/);
  return m?.[1] ? PREFIX_TYPE[m[1]] : undefined;
}

function stripHeadingId(text: string, prefixes?: IdPrefixMap): string {
  return text
    .replace(headingIdRegex(prefixes), '')
    .replace(/^\s*[—–-]\s*/, '')
    .trim();
}

/** Разбиение строки таблицы с учётом экранированного `\|` (P2-64.4). */
function splitTableRow(raw: string): string[] {
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i] as string;
    if (ch === '\\' && raw[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '|') {
      cells.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur);
  // P2-109: по GFM завершающий `|` опционален — убираем только реальные крайние
  // пустые элементы от ведущего/завершающего пайпа, не теряя последнюю колонку
  // и не схлопывая пустые ячейки (`| a | |` → ['a', '']).
  if (cells[0] === '') cells.shift();
  if (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
  return cells.map((c) => c.trim());
}

/** Первая таблица «ключ | значение» в диапазоне строк (шапка документа или секции коллекции). */
function parseMetaTable(lines: string[], fromLine: number, toLine: number): Map<string, string> {
  const out = new Map<string, string>();
  let inTable = false;
  const last = Math.min(toLine, lines.length);
  for (let i = fromLine - 1; i < last; i++) {
    const raw = (lines[i] ?? '').trim();
    if (!raw.startsWith('|')) {
      if (inTable) break;
      continue;
    }
    inTable = true;
    const cells = splitTableRow(raw);
    const key = cells[0];
    const value = cells[1];
    if (key === undefined || value === undefined) continue;
    if (/^:?-{2,}:?$/.test(key)) continue;
    const nk = key.toLowerCase().replace(/\s+/g, ' ');
    if (nk === 'поле' && value.toLowerCase() === 'значение') continue;
    if (!out.has(nk)) out.set(nk, value);
  }
  return out;
}

function metaToFrontmatter(
  meta: Map<string, string>,
  fieldMap?: Record<string, string>,
): Frontmatter {
  const fm: Frontmatter = {};
  const custom = (semantic: string): string | undefined => {
    const key = fieldMap?.[semantic]?.trim().toLowerCase().replace(/\s+/g, ' ');
    return key ? meta.get(key) : undefined;
  };
  const id = custom('id') ?? meta.get('id');
  if (id) fm.id = id;
  const status = custom('status') ?? meta.get('статус') ?? meta.get('status');
  if (status) fm.status = status;
  const customPriority = custom('priority');
  const prioEntry = customPriority
    ? (['приоритет', customPriority] as [string, string])
    : [...meta.entries()].find(([k]) => k.startsWith('приоритет'));
  const prio = prioEntry?.[1];
  if (prio) fm.priority = (prio.split('(')[0] ?? prio).trim();
  const type = custom('type') ?? meta.get('тип') ?? meta.get('type');
  if (type) fm.type = type;
  const title = custom('title') ?? meta.get('название') ?? meta.get('title');
  if (title) fm.title = title;
  return fm;
}

/**
 * Адаптер шапки-таблицы (формат ZooTicket): если frontmatter нет, собираем его из
 * таблицы метаданных после H1 и/или ID в самом заголовке.
 */
function synthesizeFrontmatter(
  source: string,
  headings: HeadingRef[],
  fieldMap?: Record<string, string>,
  prefixes?: IdPrefixMap,
): Frontmatter | null {
  const lines = source.split('\n');
  const h1 = headings.find((h) => h.depth === 1);
  // P2-64.1: шапка-таблица ищется во всей преамбуле после H1 (до следующего заголовка),
  // а не только в первых 20 строках.
  const nextHeading = headings.find((h) => h1 !== undefined && h.line > h1.line);
  const meta = h1
    ? parseMetaTable(lines, h1.line + 1, nextHeading ? nextHeading.line - 1 : lines.length)
    : new Map<string, string>();
  const fm = metaToFrontmatter(meta, fieldMap);
  const h1Id = h1?.text.match(headingIdRegex(prefixes))?.[0];
  if (!fm.id && h1Id) fm.id = h1Id;
  const customStatusKey = fieldMap?.status?.trim().toLowerCase().replace(/\s+/g, ' ');
  if (
    !fm.id &&
    !meta.has('статус') &&
    !meta.has('status') &&
    !(customStatusKey ? meta.has(customStatusKey) : false)
  ) {
    return null;
  }
  if (!fm.type && fm.id) fm.type = typeByIdPrefix(fm.id, prefixes);
  if (!fm.title && h1) fm.title = stripHeadingId(h1.text, prefixes) || h1.text;
  return fm;
}

/**
 * Режим коллекции: режет документ на виртуальные документы по заголовкам секций
 * вида «### FR-01», сохраняя абсолютные номера строк исходного файла.
 */
/** P2-70.2: единый regex заголовка критериев приёмки (расширенный вариант SA-STR-007). */
export const AC_HEADING_RE =
  /(критер|acceptance|условия\s+приёмки|условия\s+выполнения|definition of done|постуслов|postcondition)/i;

export interface AcSectionRange {
  heading: HeadingRef;
  /** Первая строка содержимого (1-based). */
  fromLine: number;
  /** Последняя строка секции включительно (1-based). */
  toLine: number;
}

/**
 * P2-69.2: все AC-разделы документа (не только первый): каждый заголовок по
 * AC_HEADING_RE, содержимое — до следующего заголовка глубины ≤ или конца секции коллекции.
 */
export function acSectionRanges(doc: ParsedDocument): AcSectionRange[] {
  const lines = doc.source.split('\n');
  const ranges: AcSectionRange[] = [];
  for (const heading of doc.headings) {
    if (!AC_HEADING_RE.test(heading.text)) continue;
    const next = doc.headings.find((h) => h.depth <= heading.depth && h.line > heading.line);
    const toLine = Math.min(
      next ? next.line - 1 : lines.length,
      doc.collectionEndLine ?? lines.length,
    );
    ranges.push({ heading, fromLine: heading.line + 1, toLine });
  }
  return ranges;
}

/** P2-70.1: parse + splitCollection при collections.enabled — единый путь всех каналов. */
export function expandCollection(
  doc: ParsedDocument,
  config: {
    collections: { enabled: boolean };
    frontmatterFieldMap?: Record<string, string>;
    ids?: { prefixes?: IdPrefixMap };
  },
): ParsedDocument[] {
  if (config.collections.enabled && !doc.frontmatter?.id) {
    const parts = splitCollection(doc, {
      fieldMap: config.frontmatterFieldMap,
      prefixes: config.ids?.prefixes,
    });
    if (parts.length > 0) return parts;
  }
  return [doc];
}

/** P2-70.1: входы → документы с разворотом коллекций (единый путь всех каналов). */
export function docsOfInputs(
  inputs: { path: string; source: string }[],
  config: {
    collections: { enabled: boolean };
    frontmatterFieldMap?: Record<string, string>;
    ids?: { prefixes?: IdPrefixMap };
  },
): ParsedDocument[] {
  return inputs.flatMap((f) =>
    expandCollection(
      parseDocument(f.path, f.source, {
        fieldMap: config.frontmatterFieldMap,
        prefixes: config.ids?.prefixes,
      }),
      config,
    ),
  );
}

export function splitCollection(
  doc: ParsedDocument,
  opts?: { fieldMap?: Record<string, string>; prefixes?: IdPrefixMap },
): ParsedDocument[] {
  // P2-64.2 зафиксированная семантика: ID-секции — плоские сиблинги независимо от
  // глубины заголовка; вложенный `#### FR-02` внутри `### FR-01` начинает собственную
  // виртуальную секцию, а не остаётся частью родительской.
  const headingRe = headingIdRegex(opts?.prefixes ?? doc.idPrefixes);
  const sections = doc.headings.filter((h) => h.depth >= 2 && headingRe.test(h.text));
  if (sections.length === 0) return [];
  const lines = doc.source.split('\n');
  const out: ParsedDocument[] = [];
  sections.forEach((h, idx) => {
    const id = h.text.match(headingRe)?.[0];
    if (!id) return;
    const next = sections[idx + 1];
    // Граница секции: следующий ID-заголовок либо чужой заголовок, уводящий
    // иерархию выше подсекций этой секции. Подсекции в ZooTicket инвертированы
    // («## Критерии» внутри «### FR-01»), поэтому порог — глубина первого
    // собственного подсекционного заголовка, а не самой секции. P1-57: равный
    // секции по глубине не-ID заголовок (`### Произвольный раздел` после
    // `### FR-01`) — граница, а не часть секции (раньше поглощался целиком).
    const sectionLineSet = new Set(sections.map((s) => s.line));
    const upperBound = next ? next.line : lines.length + 1;
    const firstInner = doc.headings.find(
      (x) => x.line > h.line && x.line < upperBound && !sectionLineSet.has(x.line),
    );
    const shallowLimit = firstInner ? firstInner.depth : h.depth;
    let boundary = upperBound;
    for (const x of doc.headings) {
      if (x.line <= h.line) continue;
      if (x.line >= upperBound) break;
      if (x.depth < shallowLimit || x.depth === h.depth) {
        boundary = x.line;
        break;
      }
    }
    const endLine = boundary - 1;
    const fm = metaToFrontmatter(parseMetaTable(lines, h.line + 1, endLine), opts?.fieldMap);
    fm.id ??= id;
    fm.type ??= typeByIdPrefix(id, opts?.prefixes ?? doc.idPrefixes);
    if (!fm.title) fm.title = stripHeadingId(h.text, opts?.prefixes ?? doc.idPrefixes) || id;
    out.push({
      ...doc,
      path: `${doc.path}#${id}`,
      frontmatter: fm,
      frontmatterError: null,
      collectionSection: true,
      collectionEndLine: endLine,
      headings: doc.headings.filter((x) => x.line >= h.line && x.line <= endLine),
      segments: doc.segments.filter(
        (s) => s.range.start.line >= h.line && s.range.start.line <= endLine,
      ),
      links: doc.links.filter((l) => l.range.start.line >= h.line && l.range.start.line <= endLine),
      inlineRefs: (doc.inlineRefs ?? []).filter(
        (r) => r.range.start.line >= h.line && r.range.start.line <= endLine,
      ),
    });
  });
  return out;
}

/**
 * P2-116.1: разрезание большого .md/.adoc по заголовкам на части до `maxBytes`
 * ДО применения капа размера. Frontmatter исходного файла сохраняется в каждой
 * части; путь части получает суффикс `#chunk-N`, чтобы части не сливались.
 * Если заголовков нет или одна секция больше капа — жёсткая нарезка по строкам.
 */
export function splitLargeDocument(
  path: string,
  source: string,
  maxBytes: number,
): { path: string; source: string }[] {
  const buf = Buffer.from(source, 'utf8');
  if (buf.length <= maxBytes) return [{ path, source }];
  const lines = source.split('\n');
  // Отделяем frontmatter (--- ... ---) — он нужен каждой части для id/type/title/status.
  let fmEnd = -1;
  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i]?.trim() === '---') {
        fmEnd = i;
        break;
      }
    }
  }
  const frontmatter = fmEnd >= 0 ? `${lines.slice(0, fmEnd + 1).join('\n')}\n` : '';
  const bodyLines = fmEnd >= 0 ? lines.slice(fmEnd + 1) : lines;
  const headRe = /^\s*(?:#{1,6}\s|= {1,6}|={1,5}\s)/;
  const fmBytes = Buffer.byteLength(frontmatter, 'utf8');
  const cap = Math.max(256, maxBytes - fmBytes);
  const sections: string[][] = [];
  let current: string[] = [];
  for (const line of bodyLines) {
    if (headRe.test(line) && current.length > 0) {
      sections.push(current);
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) sections.push(current);

  const pieces: string[] = [];
  let acc = '';
  let accBytes = 0;
  const pushAcc = (): void => {
    if (acc.trim()) pieces.push(acc);
    acc = '';
    accBytes = 0;
  };
  for (const section of sections) {
    const text = `${section.join('\n')}\n`;
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > cap) {
      // Слишком длинная секция без подзаголовков: режем по строкам.
      pushAcc();
      let chunk = '';
      let chunkBytes = 0;
      for (const line of section) {
        const l = `${line}\n`;
        const lb = Buffer.byteLength(l, 'utf8');
        if (chunkBytes + lb > cap && chunk) {
          pieces.push(chunk);
          chunk = '';
          chunkBytes = 0;
        }
        chunk += l;
        chunkBytes += lb;
      }
      if (chunk) pieces.push(chunk);
      continue;
    }
    if (accBytes + bytes > cap && acc) pushAcc();
    acc += text;
    accBytes += bytes;
  }
  pushAcc();
  // Всегда минимум одна часть — даже если это лишь frontmatter/пустое тело.
  if (pieces.length === 0) pieces.push('');
  return pieces.map((piece, idx) => ({
    path: `${path}#chunk-${idx + 1}`,
    source: `${frontmatter}${piece}`,
  }));
}

/** P1-69: форматы, которые при превышении лимита разрезаются на `#chunk-N`, а не пропускаются. */
export function isSplittableDocPath(path: string): boolean {
  return /\.(?:md|adoc)$/i.test(path.split('#')[0] ?? path);
}

/**
 * P1-69: единое применение лимита размера документа во всех каналах (CLI/MCP/LSP).
 * Возвращает части документа; `null` — формат не режется и должен быть пропущен с `skippedLarge`.
 */
export function splitDocForLimit(
  path: string,
  source: string,
  maxBytes: number,
): { path: string; source: string }[] | null {
  if (Buffer.byteLength(source, 'utf8') <= maxBytes) return [{ path, source }];
  if (!isSplittableDocPath(path)) return null;
  return splitLargeDocument(path, source, maxBytes);
}

/** Кэш парсинга по хэшу содержимого (P2-3.1/F-02): LRU, не более 256 документов. */
const PARSE_CACHE_MAX = 256;
const parseCache = new Map<string, ParsedDocument>();

export function clearParseCache(): void {
  parseCache.clear();
}

/** P2-82: текущий размер parse-кэша (для doctor). */
export function parseCacheSize(): number {
  return parseCache.size;
}

export function parseDocument(
  path: string,
  source: string,
  opts?: { fieldMap?: Record<string, string>; prefixes?: IdPrefixMap },
): ParsedDocument {
  const fieldKey = opts?.fieldMap ? JSON.stringify(opts.fieldMap) : '';
  const prefixKey = opts?.prefixes ? JSON.stringify(opts.prefixes) : '';
  const cacheKey = `${path}\0${fieldKey}\0${prefixKey}\0${createHash('sha256').update(source).digest('hex')}`;
  const hit = parseCache.get(cacheKey);
  if (hit) {
    parseCache.delete(cacheKey);
    parseCache.set(cacheKey, hit);
    return hit;
  }
  const doc = parseDocumentUncached(path, source, opts);
  parseCache.set(cacheKey, doc);
  while (parseCache.size > PARSE_CACHE_MAX) {
    const oldest = parseCache.keys().next().value;
    if (oldest === undefined) break;
    parseCache.delete(oldest);
  }
  return doc;
}

/**
 * AsciiDoc → Markdown-подобный источник с сохранением строк (F-13):
 * заголовки `==` → `##`; блоки `----`/`....`/`////`, комментарии `//` и
 * атрибуты `:key:` маскируются пустыми строками (P2-62) — код и комментарии
 * не должны линтиться как проза, номера строк при этом не сдвигаются.
 */
export function adocToMarkdown(source: string): string {
  let blockDelim: string | undefined;
  return source
    .split('\n')
    .map((line) => {
      // CRLF (P1-30): `\r` в конце не даёт `(.*)$` сматчиться — снимаем и возвращаем обратно.
      const cr = line.endsWith('\r') ? '\r' : '';
      const clean = cr ? line.slice(0, -1) : line;
      const trimmed = clean.trim();
      if (blockDelim) {
        if (trimmed === blockDelim) blockDelim = undefined;
        return cr;
      }
      if (trimmed === '----' || trimmed === '....' || trimmed === '////') {
        blockDelim = trimmed;
        return cr;
      }
      if (trimmed.startsWith('//')) return cr;
      if (/^:[A-Za-z][\w-]*:(\s.*)?$/.test(trimmed)) return cr;
      const h = clean.match(/^(={1,6})\s+(.*)$/);
      if (h?.[1]) return `${'#'.repeat(h[1].length)} ${h[2] ?? ''}${cr}`;
      return line;
    })
    .join('\n');
}

function parseDocumentUncached(
  filePath: string,
  rawSource: string,
  opts?: { fieldMap?: Record<string, string>; prefixes?: IdPrefixMap },
): ParsedDocument {
  const path = filePath;
  const source = filePath.toLowerCase().endsWith('.adoc') ? adocToMarkdown(rawSource) : rawSource;
  const tree = processor.parse(source) as Root;
  const { fm, error } = parseFrontmatter(tree);
  const headings: HeadingRef[] = [];
  const segments: TextSegment[] = [];
  const links: LinkRef[] = [];
  const inlineRefs: { id: string; range: SourceRange }[] = [];

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as {
      type?: string;
      value?: string;
      url?: string;
      depth?: number;
      position?: { start: TextPosition; end: TextPosition };
      children?: unknown[];
    };
    if (n.type === 'heading') {
      const h = node as Heading;
      headings.push({
        depth: h.depth,
        text: descendantText(h).trim(),
        range: rangeOf(h),
        line: h.position?.start.line ?? 1,
      });
    } else if (n.type === 'text') {
      const t = node as Text;
      segments.push({ text: t.value, range: rangeOf(t) });
    } else if (n.type === 'link' && typeof n.url === 'string') {
      links.push({ url: (node as Link).url, range: rangeOf(node as Link) });
    } else if (n.type === 'inlineCode' && typeof n.value === 'string') {
      // P2-63: ID в inline-code — отдельный reference-поток (не в segments).
      const nodeRange = rangeOf(node as { position?: { start: TextPosition; end: TextPosition } });
      const codeRe = idTokenRegex(opts?.prefixes);
      for (const m of n.value.matchAll(codeRe)) {
        if (m.index === undefined) continue;
        const tmpSegment: TextSegment = { text: n.value, range: nodeRange };
        inlineRefs.push({ id: m[0], range: locateInSegment(tmpSegment, m.index, m[0].length) });
      }
    }
    // code/inlineCode не добавляем в segments: проверки не должны срабатывать на коде
    if (Array.isArray(n.children)) for (const child of n.children) walk(child);
  };
  walk(tree);

  const synthesized =
    fm === null && error === null
      ? synthesizeFrontmatter(source, headings, opts?.fieldMap, opts?.prefixes)
      : null;

  return {
    path,
    source,
    frontmatter: fm ?? synthesized,
    frontmatterError: error,
    tree,
    headings,
    segments,
    links,
    inlineRefs,
    ...(opts?.prefixes && Object.keys(opts.prefixes).length > 0
      ? { idPrefixes: opts.prefixes }
      : {}),
  };
}

/** Позиция индекса внутри текстового сегмента (сегмент может быть многострочным). */
export function locateInSegment(segment: TextSegment, index: number, length: number): SourceRange {
  const before = segment.text.slice(0, index);
  const newlines = before.split('\n').length - 1;
  const lastNl = before.lastIndexOf('\n');
  const start: TextPosition =
    newlines === 0
      ? { line: segment.range.start.line, column: segment.range.start.column + index }
      : { line: segment.range.start.line + newlines, column: index - lastNl };
  const matched = segment.text.slice(index, index + length);
  const mNewlines = matched.split('\n').length - 1;
  const mLastNl = matched.lastIndexOf('\n');
  const end: TextPosition =
    mNewlines === 0
      ? { line: start.line, column: start.column + length }
      : { line: start.line + mNewlines, column: length - mLastNl };
  return { start, end };
}

export function positionAtSourceIndex(source: string, index: number): TextPosition {
  const before = source.slice(0, index);
  const lines = before.split('\n');
  const line = lines.length;
  const column = (lines[line - 1]?.length ?? 0) + 1;
  return { line, column };
}

export function topRange(): SourceRange {
  return { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } };
}
