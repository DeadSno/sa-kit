import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export interface CacheKeyParts {
  provider: string;
  model: string;
  promptVersion: string;
  content: string;
  /** F-68.1: число прогонов self-consistency — изолирует кэш разных режимов. */
  samples?: number;
}

export function semanticCacheKey(parts: CacheKeyParts): string {
  return createHash('sha256')
    .update(
      `${parts.provider}|${parts.model}|${parts.promptVersion}|${parts.samples ?? 1}|${parts.content}`,
    )
    .digest('hex');
}

export interface FileCacheOptions {
  enabled: boolean;
  dir: string;
}

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1000;
const CACHE_MAX_BYTES = 64 * 1024 * 1024;

interface CacheEntryMeta {
  at: number;
  size: number;
}

export class FileCache {
  private index: Map<string, CacheEntryMeta> | undefined;

  constructor(private readonly opts: FileCacheOptions) {}

  private loadIndex(): Map<string, CacheEntryMeta> {
    if (this.index) return this.index;
    const index = new Map<string, CacheEntryMeta>();
    try {
      for (const name of readdirSync(this.opts.dir)) {
        if (!name.endsWith('.json')) continue;
        try {
          const st = statSync(join(this.opts.dir, name));
          index.set(name.slice(0, -'.json'.length), { at: st.mtimeMs, size: st.size });
        } catch {
          // пропускаем недоступные записи
        }
      }
    } catch {
      // каталога ещё нет
    }
    this.index = index;
    return index;
  }

  /** Удаляет просроченные и самые старые записи до лимитов entries/bytes (P2-13). */
  private prune(): void {
    const index = this.loadIndex();
    const now = Date.now();
    for (const [key, meta] of [...index.entries()]) {
      if (now - meta.at > CACHE_TTL_MS) {
        try {
          unlinkSync(join(this.opts.dir, `${key}.json`));
        } catch {
          // уже удалён
        }
        index.delete(key);
      }
    }
    let total = [...index.values()].reduce((s, m) => s + m.size, 0);
    while (index.size > CACHE_MAX_ENTRIES || total > CACHE_MAX_BYTES) {
      let oldestKey: string | undefined;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [key, meta] of index) {
        if (meta.at < oldestAt) {
          oldestAt = meta.at;
          oldestKey = key;
        }
      }
      if (oldestKey === undefined) break;
      total -= index.get(oldestKey)?.size ?? 0;
      try {
        unlinkSync(join(this.opts.dir, `${oldestKey}.json`));
      } catch {
        // уже удалён
      }
      index.delete(oldestKey);
    }
  }

  get(key: string): string | null {
    if (!this.opts.enabled) return null;
    const path = join(this.opts.dir, `${key}.json`);
    if (!existsSync(path)) return null;
    try {
      // P2-42: TTL проверяем при чтении, а не только в prune() при записи, —
      // иначе просроченная запись без промежуточных set() отдавалась бы как свежая.
      if (Date.now() - statSync(path).mtimeMs > CACHE_TTL_MS) {
        try {
          unlinkSync(path);
        } catch {
          // уже удалён
        }
        this.loadIndex().delete(key);
        return null;
      }
      const value = readFileSync(path, 'utf8');
      // P2-66.1: единый источник времени — mtime файла: touch при чтении (LRU/TTL
      // согласованы между процессами, loadIndex сеется от того же mtime).
      try {
        const now = new Date();
        utimesSync(path, now, now);
      } catch {
        // touch недоступен — индекс всё равно обновляем ниже
      }
      const index = this.loadIndex();
      index.set(key, { at: Date.now(), size: Buffer.byteLength(value, 'utf8') });
      return value;
    } catch {
      return null;
    }
  }

  set(key: string, value: string): void {
    if (!this.opts.enabled) return;
    // Кэш — вспомогательный IO (P2-31): недоступный каталог/диск не должны
    // ронять семантический прогон, просто работаем без кэша.
    try {
      mkdirSync(this.opts.dir, { recursive: true });
      const path = join(this.opts.dir, `${key}.json`);
      const tmp = join(this.opts.dir, `.tmp-${process.pid}-${randomUUID()}`);
      writeFileSync(tmp, value, 'utf8');
      renameSync(tmp, path);
      this.loadIndex().set(key, { at: Date.now(), size: Buffer.byteLength(value, 'utf8') });
      this.prune();
    } catch {
      // запись кэша не удалась — продолжаем без кэширования
    }
  }
}
