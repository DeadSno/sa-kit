import { inflateRawSync } from 'node:zlib';

/** P2-103: кап на распакованный размер одной записи и суммарно по архиву (защита от ZIP-бомбы). */
const MAX_ZIP_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 64 * 1024 * 1024;

/**
 * F-35.2: минимальный читатель ZIP (DOCX/XLSX — это ZIP-контейнеры) без внешних
 * зависимостей: EOCD → central directory → local header, методы 0 (stored) и 8 (deflate).
 */
export function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let totalUnpacked = 0;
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
    if (dataStart > buffer.length) throw new Error(`Повреждён локальный заголовок ZIP в ${name}`);
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    let data: Buffer;
    if (method === 0) {
      if (compressed.length > MAX_ZIP_ENTRY_BYTES) {
        throw new Error(
          `ZIP: запись ${name} превысила лимит распакованных данных ZIP (max ${MAX_ZIP_ENTRY_BYTES})`,
        );
      }
      data = Buffer.from(compressed);
    } else if (method === 8) {
      try {
        data = inflateRawSync(compressed, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // Node при превышении maxOutputLength/лимита Buffer сообщает об отказе создать буфер —
        // переводим это в понятную ошибку о лимите распаковки, а не внутренний ERR_BUFFER_TOO_LARGE.
        if (/larger than|maxOutputLength|buffer too large/i.test(msg)) {
          throw new Error(
            `ZIP: запись ${name} превысила лимит распакованных данных ZIP (max ${MAX_ZIP_ENTRY_BYTES})`,
          );
        }
        throw new Error(`Не удалось распаковать ${name}: ${msg}`);
      }
    } else {
      throw new Error(`Неподдерживаемый метод сжатия ZIP (${method}) в ${name}`);
    }
    totalUnpacked += data.length;
    if (totalUnpacked > MAX_ZIP_TOTAL_BYTES) {
      throw new Error(
        `ZIP: суммарный распакованный размер превысил лимит ${MAX_ZIP_TOTAL_BYTES} байт`,
      );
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

const CRC_TABLE: number[] = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * F-35.2: минимальный ZIP-writer (stored, без сжатия) — обратная сторона
 * readZipEntries, нужен экспорту трассировки в XLSX без внешних зависимостей.
 */
export function writeZipEntries(entries: Iterable<[string, Buffer | string]>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  // Фиксированная дата 2024-01-01 в DOS-формате: воспроизводимый вывод.
  const dosDate = ((2024 - 1980) << 9) | (1 << 5) | 1;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const crc = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt16LE(0, 10);
    c.writeUInt16LE(0, 12);
    c.writeUInt16LE(dosDate, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(body.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  const total = central.length / 2; // по два буфера (запись + имя) на каждую запись
  eocd.writeUInt16LE(total, 8);
  eocd.writeUInt16LE(total, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, eocd]);
}

function escapeXmlText(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function columnLetters(index1: number): string {
  let n = index1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export interface XlsxSheetInput {
  name: string;
  rows: (string | number)[][];
}

/**
 * F-35.2: минимальный XLSX-writer (inlineStr-строки, без sharedStrings) для
 * экспорта трассировки/обратной связи покрытия; читается и нашим
 * extractXlsxRows, и обычными табличными редакторами.
 */
export function buildXlsxWorkbook(sheets: XlsxSheetInput[]): Buffer {
  if (sheets.length === 0) throw new Error('XLSX: нужен хотя бы один лист');
  const usedNames = new Set<string>();
  const prepared = sheets.map((sheet, idx) => {
    const name = sheet.name.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || `Sheet${idx + 1}`;
    let dedup = name;
    let suffix = 2;
    while (usedNames.has(dedup)) {
      dedup = `${name.slice(0, 28)}_${suffix}`;
      suffix++;
    }
    usedNames.add(dedup);
    const rowXml = sheet.rows
      .map((row, rIdx) => {
        const cells = row
          .map((cell, cIdx) => {
            const ref = `${columnLetters(cIdx + 1)}${rIdx + 1}`;
            if (typeof cell === 'number') {
              return Number.isFinite(cell) ? `<c r="${ref}"><v>${cell}</v></c>` : '';
            }
            if (cell === '') return '';
            return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXmlText(cell)}</t></is></c>`;
          })
          .filter(Boolean)
          .join('');
        return `<row r="${rIdx + 1}">${cells}</row>`;
      })
      .join('');
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;
    return { name: dedup, xml };
  });
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${prepared.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${prepared.map((s, i) => `<sheet name="${escapeXmlText(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${prepared.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`;
  return writeZipEntries([
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rootRels],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', workbookRels],
    ...prepared.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s.xml] as [string, string]),
  ]);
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
