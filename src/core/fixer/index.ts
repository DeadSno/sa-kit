import { randomUUID } from 'node:crypto';
import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { SaKitConfig } from '../config/index.js';
import {
  headingIdRegex,
  type IdPrefixMap,
  patternForType,
  TYPE_PREFIX,
  typeForIdPrefix,
} from '../ids/index.js';
import { AC_HEADING_RE, parseDocument, splitCollection } from '../parser/index.js';
import { BENEFIT_RE, hasNegativeScenario, ROLE_GOAL_RE, triadScopeText } from '../rules/helpers.js';
import { findQuoteOccurrences } from '../semantic/index.js';
import type { Diagnostic, Frontmatter, ParsedDocument, SemanticFinding } from '../types/index.js';
import type { InputFile } from '../validator/index.js';

/**
 * Атомарная запись текста: tmp-файл в том же каталоге + rename (P2-33).
 * При ошибке временный файл убирается, исходный не усекается.
 */
export function atomicWriteTextFileSync(path: string, content: string): void {
  const tmp = join(dirname(path), `.tmp-${process.pid}-${randomUUID()}`);
  try {
    writeFileSync(tmp, content, 'utf8');
    renameSync(tmp, path);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // временный файл уже отсутствует
    }
    throw err;
  }
}

export interface FixResult {
  path: string;
  source: string;
  changed: boolean;
  appliedRules: string[];
  /** Причина отказа от авто-фикса (например, документ-коллекция, P0-17). */
  skippedReason?: string;
}

