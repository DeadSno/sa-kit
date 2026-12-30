import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { posix, relative, resolve } from 'node:path';
import fg from 'fast-glob';
import { findConfigFile, loadConfig, type SaKitConfig } from '../config/index.js';
import { buildWorkspaceIndex, type WorkspaceIndex } from '../ids/index.js';
import { docsOfInputs, isSplittableDocPath, splitLargeDocument } from '../parser/index.js';
import type { Report } from '../types/index.js';
import type { InputFile } from '../validator/index.js';
import { computeQualityMetrics, runStructural, scoreBreakdownOf } from '../validator/index.js';

export interface WorkspaceDocInput {
  path: string;
  source: string;
}

export const MAX_DOC_BYTES = 512_000;

/**
 * Единый ключ пути документа во всех каналах (P1-36/P1-37): разделители → `/`,
 * сегменты `.`/`..` внутри пути свёрнуты (`./a.md`, `sub/../a.md` → `a.md`),
 * чтобы один файл не попадал в индекс дважды под разными написаниями.
 */
export function normalizeWorkspacePath(p: string): string {
  if (!p) return p;
  const slashed = p.replaceAll('\\', '/');
  const normalized = posix.normalize(slashed);
  return normalized === '.' ? slashed : normalized;
}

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
  private configCache:
    | {
        path: string;
        mainStat: string;
        signature: string;
        dependencies: string[];
        config: SaKitConfig;
      }
    | undefined;
  private indexCache: { signature: string; index: WorkspaceIndex } | undefined;
  /** P2-67.3: кэш содержимого файлов по mtime+size — lintDocument не перечитывает корпус. */
  private textCache = new Map<string, { mtimeMs: number; size: number; source: string }>();
  /** Файлы, пропущенные последним вызовом listInputs из-за лимита размера (P2-18.5). */
  lastSkippedLarge: { path: string; size: number }[] = [];

  constructor(
    rootDir: string,
    private readonly explicitConfigPath?: string,
  ) {
    this.rootDir = realRootOf(rootDir);
  }

  /** Список файлов, от которых зависит конфиг (главный + extends + паки) — P2-19.4. */
  getConfigDependencies(): string[] {
    if (this.configCache?.dependencies) return [...this.configCache.dependencies];
    this.getConfig();
    return [...(this.configCache?.dependencies ?? [])];
  }

  /** Отпечаток всех файлов конфига (extends/packs): mtime+size каждого (P2-19.4). */
  private configDepsSignature(deps: string[]): string {
    return deps
      .map((p) => {
        try {
          const st = statSync(p);
          return `${p}:${st.mtimeMs}:${st.size}`;
        } catch {
          return `${p}:missing`;
        }
      })
      .join('|');
  }

  getConfig(): SaKitConfig {
    const found = this.explicitConfigPath ?? findConfigFile(this.rootDir);
    if (!found) return loadConfig(this.rootDir, this.explicitConfigPath).config;
    // Быстрая проверка главного файла без чтения остальных; при любом изменении
    // перечитываем и сверяем все зависимости (extends/packs) — P2-19.4.
    let mainStat = 'missing';
    try {
      const st = statSync(found);
      mainStat = `${st.mtimeMs}:${st.size}`;
    } catch {
      mainStat = 'missing';
    }
    const cached = this.configCache;
    if (cached?.path === found && cached.mainStat === mainStat) {
      // Главный файл не менялся; но зависимости могли — сверяем и их.
      if (this.configDepsSignature(cached.dependencies) === cached.signature) {
        return structuredClone(cached.config);
      }
    }
    const loaded = loadConfig(this.rootDir, this.explicitConfigPath);
    const signature = this.configDepsSignature(loaded.dependencies);
    this.configCache = {
      path: found,
      mainStat,
      signature,
      dependencies: loaded.dependencies,
      config: structuredClone(loaded.config),
    };
    return loaded.config;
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
          // P2-99: каталог разворачивается в Markdown и AsciiDoc (как дефолтный include).
          matched = addGlob('**/*.{md,adoc}', absArg);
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
    const maxBytes = config.thresholds.maxDocBytes ?? MAX_DOC_BYTES;
    const paths = fg.sync(config.include, {
      cwd: this.rootDir,
      ignore: config.exclude,
      absolute: true,
      onlyFiles: true,
    });
    const norm = normalizeWorkspacePath;
    const byRel = new Map<string, InputFile>();
    const skipped: { path: string; size: number }[] = [];
    const readCached = (abs: string, st: { mtimeMs: number; size: number }): string => {
      const cachedText = this.textCache.get(abs);
      if (cachedText && cachedText.mtimeMs === st.mtimeMs && cachedText.size === st.size) {
        return cachedText.source;
      }
      const fresh = readFileSync(abs, 'utf8');
      this.textCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, source: fresh });
      if (this.textCache.size > 1024) this.textCache.clear();
      return fresh;
    };
    const deleteBase = (base: string): void => {
      for (const key of [...byRel.keys()]) {
        if ((key.split('#')[0] ?? key) === base) byRel.delete(key);
      }
    };
    for (const abs of paths) {
      try {
        const st = statSync(abs);
        if (!st.isFile()) continue;
        const rel = norm(relative(this.rootDir, abs));
        if (st.size > maxBytes) {
          // P1-69: .md/.adoc режутся на #chunk-N одинаково в CLI/MCP/LSP;
          // прочие форматы пропускаются и озвучиваются через skippedLarge.
          if (isSplittableDocPath(rel)) {
            for (const chunk of splitLargeDocument(rel, readCached(abs, st), maxBytes)) {
              byRel.set(chunk.path, chunk);
            }
            continue;
          }
          skipped.push({ path: rel, size: st.size });
          continue;
        }
        byRel.set(rel, { path: rel, source: readCached(abs, st) });
      } catch {
        // недоступный файл пропускаем
      }
    }
    this.lastSkippedLarge = skipped;
    for (const doc of replacements) {
      const rawKey = norm(doc.path);
      const key = rawKey.split('#')[0] ?? rawKey;
      // P1-69: замена (открытый буфер/MCP-цель) проходит те же правила капа и нарезки.
      if (Buffer.byteLength(doc.source, 'utf8') > maxBytes) {
        deleteBase(key);
        if (isSplittableDocPath(key)) {
          for (const chunk of splitLargeDocument(key, doc.source, maxBytes)) {
            byRel.set(chunk.path, chunk);
          }
        }
        continue;
      }
      if (rawKey.includes('#')) {
        byRel.set(rawKey, { path: rawKey, source: doc.source });
        continue;
      }
      deleteBase(key);
      byRel.set(key, { path: key, source: doc.source });
    }
    return [...byRel.values()];
  }

  private signature(inputs: InputFile[]): string {
    // P2-65: сигнатура по содержимому (как parseCache), а не по disk-stat/length:
    // несохранённый буфер с тем же размером, но другим ID обязан инвалидировать индекс.
    return inputs
      .map((i) => `${i.path}:${createHash('sha256').update(i.source).digest('hex').slice(0, 16)}`)
      .join('|');
  }

  getIndex(inputs?: InputFile[]): WorkspaceIndex {
    const all = inputs ?? this.listInputs();
    const sig = this.signature(all);
    if (this.indexCache?.signature === sig) return this.indexCache.index;
    const config = this.getConfig();
    const docs = docsOfInputs(all, config);
    const index = buildWorkspaceIndex(docs);
    this.indexCache = { signature: sig, index };
    return index;
  }

  /** Линтует документ против полного корпуса, оставляя только его диагностики. */
  lintDocument(doc: WorkspaceDocInput): Report {
    const config = this.getConfig();
    const inputs = this.listInputs([doc]);
    const report = runStructural(inputs, config, { rootDir: this.rootDir });
    const targetKey = normalizeWorkspacePath(doc.path);
    const files = doc.path.includes('#')
      ? report.files.filter((f) => f.path === doc.path || f.path === targetKey)
      : report.files.filter((f) => {
          const base = f.path.split('#')[0] ?? f.path;
          return base === doc.path || base === targetKey;
        });
    // P1-69: цель может состоять из #chunk-N частей — метрики собираем по всем частям.
    const targetDocs = inputs
      .filter((i) => {
        if (doc.path.includes('#')) return i.path === doc.path || i.path === targetKey;
        const base = i.path.split('#')[0] ?? i.path;
        return base === doc.path || base === targetKey;
      })
      .flatMap((i) => docsOfInputs([i], config));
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
    // P2-114.1: minScore и его гейт синхронны с валидатором (summarize).
    const minScore = files.length === 0 ? 100 : Math.min(...files.map((f) => f.score));
    const breakdown = scoreBreakdownOf(files);
    return {
      ...report,
      // P2-92: пропуски по размеру видны и MCP-потребителю, а не только trace-каналу.
      ...(this.lastSkippedLarge.length > 0 ? { skippedLarge: [...this.lastSkippedLarge] } : {}),
      files,
      summary: {
        errors,
        warnings,
        infos,
        score,
        minScore,
        metrics: computeQualityMetrics(targetDocs, files),
        ...(breakdown.byRule.length > 0 ? { scoreBreakdown: breakdown } : {}),
      },
      exitCode:
        errors > 0 ||
        score < config.thresholds.failUnder ||
        (config.thresholds.minFileScore !== undefined && minScore < config.thresholds.minFileScore)
          ? 1
          : 0,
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
