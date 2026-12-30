import { readFileSync, statSync } from 'node:fs';
import { relative } from 'node:path';
import {
  docsOfInputs,
  isSplittableDocPath,
  MAX_DOC_BYTES,
  normalizeWorkspacePath,
  type SaKitConfig,
  splitDocForLimit,
  workspaceFor,
} from '../core/index.js';
import type { CliIo } from './io.js';

/** P2-70.3: общий сбор входов команд CLI, вынесенный из cli/index.ts. */
export function createDocCollector(io: CliIo) {
  // P2-92: пропущенные по размеру файлы последнего readInputs — для lint-отчёта.
  let lastSkippedLarge: { path: string; size: number }[] = [];
  // P2-116.2: кап из конфига рабочего воркспейса, обновляется при collectFiles.
  let maxDocBytes = MAX_DOC_BYTES;
  function collectFiles(
    args: string[],
    config: SaKitConfig,
    cwd: string,
    opts?: { warnUnmatched?: boolean },
  ): string[] {
    maxDocBytes = config.thresholds.maxDocBytes ?? MAX_DOC_BYTES;
    return workspaceFor(cwd).collectInputs(
      args,
      config,
      opts?.warnUnmatched
        ? {
            onUnmatched: (arg) =>
              io.err(`sa-kit: предупреждение: по пути "${arg}" ничего не найдено`),
          }
        : undefined,
    );
  }

  function readInputs(paths: string[], cwd: string): { path: string; source: string }[] {
    lastSkippedLarge = [];
    const out: { path: string; source: string }[] = [];
    // P1-50: единый POSIX-ключ пути (как WorkspaceContext в MCP/LSP) — иначе на Windows
    // путь с `\` расходится с MCP (`spec/a.md` ≠ `spec\a.md`) и ломает baseline-fingerprint.
    // P2-116: части `#chunk-N` одного файла имеют разные пути и не схлопываются.
    const seen = new Set<string>();
    for (const p of paths) {
      const relPath = normalizeWorkspacePath(relative(cwd, p) || p);
      if (seen.has(relPath)) continue;
      seen.add(relPath);
      // P2-116: Markdown/AsciiDoc больше капа разрезаем по заголовкам на части
      // до капа вместо полного пропуска; прочие форматы по-прежнему пропускаем с notice.
      try {
        const st = statSync(p);
        if (st.size > maxDocBytes) {
          if (isSplittableDocPath(relPath)) {
            const chunks = splitDocForLimit(relPath, readFileSync(p, 'utf8'), maxDocBytes) ?? [];
            out.push(...chunks);
            continue;
          }
          lastSkippedLarge.push({ path: relPath, size: st.size });
          io.err(
            `sa-kit: предупреждение: файл превышает лимит ${maxDocBytes} байт и пропущен: ${relative(cwd, p) || p}`,
          );
          continue;
        }
      } catch {
        // stat не удался — readFileSync ниже даст понятную ошибку
      }
      out.push({
        path: relPath,
        source: readFileSync(p, 'utf8'),
      });
    }
    return out;
  }

  /**
   * Общий сбор документов команд (P2-15.3): файлы → parse → splitCollection.
   * При warnUnmatched явно указанные пути без совпадений перечисляются в stderr,
   * а пустой результат по непустым путям — ошибка (P2-24.1).
   */
  function collectDocs(
    args: string[],
    config: SaKitConfig,
    cwd: string,
    opts?: { warnUnmatched?: boolean },
  ) {
    const files = collectFiles(args, config, cwd, opts);
    if (opts?.warnUnmatched && args.length > 0 && files.length === 0) {
      throw new Error(`Не найдено файлов по указанным путям: ${args.join(', ')}`);
    }
    const inputs = readInputs(files, cwd);
    // P1-52: все файлы пропущены по капу размера — пустой корпус это ошибка, а не успех.
    if (files.length > 0 && inputs.length === 0) {
      throw new Error(
        `Все файлы (${files.length}) превышают лимит ${MAX_DOC_BYTES} байт и пропущены — нечего проверять`,
      );
    }
    return docsOfInputs(inputs, config);
  }

  return {
    collectFiles,
    readInputs,
    collectDocs,
    getLastSkippedLarge: () => [...lastSkippedLarge],
  };
}

export type DocCollector = ReturnType<typeof createDocCollector>;
