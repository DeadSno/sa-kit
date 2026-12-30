import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import fg from 'fast-glob';
import { csvCell } from '../csv/index.js';
import { parseReqif, parseReqifRelations } from '../exporter/index.js';
import { findGraphCycles, type RequirementGraph } from '../graph/index.js';
import { baseId, type IdPrefixMap, idTokenRegex, TC_HEADING_RE } from '../ids/index.js';
import { buildXlsxWorkbook, extractXlsxRows } from '../importer/office.js';
import { acSectionRanges } from '../parser/index.js';
import type { ParsedDocument, TraceRef, TraceRefStatus, TraceReport } from '../types/index.js';

export const CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.java',
  '.go',
  '.rb',
  '.cs',
  '.php',
  '.rs',
  '.kt',
  '.kts',
  '.scala',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.swift',
  '.feature',
]);

const MAX_FILE_BYTES = 1_000_000;

/** P2-67.1: дефолтный ignore скана кода во всех каналах (не только node_modules/dist). */
export const TRACE_DEFAULT_IGNORE = [
  'node_modules/**',
  'dist/**',
  '.git/**',
  'coverage/**',
  '.sa-kit/**',
  'vendor/**',
  'build/**',
  'target/**',
  'out/**',
];

/** P2-67.2: кэш текстов файлов по mtime+size для повторных trace/rename сканов. */
const TEXT_CACHE_MAX = 512;
const textCache = new Map<string, { mtimeMs: number; size: number; text: string }>();

async function readTextCached(abs: string, st: { mtimeMs: number; size: number }): Promise<string> {
  const hit = textCache.get(abs);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.text;
  const text = await readFile(abs, 'utf8');
  textCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, text });
  while (textCache.size > TEXT_CACHE_MAX) {
    const oldest = textCache.keys().next().value;
    if (oldest === undefined) break;
    textCache.delete(oldest);
  }
  return text;
}
/** Лимит JUnit-отчёта (P1-29.4): отчёты прогонов больше кодовых файлов, но без капа — нельзя. */
const MAX_JUNIT_BYTES = 10_000_000;

export interface TraceOptions {
  rootDir: string;
  requirementIds: string[];
  exclude?: string[];
  /** Сканировать markdown тест-кейсы (TC-разделы) как источники трасс. */
  includeDocs?: boolean;
  /** Glob-паттерны документов, которые нельзя считать тестами (обычно include требований). */
  excludeDocs?: string[];
  /** JUnit XML отчёты реальных прогонов тестов (pytest/JUnit/Go). */
  junitFiles?: string[];
  /** P2-94: кастомные префиксы ID воркспейса (prefix → тип). */
  prefixes?: IdPrefixMap;
  /**
   * P1-68: strict-режим — покрытием считаются только структурированные связи
   * (@covers/@verifies, pytest-маркер, verifies: во frontmatter TC, JUnit);
   * упоминания ID в комментариях/строках тестовых файлов идут в mentions.
   */
  strict?: boolean;
}

export interface JUnitCase {
  testName: string;
  text: string;
  line: number;
  /** P2-54: skipped/failure/error по телу testcase; иначе passed. */
  status: TraceRefStatus;
}

function decodeXmlEntities(s: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
  };
  const fromCodePoint = (cp: number): string => {
    try {
      return String.fromCodePoint(cp);
    } catch {
      // Битые/недостижимые кодпоинты (&#x110000; и т.п.) — U+FFFD, а не RangeError (P1-29.3).
      return '�';
    }
  };
  return s.replaceAll(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      return fromCodePoint(Number.parseInt(code.slice(2), 16));
    }
    if (code.startsWith('#')) return fromCodePoint(Number.parseInt(code.slice(1), 10));
    return named[code] ?? whole;
  });
}

