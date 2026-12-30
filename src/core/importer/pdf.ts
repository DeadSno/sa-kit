import { inflateRawSync, inflateSync } from 'node:zlib';

/**
 * F-35.2: минимальный ридер PDF без внешних зависимостей (аналогично ZIP-ридеру
 * DOCX/XLSX в office.ts). Поддерживается: потоки без фильтра, FlateDecode,
 * ASCII85Decode, ASCIIHexDecode и RunLengthDecode (в т.ч. цепочки, PNG-предиктор),
 * текстовые операторы Tj/TJ/'/" с позиционированием Td/TD/Tm/T*, literal- и
 * hex-строки, кодировка WinAnsi, UTF-16BE (BOM и эвристика) и ToUnicode-CMap
 * (bfchar/bfrange, 1- и 2-байтные коды) для внедренных шрифтов. Порядок страниц
 * — по /Pages→/Kids; если каталог не разобран, потоки берутся по порядку в файле.
 * Не поддерживается: зашифрованные PDF (явная ошибка), сканы без текстового
 * слоя и шрифты без ToUnicode с произвольной кодировкой (для них — WinAnsi).
 */

export interface PdfLine {
  text: string;
  page: number;
}

/**
 * P2-115: качество декодирования текстового слоя PDF. WinAnsi без ToUnicode
 * даёт mojibake латиницей (не \uFFFD), поэтому качество считается по доле
 * символов из fallback и replacement-символов, а не только по \uFFFD.
 */
export interface PdfDecodeQuality {
  /** Всего символов извлечённого текста. */
  totalChars: number;
  /** Символы, декодированные WinAnsi-fallback без ToUnicode. */
  winAnsiChars: number;
  /** Replacement-символы \uFFFD (промах ToUnicode). */
  replacementChars: number;
  /** Доля "(winAnsiChars + replacementChars) / totalChars", 0..1. */
  riskyRatio: number;
}

interface PdfStream {
  objNum: number;
  dict: string;
  raw: Buffer;
}

interface CMap {
  one: Map<number, string>;
  two: Map<number, string>;
}

interface FontInfo {
  isType0: boolean;
  toUnicodeObj?: number;
  descendants: number[];
}

// CP1252 для диапазона 0x80–0x9F (остальные байты WinAnsi совпадают с Latin-1).
const WINANSI_HIGH: Record<number, number> = {
  128: 0x20ac,
  130: 0x201a,
  131: 0x0192,
  132: 0x201e,
  133: 0x2026,
  134: 0x2020,
  135: 0x2021,
  136: 0x02c6,
  137: 0x2030,
  138: 0x0160,
  139: 0x2039,
  140: 0x0152,
  142: 0x017d,
  145: 0x2018,
  146: 0x2019,
  147: 0x201c,
  148: 0x201d,
  149: 0x2022,
  150: 0x2013,
  151: 0x2014,
  152: 0x02dc,
  153: 0x2122,
  154: 0x0161,
  155: 0x203a,
  156: 0x0153,
  158: 0x017e,
  159: 0x0178,
};

/** Убирает управляющие символы, кроме табуляции/переводов строк (их обработает \s+). */
function stripControlChars(s: string): string {
  return [...s]
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return !(cp <= 0x1f && cp !== 9 && cp !== 10 && cp !== 13) && cp !== 0x7f;
    })
    .join('');
}

function decodeWinAnsi(bytes: Buffer): string {
  let out = '';
  for (const b of bytes) {
    const cp = b >= 0x80 && b <= 0x9f ? (WINANSI_HIGH[b] ?? b) : b;
    out += String.fromCodePoint(cp);
  }
  return out;
}

function decodeUtf16Be(bytes: Buffer, offset = 0): string {
  let out = '';
  for (let i = offset; i + 1 < bytes.length; i += 2) {
    const cu = bytes.readUInt16BE(i);
    if (cu >= 0xd800 && cu <= 0xdbff && i + 3 < bytes.length) {
      const lo = bytes.readUInt16BE(i + 2);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        out += String.fromCodePoint(0x10000 + ((cu - 0xd800) << 10) + (lo - 0xdc00));
        i += 2;
        continue;
      }
    }
    out += String.fromCharCode(cu);
  }
  return out;
}

function hexToBytes(hex: string): Buffer {
  const clean = hex.replace(/\s+/g, '');
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  return Buffer.from(padded, 'hex');
}

