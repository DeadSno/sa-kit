import {
  buildRequirementGraph,
  type GraphRelation,
  type RequirementGraph,
} from '../graph/index.js';
import { baseId, collectDeclaredIds } from '../ids/index.js';
import type { ParsedDocument } from '../types/index.js';

/**
 * F-70.1: контекстный блок семантического промпта — принятые термины глоссария,
 * граф-соседи (derives/refines/supersedes в обе стороны) и связанные NFR.
 * Детерминированный отбор: приоритеты отношений, сортировка по ID, жёсткий
 * бюджет символов на весь блок. `evidenceQuote`-контракт не затрагивается:
 * контекст добавляется вне документа и помечается как справочный.
 */

export interface GlossaryTermLike {
  preferred: string;
  forbidden?: string[];
}

export interface SemanticContextOptions {
  /** Принятые термины глоссария конфига (preferred + forbidden). */
  glossaryTerms?: GlossaryTermLike[];
  /** Все parsed-документы воркспейса (для сниппетов соседей/NFR). */
  docs?: ParsedDocument[];
  /** Граф требований; если не передан — строится из `docs`. */
  graph?: RequirementGraph;
  /** Бюджет блока в символах (грубая прокси токен-бюджета); по умолчанию 4000. */
  maxContextChars?: number;
  /** Максимум соседей в блоке; по умолчанию 5. */
  maxNeighbors?: number;
}

export const DEFAULT_CONTEXT_CHARS = 4000;
export const DEFAULT_MAX_NEIGHBORS = 5;

const NEIGHBOR_RELATIONS: GraphRelation[] = ['supersedes', 'refines', 'derives'];
const SNIPPET_CHARS = 200;

function docIdOf(doc: ParsedDocument): string | undefined {
  const declared = collectDeclaredIds(doc);
  const raw = doc.frontmatter?.id ? String(doc.frontmatter.id) : undefined;
  const id = raw ? baseId(raw) : declared[0] ? baseId(declared[0]) : undefined;
  return id && !id.startsWith('TC-') ? id : undefined;
}

function titleOf(doc: ParsedDocument): string {
  const fmTitle = doc.frontmatter?.title;
  if (typeof fmTitle === 'string' && fmTitle.trim()) return fmTitle.trim();
  const h1 = doc.headings.find((h) => h.depth === 1) ?? doc.headings[0];
  return h1?.text.trim() || docIdOf(doc) || doc.path;
}

/** Первая содержательная строка формулировки (после frontmatter и заголовка H1), однострочно. */
function statementOf(doc: ParsedDocument): string {
  for (const raw of doc.source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line === '---' || line.startsWith('#') || line.startsWith('|')) continue;
    // Пропускаем YAML до закрывающего --- и строки `key: value` шапки.
    return line.replace(/\s+/g, ' ').slice(0, SNIPPET_CHARS);
  }
  return '';
}

function isNfrDoc(doc: ParsedDocument): boolean {
  const type = doc.frontmatter?.type;
  const id = docIdOf(doc) ?? '';
  return type === 'nfr' || /^NFR-/.test(id);
}

