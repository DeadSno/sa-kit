import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import fg from 'fast-glob';
import { baseId, ID_TOKEN_REGEX } from '../ids/index.js';
import type { TraceRef, TraceReport } from '../types/index.js';

export const CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.java',
  '.go',
  '.rb',
  '.cs',
  '.php',
  '.rs',
  '.kt',
  '.kts',
  '.scala',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.swift',
]);

const MAX_FILE_BYTES = 1_000_000;

export interface TraceOptions {
  rootDir: string;
  requirementIds: string[];
  exclude?: string[];
}

/** Фаза 1: поиск ID-токенов по тексту исходников (без AST — детерминированно, языконезависимо). */
export async function traceRequirements(opts: TraceOptions): Promise<TraceReport> {
  const wanted = new Set(opts.requirementIds.map(baseId));
  const byId = new Map<string, TraceRef[]>();
  for (const id of wanted) byId.set(id, []);

  const files = await fg('**/*', {
    cwd: opts.rootDir,
    onlyFiles: true,
    ignore: [
      'node_modules/**',
      'dist/**',
      '.git/**',
      'coverage/**',
      '.sa-kit/**',
      ...(opts.exclude ?? []),
    ],
    followSymbolicLinks: false,
  });

  for (const rel of files) {
    const dot = rel.lastIndexOf('.');
    if (dot < 0 || !CODE_EXTENSIONS.has(rel.slice(dot).toLowerCase())) continue;
    const abs = join(opts.rootDir, rel);
    try {
      const st = await stat(abs);
      if (!st.isFile() || st.size > MAX_FILE_BYTES) continue;
      const text = await readFile(abs, 'utf8');
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        ID_TOKEN_REGEX.lastIndex = 0;
        let m = ID_TOKEN_REGEX.exec(line);
        while (m !== null) {
          const id = baseId(m[0]);
          const list = byId.get(id) ?? [];
          list.push({ file: rel, line: i + 1 });
          byId.set(id, list);
          m = ID_TOKEN_REGEX.exec(line);
        }
      });
    } catch {
      // недоступный файл пропускаем: трейсер — best-effort отчёт, не падаем на одном файле
    }
  }

  const requirements = [...wanted].sort().map((id) => ({ id, refs: byId.get(id) ?? [] }));
  const orphans = [...byId.entries()]
    .filter(([id]) => !wanted.has(id))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, refs]) => ({ id, refs }));
  const covered = requirements.filter((r) => r.refs.length > 0).length;
  const total = requirements.length;
  const coverage = {
    covered,
    total,
    percent: total === 0 ? 100 : Math.round((covered / total) * 100),
  };
  return { requirements, orphans, coverage };
}
