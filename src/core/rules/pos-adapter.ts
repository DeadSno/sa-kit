import { createRequire } from 'node:module';
import type { LexToken, PosAdapter } from './lexicon.js';

/**
 * F-42.1: загрузчик опционального POS-адаптера.
 * - 'builtin' — текущие эвристики lexicon.ts (без зависимостей);
 * - 'wink' — динамический require('wink-nlp') при установленной зависимости,
 *   иначе graceful fallback на builtin с флагом available=false.
 * Ядро по умолчанию детерминировано и не требует новых зависимостей.
 */

export type PosAdapterName = 'builtin' | 'wink';

export interface LoadedPosAdapter {
  name: PosAdapterName;
  available: boolean;
  adapter: PosAdapter;
  note: string;
}

const FALLBACK_ADAPTER: PosAdapter = {
  name: 'builtin',
  tag: (_text, tokens) => new Map(tokens.map((t) => [t.lower, inferPos(t)])),
};

function inferPos(token: LexToken): string {
  const w = token.lower;
  if (/^[a-z]+$/.test(w)) {
    if (/(?:ing|ed)$/.test(w)) return 'VERB';
    if (/(?:ly)$/.test(w)) return 'ADV';
    if (/(?:tion|sion|ness|ity|ment)$/.test(w)) return 'NOUN';
    if (/^(?:the|a|an)$/.test(w)) return 'DET';
  }
  return 'NOUN';
}

const cache = new Map<PosAdapterName, LoadedPosAdapter>();

/** Кэшированный доступ (загрузка wink один раз на процесс). */
export function cachedPosAdapter(name: PosAdapterName): LoadedPosAdapter {
  const hit = cache.get(name);
  if (hit) return hit;
  const loaded = loadPosAdapter(name);
  cache.set(name, loaded);
  return loaded;
}

type WinkFactory = () => {
  processDocument?: (text: string) => { tokens: Iterable<{ text?: () => string; pos?: string }> };
};

/**
 * P2-132.2: без `import.meta.url` — браузерный IIFE не получает предупреждение
 * esbuild empty-import-meta; в Node модуль ищется от cwd воркспейса.
 */
function defaultRequire(id: string): unknown {
  const cwd =
    typeof process !== 'undefined' ? (process as { cwd?: () => string }).cwd?.() : undefined;
  if (!cwd) throw new Error('внешние POS-адаптеры недоступны вне Node');
  return createRequire(`${cwd}/`)(id);
}

export function loadPosAdapter(
  name: PosAdapterName,
  requireFn: (id: string) => unknown = defaultRequire,
): LoadedPosAdapter {
  if (name === 'builtin') {
    return {
      name,
      available: true,
      adapter: FALLBACK_ADAPTER,
      note: 'builtin-эвристики lexicon.ts',
    };
  }
  try {
    const wink = requireFn('wink-nlp') as WinkFactory;
    const nlp = wink();
    const adapter: PosAdapter = {
      name: 'wink',
      tag: (text, tokens) => {
        const out = new Map<string, string>();
        const doc = nlp.processDocument?.(text);
        if (doc) {
          for (const tok of doc.tokens) {
            const word = tok.text?.();
            if (word) out.set(word.toLowerCase(), (tok.pos ?? 'NOUN').toUpperCase());
          }
        } else {
          for (const t of tokens) out.set(t.lower, inferPos(t));
        }
        return out;
      },
    };
    return { name, available: true, adapter, note: 'wink-nlp подключён' };
  } catch {
    return {
      name,
      available: false,
      adapter: FALLBACK_ADAPTER,
      note: 'внешний POS-адаптер недоступен — fallback на builtin-эвристики',
    };
  }
}
