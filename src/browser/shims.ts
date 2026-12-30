/**
 * F-57.1: браузерные шиммы для долгоживущих `node:*` импортов ядра.
 * Реализуют только тот контракт, который реально используют parser/rules/validator:
 * детерминированный SHA-256 (совпадает с node:crypto), виртуальный FS,
 * posix-пути и явные ошибки на unsupported IO (zlib/child_process/require).
 * Шиммы подключаются только alias-ами сборки `dist/browser/*`, Node-сборка
 * продолжает использовать нативные модули без изменений.
 */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const encoder = new TextEncoder();
const hexDigits = '0123456789abcdef';

function toBytes(input: string | Uint8Array): Uint8Array {
  return typeof input === 'string' ? encoder.encode(input) : new Uint8Array(input);
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** Чистый SHA-256 (FIPS 180-4), байтовый результат совпадает с node:crypto. */
export function sha256(data: string | Uint8Array): Uint8Array {
  const msg = toBytes(data);
  const padLen = (Math.floor((msg.length + 9) / 64) + 1) * 64;
  const padded = new Uint8Array(padLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = msg.length * 8;
  view.setUint32(padLen - 8, Math.floor(bits / 0x100000000));
  view.setUint32(padLen - 4, bits >>> 0);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const v15 = w[i - 15] ?? 0;
      const v2 = w[i - 2] ?? 0;
      const s0 = rotr(v15, 7) ^ rotr(v15, 18) ^ (v15 >>> 3);
      const s1 = rotr(v2, 17) ^ rotr(v2, 19) ^ (v2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (const [i, v] of [h0, h1, h2, h3, h4, h5, h6, h7].entries()) outView.setUint32(i * 4, v);
  return makeDigest(out);
}

function randomBytesShim(size: number): Uint8Array {
  const out = new Uint8Array(size);
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } })
    .crypto;
  if (webCrypto?.getRandomValues) webCrypto.getRandomValues(out);
  else for (let i = 0; i < size; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

export interface BrowserHashDigest extends Uint8Array {
  readUInt32BE(offset: number): number;
  toString(encoding?: string): string;
}

export interface BrowserHash {
  update(data: string | Uint8Array): BrowserHash;
  digest(encoding?: string): BrowserHashDigest | string;
}

function makeDigest(bytes: Uint8Array): BrowserHashDigest {
  const out = bytes as BrowserHashDigest;
  out.readUInt32BE = (offset: number) =>
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(offset);
  out.toString = (encoding?: string) =>
    encoding === 'hex'
      ? Array.from(bytes, (b) => (hexDigits[b >> 4] ?? '') + (hexDigits[b & 15] ?? '')).join('')
      : new TextDecoder().decode(bytes);
  return out;
}

/** Совместимый с node:crypto.createHash минимальный хэш (только sha256). */
export function createHash(algo: string): BrowserHash {
  if (algo !== 'sha256' && algo !== 'sha-256') {
    throw new Error(`Браузерный шимм createHash поддерживает только sha256, получено "${algo}"`);
  }
  const chunks: Uint8Array[] = [];
  return {
    update(data: string | Uint8Array): BrowserHash {
      chunks.push(toBytes(data));
      return this;
    },
    digest(encoding?: string): BrowserHashDigest | string {
      const total = chunks.reduce((s, c) => s + c.length, 0);
      const joined = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        joined.set(c, off);
        off += c.length;
      }
      const digest = makeDigest(sha256(joined));
      return encoding === 'hex' ? digest.toString('hex') : digest;
    },
  };
}

export function randomBytes(size: number): Uint8Array {
  return randomBytesShim(size);
}

export function randomUUID(): string {
  const b = randomBytesShim(16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => (hexDigits[x >> 4] ?? '') + (hexDigits[x & 15] ?? '')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// --- Виртуальная файловая система для проверки ссылок между документами в playground ---
const virtualFiles = new Map<string, string>();

/** Регистрирует документы, доступные правилам ссылок в браузере (путь → текст). */
export function registerVirtualFiles(files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    virtualFiles.set(normalize(path), text);
  }
}

export function clearVirtualFiles(): void {
  virtualFiles.clear();
}

function normalize(path: string): string {
  return resolve('/workspace', path);
}

export function existsSync(path: string): boolean {
  return virtualFiles.has(normalize(path));
}

export function readFileSync(path: string, encoding?: string): string | Uint8Array {
  const key = normalize(path);
  const text = virtualFiles.get(key);
  if (text === undefined) throw new Error(`Файл не найден в виртуальной FS: ${path}`);
  return encoding ? text : encoder.encode(text);
}

export async function readFile(
  path: string,
  cb: (err: Error | null, data?: string) => void,
): Promise<void> {
  try {
    cb(null, readFileSync(path, 'utf8') as string);
  } catch (err) {
    cb(err instanceof Error ? err : new Error(String(err)));
  }
}

export async function stat(
  path: string,
  cb: (err: Error | null, info?: { isFile(): boolean; isDirectory(): boolean }) => void,
): Promise<void> {
  if (existsSync(path)) cb(null, { isFile: () => true, isDirectory: () => false });
  else cb(new Error(`Файл не найден в виртуальной FS: ${path}`));
}

export function writeFileSync(path: string, data: string | Uint8Array): void {
  virtualFiles.set(
    normalize(path),
    typeof data === 'string' ? data : new TextDecoder().decode(data),
  );
}

export function mkdirSync(): void {}

export function unlinkSync(path: string): void {
  virtualFiles.delete(normalize(path));
}

export function renameSync(from: string, to: string): void {
  const text = virtualFiles.get(normalize(from));
  if (text === undefined) throw new Error(`Файл не найден в виртуальной FS: ${from}`);
  virtualFiles.delete(normalize(from));
  virtualFiles.set(normalize(to), text);
}

// --- Posix-пути без node:path ---
export const sep = '/';

export function isAbsolute(path: string): boolean {
  return path.startsWith('/');
}

export function normalizePath(path: string): string {
  const absolute = isAbsolute(path);
  const parts: string[] = [];
  for (const seg of path.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute) parts.push('..');
    } else parts.push(seg);
  }
  return (absolute ? '/' : '') + parts.join('/') || (absolute ? '/' : '.');
}

