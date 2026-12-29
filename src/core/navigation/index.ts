import type { SaKitConfig } from '../config/index.js';
import {
  baseId,
  baseIdRegex,
  collectDeclaredIds,
  type IdPrefixMap,
  idTokenRegex,
  patternForType,
  TC_ID_RE,
} from '../ids/index.js';
import { expandCollection, parseDocument } from '../parser/index.js';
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
    const doc = parseDocument(input.path, input.source, {
      fieldMap: config.frontmatterFieldMap,
      prefixes: config.ids.prefixes,
    });
    const docs = expandCollection(doc, config);
    for (const d of docs) {
      const declared = collectDeclaredIds(d);
      for (const id of declared) {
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
  }
  const re = idTokenRegex(config.ids.prefixes);
  for (const input of inputs) {
    for (const line of input.source.split('\n')) {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) {
        const info = index.get(baseId(m[0]));
        if (info) info.refs++;
      }
    }
  }
  return index;
}

/** Значение поля id во frontmatter (включая кавычки) и ID в заголовке до пунктуации (P2-7: из BASE_ID_RE). */
export function findDeclarationLocations(
  inputs: NavInput[],
  token: string,
  prefixes?: IdPrefixMap,
): DeclarationLocation[] {
  const targetBase = baseId(token);
  const baseBody = baseIdRegex(prefixes).source.replace(/^\^/, '').replace(/\$$/, '');
  const fmIdRe = new RegExp(`^\\s*id:\\s*["']?(${baseBody}(?:\\.AC\\d+)?)["']?`);
  const headingDeclRe = new RegExp(`^#{1,6}\\s+${baseBody}`);
  const tokenReOne = idTokenRegex(prefixes);
  const locations: DeclarationLocation[] = [];
  for (const input of inputs) {
    input.source.split('\n').forEach((line, lineIdx) => {
      const fm = fmIdRe.exec(line);
      tokenReOne.lastIndex = 0;
      const heading = headingDeclRe.test(line) ? tokenReOne.exec(line) : null;
      const candidate = fm?.[1] ?? heading?.[0];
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
  prefixes?: IdPrefixMap,
): { token: string; index: number } | undefined {
  const re = idTokenRegex(prefixes);
  for (const m of lineText.matchAll(re)) {
    if (m.index !== undefined && character >= m.index && character < m.index + m[0].length) {
      return { token: m[0], index: m.index };
    }
  }
  return undefined;
}

export interface RenameEdit {
  line: number;
  character: number;
  endCharacter: number;
  newText: string;
}

export interface RenamePlan {
  oldId: string;
  newId: string;
  files: { path: string; edits: RenameEdit[] }[];
}

// P2-55: формат TC-ID единый с ids (TC_ID_RE допускает доменный суффикс).

/**
 * План переименования ID требования по всему корпусу: объявления и все упоминания,
 * суффиксы критериев (.ACn) сохраняются. Префикс менять нельзя — это смена типа.
 */
export function planRename(
  inputs: NavInput[],
  oldToken: string,
  newId: string,
  config: SaKitConfig,
): RenamePlan {
  const oldBase = baseId(oldToken);
  if (oldBase.startsWith('TC-')) {
    if (!TC_ID_RE.test(newId)) {
      throw new Error(`Новый TC-ID «${newId}» не соответствует формату TC-NN или TC-DOMAIN-NN`);
    }
    if (newId === oldBase) throw new Error(`Новый ID совпадает со старым: ${newId}`);
    if (findDeclarationLocations(inputs, oldBase, config.ids.prefixes).length === 0) {
      throw new Error(`Тест-кейс ${oldBase} не объявлен заголовком ни в одном документе`);
    }
    const re = idTokenRegex(config.ids.prefixes);
    for (const input of inputs) {
      re.lastIndex = 0;
      for (const m of input.source.matchAll(re)) {
        if (baseId(m[0]) === newId) {
          throw new Error(`ID ${newId} уже существует (${input.path})`);
        }
      }
    }
  } else {
    const index = buildRequirementIndex(inputs, config);
    const info = index.get(oldBase);
    if (!info) throw new Error(`Требование ${oldBase} не найдено в воркспейсе`);
    if (!baseIdRegex(config.ids.prefixes).test(newId)) {
      throw new Error(`Новый ID «${newId}» не соответствует формату (префикс + номер, без .AC)`);
    }
    const oldPrefix = oldBase.match(/^([A-Z]{2,6})-/)?.[1];
    const newPrefix = newId.match(/^([A-Z]{2,6})-/)?.[1];
    if (!oldPrefix || oldPrefix !== newPrefix) {
      throw new Error(
        `Префикс ID менять нельзя: ${oldBase} → ${newId} (это другой тип требования)`,
      );
    }
    const pattern = patternForType(info.type, config.ids.patterns, config.ids.prefixes);
    if (!pattern.test(newId)) {
      throw new Error(
        `Новый ID «${newId}» не проходит паттерн типа ${info.type ?? '?'}: ${pattern.source}`,
      );
    }
    if (newId === oldBase) throw new Error(`Новый ID совпадает со старым: ${newId}`);
    if (index.has(newId)) throw new Error(`ID ${newId} уже существует (${index.get(newId)?.path})`);
  }

  const files: RenamePlan['files'] = [];
  const re = idTokenRegex(config.ids.prefixes);
  for (const input of inputs) {
    const edits: RenameEdit[] = [];
    input.source.split('\n').forEach((line, lineIdx) => {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) {
        if (baseId(m[0]) !== oldBase || m.index === undefined) continue;
        edits.push({
          line: lineIdx,
          character: m.index,
          endCharacter: m.index + m[0].length,
          newText: newId + m[0].slice(oldBase.length),
        });
      }
    });
    if (edits.length > 0) files.push({ path: input.path, edits });
  }
  return { oldId: oldBase, newId, files };
}

export interface DocumentLinkTarget {
  line: number;
  character: number;
  endCharacter: number;
  targetPath: string;
}

/** Ссылки документа на объявления требований: токены ID в тексте и markdown-ссылки с ID в URL. */
export function computeDocumentLinks(
  inputs: NavInput[],
  currentPath: string,
  prefixes?: IdPrefixMap,
): DocumentLinkTarget[] {
  const current = inputs.find((i) => i.path === currentPath);
  if (!current) return [];
  const declCache = new Map<string, DeclarationLocation[]>();
  const declarationsOf = (token: string): DeclarationLocation[] => {
    const base = baseId(token);
    const cached = declCache.get(base);
    if (cached) return cached;
    const decls = findDeclarationLocations(inputs, base, prefixes);
    declCache.set(base, decls);
    return decls;
  };

  const links: DocumentLinkTarget[] = [];
  const seen = new Set<string>();
  const push = (link: DocumentLinkTarget): void => {
    const key = `${link.line}:${link.character}:${link.targetPath}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push(link);
  };

  const re = idTokenRegex(prefixes);
  current.source.split('\n').forEach((lineText, lineIdx) => {
    re.lastIndex = 0;
    for (const m of lineText.matchAll(re)) {
      if (m.index === undefined) continue;
      const decls = declarationsOf(m[0]);
      const selfDecl = decls.some(
        (d) => d.path === currentPath && d.line === lineIdx && d.character === m.index,
      );
      if (selfDecl) continue;
      const target = decls[0];
      if (target) {
        push({
          line: lineIdx,
          character: m.index,
          endCharacter: m.index + m[0].length,
          targetPath: target.path,
        });
      }
    }
  });

  const doc = parseDocument(currentPath, current.source, { prefixes });
  const tokenReUrl = idTokenRegex(prefixes);
  for (const link of doc.links) {
    tokenReUrl.lastIndex = 0;
    const tokenInUrl = tokenReUrl.exec(link.url)?.[0];
    if (!tokenInUrl) continue;
    const target = declarationsOf(tokenInUrl)[0];
    if (!target) continue;
    push({
      line: link.range.start.line - 1,
      character: link.range.start.column - 1,
      endCharacter: link.range.end.column - 1,
      targetPath: target.path,
    });
  }

  return links.sort((a, b) => a.line - b.line || a.character - b.character);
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
  /** Предсобранный индекс (P2-3.3): LSP кэширует его между hover-вызовами. */
  prebuiltIndex?: Map<string, RequirementInfo>,
): HoverInfo | null {
  const ordered = [
    ...inputs.filter((i) => i.path === currentPath),
    ...inputs.filter((i) => i.path !== currentPath),
  ];
  const current = ordered.find((i) => i.path === currentPath) ?? inputs[0];
  if (!current) return null;
  const lineText = current.source.split('\n')[position.line] ?? '';

  const found = tokenAtLine(lineText, position.character, config.ids.prefixes);
  if (found) {
    const info = (prebuiltIndex ?? buildRequirementIndex(ordered, config)).get(baseId(found.token));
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
