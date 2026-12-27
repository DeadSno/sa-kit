import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import fg from 'fast-glob';
import { findConfigFile, loadConfig, type SaKitConfig } from '../config/index.js';
import { buildWorkspaceIndex, type WorkspaceIndex } from '../ids/index.js';
import { parseDocument, splitCollection } from '../parser/index.js';
import type { Report } from '../types/index.js';
import type { InputFile } from '../validator/index.js';
import { computeQualityMetrics, runStructural } from '../validator/index.js';

export interface WorkspaceDocInput {
  path: string;
  source: string;
}

const MAX_DOC_BYTES = 512_000;

function realRootOf(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return resolve(root);
  }
}

/**
 * Единый контекст воркспейса (F-01): конфиг с кэшем по mtime, список входов
 * корпуса и индекс требований; прогон документа всегда против полного корпуса.
 */
export class WorkspaceContext {
  readonly rootDir: string;
  private configCache: { path: string; mtimeMs: number; config: SaKitConfig } | undefined;
  private indexCache: { signature: string; index: WorkspaceIndex } | undefined;
  private statCache = new Map<string, { mtimeMs: number; size: number }>();

  constructor(
    rootDir: string,
    private readonly explicitConfigPath?: string,
  ) {
    this.rootDir = realRootOf(rootDir);
  }

  getConfig(): SaKitConfig {
    const found = this.explicitConfigPath ?? findConfigFile(this.rootDir);
    if (!found) return loadConfig(this.rootDir, this.explicitConfigPath).config;
    let mtimeMs = 0;
    try {
      mtimeMs = statSync(found).mtimeMs;
    } catch {
      mtimeMs = 0;
    }
    if (this.configCache?.path === found && this.configCache.mtimeMs === mtimeMs) {
      return structuredClone(this.configCache.config);
    }
    const loaded = loadConfig(this.rootDir, this.explicitConfigPath).config;
    this.configCache = { path: found, mtimeMs, config: structuredClone(loaded) };
    return loaded;
  }

  /**
   * Сбор входных файлов CLI-семантики (F-01): явные пути/каталоги/glob либо
   * config.include при пустом списке; возвращает абсолютные пути.
   */
  collectInputs(
    paths: string[],
    config: SaKitConfig,
    opts?: { onUnmatched?: (arg: string) => void },
  ): string[] {
    const cwd = this.rootDir;
    const found = new Set<string>();
    const addGlob = (pattern: string, globCwd: string): number => {
      const matches = fg.sync(pattern, {
        cwd: globCwd,
        ignore: config.exclude,
        absolute: true,
        onlyFiles: true,
      });
      for (const f of matches) found.add(f);
      return matches.length;
    };
    for (const arg of paths) {
      let matched = 0;
      const absArg = resolve(cwd, arg);
      if (existsSync(absArg)) {
        const st = statSync(absArg);
        if (st.isFile()) {
          found.add(absArg);
          matched = 1;
        } else {
          matched = addGlob('**/*.md', absArg);
        }
      } else {
        matched = addGlob(arg, cwd);
      }
      // Явно указанный путь/glob без совпадений не теряем молча (P2-24.1).
      if (matched === 0) opts?.onUnmatched?.(arg);
    }
    if (paths.length === 0) for (const pattern of config.include) addGlob(pattern, cwd);
    return [...found].sort();
  }

  /** Все входы корпуса по config.include; replacements подменяют/добавляют целевые документы. */
  listInputs(replacements: WorkspaceDocInput[] = []): InputFile[] {
    const config = this.getConfig();
    const paths = fg.sync(config.include, {
      cwd: this.rootDir,
      ignore: config.exclude,
      absolute: true,
      onlyFiles: true,
    });
    const norm = (p: string): string => p.replaceAll('\\', '/');
    const byRel = new Map<string, InputFile>();
    const stats = new Map<string, { mtimeMs: number; size: number }>();
    for (const abs of paths) {
      try {
        const st = statSync(abs);
        if (!st.isFile() || st.size > MAX_DOC_BYTES) continue;
        const rel = norm(relative(this.rootDir, abs));
        stats.set(rel, { mtimeMs: st.mtimeMs, size: st.size });
        byRel.set(rel, { path: rel, source: readFileSync(abs, 'utf8') });
      } catch {
        // недоступный файл пропускаем
      }
    }
    this.statCache = stats;
    for (const doc of replacements) {
      const key = norm(doc.path);
      byRel.set(key, { path: key, source: doc.source });
    }
    return [...byRel.values()];
  }

