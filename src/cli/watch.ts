import { type FSWatcher, watch } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface RunWatchLoopOptions {
  cwd: string;
  /** Абсолютные пути файлов первого прогона — из их каталогов ведётся наблюдение. */
  files: string[];
  /** Debounce в миллисекундах. */
  debounceMs: number;
  /** Повторный прогон lint (уже с инкрементальным состоянием). */
  rerun: () => Promise<void>;
  /** Вызывается при завершении по SIGINT/SIGTERM (для чистого выхода). */
  onShutdown?: () => void;
}

const WATCHED_EXT = /\.(md|markdown|adoc)$/i;

/**
 * F-84.2: наблюдение за каталогами входных файлов (кроссплатформенный не-рекурсивный
 * `fs.watch` по каждому каталогу — работает и на Linux, где recursive не поддержан).
 * События дебаунсятся; повторные прогоны не накладываются друг на друга.
 * Цикл завершается по SIGINT/SIGTERM с закрытием всех watcher'ов.
 */
export function runWatchLoop(opts: RunWatchLoopOptions): Promise<void> {
  return new Promise((resolveLoop) => {
    const dirs = [
      ...new Set(
        opts.files.map((f) => {
          const abs = resolve(opts.cwd, f);
          return dirname(abs);
        }),
      ),
    ];
    let timer: NodeJS.Timeout | undefined;
    let running = false;
    let queued = false;

    const schedule = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void tick();
      }, opts.debounceMs);
    };

    const tick = async (): Promise<void> => {
      if (running) {
        queued = true;
        return;
      }
      running = true;
      try {
        await opts.rerun();
      } finally {
        running = false;
        if (queued) {
          queued = false;
          schedule();
        }
      }
    };

    const watchers: FSWatcher[] = dirs.map((dir) =>
      watch(dir, { persistent: true }, (_event, filename) => {
        // Реагируем только на документы требований: записи state/history/baseline (.json/.jsonl)
        // не должны вызывать повторный прогон и цикл перезаписи.
        if (filename && !WATCHED_EXT.test(filename.toString())) return;
        schedule();
      }),
    );

    const shutdown = (): void => {
      if (timer) clearTimeout(timer);
      for (const w of watchers) w.close();
      process.removeListener('SIGINT', shutdown);
      process.removeListener('SIGTERM', shutdown);
      opts.onShutdown?.();
      resolveLoop();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}
