import { locateInSegment } from '../parser/index.js';
import type { IdReference, ParsedDocument } from '../types/index.js';

/** Токены ID в тексте (включая TC и суффиксы .ACn). */
export const ID_TOKEN_REGEX = /\b(?:US|UC|FR|NFR|TC)(?:-[A-Z]{2,4})?-\d{2,6}(?:\.AC\d+)?\b/g;

/** Полный базовый ID (без .ACn), якоря по краям. */
export const BASE_ID_RE = /^(?:US|UC|FR|NFR|TC)(?:-[A-Z]{2,4})?-\d{2,6}$/;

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

export function patternForType(type: string | undefined, custom: Record<string, string>): RegExp {
  if (type && custom[type]) {
    const raw = custom[type];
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
    return new RegExp(`^(?:${body})$`);
  }
  if (type === 'use-case') return /^UC(?:-[A-Z]{2,4})?-\d{2,6}$/;
  const prefix = (type && TYPE_PREFIX[type]) || '(?:US|UC|FR|NFR|TC)';
  return new RegExp(`^${prefix}(?:-[A-Z]{2,4})?-\\d{2,6}$`);
}

export function baseId(id: string): string {
  return id.split('.')[0] ?? id;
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
