import { locateInSegment } from '../parser/index.js';
import type { IdReference, ParsedDocument } from '../types/index.js';

/** Токены ID в тексте (включая TC и суффиксы .ACn). */
export const ID_TOKEN_REGEX = /\b(?:US|UC|FR|NFR|TC)(?:-[A-Z]{2,4})?-\d{2,6}(?:\.AC\d+)?\b/g;

/** Полный базовый ID (без .ACn), якоря по краям. */
export const BASE_ID_RE = /^(?:US|UC|FR|NFR|TC)(?:-[A-Z]{2,4})?-\d{2,6}$/;

/** P2-55: единый формат TC-ID с опциональным доменным суффиксом (TC-01, TC-API-01). */
export const TC_ID_RE = /^TC(?:-[A-Z]{2,4})?-\d{2,6}$/;

/** Заголовок TC-секции в тест-документе (`## TC-API-01 ...`), группа 1 — ID целиком. */
export const TC_HEADING_RE = /^#{1,6}\s+(TC(?:-[A-Z]{2,4})?-\d{2,6})\b/;

/**
 * ID требования в начале заголовка секции/документа (для splitCollection и индекса).
 * Политика TC (P2-7.2): TC — токены тест-кейсов; они индексируются как объявления
 * навигацией (findDeclarationLocations через ID_TOKEN_REGEX), но НЕ являются
 * секциями требований, поэтому здесь TC намеренно исключён.
 */
