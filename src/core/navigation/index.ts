import type { SaKitConfig } from '../config/index.js';
import { baseId, ID_TOKEN_REGEX } from '../ids/index.js';
import { parseDocument, splitCollection } from '../parser/index.js';
import { EN_VAGUE_WORDS, RU_STEM_BY_WORD, RU_VAGUE_WORDS } from '../rules/dictionaries.js';

export interface NavInput {
  path: string;
  source: string;
}

export interface RequirementInfo {
  id: string;
  title?: string;
  type?: string;
  status?: string;
  path: string;
  refs: number;
}

export interface DeclarationLocation {
  path: string;
  line: number;
  character: number;
  endCharacter: number;
}

export function buildRequirementIndex(
  inputs: NavInput[],
  config: SaKitConfig,
): Map<string, RequirementInfo> {
  const index = new Map<string, RequirementInfo>();
  for (const input of inputs) {
    const doc = parseDocument(input.path, input.source);
    const docs = config.collections.enabled && !doc.frontmatter?.id ? splitCollection(doc) : [doc];
    for (const d of docs) {
      const id = d.frontmatter?.id;
      if (!id) continue;
      const base = baseId(id);
      if (!index.has(base)) {
        index.set(base, {
          id,
          path: d.path.split('#')[0] ?? d.path,
          refs: 0,
          ...(d.frontmatter?.title ? { title: d.frontmatter.title } : {}),
          ...(d.frontmatter?.type ? { type: d.frontmatter.type } : {}),
          ...(d.frontmatter?.status ? { status: d.frontmatter.status } : {}),
        });
      }
    }
  }
  for (const input of inputs) {
    for (const line of input.source.split('\n')) {
      const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
      for (const m of line.matchAll(re)) {
        const info = index.get(baseId(m[0]));
        if (info) info.refs++;
      }
    }
  }
  return index;
}

export function findDeclarationLocations(inputs: NavInput[], token: string): DeclarationLocation[] {
  const targetBase = baseId(token);
  const locations: DeclarationLocation[] = [];
  for (const input of inputs) {
    input.source.split('\n').forEach((line, lineIdx) => {
      const fm = line.match(/^\s*id:\s*(\S+)/);
      const heading = line.match(/^#{1,6}\s+(\S+)/);
      const candidate = fm?.[1] ?? heading?.[1];
      if (!candidate || baseId(candidate) !== targetBase) return;
      const ch = line.indexOf(candidate);
      if (ch < 0) return;
      locations.push({
        path: input.path,
        line: lineIdx,
        character: ch,
        endCharacter: ch + candidate.length,
      });
    });
  }
  return locations;
}

export function tokenAtLine(
  lineText: string,
  character: number,
): { token: string; index: number } | undefined {
  const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
  for (const m of lineText.matchAll(re)) {
    if (m.index !== undefined && character >= m.index && character < m.index + m[0].length) {
      return { token: m[0], index: m.index };
    }
  }
  return undefined;
}

export type HoverInfo =
  | {
      kind: 'requirement';
      info: RequirementInfo;
      range: { line: number; character: number; endCharacter: number };
    }
  | {
      kind: 'vague';
      word: string;
      range: { line: number; character: number; endCharacter: number };
    };

export function hoverForPosition(
  inputs: NavInput[],
  config: SaKitConfig,
  currentPath: string,
  position: { line: number; character: number },
): HoverInfo | null {
  const ordered = [
    ...inputs.filter((i) => i.path === currentPath),
    ...inputs.filter((i) => i.path !== currentPath),
  ];
  const current = ordered.find((i) => i.path === currentPath) ?? inputs[0];
  if (!current) return null;
  const lineText = current.source.split('\n')[position.line] ?? '';

  const found = tokenAtLine(lineText, position.character);
  if (found) {
    const info = buildRequirementIndex(ordered, config).get(baseId(found.token));
    if (info) {
      return {
        kind: 'requirement',
        info,
        range: {
          line: position.line,
          character: found.index,
          endCharacter: found.index + found.token.length,
        },
      };
    }
  }

  let start = position.character;
  let end = position.character;
  while (start > 0 && /[\p{L}-]/u.test(lineText[start - 1] ?? '')) start--;
  while (end < lineText.length && /[\p{L}-]/u.test(lineText[end] ?? '')) end++;
  const word = lineText.slice(start, end).toLowerCase();
  if (!word) return null;
  const stems = Object.values(RU_STEM_BY_WORD);
  const isVague =
    RU_VAGUE_WORDS.includes(word) ||
    EN_VAGUE_WORDS.includes(word) ||
    stems.some((s) => word.startsWith(s));
  if (!isVague) return null;
  return {
    kind: 'vague',
    word,
    range: { line: position.line, character: start, endCharacter: end },
  };
}