/** Значение ToUnicode — UTF-16BE hex (или один байт WinAnsi для 1-байтных dst). */
function decodeCMapDst(hex: string): string {
  const bytes = hexToBytes(hex);
  if (bytes.length === 0) return '';
  if (bytes.length === 1) return decodeWinAnsi(bytes);
  return decodeUtf16Be(bytes);
}

function parseCMap(text: string): CMap {
  const cmap: CMap = { one: new Map(), two: new Map() };
  const put = (srcHex: string, dst: string): void => {
    const src = hexToBytes(srcHex);
    if (src.length === 1) cmap.one.set(src[0] ?? 0, dst);
    else if (src.length === 2) cmap.two.set(src.readUInt16BE(0), dst);
  };
  const hexTokens = (s: string): string[] =>
    [...s.matchAll(/<([0-9A-Fa-f\s]+)>/g)].map((m) => (m[1] ?? '').replace(/\s+/g, ''));

  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    const hexes = hexTokens(block[1] ?? '');
    for (let i = 0; i + 1 < hexes.length; i += 2) {
      put(hexes[i] ?? '', decodeCMapDst(hexes[i + 1] ?? ''));
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1] ?? '';
    // Форма с массивом: <lo> <hi> [<d1> <d2> …]
    const arrayRe = /<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*\[([^\]]*)\]/g;
    for (const m of body.matchAll(arrayRe)) {
      const loBytes = hexToBytes(m[1] ?? '');
      const lo = loBytes.length === 2 ? loBytes.readUInt16BE(0) : (loBytes[0] ?? 0);
      const dsts = hexTokens(m[3] ?? '');
      dsts.forEach((d, i) => {
        put(
          (lo + i).toString(16).padStart((m[1] ?? '').replace(/\s+/g, '').length, '0'),
          decodeCMapDst(d),
        );
      });
    }
    const rest = body.replace(arrayRe, '');
    const hexes = hexTokens(rest);
    for (let i = 0; i + 2 < hexes.length; i += 3) {
      const loHex = hexes[i] ?? '';
      const loBytes = hexToBytes(loHex);
      const hiBytes = hexToBytes(hexes[i + 1] ?? '');
      const lo = loBytes.length === 2 ? loBytes.readUInt16BE(0) : (loBytes[0] ?? 0);
      const hi = hiBytes.length === 2 ? hiBytes.readUInt16BE(0) : (hiBytes[0] ?? 0);
      const dst = decodeCMapDst(hexes[i + 2] ?? '');
      if (!dst || hi < lo || hi - lo > 0x10000) continue;
      const chars = [...dst];
      const last = chars[chars.length - 1];
      if (last === undefined) continue;
      const prefix = chars.slice(0, -1).join('');
      const lastCp = last.codePointAt(0) ?? 0;
      for (let code = lo; code <= hi; code++) {
        put(
          code.toString(16).padStart(loHex.length, '0'),
          `${prefix}${String.fromCodePoint(lastCp + (code - lo))}`,
        );
      }
    }
  }
  return cmap;
}

function collectStreams(buffer: Buffer, latin: string): PdfStream[] {
  const streams: PdfStream[] = [];
  let from = 0;
  for (;;) {
    const pos = buffer.indexOf('stream', from, 'latin1');
    if (pos < 0) break;
    from = pos + 6;
    // Пропускаем «stream» внутри endstream и служебные совпадения без EOL после.
    if (latin.slice(pos - 3, pos) === 'end') continue;
    const after = latin[pos + 6];
    if (after !== '\n' && after !== '\r') continue;
    const dataStart = after === '\r' && latin[pos + 7] === '\n' ? pos + 8 : pos + 7;
    const endIdx = buffer.indexOf('endstream', dataStart, 'latin1');
    if (endIdx < 0) break;
    const prefix = latin.slice(Math.max(0, pos - 4096), pos);
    const objMatch = [...prefix.matchAll(/(\d+)\s+\d+\s+obj\b/g)].at(-1);
    const objNum = objMatch?.[1] ? Number(objMatch[1]) : -1;
    const dict = objMatch
      ? prefix.slice((objMatch.index ?? 0) + (objMatch[0]?.length ?? 0))
      : prefix;
    // Прямая /Length предпочтительнее поиска endstream (бинарные данные могут
    // случайно содержать «endstream»), но только если после данных он и правда есть.
    let dataEnd = -1;
    const lenMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    if (lenMatch?.[1]) {
      const len = Number(lenMatch[1]);
      const candidate = dataStart + len;
      if (candidate <= endIdx && latin.slice(candidate, candidate + 24).includes('endstream')) {
        dataEnd = candidate;
      }
    }
    if (dataEnd < 0) {
      dataEnd = endIdx;
      // Один завершающий EOL перед endstream не является частью данных.
      if (latin[dataEnd - 1] === '\n' && latin[dataEnd - 2] === '\r') dataEnd -= 2;
      else if (latin[dataEnd - 1] === '\n' || latin[dataEnd - 1] === '\r') dataEnd -= 1;
    }
    streams.push({ objNum, dict, raw: Buffer.from(buffer.subarray(dataStart, dataEnd)) });
    from = endIdx + 9;
  }
  return streams;
}