export const HEADING_ID_RE = /^(?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\b/;

export const TYPE_PREFIX: Record<string, string> = {
  'user-story': 'US',
  'use-case': 'UC',
  prd: 'FR',
  nfr: 'NFR',
};

export const KNOWN_TYPES = Object.keys(TYPE_PREFIX);

/** Кэш скомпилированных паттернов ID по типу и источнику (P2-19.3). */
const PATTERN_CACHE = new Map<string, RegExp>();
/** P2-82: LRU-кап как у parse-кэша; размер — для doctor. */
const PATTERN_CACHE_MAX = 256;
export function idPatternCacheSize(): number {
  return PATTERN_CACHE.size;
}
function cacheIdPattern(key: string, re: RegExp): RegExp {
  PATTERN_CACHE.set(key, re);
  while (PATTERN_CACHE.size > PATTERN_CACHE_MAX) {
    const oldest = PATTERN_CACHE.keys().next().value;
    if (oldest === undefined) break;
    PATTERN_CACHE.delete(oldest);
  }
  return re;
}

export function patternForType(type: string | undefined, custom: Record<string, string>): RegExp {
  const raw = type ? custom[type] : undefined;
  const key = `${type ?? ''}\0${raw ?? ''}`;
  const cached = PATTERN_CACHE.get(key);
  if (cached) {
    PATTERN_CACHE.delete(key);
    PATTERN_CACHE.set(key, cached);
    return cached;
  }
  if (type && raw) {
    try {
      new RegExp(raw);
    } catch (err) {
      throw new Error(
        `Некорректная регулярка ids.patterns["${type}"]: ${raw} (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    // Кастомный паттерн применяется к ID целиком, а не как подстрока;
    // внешние якоря исходника не дублируем (иначе ^(?:^...$)$ в сообщениях).
    let body = raw;
    if (body.startsWith('^')) body = body.slice(1);
    if (body.endsWith('$') && !body.endsWith('\\$')) body = body.slice(0, -1);
    const re = new RegExp(`^(?:${body})$`);
    return cacheIdPattern(key, re);
  }
  const re =
    type === 'use-case'
      ? /^UC(?:-[A-Z]{2,4})?-\d{2,6}$/
      : new RegExp(
          `^${(type && TYPE_PREFIX[type]) || '(?:US|UC|FR|NFR|TC)'}(?:-[A-Z]{2,4})?-\\d{2,6}$`,
        );
  return cacheIdPattern(key, re);
}

export function baseId(id: string): string {
  return id.split('.')[0] ?? id;
}

/** F-30.1: словарь глаголов связей (единый для SA-STR-010 и графа). */
export type RelationType =
  | 'implements'
  | 'supersedes'
  | 'depends-on'
  | 'related'
  | 'covers'
  | 'verifies'
  | 'derives'
  | 'conflicts-with'
  | 'refines'
  | 'references';

export const RELATION_PATTERNS: { relation: RelationType; re: RegExp }[] = [
  {
    relation: 'implements',
    re: /реализует|реализуют|реализуя|реализовать|implement|покрывает|покрывают|covers?/i,
  },
  { relation: 'supersedes', re: /заменяет|заменяют|заменить|supersed|вместо/i },
  {
    relation: 'depends-on',
    re: /зависит от|требует|требуют|depends|requires|нуждается|нужен/i,
  },
  { relation: 'related', re: /связан|related|относится к|см\.|ссыла/i },
];

/**
 * F-30.1: тип связи по окнам прозы вокруг упоминания ID (окно до ID в пределах
 * предложения + окно после). Явный маркер `implements:` и т.п. в конце окна до ID —
 * сильная связь; иначе побеждает ближайший глагол (пре- или постпозитивный).
 */
export function resolveRelation(
  windowText: string,
  afterText: string,
): { relation: RelationType; explicit: boolean; matched: boolean } {
  const explicit = windowText.match(/\b(implements|supersedes|depends-on|related)\s*:\s*$/i);
  if (explicit?.[1]) {
    return { relation: explicit[1].toLowerCase() as RelationType, explicit: true, matched: true };
  }
  let relation: RelationType = 'related';
  let bestAt = -1;
  for (const { relation: rel, re } of RELATION_PATTERNS) {
    const matches = [...windowText.matchAll(new RegExp(re.source, 'gi'))];
    const last = matches[matches.length - 1];
    if (last?.index !== undefined && last.index > bestAt) {
      bestAt = last.index;
      relation = rel;
    }
  }
  let afterDist = Number.POSITIVE_INFINITY;
  let afterRelation: RelationType | undefined;
  for (const { relation: rel, re } of RELATION_PATTERNS) {
    const found = new RegExp(re.source, 'i').exec(afterText);
    if (found?.index !== undefined && found.index < afterDist) {
      afterDist = found.index;
      afterRelation = rel;
    }
  }
  const beforeDist = bestAt >= 0 ? windowText.length - (bestAt + 1) : Number.POSITIVE_INFINITY;
  if (afterRelation !== undefined && afterDist < beforeDist) {
    relation = afterRelation;
  }
  return { relation, explicit: false, matched: bestAt >= 0 || afterRelation !== undefined };
}

export function extractReferences(doc: ParsedDocument): IdReference[] {
  const refs: IdReference[] = [];
  for (const segment of doc.segments) {
    ID_TOKEN_REGEX.lastIndex = 0;
    let m = ID_TOKEN_REGEX.exec(segment.text);
    while (m !== null) {
      refs.push({ id: m[0], range: locateInSegment(segment, m.index, m[0].length) });
      m = ID_TOKEN_REGEX.exec(segment.text);
    }
  }
  return refs;
}

/** P2-63: сегментные ссылки + ID из inline-code (для графа, incremental и SA-STR-010). */
export function extractAllReferences(doc: ParsedDocument): IdReference[] {
  return [...extractReferences(doc), ...(doc.inlineRefs ?? [])];
}

export type WorkspaceIndex = Map<string, ParsedDocument[]>;

/** Единый источник объявлений ID документа: frontmatter + ID-заголовки. */
export function collectDeclaredIds(doc: ParsedDocument): string[] {
  const ids = new Set<string>();
  if (doc.frontmatter?.id) ids.add(doc.frontmatter.id);
  // Реальные корпуса (например, ZooTicket) держат ID в заголовках вида «# FR-01 — …»:
  // такие документы тоже являются источниками ссылок, а не только frontmatter.
  for (const heading of doc.headings) {
    const m = heading.text.match(HEADING_ID_RE);
    if (m) ids.add(m[0]);
  }
  return [...ids];
}

export function buildWorkspaceIndex(docs: ParsedDocument[]): WorkspaceIndex {
  const index: WorkspaceIndex = new Map();
  for (const doc of docs) {
    for (const id of collectDeclaredIds(doc)) {
      const list = index.get(id) ?? [];
      if (!list.includes(doc)) list.push(doc);
      index.set(id, list);
    }
  }
  return index;
}

export function findLineOfField(source: string, field: string): number {
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (new RegExp(`^${field}\\s*:`).test(lines[i] ?? '')) return i + 1;
  }
  return 1;
}