/** Строит контекстный блок промпта; пустая строка — контекста нет. */
export function buildSemanticContext(
  doc: ParsedDocument,
  opts: SemanticContextOptions = {},
): string {
  const maxChars = opts.maxContextChars ?? DEFAULT_CONTEXT_CHARS;
  const maxNeighbors = opts.maxNeighbors ?? DEFAULT_MAX_NEIGHBORS;
  const lines: string[] = [];
  let used = 0;
  const push = (line: string): boolean => {
    if (used + line.length + 1 > maxChars) return false;
    used += line.length + 1;
    lines.push(line);
    return true;
  };

  // 1) Глоссарий: термины, встречающиеся в документе (preferred или forbidden).
  const sourceLower = doc.source.toLowerCase();
  const terms = [...(opts.glossaryTerms ?? [])]
    .filter((t) => {
      const needles = [t.preferred, ...(t.forbidden ?? [])]
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      return needles.some((n) => sourceLower.includes(n));
    })
    .sort((a, b) => a.preferred.localeCompare(b.preferred));
  const glossaryLines = terms.map((t) => {
    const forbidden = (t.forbidden ?? []).filter(Boolean);
    return `- «${t.preferred}»${forbidden.length > 0 ? ` (не использовать: ${forbidden.join(', ')})` : ''}`;
  });
  if (glossaryLines.length > 0) {
    push('Принятые термины глоссария (используй их при оценке формулировок):');
    for (const line of glossaryLines) push(line);
  }

  // 2) Граф-соседи и связанные NFR.
  const docs = opts.docs ?? [];
  const graph = opts.graph ?? (docs.length > 0 ? buildRequirementGraph(docs) : undefined);
  const ownId = docIdOf(doc);
  if (graph && ownId && docs.length > 0) {
    const byId = new Map<string, ParsedDocument>();
    for (const d of docs) {
      const id = docIdOf(d);
      if (id && !byId.has(id)) byId.set(id, d);
    }
    interface Neighbor {
      id: string;
      relation: GraphRelation;
      direction: '→' | '←';
      nfr: boolean;
    }
    const neighbors: Neighbor[] = [];
    const seen = new Set<string>();
    for (const edge of graph.edges) {
      const isOutgoing = edge.from === ownId;
      const isIncoming = edge.to === ownId;
      if (!isOutgoing && !isIncoming) continue;
      const otherId = isOutgoing ? edge.to : edge.from;
      if (seen.has(`${otherId}|${edge.relation}`)) continue;
      seen.add(`${otherId}|${edge.relation}`);
      const otherDoc = byId.get(otherId);
      const nfr = otherDoc ? isNfrDoc(otherDoc) : /^NFR-/.test(otherId);
      if (NEIGHBOR_RELATIONS.includes(edge.relation) || nfr) {
        neighbors.push({
          id: otherId,
          relation: edge.relation,
          direction: isOutgoing ? '→' : '←',
          nfr,
        });
      }
    }
    neighbors.sort((a, b) => {
      const pa = NEIGHBOR_RELATIONS.indexOf(a.relation);
      const pb = NEIGHBOR_RELATIONS.indexOf(b.relation);
      const ra = pa === -1 ? 99 : pa;
      const rb = pb === -1 ? 99 : pb;
      return ra - rb || a.id.localeCompare(b.id) || a.relation.localeCompare(b.relation);
    });
    const selected = neighbors.slice(0, Math.max(0, maxNeighbors));
    const neighborLines = selected.map((n) => {
      const otherDoc = byId.get(n.id);
      const title = otherDoc ? titleOf(otherDoc) : n.id;
      const snippet = otherDoc ? statementOf(otherDoc) : '';
      const tag = n.nfr ? 'NFR' : 'требование';
      return `- ${n.id} (${tag}, ${n.relation} ${n.direction} ${ownId}): ${title}${snippet ? ` — ${snippet}` : ''}`;
    });
    if (neighborLines.length > 0) {
      if (push('Связанные требования и NFR (справочно, для оценки согласованности):')) {
        for (const line of neighborLines) {
          if (!push(line)) break;
        }
      }
    }
  }

  return lines.join('\n');
}

/** Удобная обёртка: строит граф из документов сам (LSP/MCP-точечные вызовы). */
export function semanticContextForDoc(
  doc: ParsedDocument,
  allDocs: ParsedDocument[],
  glossaryTerms?: GlossaryTermLike[],
  opts: { maxContextChars?: number; maxNeighbors?: number } = {},
): string {
  return buildSemanticContext(doc, {
    docs: allDocs,
    glossaryTerms,
    ...(opts.maxContextChars !== undefined ? { maxContextChars: opts.maxContextChars } : {}),
    ...(opts.maxNeighbors !== undefined ? { maxNeighbors: opts.maxNeighbors } : {}),
  });
}
