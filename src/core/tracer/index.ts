import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import fg from 'fast-glob';
import { baseId, ID_TOKEN_REGEX } from '../ids/index.js';
import type { TraceRef, TraceReport } from '../types/index.js';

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
]);

const MAX_FILE_BYTES = 1_000_000;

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
}

export interface JUnitCase {
  testName: string;
  text: string;
  line: number;
}

export function parseJUnitXml(source: string): JUnitCase[] {
  const cases: JUnitCase[] = [];
  const re = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of source.matchAll(re)) {
    const attrs = new Map<string, string>();
    for (const a of (m[1] ?? '').matchAll(/([\w.-]+)="([^"]*)"/g)) {
      if (a[1] && a[2] !== undefined) attrs.set(a[1], a[2]);
    }
    const name = attrs.get('name') ?? '(unnamed)';
    const classname = attrs.get('classname');
    const body = (m[2] ?? '').replace(/<[^>]+>/g, ' ');
    cases.push({
      testName: classname ? `${classname}.${name}` : name,
      text: `${classname ?? ''} ${name} ${body}`,
      line: source.slice(0, m.index).split('\n').length,
    });
  }
  return cases;
}

interface ScanState {
  currentTest?: string;
  pendingAnnotation: boolean;
}

function detectTestName(line: string, ext: string, state: ScanState): string | undefined {
  if (ext === '.py') {
    const m = line.match(/^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/);
    if (m?.[1]) state.currentTest = m[1];
  } else if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) {
    const m = line.match(/\b(?:test|it)\s*\(\s*(['"`])((?:(?!\1).){1,120})\1/);
    if (m?.[2]) state.currentTest = m[2];
  } else if (ext === '.java' || ext === '.cs') {
    if (line.includes('@Test') || line.includes('[Test')) state.pendingAnnotation = true;
    const m = line.match(/^\s*(?:public\s+)?(?:static\s+)?void\s+(\w+)\s*\(/);
    if (m?.[1] && (state.pendingAnnotation || m[1].startsWith('test'))) {
      state.currentTest = m[1];
    }
    if (m) state.pendingAnnotation = false;
  } else if (ext === '.go') {
    const m = line.match(/^\s*func\s+(Test\w+)\s*\(/);
    if (m?.[1]) state.currentTest = m[1];
  }
  return state.currentTest;
}

function scanMdTestDoc(
  rel: string,
  text: string,
  addRef: (id: string, ref: TraceRef) => void,
): void {
  const lines = text.split('\n');
  const tcHeadings: string[] = [];
  const docLevel = new Map<string, number>();
  const pending: { id: string; ref: TraceRef }[] = [];
  let currentTc: string | undefined;
  lines.forEach((line, i) => {
    const hm = line.match(/^#{1,6}\s+(TC-\d{2,6})\b/);
    if (hm?.[1]) {
      currentTc = hm[1];
      if (!tcHeadings.includes(currentTc)) tcHeadings.push(currentTc);
    }
    const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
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
  for (const p of pending) addRef(p.id, p.ref);
  for (const [base, line] of docLevel) {
    for (const tc of tcHeadings) addRef(base, { file: rel, line, testName: tc });
  }
}

/** Фаза 1: поиск ID-токенов по тексту исходников (без AST — детерминированно, языконезависимо). */
export async function traceRequirements(opts: TraceOptions): Promise<TraceReport> {
  const wanted = new Set(opts.requirementIds.map(baseId));
  const byId = new Map<string, TraceRef[]>();
  for (const id of wanted) byId.set(id, []);

  const addRef = (id: string, ref: TraceRef): void => {
    const list = byId.get(id) ?? [];
    list.push(ref);
    byId.set(id, list);
  };

  const files = await fg('**/*', {
    cwd: opts.rootDir,
    onlyFiles: true,
    ignore: [
      'node_modules/**',
      'dist/**',
      '.git/**',
      'coverage/**',
      '.sa-kit/**',
      ...(opts.exclude ?? []),
      ...(opts.includeDocs ? (opts.excludeDocs ?? []) : []),
    ],
    followSymbolicLinks: false,
  });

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
      if (!st.isFile() || st.size > MAX_FILE_BYTES) continue;
      const text = await readFile(abs, 'utf8');
      if (isMd) {
        scanMdTestDoc(rel, text, addRef);
        continue;
      }
      const state: ScanState = { pendingAnnotation: false };
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        const testName = detectTestName(line, ext, state);
        const re = new RegExp(ID_TOKEN_REGEX.source, 'g');
        for (const m of line.matchAll(re)) {
          const ref: TraceRef = { file: rel, line: i + 1 };
          if (testName) ref.testName = testName;
          addRef(baseId(m[0]), ref);
        }
      });
    } catch {
      // недоступный файл пропускаем: трейсер — best-effort отчёт, не падаем на одном файле
    }
  }

  for (const junitPath of opts.junitFiles ?? []) {
    const abs = resolve(opts.rootDir, junitPath);
    let xml: string;
    try {
      xml = await readFile(abs, 'utf8');
    } catch {
      throw new Error(`JUnit файл не найден или не читается: ${abs}`);
    }
    const rel = relative(opts.rootDir, abs);
    const refFile = rel && !rel.startsWith('..') ? rel : abs;
    for (const tc of parseJUnitXml(xml)) {
      const tokenRe = new RegExp(ID_TOKEN_REGEX.source, 'g');
      for (const m of tc.text.matchAll(tokenRe)) {
        addRef(baseId(m[0]), { file: refFile, line: tc.line, testName: tc.testName });
      }
    }
  }

  const requirements = [...wanted].sort().map((id) => ({ id, refs: byId.get(id) ?? [] }));
  const orphans = [...byId.entries()]
    .filter(([id]) => !wanted.has(id))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, refs]) => ({ id, refs }));
  const covered = requirements.filter((r) => r.refs.length > 0).length;
  const total = requirements.length;
  const coverage = {
    covered,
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

  return { requirements, orphans, coverage, tests };
}