  private signature(inputs: InputFile[]): string {
    return inputs
      .map((i) => {
        const st = this.statCache.get(i.path);
        return `${i.path}:${st?.mtimeMs ?? 0}:${st?.size ?? i.source.length}`;
      })
      .join('|');
  }

  getIndex(inputs?: InputFile[]): WorkspaceIndex {
    const all = inputs ?? this.listInputs();
    const sig = this.signature(all);
    if (this.indexCache?.signature === sig) return this.indexCache.index;
    const config = this.getConfig();
    const docs = all.flatMap((f) => {
      const doc = parseDocument(f.path, f.source);
      if (config.collections.enabled && !doc.frontmatter?.id) {
        const parts = splitCollection(doc);
        if (parts.length > 0) return parts;
      }
      return [doc];
    });
    const index = buildWorkspaceIndex(docs);
    this.indexCache = { signature: sig, index };
    return index;
  }

  /** Линтует документ против полного корпуса, оставляя только его диагностики. */
  lintDocument(doc: WorkspaceDocInput): Report {
    const config = this.getConfig();
    const inputs = this.listInputs([doc]);
    const report = runStructural(inputs, config, { rootDir: this.rootDir });
    const targetKey = doc.path.replaceAll('\\', '/');
    const files = doc.path.includes('#')
      ? report.files.filter((f) => f.path === doc.path || f.path === targetKey)
      : report.files.filter((f) => {
          const base = f.path.split('#')[0] ?? f.path;
          return base === doc.path || base === targetKey;
        });
    const targetDocs = inputs
      .filter((i) => files.some((f) => (f.path.split('#')[0] ?? f.path) === i.path))
      .flatMap((i) => {
        const parsed = parseDocument(i.path, i.source);
        if (config.collections.enabled && !parsed.frontmatter?.id) {
          const parts = splitCollection(parsed);
          if (parts.length > 0) return parts;
        }
        return [parsed];
      });
    const errors = files.reduce(
      (s, f) => s + f.diagnostics.filter((d) => d.severity === 'error').length,
      0,
    );
    const warnings = files.reduce(
      (s, f) => s + f.diagnostics.filter((d) => d.severity === 'warn').length,
      0,
    );
    const infos = files.reduce(
      (s, f) => s + f.diagnostics.filter((d) => d.severity === 'info').length,
      0,
    );
    const score =
      files.length === 0 ? 100 : Math.round(files.reduce((s, f) => s + f.score, 0) / files.length);
    return {
      ...report,
      files,
      summary: {
        errors,
        warnings,
        infos,
        score,
        metrics: computeQualityMetrics(targetDocs, files),
      },
      exitCode: errors > 0 || score < config.thresholds.failUnder ? 1 : 0,
    };
  }
}

const contexts = new Map<string, WorkspaceContext>();

/** Контекст на корень воркспейса (один экземпляр на процесс MCP/LSP). */
export function workspaceFor(rootDir: string, explicitConfigPath?: string): WorkspaceContext {
  const key = `${realRootOf(rootDir)}|${explicitConfigPath ?? ''}`;
  let ctx = contexts.get(key);
  if (!ctx) {
    ctx = new WorkspaceContext(realRootOf(rootDir), explicitConfigPath);
    if (contexts.size > 16) contexts.clear();
    contexts.set(key, ctx);
  }
  return ctx;
}