function decodeAscii85(data: Buffer): Buffer {
  const out: number[] = [];
  const emit = (group: number[], count: number): void => {
    const padded = [...group];
    while (padded.length < 5) padded.push(117); // 'u' — паддинг неполной группы
    let value = 0;
    for (let i = 0; i < 5; i++) value = value * 85 + ((padded[i] ?? 117) - 33);
    out.push(
      ...[(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff].slice(
        0,
        count,
      ),
    );
  };
  let group: number[] = [];
  let started = false;
  for (let idx = 0; idx < data.length; idx++) {
    const b = data[idx] ?? 0;
    const ch = String.fromCharCode(b);
    if (!started) {
      if (/\s/.test(ch)) continue;
      started = true;
      // Маркер <~ допустим в самом начале; сам '<' внутри данных — валидный символ.
      if (ch === '<' && data[idx + 1] === 126) {
        idx++;
        continue;
      }
    }
    if (/\s/.test(ch)) continue;
    if (ch === '~') break;
    if (ch === 'z' && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    if (b < 33 || b > 117) continue;
    group.push(b);
    if (group.length === 5) {
      emit(group, 4);
      group = [];
    }
  }
  if (group.length >= 2) emit(group, group.length - 1);
  return Buffer.from(out);
}

function decodeAsciiHex(data: Buffer): Buffer {
  let hex = '';
  for (const b of data) {
    const ch = String.fromCharCode(b);
    if (ch === '>') break;
    if (/[0-9A-Fa-f]/.test(ch)) hex += ch;
  }
  return hexToBytes(hex);
}

function decodeRunLength(data: Buffer): Buffer {
  const out: number[] = [];
  for (let i = 0; i < data.length; i++) {
    const len = data[i] ?? 0;
    if (len === 128) break;
    if (len <= 127) {
      for (let j = 0; j <= len && i + 1 + j < data.length; j++) out.push(data[i + 1 + j] ?? 0);
      i += len + 1;
    } else {
      const value = data[i + 1] ?? 0;
      for (let j = 0; j < 257 - len; j++) out.push(value);
      i++;
    }
  }
  return Buffer.from(out);
}

/** PNG-предиктор после FlateDecode (DecodeParms /Predictor ≥ 10, 8 бит/компоненту). */
function undoPngPredictor(data: Buffer, dict: string): Buffer {
  const predictor = Number(/\/Predictor\s+(\d+)/.exec(dict)?.[1] ?? 1);
  if (predictor < 10) return data;
  const columns = Number(/\/Columns\s+(\d+)/.exec(dict)?.[1] ?? 1);
  const colors = Number(/\/Colors\s+(\d+)/.exec(dict)?.[1] ?? 1);
  const bpc = Number(/\/BitsPerComponent\s+(\d+)/.exec(dict)?.[1] ?? 8);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowBytes = Math.ceil((columns * colors * bpc) / 8);
  const stride = rowBytes + 1;
  const out: number[] = [];
  let prevRow: number[] = new Array(rowBytes).fill(0);
  for (let i = 0; i + stride <= data.length; i += stride) {
    const filter = data[i] ?? 0;
    const row = [...data.subarray(i + 1, i + stride)];
    for (let j = 0; j < row.length; j++) {
      const a = j - bpp >= 0 ? (row[j - bpp] ?? 0) : 0;
      const b = prevRow[j] ?? 0;
      const c = j - bpp >= 0 ? (prevRow[j - bpp] ?? 0) : 0;
      let delta = row[j] ?? 0;
      if (filter === 1) delta += a;
      else if (filter === 2) delta += b;
      else if (filter === 3) delta += Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        delta += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[j] = delta & 0xff;
    }
    out.push(...row);
    prevRow = row;
  }
  return Buffer.from(out);
}

function decodeStream(stream: PdfStream): { text: string | null; failed: boolean } {
  const filterMatch = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(stream.dict);
  if (!filterMatch?.[1]) return { text: stream.raw.toString('latin1'), failed: false };
  const filters = [...filterMatch[1].matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1] ?? '');
  let data: Buffer = stream.raw;
  try {
    for (const filter of filters) {
      if (filter === 'FlateDecode' || filter === 'Fl') {
        try {
          data = inflateSync(data);
        } catch {
          data = inflateRawSync(data);
        }
        data = undoPngPredictor(data, stream.dict);
      } else if (filter === 'ASCII85Decode' || filter === 'A85') {
        data = decodeAscii85(data);
      } else if (filter === 'ASCIIHexDecode' || filter === 'AHx') {
        data = decodeAsciiHex(data);
      } else if (filter === 'RunLengthDecode' || filter === 'RL') {
        data = decodeRunLength(data);
      } else {
        return { text: null, failed: true };
      }
    }
  } catch {
    return { text: null, failed: true };
  }
  return { text: data.toString('latin1'), failed: false };
}

function parseObjectDicts(latin: string): Map<number, string> {
  const objects = new Map<number, string>();
  for (const m of latin.matchAll(/(\d+)\s+\d+\s+obj\b/g)) {
    const num = Number(m[1]);
    const start = (m.index ?? 0) + (m[0]?.length ?? 0);
    const endObj = latin.indexOf('endobj', start);
    const streamIdx = latin.indexOf('\nstream', start);
    const endCandidates = [endObj, streamIdx].filter((i) => i >= 0);
    const end = endCandidates.length > 0 ? Math.min(...endCandidates) : latin.length;
    objects.set(num, latin.slice(start, end));
  }
  return objects;
}

function refsOf(dict: string, key: string): number[] {
  const m = /\/Keys\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(dict.replace(`/${key}`, '/Keys'));
  if (!m?.[1]) return [];
  return [...m[1].matchAll(/(\d+)\s+\d+\s+R/g)].map((r) => Number(r[1]));
}

function fontInfoOf(dict: string | undefined): FontInfo | null {
  if (!dict) return null;
  const isFont =
    /\/Type\s*\/Font\b/.test(dict) ||
    /\/(Type0|TrueType|Type1|MMType1|CIDFontType0|CIDFontType2)\b/.test(dict);
  if (!isFont) return null;
  return {
    isType0: /\/Subtype\s*\/Type0\b/.test(dict),
    toUnicodeObj: /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(dict)?.[1]
      ? Number(/\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(dict)?.[1])
      : undefined,
    descendants: refsOf(dict, 'DescendantFonts'),
  };
}

type Token =
  | { kind: 'string'; bytes: Buffer }
  | { kind: 'number'; value: number }
  | { kind: 'name'; value: string }
  | { kind: 'array'; items: Token[] }
  | { kind: 'op'; value: string }
  | { kind: 'other' };

const DELIMITERS = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);