export function join(...parts: string[]): string {
  return normalizePath(parts.filter(Boolean).join('/'));
}

export function resolve(...parts: string[]): string {
  let out = '/workspace';
  for (const p of parts) {
    if (!p) continue;
    out = isAbsolute(p) ? normalizePath(p) : normalizePath(`${out}/${p}`);
  }
  return out;
}

export function dirname(path: string): string {
  const norm = normalizePath(path);
  const idx = norm.lastIndexOf('/');
  if (idx < 0) return '.';
  if (idx === 0) return '/';
  return norm.slice(0, idx);
}

export function relative(from: string, to: string): string {
  const a = resolve(from).split('/').filter(Boolean);
  const b = resolve(to).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...Array.from({ length: a.length - i }, () => '..'), ...b.slice(i)].join('/');
}

export const posix = {
  sep,
  isAbsolute,
  normalize: normalizePath,
  join,
  resolve,
  dirname,
  relative,
};

// --- Недоступные в браузере Node-IO: явные ошибки вместо тихих undefined ---
function unsupported(op: string): never {
  throw new Error(`Браузерная сборка sa-kit не поддерживает ${op} (используйте CLI/MCP)`);
}

export function inflateSync(): Uint8Array {
  return unsupported('inflateSync (PDF/DOCX)');
}

export function inflateRawSync(): Uint8Array {
  return unsupported('inflateRawSync (PDF/XLSX)');
}

export function spawn(): never {
  return unsupported('spawn');
}

export function spawnSync(): never {
  return unsupported('spawnSync');
}

export class StringDecoder {
  write(): string {
    return '';
  }
  end(): string {
    return '';
  }
}

export function createRequire(): never {
  return unsupported('createRequire (внешние POS-адаптеры)');
}

export default {
  existsSync,
  readFileSync,
  readFile,
  stat,
  writeFileSync,
  mkdirSync,
  unlinkSync,
  renameSync,
  posix,
  sep,
  isAbsolute,
  normalize: normalizePath,
  join,
  resolve,
  dirname,
  relative,
};
