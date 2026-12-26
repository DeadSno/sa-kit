import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface CacheKeyParts {
  provider: string;
  model: string;
  promptVersion: string;
  content: string;
}

export function semanticCacheKey(parts: CacheKeyParts): string {
  return createHash('sha256')
    .update(`${parts.provider}|${parts.model}|${parts.promptVersion}|${parts.content}`)
    .digest('hex');
}

export interface FileCacheOptions {
  enabled: boolean;
  dir: string;
}

export class FileCache {
  constructor(private readonly opts: FileCacheOptions) {}

  get(key: string): string | null {
    if (!this.opts.enabled) return null;
    const path = join(this.opts.dir, `${key}.json`);
    if (!existsSync(path)) return null;
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return null;
    }
  }

  set(key: string, value: string): void {
    if (!this.opts.enabled) return;
    mkdirSync(this.opts.dir, { recursive: true });
    const path = join(this.opts.dir, `${key}.json`);
    const tmp = join(this.opts.dir, `.tmp-${process.pid}-${randomUUID()}`);
    writeFileSync(tmp, value, 'utf8');
    renameSync(tmp, path);
  }
}