function tokenizeContent(s: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const skipWs = (): void => {
    while (i < s.length) {
      const ch = s[i] ?? '';
      if (ch === '%') {
        while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++;
      } else if (/\s/.test(ch)) {
        i++;
      } else break;
    }
  };
  const parseLiteral = (): Buffer => {
    const bytes: number[] = [];
    let depth = 1;
    i++; // открывающая '('
    while (i < s.length && depth > 0) {
      const ch = s[i] ?? '';
      const code = ch.charCodeAt(0);
      if (ch === '\\') {
        const next = s[i + 1] ?? '';
        if (/[0-7]/.test(next)) {
          let octal = '';
          let j = i + 1;
          while (j < s.length && octal.length < 3 && /[0-7]/.test(s[j] ?? '')) {
            octal += s[j];
            j++;
          }
          bytes.push(Number.parseInt(octal, 8) & 0xff);
          i = j;
          continue;
        }
        i += 2;
        if (next === 'n') bytes.push(10);
        else if (next === 'r') bytes.push(13);
        else if (next === 't') bytes.push(9);
        else if (next === 'b') bytes.push(8);
        else if (next === 'f') bytes.push(12);
        else if (next === '(' || next === ')' || next === '\\') bytes.push(next.charCodeAt(0));
        else if (next === '\r' || next === '\n') {
          if (next === '\r' && s[i] === '\n') i++; // продолжение строки: пара CRLF целиком
        } else if (next) bytes.push(next.charCodeAt(0) & 0xff);
        continue;
      }
      i++;
      if (ch === '(') {
        depth++;
        bytes.push(code & 0xff);
      } else if (ch === ')') {
        depth--;
        if (depth > 0) bytes.push(code & 0xff);
      } else bytes.push(code & 0xff);
    }
    return Buffer.from(bytes);
  };
  const parseHex = (): Buffer => {
    i++; // '<'
    let hex = '';
    while (i < s.length && s[i] !== '>') {
      const ch = s[i] ?? '';
      if (/[0-9A-Fa-f]/.test(ch)) hex += ch;
      i++;
    }
    i++; // '>'
    return hexToBytes(hex);
  };
  const parseInto = (out: Token[], inArray: boolean): void => {
    for (;;) {
      skipWs();
      if (i >= s.length) return;
      const ch = s[i] ?? '';
      if (ch === ']') {
        i++;
        if (inArray) return;
        out.push({ kind: 'other' });
        continue;
      }
      if (ch === '(') {
        out.push({ kind: 'string', bytes: parseLiteral() });
      } else if (ch === '<') {
        if (s[i + 1] === '<') {
          // Словарь в контент-потоке (marked content): пропускаем целиком.
          let depth = 0;
          while (i < s.length) {
            if (s[i] === '<' && s[i + 1] === '<') depth++;
            else if (s[i] === '>' && s[i + 1] === '>') {
              depth--;
              i += 2;
              if (depth <= 0) break;
              continue;
            }
            i++;
          }
          out.push({ kind: 'other' });
        } else {
          out.push({ kind: 'string', bytes: parseHex() });
        }
      } else if (ch === '[') {
        const items: Token[] = [];
        i++;
        parseInto(items, true);
        out.push({ kind: 'array', items });
      } else if (ch === '/') {
        i++;
        let name = '';
        while (i < s.length && !/\s/.test(s[i] ?? '') && !DELIMITERS.has(s[i] ?? '')) {
          name += s[i];
          i++;
        }
        out.push({ kind: 'name', value: name });
      } else {
        let word = '';
        while (i < s.length && !/\s/.test(s[i] ?? '') && !DELIMITERS.has(s[i] ?? '')) {
          word += s[i];
          i++;
        }
        if (!word) {
          i++; // одиночный разделитель (')', '{' и т.п.)
          out.push({ kind: 'other' });
        } else if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
          out.push({ kind: 'number', value: Number(word) });
        } else if (word === 'true' || word === 'false' || word === 'null') {
          out.push({ kind: 'other' });
        } else {
          out.push({ kind: 'op', value: word });
        }
      }
    }
  };
  parseInto(tokens, false);
  return tokens;
}