/** Исходный EOL файла (P1-30.2): первая `\r\n` означает CRLF-документ. */
function detectEol(source: string): string {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

/** Построчный сплит без `\r` в конце элементов (CRLF и LF дают одинаковые строки). */
function splitLines(source: string): string[] {
  return source.split(/\r?\n/);
}

function yamlScalar(value: string): string {
  if (value === '') return '""';
  const needsQuote =
    value.trim() !== value ||
    /^(?:true|false|yes|no|on|off|null|~)$/i.test(value) ||
    /^[+-]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) ||
    /^\d{4}-\d{2}-\d{2}/.test(value) ||
    /^[-?:](?:\s|$)/.test(value) ||
    /^['"!&*{},[\]|>@`%]/.test(value) ||
    /:\s/.test(value) ||
    /\s#/.test(value) ||
    /[:#[\]{}>|*&!%@`]/.test(value);
  return needsQuote ? JSON.stringify(value) : value;
}

function domainFromUsed(used: Set<string>, prefixes?: IdPrefixMap): string | undefined {
  const counts = new Map<string, number>();
  for (const id of used) {
    if (typeForIdPrefix(id, prefixes) !== 'use-case') continue;
    const m = id.match(/^[A-Z]{2,6}-([A-Z]{2,4})-\d+$/);
    if (m?.[1]) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}

function digitsWidth(raw: string): number {
  const exact = raw.match(/\\d\{(\d+)(?:,(\d*))?\}/);
  if (exact?.[1]) return Number.parseInt(exact[1], 10);
  const bracket = raw.match(/\[0-9\]\{(\d+)(?:,(\d*))?\}/);
  if (bracket?.[1]) return Number.parseInt(bracket[1], 10);
  return 3;
}

/** Строит следующий ID по кастомному паттерну ids.patterns; null — паттерн не разобран. */
function idFromPattern(
  type: string,
  raw: string,
  used: Set<string>,
  domain: string | undefined,
  prefixes?: IdPrefixMap,
): string | null {
  const pattern = patternForType(type, { [type]: raw }, prefixes);
  let max = 0;
  for (const id of used) {
    if (!pattern.test(id)) continue;
    const m = id.match(/(\d+)$/);
    if (m?.[1]) max = Math.max(max, Number.parseInt(m[1], 10));
  }
  const digits = String(max + 1).padStart(digitsWidth(raw), '0');
  let s = raw.trim();
  if (s.startsWith('^')) s = s.slice(1);
  if (s.endsWith('$') && !s.endsWith('\\$')) s = s.slice(0, -1);
  const unwrap = (body: string): string =>
    body.startsWith('(?:') && body.endsWith(')') ? body.slice(3, -1) : body;
  s = unwrap(s);
  if (s.startsWith('^')) s = s.slice(1);
  if (s.endsWith('$') && !s.endsWith('\\$')) s = s.slice(0, -1);
  // Домен use-case: опциональная группа — по конвенции корпуса, иначе без домена.
  s = s.replace(/\(\?:-\[A-Z\]\{2,4\}\)(\?)?|-\[A-Z\]\{2,4\}/g, (whole) => {
    if (whole.startsWith('(?:')) {
      const optional = whole.endsWith('?');
      const replacement = domain ? `-${domain}` : optional ? '' : '-XX';
      return replacement;
    }
    return `-${domain ?? 'XX'}`;
  });
  s = s.replace(/\[A-Z\]\{\d+(?:,\d*)?\}/g, domain ?? 'XX');
  const prefix = TYPE_PREFIX[type] ?? 'US';
  s = s.replace(/\(\?:(?:US|UC|FR|NFR|TC)(?:\|(?:US|UC|FR|NFR|TC))*\)/g, (whole) => {
    const alts = whole
      .replace(/^\(\?:/, '')
      .replace(/^\(/, '')
      .replace(/\)$/, '')
      .split('|');
    return alts.includes(prefix) ? prefix : (alts[0] ?? whole);
  });
  s = s.replace(
    /\\d\{\d+(?:,\d*)?\}|\\d\+|\\d|\[0-9\]\{\d+(?:,\d*)?\}|\[0-9\]\+|\[0-9\]/g,
    '\u0001',
  );
  s = s.replace(/\\([.\-\\])/g, '$1');
  if (/[()[\]{}*+?|]/.test(s)) return null;
  if (!s.includes('\u0001')) return null;
  return s.replaceAll('\u0001', digits);
}

function nextIdForType(
  type: string,
  used: Set<string>,
  customPatterns: Record<string, string> = {},
  prefixes?: IdPrefixMap,
): string {
  const prefix = TYPE_PREFIX[type] ?? 'US';
  const domain = type === 'use-case' ? domainFromUsed(used, prefixes) : undefined;
  const raw = customPatterns[type];
  let id: string | null = null;
  if (raw) {
    id = idFromPattern(type, raw, used, domain, prefixes);
  }
  if (!id) {
    const pattern = patternForType(type, customPatterns, prefixes);
    let max = 0;
    for (const candidate of used) {
      const m = candidate.match(new RegExp(`^${prefix}-(?:[A-Z]{2,4}-)?(\\d+)$`));
      if (m?.[1] && (pattern.test(candidate) || !raw)) {
        max = Math.max(max, Number.parseInt(m[1], 10));
      }
    }
    const body = type === 'use-case' && domain ? `${prefix}-${domain}` : prefix;
    id = `${body}-${String(max + 1).padStart(3, '0')}`;
  }
  used.add(id);
  return id;
}

function titleFromDoc(doc: ParsedDocument, prefixes?: IdPrefixMap): string {
  const h1 = doc.headings.find((h) => h.depth === 1);
  if (!h1) return 'Новое требование';
  const stripped = h1.text
    .replace(new RegExp(`${headingIdRegex(prefixes).source}\\s*[—–-]?\\s*`), '')
    .trim();
  return stripped || h1.text;
}

function synthesizeFieldLines(fm: Frontmatter): [string, string][] {
  const orderedKeys = ['id', 'type', 'title', 'status', 'priority', 'version', 'supersedes'];
  const out: [string, string][] = [];
  const seen = new Set<string>();
  const push = (k: string, v: unknown): void => {
    if (seen.has(k) || k === 'lint') return;
    if (typeof v === 'string' && v !== '') out.push([k, v]);
    else if (typeof v === 'number') out.push([k, String(v)]);
    seen.add(k);
  };
  for (const k of orderedKeys) push(k, fm[k]);
  for (const [k, v] of Object.entries(fm)) push(k, v);
  return out;
}

/**
 * Восстановление валидных полей из YAML-блока при ошибке «поле не строка» (P1-33.1):
 * парсер в этом случае отбрасывает весь frontmatter, а фиксеру нужны уцелевшие
 * строковые поля, чтобы знать, чего не хватает (пустые поля заменяются на месте).
 */
function recoverStringFields(lines: string[]): Frontmatter {
  const closeIdx = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (closeIdx <= 0) return {};
  let raw: unknown;
  try {
    raw = parseYaml(lines.slice(1, closeIdx).join('\n'));
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const fm: Frontmatter = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && v !== '') fm[k] = v;
  }
  return fm;
}

function fixFrontmatter(
  file: InputFile,
  usedIds: Set<string>,
  config: SaKitConfig,
): { source: string; changed: boolean } {
  const doc = parseDocument(file.path, file.source, {
    fieldMap: config.frontmatterFieldMap,
    prefixes: config.ids.prefixes,
  });
  // P2-121: BOM отделяем/возвращаем явно — иначе lines[0] «\uFEFF---» не считается
  // YAML-блоком, и синтез frontmatter дублирует существующий.
  const bom = file.source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const bodySource = bom ? file.source.slice(1) : file.source;
  const eol = detectEol(bodySource);
  const lines = splitLines(bodySource);
  const hasYamlBlock = lines[0]?.trim() === '---';
  let fm: Frontmatter = doc.frontmatter ?? {};
  if (doc.frontmatterError) {
    // P1-33.1: ошибка «поле не строка/null» (например, пустой `id:`) чинится на
    // месте по восстановленным полям; прочие ошибки YAML (битый синтаксис, дубли
    // ключей) фиксер не трогает — для дублей ключей planFixes отказывает явно.
    if (!/должно быть строкой/.test(doc.frontmatterError) || !hasYamlBlock) {
      return { source: file.source, changed: false };
    }
    fm = recoverStringFields(lines);
  }
  const missing: [string, string][] = [];
  if (!fm.title) missing.push(['title', titleFromDoc(doc, config.ids.prefixes)]);
  if (!fm.type) missing.push(['type', 'user-story']);
  if (!fm.status) missing.push(['status', 'draft']);
  if (!fm.id) {
    const type = fm.type ?? 'user-story';
    missing.push(['id', nextIdForType(type, usedIds, config.ids.patterns, config.ids.prefixes)]);
  }
  if (missing.length === 0) return { source: file.source, changed: false };

  if (hasYamlBlock) {
    const closeIdx = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (closeIdx > 0) {
      // Пустые существующие поля заменяем на месте (иначе дубль ключа в YAML),
      // отсутствующие — вставляем перед закрывающим ---.
      const linesToInsert: string[] = [];
      for (const [k, v] of missing) {
        const line = `${k}: ${yamlScalar(v)}`;
        const keyRe = new RegExp(`^${k}\\s*:`);
        const existingIdx = lines.findIndex((l, i) => i > 0 && i < closeIdx && keyRe.test(l));
        if (existingIdx > 0) lines[existingIdx] = line;
        else linesToInsert.push(line);
      }
      if (linesToInsert.length > 0) lines.splice(closeIdx, 0, ...linesToInsert);
      return { source: `${bom}${lines.join(eol)}`, changed: true };
    }
  }
  // Синтезированный frontmatter (шапка-таблица/ID в заголовке без YAML-блока):
  // материализуем все синтезированные поля, иначе настоящий YAML из одного
  // недостающего поля при следующем парсинге перекроет синтез и потеряет id/title/type.
  const synthesized = doc.frontmatter !== null && lines[0]?.trim() !== '---';
  const fieldMap = new Map<string, string>(
    synthesized ? synthesizeFieldLines(doc.frontmatter ?? {}) : [],
  );
  for (const [k, v] of missing) fieldMap.set(k, v);
  const uniqueFields = [...fieldMap.entries()];
  const linesToInsert = uniqueFields.map(([k, v]) => `${k}: ${yamlScalar(v)}`);
  const block = ['---', ...linesToInsert, '---', ''].join(eol);
  return { source: `${bom}${block}${eol}${bodySource}`, changed: true };
}

function insertAfterH1(source: string, skeleton: string): string {
  const eol = detectEol(source);
  const lines = splitLines(source);
  const h1Idx = lines.findIndex((l) => /^\uFEFF?#\s+/.test(l));
  if (h1Idx >= 0) {
    lines.splice(h1Idx + 1, 0, '', skeleton);
    return lines.join(eol);
  }
  return `${source.replace(/(?:\r?\n)*$/, eol)}${eol}${skeleton}${eol}`;
}

function appendSection(source: string, heading: string, body: string): string {
  const eol = detectEol(source);
  const sep = /(?:\r\n|\n)$/.test(source) ? eol : `${eol}${eol}`;
  return `${source}${sep}${heading}${eol}${eol}${body}${eol}`;
}

/**
 * Детерминированные авто-фиксы (--fix): недостающие поля frontmatter (с генерацией
 * следующего свободного ID), скелет триады истории, разделы критериев и негативного сценария.
 */
export interface PlanFixesOptions {
  /** Применять только фикс одного правила (для editor quick-fix). */
  onlyRule?: string;
  /** Дополнительные файлы воркспейса только для учёта уже занятых ID (quick-fix). */
  workspaceInputs?: InputFile[];
  /** Явно занятые ID (альтернатива workspaceInputs). */
  usedIds?: Iterable<string>;
}

export function planFixes(
  files: InputFile[],
  config: SaKitConfig,
  opts: PlanFixesOptions = {},
): FixResult[] {
  const only = opts.onlyRule;
  const stepEnabled = (rules: string[]): boolean => !only || rules.includes(only);
  const off = (ruleId: string): boolean => config.rules[ruleId] === 'off';
  const usedIds = new Set<string>();
  const seedUsedIds = (f: InputFile): void => {
    const doc = parseDocument(f.path, f.source, { prefixes: config.ids.prefixes });
    if (doc.frontmatter?.id) usedIds.add(doc.frontmatter.id);
    const hre = headingIdRegex(config.ids.prefixes);
    for (const h of doc.headings) {
      const m = h.text.match(hre);
      if (m?.[0]) usedIds.add(m[0]);
    }
  };
  for (const f of files) seedUsedIds(f);
  for (const f of opts.workspaceInputs ?? []) seedUsedIds(f);
  for (const id of opts.usedIds ?? []) usedIds.add(id);

  return files.map((file) => {
    // Документ-коллекция (секции «### FR-01» без файлового frontmatter-id):
    // файловый авто-фикс материализует id на уровне файла и отключает
    // splitCollection в следующих прогонах. Безопаснее явно отказаться (P0-17).
    const parsed = parseDocument(file.path, file.source, {
      fieldMap: config.frontmatterFieldMap,
      prefixes: config.ids.prefixes,
    });
    if (
      !parsed.frontmatter?.id &&
      splitCollection(parsed, {
        fieldMap: config.frontmatterFieldMap,
        prefixes: config.ids.prefixes,
      }).length > 0
    ) {
      return {
        path: file.path,
        source: file.source,
        changed: false,
        appliedRules: [],
        skippedReason:
          'документ-коллекция: файловый --fix не применяется, исправляйте секции вручную',
      };
    }
    // Дублирующиеся ключи YAML: правки по такому frontmatter небезопасны —
    // явный отказ только для этого файла (P1-33.1), остальные файлы чинятся как обычно.
    if (parsed.frontmatterError && /unique|дублир/i.test(parsed.frontmatterError)) {
      return {
        path: file.path,
        source: file.source,
        changed: false,
        appliedRules: [],
        skippedReason:
          'frontmatter: дублирующиеся ключи YAML — исправьте вручную, авто-фикс для файла пропущен',
      };
    }
    const applied: string[] = [];
    let source = file.source;

    const fmFix =
      (off('SA-STR-001') && off('SA-STR-004')) || !stepEnabled(['SA-STR-001', 'SA-STR-004'])
        ? { source, changed: false }
        : fixFrontmatter({ path: file.path, source }, usedIds, config);
    if (fmFix.changed) {
      source = fmFix.source;
      applied.push('SA-STR-001', 'SA-STR-004');
    }

    let doc = parseDocument(file.path, source, {
      fieldMap: config.frontmatterFieldMap,
      prefixes: config.ids.prefixes,
    });
    // P1-58: детект — те же источники, что у правил SA-STR-005/009, иначе фиксер
    // «видит» исправляемость там, где правило её не видит (и наоборот).
    const triadText = triadScopeText(doc);
    const isUserStory = doc.frontmatter?.type === 'user-story';
    const hasTriad = ROLE_GOAL_RE.test(triadText) && BENEFIT_RE.test(triadText);
    if (isUserStory && !hasTriad && !off('SA-STR-005') && stepEnabled(['SA-STR-005'])) {
      source = insertAfterH1(source, 'Как пользователь, я хочу <действие>, чтобы <ценность>.');
      applied.push('SA-STR-005');
      doc = parseDocument(file.path, source, {
        fieldMap: config.frontmatterFieldMap,
        prefixes: config.ids.prefixes,
      });
    }

    const hasAc = doc.headings.some((h) => AC_HEADING_RE.test(h.text));
    if (!hasAc && !off('SA-STR-007') && stepEnabled(['SA-STR-007', 'SA-STR-008'])) {
      source = appendSection(source, '## Критерии приёмки', '- AC1:');
      applied.push('SA-STR-007', 'SA-STR-008');
      doc = parseDocument(file.path, source, {
        fieldMap: config.frontmatterFieldMap,
        prefixes: config.ids.prefixes,
      });
    }

    if (!hasNegativeScenario(doc) && !off('SA-STR-009') && stepEnabled(['SA-STR-009'])) {
      source = appendSection(
        source,
        '## Негативный сценарий',
        'Опишите поведение при недопустимом вводе или ошибке.',
      );
      applied.push('SA-STR-009');
    }

    return { path: file.path, source, changed: source !== file.source, appliedRules: applied };
  });
}

export interface MinimalTextEdit {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
  newText: string;
}

/** Минимальная построчная правка между старым и новым текстом (F-07.5) вместо замены всего документа. */
export function minimalTextEdit(oldText: string, newText: string): MinimalTextEdit {
  if (oldText === newText) {
    return { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 0, newText: '' };
  }
  const eol = detectEol(oldText);
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  )
    prefix++;
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  )
    suffix++;
  const oldEndLine = oldLines.length - suffix;
  const newEndLine = newLines.length - suffix;
  const inserted = newLines.slice(prefix, newEndLine);
  if (suffix === 0) {
    const lastLine = oldLines.length - 1;
    if (prefix >= oldLines.length) {
      return {
        startLine: lastLine,
        startCharacter: oldLines[lastLine]?.length ?? 0,
        endLine: lastLine,
        endCharacter: oldLines[lastLine]?.length ?? 0,
        newText: `${eol}${inserted.join(eol)}`,
      };
    }
    return {
      startLine: prefix,
      startCharacter: 0,
      endLine: lastLine,
      endCharacter: oldLines[lastLine]?.length ?? 0,
      newText: inserted.join(eol),
    };
  }
  return {
    startLine: prefix,
    startCharacter: 0,
    endLine: oldEndLine,
    endCharacter: 0,
    newText: inserted.length > 0 ? `${inserted.join(eol)}${eol}` : '',
  };
}

export interface QuickFixPlan {
  ruleId: string;
  title: string;
  newSource: string;
}

const QUICKFIX_TITLES: Record<string, string> = {
  'SA-STR-001': 'SA-Kit: добавить недостающие поля frontmatter',
  'SA-STR-004': 'SA-Kit: добавить недостающие поля frontmatter',
  'SA-STR-005': 'SA-Kit: вставить скелет триады истории',
  'SA-STR-007': 'SA-Kit: добавить раздел критериев приёмки',
  'SA-STR-008': 'SA-Kit: добавить раздел критериев приёмки',
  'SA-STR-009': 'SA-Kit: добавить раздел негативного сценария',
};

function replaceRangeText(source: string, range: Diagnostic['range'], replacement: string): string {
  const lines = source.split('\n');
  const offsetOf = (line: number, column: number): number => {
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
      offset += (lines[i]?.length ?? 0) + 1;
    }
    return offset + Math.max(0, column - 1);
  };
  const start = offsetOf(range.start.line, range.start.column);
  const end = offsetOf(range.end.line, range.end.column);
  return source.slice(0, start) + replacement + source.slice(end);
}

/**
 * План быстрого исправления одной диагностики для редакторов:
 * suggestion семантики применяется точечно, структурные правила — через planFixes(onlyRule).
 */
export function planQuickFixForDiagnostic(
  file: InputFile,
  config: SaKitConfig,
  diagnostic: Diagnostic,
  opts: { workspaceInputs?: InputFile[]; usedIds?: Iterable<string> } = {},
): QuickFixPlan | null {
  if (diagnostic.suggestion) {
    return {
      ruleId: diagnostic.ruleId,
      title: 'SA-Kit: применить предложенную замену',
      newSource: replaceRangeText(file.source, diagnostic.range, diagnostic.suggestion),
    };
  }
  const [fixed] = planFixes([file], config, {
    onlyRule: diagnostic.ruleId,
    workspaceInputs: opts.workspaceInputs,
    usedIds: opts.usedIds,
  });
  if (!fixed?.changed) return null;
  const relevant =
    diagnostic.ruleId === 'SA-STR-001' || diagnostic.ruleId === 'SA-STR-004'
      ? fixed.appliedRules.some((r) => r === 'SA-STR-001' || r === 'SA-STR-004')
      : fixed.appliedRules.includes(diagnostic.ruleId);
  if (!relevant) return null;
  return {
    ruleId: diagnostic.ruleId,
    title: QUICKFIX_TITLES[diagnostic.ruleId] ?? 'SA-Kit: исправить',
    newSource: fixed.source,
  };
}

export interface SuggestionRangeFix {
  range: Diagnostic['range'];
  fragment: string;
  replacement: string;
}

/**
 * Применяет несколько точечных замен по диапазонам одного текста (AI-кандидаты
 * `--fix-ai-apply`, P1-39): в обратном порядке по позициям, с проверкой, что
 * фрагмент по диапазону всё ещё совпадает с ожидаемым. При перекрытии диапазонов,
 * многострочном диапазоне или расхождении фрагмента возвращает null — вызывающий
 * код не пишет файл (частичное применение поверх сдвинутых координат запрещено).
 */
export function applySuggestionRangeFixes(
  source: string,
  fixes: SuggestionRangeFix[],
): string | null {
  const sortedAsc = [...fixes].sort(
    (a, b) =>
      a.range.start.line - b.range.start.line || a.range.start.column - b.range.start.column,
  );
  for (let i = 1; i < sortedAsc.length; i++) {
    const prev = sortedAsc[i - 1];
    const cur = sortedAsc[i];
    if (!prev || !cur) continue;
    const overlaps =
      cur.range.start.line < prev.range.end.line ||
      (cur.range.start.line === prev.range.end.line &&
        cur.range.start.column < prev.range.end.column);
    if (overlaps) return null;
  }
  let out = source;
  for (const fix of [...sortedAsc].reverse()) {
    if (fix.range.start.line !== fix.range.end.line) return null;
    const line = out.split('\n')[fix.range.start.line - 1] ?? '';
    const current = line.slice(fix.range.start.column - 1, fix.range.end.column - 1);
    if (current !== fix.fragment) return null;
    out = replaceRangeText(out, fix.range, fix.replacement);
  }
  return out;
}

/**
 * Применяет replacement из semantic findings к тексту. Каждая находка занимает
 * первое свободное (не перекрывающееся с уже занятыми) вхождение цитаты —
 * с нормализацией пробелов; дубликаты и перекрывающиеся замены пропускаются.
 * Замены применяются от конца документа, чтобы индексы не сдвигались.
 */
export function applySemanticReplacements(source: string, findings: SemanticFinding[]): string {
  const claimed: { start: number; end: number }[] = [];
  const reps: { start: number; end: number; replacement: string }[] = [];
  for (const f of findings) {
    if (!f.replacement) continue;
    const occ = findQuoteOccurrences(source, f.evidenceQuote).find(
      (o) => !claimed.some((c) => o.start < c.end && c.start < o.end),
    );
    if (!occ) continue;
    claimed.push(occ);
    reps.push({ start: occ.start, end: occ.end, replacement: f.replacement });
  }
  reps.sort((a, b) => b.start - a.start);
  let out = source;
  for (const r of reps) {
    out = out.slice(0, r.start) + r.replacement + out.slice(r.end);
  }
  return out;
}
