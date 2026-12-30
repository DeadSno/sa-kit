import { buildDoc, type ImportedMarkdownDoc } from './index.js';

/**
 * F-55.1: импорт HTML / Confluence storage format без внешних зависимостей.
 * Извлекает заголовки, абзацы, списки и таблицы; теги script/style/macros
 * отбрасываются, сущности декодируются, ID-секции (FR-001/US-001…) разводятся
 * по отдельным документам с провенансом строки.
 */

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)));
}

interface HtmlLine {
  kind: 'heading' | 'text';
  depth?: number;
  text: string;
}

/** Разбор HTML в последовательность строк (заголовки/текст/таблицы). */
export function extractHtmlLines(source: string): HtmlLine[] {
  const clean = source
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|head|ac:structured-macro|ac:image)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(script|style|ac:structured-macro|ac:image|br|hr|img)[^>]*\/?>/gi, ' ')
    .replace(
      /<\/?(?:span|div|font|strong|b|em|i|u|code|a|ac:link|ri:page|ri:attachment)[^>]*>/gi,
      '',
    );
  const out: HtmlLine[] = [];
  const blockRe = /<(h[1-6]|p|li|tr|td|th|caption)([^>]*)>([\s\S]*?)<\/\1>/gi;
  for (let m = blockRe.exec(clean); m !== null; m = blockRe.exec(clean)) {
    const tag = (m[1] ?? '').toLowerCase();
    const inner = decodeHtmlEntities(
      (m[3] ?? '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    if (!inner) continue;
    if (tag.startsWith('h')) {
      out.push({ kind: 'heading', depth: Number(tag.slice(1)), text: inner });
    } else if (tag === 'tr') {
      const cellMatches = [...(m[3] ?? '').matchAll(/<t[dh]([^>]*)>([\s\S]*?)<\/t[dh]>/gi)];
      const cells = cellMatches.map((c) =>
        decodeHtmlEntities(
          (c[2] ?? '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
        ),
      );
      if (cells.length > 0) out.push({ kind: 'text', text: `| ${cells.join(' | ')} |` });
    } else if (tag === 'td' || tag === 'th') {
      out.push({ kind: 'text', text: `| ${inner} |` });
    } else if (tag === 'li') {
      out.push({ kind: 'text', text: `- ${inner}` });
    } else {
      out.push({ kind: 'text', text: inner });
    }
  }
  // Если блочных тегов нет (голый текст в HTML) — берём весь очищенный текст.
  if (out.length === 0) {
    const plain = decodeHtmlEntities(
      clean
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    if (plain) out.push({ kind: 'text', text: plain });
  }
  return out;
}

/** Собрать Markdown-тело из извлечённых строк (таблицы объединяются по строкам tr). */
export function htmlLinesToMarkdown(lines: HtmlLine[]): string {
  const result: string[] = [];
  let cells: string[] = [];
  const flushCells = (): void => {
    if (cells.length === 0) return;
    const cleanCells = cells.map((c) =>
      c
        .replace(/^\s*\|\s*/, '')
        .replace(/\s*\|\s*$/, '')
        .trim(),
    );
    result.push(`| ${cleanCells.join(' | ')} |`);
    cells = [];
  };
  for (const line of lines) {
    if (line.kind === 'heading') {
      flushCells();
      result.push(`${'#'.repeat(Math.min(6, line.depth ?? 2))} ${line.text}`, '');
    } else if (line.text.startsWith('|') && line.text.endsWith('|')) {
      cells.push(line.text);
    } else {
      flushCells();
      result.push(line.text, '');
    }
  }
  flushCells();
  return result
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Импорт HTML / Confluence storage → документы требований с провенансом. */
export function importHtml(source: string, fileName = 'document.html'): ImportedMarkdownDoc[] {
  if (!/<[a-z!][\s\S]*>/i.test(source)) {
    throw new Error(`Не HTML ${fileName}: не найдено ни одного тега`);
  }
  const lines = extractHtmlLines(source);
  if (lines.length === 0) {
    throw new Error(`Не удалось извлечь текст из HTML ${fileName}`);
  }
  const idRe = /^(?:\d+(?:\.\d+)*\.?\s+)?((?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6})\b\s*(.*)$/;
  const heads = lines
    .map((line, idx) => ({
      idx,
      line,
      match: line.kind === 'heading' ? idRe.exec(line.text) : null,
    }))
    .filter((h) => h.match !== null);
  const used = new Set<string>();
  const normId = (raw: string): string => {
    let id = raw;
    let n = 1;
    while (used.has(id)) id = `${raw}-${++n}`;
    used.add(id);
    return id;
  };
  const docs: ImportedMarkdownDoc[] = [];
  if (heads.length > 0) {
    heads.forEach((head, i) => {
      const start = head.idx;
      const end = heads[i + 1]?.idx ?? lines.length;
      const rawId = head.match?.[1] ?? 'FR-001';
      const id = normId(rawId);
      const type = /^US-/.test(id)
        ? 'user-story'
        : /^UC-/.test(id)
          ? 'use-case'
          : /^NFR-/.test(id)
            ? 'nfr'
            : 'prd';
      const title = head.match?.[2]?.trim() || head.line.text;
      docs.push(
        buildDoc({
          id,
          type,
          title,
          body: htmlLinesToMarkdown(lines.slice(start + 1, end)),
          status: 'draft',
          provenance: `${fileName} (строки ${start + 1}–${end})`,
        }),
      );
    });
    return docs;
  }
  const title = lines.find((l) => l.kind === 'heading')?.text ?? fileName;
  return [
    buildDoc({
      id: normId('FR-001'),
      type: 'prd',
      title,
      body: htmlLinesToMarkdown(lines),
      status: 'draft',
      provenance: fileName,
    }),
  ];
}