function decodeStringBytes(
  bytes: Buffer,
  font: FontInfo | undefined,
  cmapOf: (f: FontInfo) => CMap,
  global: CMap,
  quality?: PdfDecodeQuality,
): string {
  const track = (out: string, winAnsiChars = 0): string => {
    if (quality) {
      quality.totalChars += out.length;
      quality.winAnsiChars += winAnsiChars;
      for (const ch of out) if (ch === '\uFFFD') quality.replacementChars++;
    }
    return out;
  };
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const decoded = decodeUtf16Be(bytes.subarray(2));
    return track(decoded.length > 0 ? `\uFEFF${decoded}` : '');
  }
  const local = font ? cmapOf(font) : undefined;
  const cmap = local && (local.one.size > 0 || local.two.size > 0) ? local : global;
  const useTwo =
    font?.isType0 === true || (cmap.two.size > 0 && bytes.length >= 2 && bytes.length % 2 === 0);
  if (useTwo && cmap.two.size > 0) {
    let out = '';
    let hits = 0;
    const pairs = bytes.length / 2;
    for (let p = 0; p < pairs; p++) {
      const code = bytes.readUInt16BE(p * 2);
      const mapped = cmap.two.get(code);
      if (mapped !== undefined) hits++;
      out += mapped ?? '\uFFFD';
    }
    if (hits >= Math.ceil(pairs / 2)) return track(out);
    // Не похоже на этот CMap — пробуем дальше как однобайтный текст.
  }
  if (cmap.one.size > 0) {
    let hits = 0;
    for (const b of bytes) if (cmap.one.has(b)) hits++;
    if (hits >= Math.ceil(bytes.length / 2)) {
      let out = '';
      let fallback = 0;
      for (const b of bytes) {
        const mapped = cmap.one.get(b);
        if (mapped !== undefined) out += mapped;
        else {
          out += decodeWinAnsi(Buffer.from([b]));
          // Риск mojibake — только для не-ASCII байтов: WinAnsi-латиница (0x00–0x7F)
          // совпадает с UTF-8 и не искажается.
          if (b >= 0x80) fallback++;
        }
      }
      return track(out, fallback);
    }
  }
  // Эвристика UTF-16BE без BOM: старшие байты почти везде нули.
  if (bytes.length >= 4 && bytes.length % 2 === 0) {
    let zeroHigh = 0;
    for (let p = 0; p < bytes.length; p += 2) if (bytes[p] === 0) zeroHigh++;
    if (zeroHigh >= Math.ceil(bytes.length / 2) - 1 && zeroHigh > 0) {
      const decoded = decodeUtf16Be(bytes);
      if (/^[\u0020-\u007e\u00a0-\u024f\u0400-\u04ff\s]+$/.test(decoded)) return track(decoded);
    }
  }
  // P2-115: без ToUnicode — WinAnsi-фолбэк; рискуют только не-ASCII байты.
  let nonAscii = 0;
  for (const b of bytes) if (b >= 0x80) nonAscii++;
  return track(decodeWinAnsi(bytes), nonAscii);
}

