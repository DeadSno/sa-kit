import { baseId } from '../ids/index.js';
import { dedupIndexOf, dedupWordsOf } from '../rules/helpers.js';
import type { ParsedDocument } from '../types/index.js';

/**
 * F-45.2: opt-in embeddings-кандидаты дедупа поверх Jaccard.
 * Интерфейс провайдера детерминирован вызывающим кодом (локальная модель или
 * хост-модель); ядро по умолчанию не ходит в сеть и не требует модели —
 * при отсутствии провайдера используется minhash-подобный детерминированный
 * fallback на том же интерфейсе.
 */

export interface EmbeddingProvider {
  name: string;
  embed(text: string): Promise<number[]> | number[];
}

/** Косинусное сходство векторов (guard нулевой нормы). */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/**
 * Детерминированный fallback-«эмбеддер»: char n-граммы + word-hash bucketing.
 * Стабилен между запусками (без Math.random) и не требует модели.
 */
export const deterministicEmbedder: EmbeddingProvider = {
  name: 'det-hash-256',
  embed(text: string): number[] {
    const DIM = 256;
    const vec = new Array<number>(DIM).fill(0);
    const lower = text.toLowerCase();
    const words = lower.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
    const hashOf = (s: string): number => {
      let h = 2166136261;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0) % DIM;
    };
    for (const w of words) vec[hashOf(w)] = (vec[hashOf(w)] ?? 0) + 1;
    for (let i = 0; i + 2 < lower.length; i++) {
      const tri = lower.slice(i, i + 3);
      vec[hashOf(tri)] = (vec[hashOf(tri)] ?? 0) + 0.5;
    }
    return vec;
  },
};

export interface EmbeddingMatch {
  otherId: string;
  similarity: number;
  /** Источник решения: 'embedding' | 'jaccard-fallback'. */
  source: 'embedding' | 'jaccard-fallback';
}

function docTextOf(doc: ParsedDocument): string {
  return `${doc.frontmatter?.title ?? ''} ${doc.segments.map((s) => s.text).join(' ')}`;
}

/**
 * Синхронный hash-fallback для правил (SA-STR-025 при thresholds.embeddingDedup='hash'):
 * тот же кандидатный отбор по инвертированному индексу, без провайдера-модели.
 */
export function findHashEmbeddingDuplicates(
  index: Map<string, ParsedDocument[]>,
  doc: ParsedDocument,
  threshold = 0.85,
): EmbeddingMatch[] {
  const ownId = doc.frontmatter?.id ? baseId(String(doc.frontmatter.id)) : '';
  const { postings, idsByDoc } = dedupIndexOf(index);
  const ownWords = dedupWordsOf(doc);
  const candidates = new Set<ParsedDocument>();
  for (const w of ownWords) {
    for (const other of postings.get(w) ?? []) {
      if (other !== doc) candidates.add(other);
    }
  }
  const ownVec = deterministicEmbedder.embed(docTextOf(doc)) as number[];
  const matches: EmbeddingMatch[] = [];
  for (const other of candidates) {
    const sim = cosineSimilarity(ownVec, deterministicEmbedder.embed(docTextOf(other)) as number[]);
    if (sim < threshold) continue;
    for (const otherId of idsByDoc.get(other) ?? []) {
      if (otherId === ownId) continue;
      matches.push({
        otherId,
        similarity: Math.round(sim * 100) / 100,
        source: 'jaccard-fallback',
      });
    }
  }
  return matches.sort((a, b) => b.similarity - a.similarity || a.otherId.localeCompare(b.otherId));
}

/**
 * Найти парафразные дубликаты (косинусное сходство ≥ порога) для документа.
 * Кандидаты берутся из инвертированного индекса слов (P2-112), поэтому пара
 * без общих слов пропускается — семантика совместима с SA-STR-025.
 */
export async function findEmbeddingDuplicates(
  index: Map<string, ParsedDocument[]>,
  doc: ParsedDocument,
  provider: EmbeddingProvider | null,
  opts: { threshold?: number; maxCandidates?: number } = {},
): Promise<EmbeddingMatch[]> {
  const threshold = opts.threshold ?? 0.85;
  const ownId = doc.frontmatter?.id ? baseId(String(doc.frontmatter.id)) : '';
  const { postings, idsByDoc } = dedupIndexOf(index);
  const ownWords = dedupWordsOf(doc);
  const candidates = new Set<ParsedDocument>();
  for (const w of ownWords) {
    for (const other of postings.get(w) ?? []) {
      if (other !== doc) candidates.add(other);
    }
  }
  const ownText = `${doc.frontmatter?.title ?? ''} ${doc.segments.map((s) => s.text).join(' ')}`;
  const embedder = provider ?? deterministicEmbedder;
  const ownVec = await Promise.resolve(embedder.embed(ownText));
  const matches: EmbeddingMatch[] = [];
  const capped = [...candidates].slice(0, Math.max(1, opts.maxCandidates ?? 50));
  for (const other of capped) {
    const otherText = `${other.frontmatter?.title ?? ''} ${other.segments.map((s) => s.text).join(' ')}`;
    const sim = cosineSimilarity(ownVec, await Promise.resolve(embedder.embed(otherText)));
    if (sim < threshold) continue;
    for (const otherId of idsByDoc.get(other) ?? []) {
      if (otherId === ownId) continue;
      matches.push({
        otherId,
        similarity: Math.round(sim * 100) / 100,
        source: provider ? 'embedding' : 'jaccard-fallback',
      });
    }
  }
  return matches.sort((a, b) => b.similarity - a.similarity || a.otherId.localeCompare(b.otherId));
}
