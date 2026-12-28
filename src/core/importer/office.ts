import { inflateRawSync } from 'node:zlib';

/**
 * F-35.2: минимальный читатель ZIP (DOCX/XLSX — это ZIP-контейнеры) без внешних
 * зависимостей: EOCD → central directory → local header, методы 0 (stored) и 8 (deflate).
 */
export function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // EOCD (0x06054b50) ищем с конца: комментарий архива до 65535 байт.
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 0xffff); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Не ZIP-архив: не найден конец central directory');
  const totalEntries = buffer.readUInt16LE(eocd + 10);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  let pos = cdOffset;
  for (let n = 0; n < totalEntries; n++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Повреждён central directory ZIP');
    }
    const flags = buffer.readUInt16LE(pos + 8);
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const nameStart = pos + 46;
    if (nameStart + nameLen > buffer.length) throw new Error('Повреждён central directory ZIP');
    const name = buffer
      .subarray(nameStart, nameStart + nameLen)
      .toString(flags & 0x800 ? 'utf8' : 'latin1')
      .replaceAll('\\', '/');
    pos = nameStart + nameLen + extraLen + commentLen;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      continue;
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) {
      try {
        data = inflateRawSync(compressed);
      } catch (err) {
        throw new Error(
          `Не удалось распаковать ${name}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else {
      throw new Error(`Неподдерживаемый метод сжатия ZIP (${method}) в ${name}`);
    }
    entries.set(name, data);
  }
  return entries;
}

export function decodeXmlEntities(s: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
  };
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const cp = Number.parseInt(code.slice(2), 16);
      try {
        return String.fromCodePoint(cp);
      } catch {
        return '\uFFFD';
      }
    }
    if (code.startsWith('#')) {
      const cp = Number.parseInt(code.slice(1), 10);
      try {
        return String.fromCodePoint(cp);
      } catch {
        return '\uFFFD';
      }
    }
    return named[code] ?? whole;
  });
}

function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (m[1]) out[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return out;
}

function textRuns(xml: string): string {
  let out = '';
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g;
  for (const m of xml.matchAll(re)) {
    if (m[0].startsWith('<w:tab')) out += '\t';
    else if (m[0].startsWith('<w:br')) out += '\n';
    else out += decodeXmlEntities(m[1] ?? '');
  }
  return out;
}

export interface DocxParagraph {
  style: string;
  text: string;
}

/** Параграфы word/document.xml со стилем (Heading1 и т.п.). */
export function extractDocxParagraphs(buffer: Buffer): DocxParagraph[] {
  const entries = readZipEntries(buffer);
  const doc = entries.get('word/document.xml');
  if (!doc) throw new Error('Не DOCX: отсутствует word/document.xml');
  const xml = doc.toString('utf8');
  const out: DocxParagraph[] = [];
  const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  for (const m of xml.matchAll(pRe)) {
    const inner = m[1] ?? '';
    const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(inner)?.[1] ?? '';
    const text = textRuns(inner).trim();
    if (!text) continue;
    out.push({ style, text });
  }
  return out;
}

export interface XlsxRow {
  sheet: string;
  rowNumber: number;
  cells: string[];
}

/** Строки всех листов XLSX (shared strings, inlineStr, числа/булевы). */
export function extractXlsxRows(buffer: Buffer): XlsxRow[] {
  const entries = readZipEntries(buffer);
  const sharedXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? '';
  const shared: string[] = [];
  for (const si of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    let text = '';
    for (const t of (si[1] ?? '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) {
      text += decodeXmlEntities(t[1] ?? '');
    }
    shared.push(text);
  }
  const workbookXml = entries.get('xl/workbook.xml')?.toString('utf8') ?? '';
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const relTargets = new Map<string, string>();
  for (const rel of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const a = attrsOf(rel[0]);
    if (a.Id && a.Target) relTargets.set(a.Id, a.Target);
  }
  const sheets: { name: string; path: string }[] = [];
  for (const s of workbookXml.matchAll(/<sheet\b[^>]*>/g)) {
    const a = attrsOf(s[0]);
    const id = a['r:id'];
    const target = id ? relTargets.get(id) : undefined;
    if (!a.name || !target) continue;
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    sheets.push({ name: a.name, path });
  }
  if (sheets.length === 0) {
    const fallback = entries.get('xl/worksheets/sheet1.xml');
    if (fallback) sheets.push({ name: 'Sheet1', path: 'xl/worksheets/sheet1.xml' });
  }
  const rows: XlsxRow[] = [];
  for (const sheet of sheets) {
    const xml = entries.get(sheet.path)?.toString('utf8');
    if (!xml) continue;
    for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const rowAttrs = attrsOf(rowMatch[1] ?? '');
      const rowNumber = Number(rowAttrs.r ?? 0) || rows.length + 1;
      const cells: string[] = [];
      for (const c of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ca = attrsOf(c[1] ?? '');
        const ref = ca.r ?? '';
        const colLetters = /^([A-Z]+)/.exec(ref)?.[1] ?? '';
        let col = 0;
        for (const ch of colLetters) col = col * 26 + (ch.charCodeAt(0) - 64);
        const idx = Math.max(0, col - 1);
        const inner = c[2] ?? '';
        let value = '';
        if (ca.t === 'inlineStr') {
          for (const t of inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) {
            value += decodeXmlEntities(t[1] ?? '');
          }
        } else {
          const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '';
          if (ca.t === 's') value = shared[Number(v)] ?? '';
          else if (ca.t === 'b') value = v === '1' ? 'true' : 'false';
          else value = decodeXmlEntities(v);
        }
        while (cells.length <= idx) cells.push('');
        cells[idx] = value.trim();
      }
      if (cells.some((x) => x !== '')) rows.push({ sheet: sheet.name, rowNumber, cells });
    }
  }
  return rows;
}