/** Строки одного контент-потока: операторы показа текста, разрывы Td/Tm/T-star/ET. */
function extractLinesFromContent(
  content: string,
  page: number,
  fontsByName: Map<string, FontInfo>,
  cmapOf: (f: FontInfo) => CMap,
  global: CMap,
  quality?: PdfDecodeQuality,
): PdfLine[] {
  const lines: PdfLine[] = [];
  let current = '';
  let currentFont: string | undefined;
  let lastY: number | null = null;
  const flush = (): void => {
    const text = stripControlChars(current).replace(/\s+/g, ' ').trim();
    if (text) lines.push({ text, page });
    current = '';
  };
  const appendDecoded = (raw: string): void => {
    const parts = raw.split(/\r\n|\r|\n/);
    parts.forEach((part, idx) => {
      if (idx > 0) flush();
      current += stripControlChars(part);
    });
  };
  const showBytes = (bytes: Buffer): void => {
    const font = currentFont ? fontsByName.get(currentFont) : undefined;
    appendDecoded(decodeStringBytes(bytes, font, cmapOf, global, quality).replace(/^\uFEFF/, ''));
  };
  const lastString = (stack: Token[]): Buffer | undefined => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const t = stack[i];
      if (t?.kind === 'string') return t.bytes;
    }
    return undefined;
  };
  const numbers = (stack: Token[]): number[] =>
    stack.flatMap((t) => (t.kind === 'number' ? [t.value] : []));

  const stack: Token[] = [];
  for (const token of tokenizeContent(content)) {
    if (token.kind !== 'op') {
      stack.push(token);
      continue;
    }
    const op = token.value;
    if (op === 'Tj' || op === "'") {
      if (op === "'") flush();
      const bytes = lastString(stack);
      if (bytes) showBytes(bytes);
    } else if (op === '"') {
      flush();
      const bytes = lastString(stack);
      if (bytes) showBytes(bytes);
    } else if (op === 'TJ') {
      const arr = [...stack].reverse().find((t) => t.kind === 'array');
      if (arr?.kind === 'array') {
        for (const item of arr.items) {
          if (item.kind === 'string') showBytes(item.bytes);
          else if (
            item.kind === 'number' &&
            item.value <= -150 &&
            current &&
            !/\s$/.test(current)
          ) {
            current += ' ';
          }
        }
      }
    } else if (op === 'Tf') {
      const name = [...stack].reverse().find((t) => t.kind === 'name');
      if (name?.kind === 'name') currentFont = name.value;
    } else if (op === 'Td' || op === 'TD') {
      const nums = numbers(stack);
      const ty = nums[nums.length - 1] ?? 0;
      const tx = nums[nums.length - 2] ?? 0;
      if (Math.abs(ty) > 0.01) flush();
      else if (current.trim() && tx >= 1 && !/\s$/.test(current)) current += ' ';
    } else if (op === 'Tm') {
      const nums = numbers(stack);
      const y = nums[nums.length - 1];
      if (y !== undefined && lastY !== null && Math.abs(y - lastY) > 0.5) flush();
      if (y !== undefined) lastY = y;
    } else if (op === 'T*') {
      flush();
    } else if (op === 'ET') {
      flush();
      lastY = null;
    } else if (op === 'BT') {
      lastY = null;
    }
    stack.length = 0;
  }
  flush();
  return lines;
}

