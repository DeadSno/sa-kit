import type { Heading, Link, Root, Text, Yaml } from 'mdast';
import { remark } from 'remark';
import remarkFrontmatter from 'remark-frontmatter';
import { parse as parseYaml } from 'yaml';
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

function rangeOf(node: { position?: { start: TextPosition; end: TextPosition } }): SourceRange {
  return node.position ?? { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } };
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

export function parseDocument(path: string, source: string): ParsedDocument {
  const tree = processor.parse(source) as Root;
  const { fm, error } = parseFrontmatter(tree);
  const headings: HeadingRef[] = [];
  const segments: TextSegment[] = [];
  const links: LinkRef[] = [];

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
    }
    // code/inlineCode не добавляем в segments: проверки не должны срабатывать на коде
    if (Array.isArray(n.children)) for (const child of n.children) walk(child);
  };
  walk(tree);

  return {
    path,
    source,
    frontmatter: fm,
    frontmatterError: error,
    tree,
    headings,
    segments,
    links,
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
