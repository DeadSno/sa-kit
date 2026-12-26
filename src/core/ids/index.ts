import { locateInSegment } from '../parser/index.js';
import type { IdReference, ParsedDocument } from '../types/index.js';

export const ID_TOKEN_REGEX = /\b(?:US|UC|FR|NFR)-\d{3,6}(?:\.AC\d+)?\b/g;

export const TYPE_PREFIX: Record<string, string> = {
  'user-story': 'US',
  'use-case': 'UC',
  prd: 'FR',
  nfr: 'NFR',
};

export const KNOWN_TYPES = Object.keys(TYPE_PREFIX);

export function patternForType(type: string | undefined, custom: Record<string, string>): RegExp {
  if (type && custom[type]) {
    try {
      return new RegExp(custom[type]);
    } catch {
      return new RegExp(`^${TYPE_PREFIX[type] ?? '(?:US|UC|FR|NFR)'}-\\d{3,6}$`);
    }
  }
  const prefix = (type && TYPE_PREFIX[type]) || '(?:US|UC|FR|NFR)';
  return new RegExp(`^${prefix}-\\d{3,6}$`);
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

export function buildWorkspaceIndex(docs: ParsedDocument[]): WorkspaceIndex {
  const index: WorkspaceIndex = new Map();
  for (const doc of docs) {
    const id = doc.frontmatter?.id;
    if (!id) continue;
    const list = index.get(id) ?? [];
    list.push(doc);
    index.set(id, list);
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