/** Текстовые строки PDF в порядке страниц (`/Pages`→`/Kids`, иначе порядок в файле). */
/**
 * P2-115.3: внешний адаптер текста (OCR/pdf.js/qpdf) как opt-in хук.
 * Возвращает текст или null, если адаптер недоступен/не дал результата;
 * ядро без внешних зависимостей — вызывающий код (CLI) передаёт команду.
 */
export type PdfExternalTextHook = (buffer: Buffer) => string | null;

export function extractPdfLines(
  buffer: Buffer,
  quality?: PdfDecodeQuality,
  externalHook?: PdfExternalTextHook,
): PdfLine[] {
  const head = buffer.subarray(0, 1024).toString('latin1');
  if (!head.includes('%PDF-')) throw new Error('Не PDF: отсутствует заголовок %PDF-');
  const latin = buffer.toString('latin1');
  if (/\/Encrypt(\s|<<|\d)/.test(latin)) {
    throw new Error(
      'Зашифрованный PDF не поддерживается: импорт требует открытого текстового слоя',
    );
  }
  const streams = collectStreams(buffer, latin);
  const objects = parseObjectDicts(latin);

  let failedStreams = 0;
  const decodedByObj = new Map<number, string>();
  const decodedInOrder: string[] = [];
  for (const stream of streams) {
    // Шрифтовые программы и картинки не тексты; ObjStm/XRef тоже не контент.
    if (/\/FontFile/.test(stream.dict) || /\/Subtype\s*\/Image\b/.test(stream.dict)) continue;
    const { text, failed } = decodeStream(stream);
    if (failed) failedStreams++;
    if (text === null) continue;
    decodedInOrder.push(text);
    if (stream.objNum >= 0 && !decodedByObj.has(stream.objNum))
      decodedByObj.set(stream.objNum, text);
  }

  const cmapCache = new Map<number, CMap>();
  const cmapOfStream = (objNum: number): CMap => {
    const cached = cmapCache.get(objNum);
    if (cached) return cached;
    const text = decodedByObj.get(objNum);
    const cmap = text ? parseCMap(text) : { one: new Map(), two: new Map() };
    cmapCache.set(objNum, cmap);
    return cmap;
  };
  const global: CMap = { one: new Map(), two: new Map() };
  for (const text of decodedInOrder) {
    if (!/beginbf/.test(text)) continue;
    const part = parseCMap(text);
    for (const [k, v] of part.one) global.one.set(k, v);
    for (const [k, v] of part.two) global.two.set(k, v);
  }
  const cmapOfFont = (font: FontInfo): CMap => {
    let cmap: CMap | undefined;
    const fromObj = (n: number): CMap | undefined => {
      if (n < 0) return undefined;
      const c = cmapOfStream(n);
      return c.one.size > 0 || c.two.size > 0 ? c : undefined;
    };
    if (font.toUnicodeObj !== undefined) cmap = fromObj(font.toUnicodeObj);
    if (!cmap) {
      for (const d of font.descendants) {
        const info = fontInfoOf(objects.get(d));
        if (info?.toUnicodeObj !== undefined) cmap = fromObj(info.toUnicodeObj);
        if (cmap) break;
      }
    }
    if (cmap) return cmap;
    // Потомок может сам нести ToUnicode-ссылку в общем виде — ещё один уровень.
    return { one: new Map(), two: new Map() };
  };

  const fontsForPage = (pageDict: string): Map<string, FontInfo> => {
    // Цепочка может быть вложенной: /Resources n 0 R, внутри — /Font m 0 R
    // (так пишет reportlab), либо всё инлайн в словаре страницы.
    const texts = [pageDict];
    const resourcesRef = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(pageDict)?.[1];
    if (resourcesRef) texts.push(objects.get(Number(resourcesRef)) ?? '');
    for (const text of [...texts]) {
      const fontRef = /\/Font\s+(\d+)\s+\d+\s+R/.exec(text)?.[1];
      if (fontRef) texts.push(objects.get(Number(fontRef)) ?? '');
    }
    const fonts = new Map<string, FontInfo>();
    for (const text of texts) {
      for (const m of text.matchAll(/\/([^\s/<>[\](){}%]+)\s+(\d+)\s+\d+\s+R/g)) {
        const info = fontInfoOf(objects.get(Number(m[2])));
        if (info && m[1]) fonts.set(m[1], info);
      }
    }
    return fonts;
  };

  // Страницы по дереву /Pages → /Kids.
  const pageNums: number[] = [];
  const visited = new Set<number>();
  const walk = (num: number): void => {
    if (visited.has(num)) return;
    visited.add(num);
    const dict = objects.get(num);
    if (!dict) return;
    if (/\/Type\s*\/Page(?!s)\b/.test(dict)) {
      pageNums.push(num);
      return;
    }
    const kids = refsOf(dict, 'Kids');
    if (kids.length > 0) {
      for (const kid of kids) walk(kid);
    } else if (/\/Contents\b/.test(dict)) {
      pageNums.push(num);
    }
  };
  for (const [num, dict] of objects) {
    if (/\/Type\s*\/Pages\b/.test(dict)) walk(num);
  }

  const lines: PdfLine[] = [];
  if (pageNums.length > 0) {
    pageNums.forEach((pageObj, idx) => {
      const dict = objects.get(pageObj) ?? '';
      const contents = refsOf(dict, 'Contents');
      const fonts = fontsForPage(dict);
      for (const contentObj of contents) {
        const text = decodedByObj.get(contentObj);
        if (text)
          lines.push(...extractLinesFromContent(text, idx + 1, fonts, cmapOfFont, global, quality));
      }
    });
  } else {
    // Fallback: контент-потоки по порядку в файле, каждый как страница.
    let page = 0;
    for (const text of decodedInOrder) {
      if (!/\bBT\b/.test(text)) continue;
      page++;
      lines.push(...extractLinesFromContent(text, page, new Map(), cmapOfFont, global, quality));
    }
  }

  if (lines.length === 0) {
    const detail =
      failedStreams > 0
        ? `не удалось распаковать поток(и): ${failedStreams} (поддерживаются фильтры FlateDecode, ASCII85Decode, ASCIIHexDecode, RunLengthDecode)`
        : 'нет текстовых потоков (возможно, сканированный документ без текстового слоя)';
    // P2-115.3: opt-in внешний адаптер (OCR) для сканов без текстового слоя.
    if (externalHook) {
      let externalText: string | null = null;
      try {
        externalText = externalHook(buffer);
      } catch {
        externalText = null;
      }
      if (externalText && externalText.trim()) {
        if (quality) {
          quality.totalChars += externalText.length;
          quality.riskyRatio = 0;
        }
        return externalText
          .split(/\r?\n/)
          .map((text) => ({ text: text.trim(), page: 1 }))
          .filter((l) => l.text);
      }
    }
    throw new Error(`Не удалось извлечь текст из PDF: ${detail}`);
  }
  // P2-115.3: рискованное WinAnsi-декодирование и доступный хук — предпочитаем внешний текст.
  if (externalHook && quality && quality.totalChars > 0) {
    quality.riskyRatio = (quality.winAnsiChars + quality.replacementChars) / quality.totalChars;
    if (quality.riskyRatio > 0.3) {
      let externalText: string | null = null;
      try {
        externalText = externalHook(buffer);
      } catch {
        externalText = null;
      }
      if (externalText && externalText.trim()) {
        quality.riskyRatio = 0;
        return externalText
          .split(/\r?\n/)
          .map((text) => ({ text: text.trim(), page: 1 }))
          .filter((l) => l.text);
      }
    }
  }
  return lines;
}