export function parseJUnitXml(source: string): JUnitCase[] {
  const cases: JUnitCase[] = [];
  // P2-110: номер строки считаем инкрементно по порядку совпадений, а не
  // `source.slice(0, m.index)` на каждый кейс (было O(N²) на больших JUnit).
  let line = 1;
  let scannedTo = 0;
  // Допускаем как двойные, так и одинарные кавычки; '>' внутри значений атрибутов
  // не завершает тег (закрывающий > ищется вне кавычек).
  const re = /<testcase\b((?:"[^"]*"|'[^']*'|[^>"'])*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of source.matchAll(re)) {
    const attrs = new Map<string, string>();
    for (const a of (m[1] ?? '').matchAll(/([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      if (a[1]) attrs.set(a[1], decodeXmlEntities(a[2] ?? a[3] ?? ''));
    }
    const name = attrs.get('name') ?? '(unnamed)';
    const classname = attrs.get('classname');
    const inner = m[2] ?? '';
    const attrText = [...inner.matchAll(/\bmessage\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
      .map((a) => decodeXmlEntities(a[1] ?? a[2] ?? ''))
      .join(' ');
    // CDATA (P1-29.1): содержимое сохраняем как есть (сущности внутри не декодируем),
    // иначе срыв тегов съедал CDATA целиком вместе с ID внутри.
    const cdataParts: string[] = [];
    const innerNoCdata = inner.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_whole, content: string) => {
      cdataParts.push(content);
      return ' ';
    });
    // message-атрибут самого testcase (P1-29.2), включая самозакрывающиеся теги.
    const ownMessage = attrs.get('message') ?? '';
    const body = `${decodeXmlEntities(innerNoCdata.replace(/<[^>]+>/g, ' '))} ${attrText} ${ownMessage} ${cdataParts.join(' ')}`;
    // P2-54: статус по дочерним элементам testcase в исходном inner (до вырезания тегов).
    const status: TraceRefStatus = /<skipped\b/.test(inner)
      ? 'skipped'
      : /<failure\b/.test(inner)
        ? 'failed'
        : /<error\b/.test(inner)
          ? 'error'
          : 'passed';
    for (let i = scannedTo; i < m.index; i++) if (source.charCodeAt(i) === 10) line++;
    scannedTo = m.index;
    cases.push({
      testName: classname ? `${classname}.${name}` : name,
      text: `${classname ?? ''} ${name} ${body}`,
      line,
      status,
    });
  }
  return cases;
}

interface ScanState {
  currentTest?: string;
  pendingAnnotation: boolean;
  indent?: number;
}

function detectTestName(line: string, ext: string, state: ScanState): string | undefined {
  const indent = line.match(/^\s*/)?.[0].length ?? 0;
  // Дedenт / закрывающая скобка / новый блок на том же уровне завершают текущий тест.
  if (
    state.currentTest &&
    state.indent !== undefined &&
    (indent < state.indent || (/^\s*[}\])]\s*$/.test(line) && indent <= state.indent))
  ) {
    state.currentTest = undefined;
  }
  if (line.trim() !== '') state.indent = indent;

  if (ext === '.py') {
    // pytest: маркер требования перед тестом не создаёт имя теста сам,
    // покрытие даст строка маркера (файл), тело — имя следующей функции.
    const m = line.match(/^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/);
    if (m?.[1]) {
      state.currentTest = m[1];
      state.indent = indent;
    }
  } else if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) {
    const m = line.match(
      /\b(?:test|it|describe)(?:\.skip|\.only|\.todo)?(?:\.each\s*\(\s*\[?[\s\S]*?\]?\s*\))?\s*\(\s*(['"`])((?:(?!\1).){1,120})\1/,
    );
    if (m?.[2]) {
      state.currentTest = m[2];
      state.indent = indent;
    }
  } else if (ext === '.feature') {
    const m = line.match(/^\s*(?:Scenario(?: Outline)?|Сценарий):\s*(.+?)\r?$/);
    if (m?.[1]) {
      state.currentTest = m[1].trim();
      state.indent = indent;
    }
  } else if (ext === '.rs') {
    if (line.includes('#[test]') || line.includes('#[tokio::test]')) state.pendingAnnotation = true;
    const m = line.match(/^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)\s*\(/);
    if (m?.[1] && state.pendingAnnotation) {
      state.currentTest = m[1];
      state.indent = indent;
    }
    if (m) state.pendingAnnotation = false;
  } else if (ext === '.kt' || ext === '.kts') {
    if (line.includes('@Test')) state.pendingAnnotation = true;
    const m = line.match(/^\s*(?:public\s+)?(?:override\s+)?fun\s+`?([\w ]+)`?\s*\(/);
    if (m?.[1] && (state.pendingAnnotation || m[1].startsWith('test'))) {
      state.currentTest = m[1].trim();
      state.indent = indent;
    }
    if (m) state.pendingAnnotation = false;
  } else if (ext === '.php') {
    if (/@test\b/.test(line)) state.pendingAnnotation = true;
    const m = line.match(/^\s*(?:public\s+)?(?:static\s+)?function\s+(test\w+)\s*\(/);
    if (m?.[1] && (state.pendingAnnotation || m[1].startsWith('test'))) {
      state.currentTest = m[1];
      state.indent = indent;
    }
    if (m) state.pendingAnnotation = false;
  } else if (ext === '.java' || ext === '.cs') {
    if (
      line.includes('@Test') ||
      line.includes('[Test') ||
      line.includes('[Fact') ||
      line.includes('[Theory')
    )
      state.pendingAnnotation = true;
    const m = line.match(/^\s*(?:public\s+)?(?:static\s+)?void\s+(\w+)\s*\(/);
    if (m?.[1] && (state.pendingAnnotation || m[1].startsWith('test'))) {
      state.currentTest = m[1];
      state.indent = indent;
    }
    if (m) state.pendingAnnotation = false;
  } else if (ext === '.go') {
    const m = line.match(/^\s*func\s+(Test\w+)\s*\(/);
    if (m?.[1]) {
      state.currentTest = m[1];
      state.indent = indent;
    }
  }
  return state.currentTest;
}

/** F-30.5: путь тестового файла (не продакшн-код): tests/__tests__/e2e или *.test/spec, test_*, *_test. */
export function isTestFilePath(rel: string): boolean {
  const normalized = rel.replaceAll('\\', '/');
  return (
    /(?:^|\/)(?:tests?|__tests__|e2e)(?:\/|$)/i.test(normalized) ||
    /(?:\.test\.|\.spec\.|_test\.|_spec\.)/i.test(normalized) ||
    /(?:^|\/)test_[^/]*\.[a-z0-9]+$/i.test(normalized)
  );
}

function acOf(token: string): string | undefined {
  const m = /\.AC(\d+)$/.exec(token);
  return m?.[1] ? `AC${m[1]}` : undefined;
}

/**
 * P1-68: явные структурированные ссылки на ID в строке кода/теста:
 * `@covers US-001`, `@verifies US-001`, `@pytest.mark.covers("US-001")`,
 * `// covers US-001.AC1`. В strict-режиме только они дают покрытие.
 */
function explicitCoversOf(line: string, prefixes?: IdPrefixMap): string[] {
  const idSrc = idTokenRegex(prefixes).source;
  const re = new RegExp(
    `(?:@covers|@verifies|@pytest\\.mark\\.(?:covers|requires|verifies)|\\b(?:covers|verifies)\\s*:?)\\s*\\(?\\s*['"\`]?(${idSrc})`,
    'gi',
  );
  const out: string[] = [];
  for (const m of line.matchAll(re)) if (m[1]) out.push(m[1]);
  return out;
}

/** P1-68: связи verifies:/covers: во frontmatter TC-документа. */
function frontmatterCoversOf(text: string, prefixes?: IdPrefixMap): string[] {
  const lines = text.split('\n');
  if (lines[0]?.trim() !== '---') return [];
  const re = idTokenRegex(prefixes);
  const out: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === '---') break;
    const m = /^\s*(?:-\s*)?(?:verifies|covers)\s*:\s*(.+)$/.exec(lines[i] ?? '');
    if (!m?.[1]) continue;
    re.lastIndex = 0;
    for (const tok of m[1].matchAll(re)) out.push(tok[0]);
  }
  return out;
}

function scanMdTestDoc(
  rel: string,
  text: string,
  addRef: (id: string, ref: TraceRef, kind?: 'covers' | 'mention') => void,
  prefixes?: IdPrefixMap,
  strict?: boolean,
): void {
  const lines = text.split('\n');
  const tcHeadings: string[] = [];
  const docLevel = new Map<string, number>();
  const pending: { id: string; ref: TraceRef }[] = [];
  let currentTc: string | undefined;
  const re = idTokenRegex(prefixes);
  lines.forEach((line, i) => {
    // P2-55: TC с доменным суффиксом (TC-API-01) — секция тест-кейсов, как и TC-01.
    const hm = line.match(TC_HEADING_RE);
    if (hm?.[1]) {
      currentTc = hm[1];
      if (!tcHeadings.includes(currentTc)) tcHeadings.push(currentTc);
    }
    re.lastIndex = 0;
    for (const m of line.matchAll(re)) {
      const base = baseId(m[0]);
      if (base.startsWith('TC-')) continue;
      if (currentTc) {
        pending.push({ id: base, ref: { file: rel, line: i + 1, testName: currentTc } });
      } else if (!docLevel.has(base)) {
        docLevel.set(base, i + 1);
      }
    }
  });
  // Markdown без TC-разделов — не тест-кейсы: упоминания ID в прозе покрытием не считаем.
  if (tcHeadings.length === 0) return;
  if (strict) {
    // P1-68: в strict-режиме связь обязана быть объявлена во frontmatter TC.
    const declared = frontmatterCoversOf(text, prefixes);
    for (const token of declared) {
      const base = baseId(token);
      const ac = acOf(token);
      addRef(
        base,
        {
          file: rel,
          line: 1,
          testName: tcHeadings[0],
          ...(ac ? { ac } : {}),
        },
        'covers',
      );
    }
    for (const p of pending) addRef(p.id, p.ref, 'mention');
    for (const [base, line] of docLevel) addRef(base, { file: rel, line }, 'mention');
    return;
  }
  for (const p of pending) addRef(p.id, p.ref, 'covers');
  // F-30.5: упоминания в шапке документа — mentions (не покрытие и не по каждому TC).
  for (const [base, line] of docLevel) addRef(base, { file: rel, line }, 'mention');
}

export interface CodeRefLocation {
  file: string;
  line: number;
  character: number;
  endCharacter: number;
  token: string;
}

export interface SkippedLargeFile {
  path: string;
  size: number;
}

/** Точные позиции упоминаний ID в коде (для предупреждения/обновления при rename, P1-10). */
export async function findCodeReferences(
  rootDir: string,
  token: string,
  exclude: string[] = [],
  prefixes?: IdPrefixMap,
): Promise<CodeRefLocation[]> {
  return (await findCodeReferencesDetailed(rootDir, token, exclude, prefixes)).refs;
}

/** P2-58: как findCodeReferences, но с озвучиванием файлов, пропущенных по лимиту размера. */
export async function findCodeReferencesDetailed(
  rootDir: string,
  token: string,
  exclude: string[] = [],
  prefixes?: IdPrefixMap,
): Promise<{ refs: CodeRefLocation[]; skippedLarge: SkippedLargeFile[] }> {
  const targetBase = baseId(token);
  if (targetBase.startsWith('TC-')) return { refs: [], skippedLarge: [] };
  const files = await fg('**/*', {
    cwd: rootDir,
    onlyFiles: true,
    ignore: [...TRACE_DEFAULT_IGNORE, ...exclude],
    followSymbolicLinks: false,
  });
  const out: CodeRefLocation[] = [];
  const skippedLarge: SkippedLargeFile[] = [];
  for (const rel of files) {
    const dot = rel.lastIndexOf('.');
    if (dot < 0 || !CODE_EXTENSIONS.has(rel.slice(dot).toLowerCase())) continue;
    const abs = join(rootDir, rel);
    try {
      const st = await stat(abs);
      if (!st.isFile()) continue;
      if (st.size > MAX_FILE_BYTES) {
        skippedLarge.push({ path: rel, size: st.size });
        continue;
      }
      const text = await readTextCached(abs, st);
      const re = idTokenRegex(prefixes);
      text.split('\n').forEach((line, lineIdx) => {
        re.lastIndex = 0;
        for (const m of line.matchAll(re)) {
          if (baseId(m[0]) !== targetBase || m.index === undefined) continue;
          out.push({
            file: rel,
            line: lineIdx,
            character: m.index,
            endCharacter: m.index + m[0].length,
            token: m[0],
          });
        }
      });
    } catch {
      // best-effort
    }
  }
  return { refs: out, skippedLarge };
}

/** Фаза 1: поиск ID-токенов по тексту исходников (без AST — детерминированно, языконезависимо). */
export async function traceRequirements(opts: TraceOptions): Promise<TraceReport> {
  const wanted = new Set(opts.requirementIds.map(baseId));
  const byId = new Map<string, TraceRef[]>();
  const mentionsById = new Map<string, TraceRef[]>();
  for (const id of wanted) byId.set(id, []);

  const addRef = (id: string, ref: TraceRef, kind: 'covers' | 'mention' = 'covers'): void => {
    const stamped: TraceRef = { ...ref, kind };
    const map = kind === 'mention' ? mentionsById : byId;
    const list = map.get(id) ?? [];
    list.push(stamped);
    map.set(id, list);
  };

  const files = await fg('**/*', {
    cwd: opts.rootDir,
    onlyFiles: true,
    ignore: [
      ...TRACE_DEFAULT_IGNORE,
      ...(opts.exclude ?? []),
      ...(opts.includeDocs ? (opts.excludeDocs ?? []) : []),
    ],
    followSymbolicLinks: false,
  });

  const skippedLarge: SkippedLargeFile[] = [];
  for (const rel of files) {
    const dot = rel.lastIndexOf('.');
    if (dot < 0) continue;
    const ext = rel.slice(dot).toLowerCase();
    const isCode = CODE_EXTENSIONS.has(ext);
    const isMd = ext === '.md' && opts.includeDocs === true;
    if (!isCode && !isMd) continue;
    const abs = join(opts.rootDir, rel);
    try {
      const st = await stat(abs);
      if (!st.isFile()) continue;
      // P2-58: пропуск по лимиту озвучивается в отчёте, а не молча искажает покрытие.
      if (st.size > MAX_FILE_BYTES) {
        skippedLarge.push({ path: rel, size: st.size });
        continue;
      }
      const text = await readTextCached(abs, st);
      if (isMd) {
        scanMdTestDoc(rel, text, addRef, opts.prefixes, opts.strict);
        continue;
      }
      const state: ScanState = { pendingAnnotation: false };
      const lines = text.split('\n');
      const re = idTokenRegex(opts.prefixes);
      const testFile = isTestFilePath(rel);
      lines.forEach((line, i) => {
        const testName = detectTestName(line, ext, state);
        // F-30.5: тест-контекст — обнаруженное имя теста или тестовый файл; вне его
        // упоминание ID (комментарий/продакшн-код) — mention, а не покрытие.
        // P1-68: strict-режим ужесточает контур — только явные аннотации/@covers.
        const explicit = opts.strict ? explicitCoversOf(line, opts.prefixes) : undefined;
        const explicitBases = explicit ? new Set(explicit.map(baseId)) : undefined;
        re.lastIndex = 0;
        for (const m of line.matchAll(re)) {
          // TC-токены — идентификаторы тест-кейсов, а не требований: не попадают в orphans.
          if (baseId(m[0]).startsWith('TC-')) continue;
          const kind: 'covers' | 'mention' = opts.strict
            ? explicitBases?.has(baseId(m[0]))
              ? 'covers'
              : 'mention'
            : testName !== undefined || testFile
              ? 'covers'
              : 'mention';
          const ref: TraceRef = { file: rel, line: i + 1 };
          if (testName) ref.testName = testName;
          const ac = acOf(m[0]);
          if (ac) ref.ac = ac;
          addRef(baseId(m[0]), ref, kind);
        }
      });
    } catch {
      // недоступный файл пропускаем: трейсер — best-effort отчёт, не падаем на одном файле
    }
  }

  for (const junitPath of opts.junitFiles ?? []) {
    const abs = resolve(opts.rootDir, junitPath);
    let st: Awaited<ReturnType<typeof stat>>;
    try {
      st = await stat(abs);
    } catch {
      throw new Error(`JUnit файл не найден или не читается: ${abs}`);
    }
    if (!st.isFile()) throw new Error(`JUnit файл не найден или не читается: ${abs}`);
    if (st.size > MAX_JUNIT_BYTES) {
      throw new Error(
        `JUnit файл превышает лимит ${MAX_JUNIT_BYTES} байт (${st.size} байт): ${abs}`,
      );
    }
    let xml: string;
    try {
      xml = await readFile(abs, 'utf8');
    } catch {
      throw new Error(`JUnit файл не найден или не читается: ${abs}`);
    }
    const rel = relative(opts.rootDir, abs);
    const refFile = rel && !rel.startsWith('..') ? rel : abs;
    const tokenRe = idTokenRegex(opts.prefixes);
    for (const tc of parseJUnitXml(xml)) {
      tokenRe.lastIndex = 0;
      for (const m of tc.text.matchAll(tokenRe)) {
        const ac = acOf(m[0]);
        addRef(
          baseId(m[0]),
          {
            file: refFile,
            line: tc.line,
            testName: tc.testName,
            status: tc.status,
            ...(ac ? { ac } : {}),
          },
          'covers',
        );
      }
    }
  }

  const requirements = [...wanted]
    .sort()
    .map((id) => ({ id, refs: byId.get(id) ?? [], mentions: mentionsById.get(id) ?? [] }));
  const orphanIds = new Set([...byId.keys(), ...mentionsById.keys()]);
  const orphans = [...orphanIds]
    .filter((id) => !wanted.has(id))
    .sort((a, b) => a.localeCompare(b))
    .map((id) => ({ id, refs: byId.get(id) ?? [], mentions: mentionsById.get(id) ?? [] }));
  // P2-54 политика: skipped-junit тест не запускался и покрытием не считается;
  // failed/error запускались (покрытие есть, зелёным не считается); ссылки из кода —
  // существование теста. passed — junit passed или ссылка из кода/md.
  const isCovering = (ref: TraceRef): boolean => ref.status !== 'skipped';
  const isPassed = (ref: TraceRef): boolean =>
    ref.status === undefined || ref.status === 'passed' || ref.status === 'unknown';
  const covered = requirements.filter((r) => r.refs.some(isCovering)).length;
  const passed = requirements.filter((r) => r.refs.some(isPassed)).length;
  const total = requirements.length;
  const coverage = {
    covered,
    passed,
    total,
    percent: total === 0 ? 100 : Math.round((covered / total) * 100),
  };

  const byTest = new Map<string, Set<string>>();
  for (const [id, refs] of byId) {
    for (const ref of refs) {
      const name = ref.testName ?? ref.file;
      const set = byTest.get(name) ?? new Set<string>();
      set.add(id);
      byTest.set(name, set);
    }
  }
  const tests = [...byTest.entries()]
    .map(([name, ids]) => ({ name, requirements: [...ids].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    requirements,
    orphans,
    coverage,
    tests,
    ...(skippedLarge.length > 0 ? { skippedLarge } : {}),
  };
}

export interface AcMatrixRow {
  id: string;
  ac: string;
  /** Имена тестов/файлов покрытия (covers-ссылки с этим .ACn), отсортированы. */
  coveredBy: string[];
  covered: boolean;
}

/**
 * F-30.3: матрица AC×TC — пункты AC всех документов (id.ACn) и покрывающие их
 * тесты из `refs[].ac` (covers-ссылки трейсера с .ACn-тегом).
 */
export function buildAcMatrix(report: TraceReport, docs: ParsedDocument[]): AcMatrixRow[] {
  const refsById = new Map(report.requirements.map((r) => [r.id, r.refs] as const));
  const rows: AcMatrixRow[] = [];
  for (const doc of docs) {
    const fmId = doc.frontmatter?.id ? baseId(doc.frontmatter.id).toUpperCase() : undefined;
    if (!fmId) continue;
    const lines = doc.source.split('\n');
    let acIndex = 0;
    for (const range of acSectionRanges(doc)) {
      for (let idx = range.fromLine - 1; idx < range.toLine; idx++) {
        const line = lines[idx] ?? '';
        if (!/^\s*([-*]|(\d+)\.)\s+/.test(line)) continue;
        acIndex++;
        const ac = `AC${acIndex}`;
        const refs = (refsById.get(fmId) ?? []).filter(
          (r) => r.kind !== 'mention' && r.ac === ac && r.status !== 'skipped',
        );
        const coveredBy = [...new Set(refs.map((r) => r.testName ?? `${r.file}:${r.line}`))].sort();
        rows.push({ id: fmId, ac, coveredBy, covered: coveredBy.length > 0 });
      }
    }
  }
  return rows;
}

/** F-30.3: HTML-экспорт трассировки (требование×тест + AC×TC), самодостаточный документ. */
export function formatTraceHtml(report: TraceReport, acMatrix: AcMatrixRow[] = []): string {
  const esc = (s: string): string =>
    s
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const isCovering = (ref: TraceRef): boolean => ref.status !== 'skipped';
  const reqRows = report.requirements
    .map((r) => {
      const covered = r.refs.some(isCovering);
      const refs = r.refs
        .map((x) => `${esc(x.file)}:${x.line}${x.status ? ` [${esc(x.status)}]` : ''}`)
        .join('<br>');
      return `<tr><td>${esc(r.id)}</td><td>${covered ? 'да' : 'нет'}</td><td>${refs || '—'}</td></tr>`;
    })
    .join('\n');
  const acRows = acMatrix
    .map(
      (a) =>
        `<tr><td>${esc(a.id)}.${esc(a.ac)}</td><td>${a.covered ? 'да' : 'нет'}</td><td>${esc(a.coveredBy.join(', ')) || '—'}</td></tr>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><title>SA-Kit trace</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;color:#111}table{border-collapse:collapse;margin:1rem 0}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}</style></head>
<body>
<h1>Трассировка требований</h1>
<p>Покрытие: ${report.coverage.percent}% (${report.coverage.covered}/${report.coverage.total}), пройдено: ${report.coverage.passed}/${report.coverage.total}</p>
<h2>Требования × тесты</h2>
<table><thead><tr><th>Требование</th><th>Покрыто</th><th>Ссылки</th></tr></thead><tbody>
${reqRows}
</tbody></table>
${acRows ? `<h2>AC × TC</h2>\n<table><thead><tr><th>AC</th><th>Покрыт</th><th>Тесты</th></tr></thead><tbody>\n${acRows}\n</tbody></table>` : ''}
</body>
</html>
`;
}

/** F-30.3: CSV-экспорт трассировки (требование → покрытие → упоминания). */
export function formatTraceCsv(report: TraceReport): string {
  // P2-101: единый csvCell с формульной нейтрализацией — имя файла в refs/mentions
  // или id, начинающиеся с =, +, -, @, не должны становиться формулами в spreadsheet.
  const lines = ['id,covered,passed,refs,mentions'];
  for (const r of report.requirements) {
    const covered = r.refs.some((x) => x.status !== 'skipped');
    const passed = r.refs.some(
      (x) => x.status === undefined || x.status === 'passed' || x.status === 'unknown',
    );
    const refs = r.refs
      .map((x) => `${x.file}:${x.line}${x.status ? `[${x.status}]` : ''}`)
      .join(';');
    const mentions = r.mentions.map((x) => `${x.file}:${x.line}`).join(';');
    lines.push(
      [
        csvCell(r.id),
        covered ? '1' : '0',
        passed ? '1' : '0',
        csvCell(refs),
        csvCell(mentions),
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export interface TraceExportRow {
  id: string;
  ac: string;
  test: string;
  file: string;
  line: number;
  status: string;
  kind: 'covers' | 'mention';
  covered: number;
  passed: number;
}

/** F-35.2: плоские строки трассировки для XLSX (по одной на ссылку; без ссылок — заглушка). */
export function traceExportRows(report: TraceReport): TraceExportRow[] {
  const rows: TraceExportRow[] = [];
  const toRow = (id: string, ref: TraceRef): TraceExportRow => {
    const kind = ref.kind === 'mention' ? 'mention' : 'covers';
    const covered = kind === 'covers' && ref.status !== 'skipped' ? 1 : 0;
    const passed =
      covered === 1 &&
      (ref.status === undefined || ref.status === 'passed' || ref.status === 'unknown')
        ? 1
        : 0;
    return {
      id,
      ac: ref.ac ?? '',
      test: ref.testName ?? ref.file,
      file: ref.file,
      line: ref.line,
      status: ref.status ?? '',
      kind,
      covered,
      passed,
    };
  };
  for (const req of report.requirements) {
    for (const ref of req.refs) rows.push(toRow(req.id, ref));
    for (const ref of req.mentions) rows.push(toRow(req.id, ref));
    if (req.refs.length === 0 && req.mentions.length === 0) {
      rows.push({
        id: req.id,
        ac: '',
        test: '',
        file: '',
        line: 0,
        status: '',
        kind: 'covers',
        covered: 0,
        passed: 0,
      });
    }
  }
  return rows;
}

/**
 * F-35.2: XLSX-экспорт трассировки — лист Trace (строки traceExportRows, колонки
 * пригодны для ручной обратной связи), ACxTC при непустой матрице AC и Summary.
 */
export function formatTraceXlsx(report: TraceReport, acMatrix: AcMatrixRow[] = []): Buffer {
  const sheets: { name: string; rows: (string | number)[][] }[] = [
    {
      name: 'Trace',
      rows: [
        ['id', 'ac', 'test', 'file', 'line', 'status', 'kind', 'covered', 'passed'],
        ...traceExportRows(report).map((r) => [
          r.id,
          r.ac,
          r.test,
          r.file,
          r.line,
          r.status,
          r.kind,
          r.covered,
          r.passed,
        ]),
      ],
    },
  ];
  if (acMatrix.length > 0) {
    sheets.push({
      name: 'ACxTC',
      rows: [
        ['id', 'ac', 'covered', 'coveredBy'],
        ...acMatrix.map((a) => [a.id, a.ac, a.covered ? 1 : 0, a.coveredBy.join('; ')]),
      ],
    });
  }
  sheets.push({
    name: 'Summary',
    rows: [
      ['metric', 'value'],
      ['total', report.coverage.total],
      ['covered', report.coverage.covered],
      ['passed', report.coverage.passed],
      ['percent', report.coverage.percent],
      ['orphans', report.orphans.length],
    ],
  });
  return buildXlsxWorkbook(sheets);
}

export type CoverageFeedbackVerdict =
  'confirmed' | 'status-changed' | 'missing' | 'unknown-requirement';

export interface CoverageFeedbackRow {
  id: string;
  ac?: string;
  test: string;
  status: string;
  verdict: CoverageFeedbackVerdict;
  /** Статус в текущем trace-отчёте при расхождении со внешним файлом. */
  expectedStatus?: string;
}

export interface CoverageFeedback {
  rows: CoverageFeedbackRow[];
  summary: {
    confirmed: number;
    statusChanged: number;
    missing: number;
    unknownRequirement: number;
    /** Требований отчёта без подтверждённой связи во внешнем файле. */
    notConfirmed: number;
    totalRequirements: number;
    /** Разные ID с подтверждённой связью (confirmed или status-changed). */
    confirmedRequirements: number;
    percent: number;
  };
}

const EXTERNAL_STATUS_SYNONYMS: Record<string, TraceRefStatus> = {
  passed: 'passed',
  pass: 'passed',
  ok: 'passed',
  success: 'passed',
  successful: 'passed',
  covered: 'passed',
  пройден: 'passed',
  пройдено: 'passed',
  выполнен: 'passed',
  failed: 'failed',
  fail: 'failed',
  failure: 'failed',
  провален: 'failed',
  провалено: 'failed',
  error: 'error',
  ошибка: 'error',
  skipped: 'skipped',
  skip: 'skipped',
  пропущен: 'skipped',
  пропущено: 'skipped',
  unknown: 'unknown',
  неизвестно: 'unknown',
};

function normalizeExternalStatus(raw: string): TraceRefStatus | '' {
  const key = raw.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');
  return EXTERNAL_STATUS_SYNONYMS[key] ?? '';
}

interface ExternalCoverageRow {
  id: string;
  ac?: string;
  test: string;
  status: string;
}

function evaluateCoverageFeedback(
  report: TraceReport,
  external: ExternalCoverageRow[],
): CoverageFeedback {
  const refsById = new Map(report.requirements.map((r) => [r.id, r.refs] as const));
  const rows: CoverageFeedbackRow[] = [];
  const confirmedIds = new Set<string>();
  for (const ext of external) {
    let id = ext.id.trim().toUpperCase();
    let ac = ext.ac?.trim().toUpperCase() || undefined;
    const acSuffix = /^(.+)\.(AC\d+)$/.exec(id);
    if (acSuffix?.[1] && acSuffix?.[2]) {
      id = acSuffix[1];
      ac ??= acSuffix[2];
    }
    id = baseId(id);
    const base: Pick<CoverageFeedbackRow, 'id' | 'test' | 'status'> & { ac?: string } = {
      id,
      test: ext.test.trim(),
      status: ext.status.trim(),
      ...(ac ? { ac } : {}),
    };
    const covers = refsById.get(id);
    if (!covers) {
      rows.push({ ...base, verdict: 'unknown-requirement' });
      continue;
    }
    const covering = covers.filter((r) => r.kind !== 'mention');
    let matched = base.test
      ? covering.filter((r) => (r.testName ?? r.file) === base.test || r.file === base.test)
      : covering;
    if (ac) matched = matched.filter((r) => r.ac === ac);
    if (matched.length === 0) {
      rows.push({ ...base, verdict: 'missing' });
      continue;
    }
    const extStatus = normalizeExternalStatus(base.status);
    const knownStatuses = new Set(matched.flatMap((r) => (r.status ? [r.status] : [])));
    if (extStatus && knownStatuses.size > 0 && !knownStatuses.has(extStatus)) {
      rows.push({
        ...base,
        verdict: 'status-changed',
        expectedStatus: [...knownStatuses].sort().join('|'),
      });
      confirmedIds.add(id);
      continue;
    }
    rows.push({ ...base, verdict: 'confirmed' });
    confirmedIds.add(id);
  }
  const total = report.requirements.length;
  return {
    rows,
    summary: {
      confirmed: rows.filter((r) => r.verdict === 'confirmed').length,
      statusChanged: rows.filter((r) => r.verdict === 'status-changed').length,
      missing: rows.filter((r) => r.verdict === 'missing').length,
      unknownRequirement: rows.filter((r) => r.verdict === 'unknown-requirement').length,
      notConfirmed: total - confirmedIds.size,
      totalRequirements: total,
      confirmedRequirements: confirmedIds.size,
      percent: total === 0 ? 100 : Math.round((confirmedIds.size / total) * 100),
    },
  };
}

function feedbackColumnRole(header: string): string | undefined {
  const h = header.trim().toLowerCase().replaceAll('ё', 'е');
  if (/^(id|requirement|требование)$/.test(h)) return 'id';
  if (/^(ac|критерий|критерий приёмки)$/.test(h)) return 'ac';
  if (/^(test|testcase|тест|тест-кейс|тесткейс)$/.test(h)) return 'test';
  if (/^(status|state|статус|result|результат)$/.test(h)) return 'status';
  return undefined;
}

/**
 * F-35.2: обратная связь покрытия из XLSX (лист Trace или первый лист; заголовки
 * id/ac/test/status, для заголовка нашего экспорта — позиции колонок).
 * Сверка с текущим trace-отчётом: confirmed/status-changed/missing/unknown-requirement.
 */
export function importTraceCoverageXlsx(buffer: Buffer, report: TraceReport): CoverageFeedback {
  let allRows: ReturnType<typeof extractXlsxRows>;
  try {
    allRows = extractXlsxRows(buffer);
  } catch (err) {
    throw new Error(
      `Не читается XLSX обратной связи покрытия: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const sheetNames = [...new Set(allRows.map((r) => r.sheet))];
  const sheetName = sheetNames.find((n) => /trace/i.test(n)) ?? sheetNames[0];
  const sheetRows = allRows
    .filter((r) => r.sheet === sheetName)
    .sort((a, b) => a.rowNumber - b.rowNumber);
  if (sheetRows.length === 0) {
    throw new Error('Не читается XLSX обратной связи покрытия: пустой лист');
  }
  const header = sheetRows[0]?.cells ?? [];
  const roles = header.map((h) => feedbackColumnRole(h));
  const hasHeader = roles.includes('id');
  const at = (cells: string[], role: string, fallbackIdx: number): string => {
    const idx = hasHeader ? roles.indexOf(role) : fallbackIdx;
    return idx >= 0 ? (cells[idx] ?? '').trim() : '';
  };
  if (!hasHeader && !/^(?:US|UC|FR|NFR|TC)(?:-[A-Z]{2,4})?-\d+/i.test(header[0] ?? '')) {
    throw new Error(
      'Не читается XLSX обратной связи покрытия: нет колонки id (ожидается заголовок id,ac,test,file,line,status,kind,covered,passed)',
    );
  }
  const external: ExternalCoverageRow[] = [];
  for (const row of hasHeader ? sheetRows.slice(1) : sheetRows) {
    const id = at(row.cells, 'id', 0);
    if (!id) continue;
    external.push({
      id,
      ac: at(row.cells, 'ac', 1) || undefined,
      test: at(row.cells, 'test', 2),
      status: at(row.cells, 'status', 5),
    });
  }
  return evaluateCoverageFeedback(report, external);
}

/** F-35.2: обратная связь покрытия из ReqIF (связи и статусы тест-объектов trace-экспорта). */
export function importTraceCoverageReqif(xml: string, report: TraceReport): CoverageFeedback {
  const items = parseReqif(xml);
  const byId = new Map(items.map((i) => [i.id, i] as const));
  const external: ExternalCoverageRow[] = parseReqifRelations(xml).map((rel) => {
    const target = byId.get(rel.target);
    return {
      id: rel.source,
      ac: rel.ac,
      test: target?.title ?? rel.target,
      status: target?.status ?? '',
    };
  });
  return evaluateCoverageFeedback(report, external);
}

export interface TraceGaps {
  uncovered: string[];
  acWithoutTc: string[];
  orphanTests: string[];
  cycles: string[][];
}

/** F-30.3: пробелы покрытия из trace-отчёта и документов (CLI `trace --gaps`, MCP `sa_trace_gaps`). */
export function computeTraceGaps(
  report: TraceReport,
  docs: ParsedDocument[],
  graph?: RequirementGraph,
): TraceGaps {
  const isCovering = (ref: TraceRef): boolean => ref.status !== 'skipped';
  const coveredIds = new Set(
    report.requirements.filter((r) => r.refs.some(isCovering)).map((r) => r.id),
  );
  const acWithoutTc: string[] = [];
  for (const doc of docs) {
    const fmId = doc.frontmatter?.id ? baseId(doc.frontmatter.id) : undefined;
    if (!fmId || coveredIds.has(fmId)) continue;
    const lines = doc.source.split('\n');
    const hasAcItems = acSectionRanges(doc).some((range) =>
      lines.slice(range.fromLine - 1, range.toLine).some((l) => /^\s*([-*]|(\d+)\.)\s+/.test(l)),
    );
    if (hasAcItems) acWithoutTc.push(fmId);
  }
  return {
    uncovered: report.requirements.filter((r) => !r.refs.some(isCovering)).map((r) => r.id),
    acWithoutTc: [...new Set(acWithoutTc)].sort(),
    orphanTests: report.orphans.filter((o) => o.refs.length > 0).map((o) => o.id),
    cycles: graph ? findGraphCycles(graph, ['supersedes', 'depends-on', 'refines']) : [],
  };
}
