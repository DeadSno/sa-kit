import { createHash } from 'node:crypto';
import type { SaKitConfig } from '../config/index.js';
import {
  baseId,
  buildWorkspaceIndex,
  collectDeclaredIds,
  extractAllReferences,
} from '../ids/index.js';
import { docsOfInputs } from '../parser/index.js';
import { dedupWordsOf } from '../rules/index.js';
import type { ParsedDocument, Report } from '../types/index.js';
import { computeQualityMetrics, type InputFile, runStructural } from '../validator/index.js';

export interface IncrementalReport {
  changedFiles: string[];
  affectedFiles: string[];
  unchangedFiles: string[];
  report: Report;
}

export interface IncrementalState {
  hashes: Map<string, string>;
  /**
   * P1-48.1: покрытые trace ID предыдущего прогона (базовые ID, отсортированы);
   * `null` — trace был выключен; `undefined` — неизвестно (старый state или первый прогон).
   */
  traceIds?: string[] | null;
  /** F-30.5: покрытые AC-токены предыдущего прогона (для SA-STR-036). */
  traceAcIds?: string[] | null;
  /** P2-68: наборы слов дедупликации предыдущего прогона (путь → слова). */
  dedupWords?: [string, string[]][];
}

/** Нормализация локальной ссылки документа к корневому POSIX-пути (P1-48.2). */
function localLinkTarget(docPath: string, url: string): string | undefined {
  const trimmed = url.trim();
  if (!trimmed || /^(https?:|mailto:|#|\/\/|data:|file:|ftp:)/i.test(trimmed)) return undefined;
  const target = trimmed.split('#')[0];
  if (!target) return undefined;
  let decoded = target;
  try {
    decoded = decodeURIComponent(target);
  } catch {
    decoded = target;
  }
  const root = docPath.split('#')[0]?.replaceAll('\\', '/') ?? docPath;
  const dir = root.includes('/') ? root.slice(0, root.lastIndexOf('/')) : '';
  const joined = decoded.replaceAll('\\', '/').startsWith('/')
    ? decoded.replaceAll('\\', '/').slice(1)
    : dir
      ? `${dir}/${decoded.replaceAll('\\', '/')}`
      : decoded.replaceAll('\\', '/');
  const parts: string[] = [];
  for (const seg of joined.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function hash(source: string): string {
  return createHash('sha256').update(source).digest('hex');
}

// P2-70.1: единый docsOfInputs из parser вместо локальной копии.

export interface RunIncrementalOptions {
  /** Покрытые тестами ID из tracer (для SA-STR-024 на частичном пересчёте, P1-40.2). */
  traceRequirementIds?: Iterable<string>;
  /** F-30.5: покрытые AC-токены (`US-001.AC1`) для SA-STR-036. */
  traceCoveredAcIds?: Iterable<string>;
  /** Корень воркспейса для SA-STR-011 (P2-68: LSP не должен зависеть от cwd процесса). */
  rootDir?: string;
}

/**
 * Инкрементальный прогон (F-02.2): перепроверяются только изменённые файлы и
 * файлы, ссылающиеся на ID из изменённых; неизменённые диагностики берутся из previous.
 */
export function runIncremental(
  files: InputFile[],
  config: SaKitConfig,
  state: IncrementalState,
  previous?: Report,
  opts: RunIncrementalOptions = {},
): IncrementalReport {
  const changedFiles: string[] = [];
  const unchangedCandidates: string[] = [];
  for (const f of files) {
    const h = hash(f.source);
    if (state.hashes.get(f.path) === h) unchangedCandidates.push(f.path);
    else {
      changedFiles.push(f.path);
      state.hashes.set(f.path, h);
    }
  }
  // P1-40.1: удалённые файлы — тоже изменения состава воркспейса: фиксируем их в
  // changedFiles и не даём раннему возврату вернуть previous с фантомным файлом.
  const currentPaths = new Set(files.map((f) => f.path));
  const deletedFiles = [...state.hashes.keys()].filter((p) => !currentPaths.has(p));
  for (const p of deletedFiles) state.hashes.delete(p);
  changedFiles.push(...deletedFiles);
  // P1-48.1: контекст trace (какие ID покрыты) — часть состояния: выключение/включение
  // --with-trace или появление теста с ID меняет SA-STR-024 без изменения markdown.
  const newTraceIds = opts.traceRequirementIds
    ? [...new Set([...opts.traceRequirementIds].map((id) => baseId(id)))].sort()
    : null;
  const newTraceAcIds = opts.traceCoveredAcIds
    ? [...new Set([...opts.traceCoveredAcIds].map((id) => id.toUpperCase()))].sort()
    : null;
  const prevTraceIds = state.traceIds;
  const traceUnknown = prevTraceIds === undefined;
  // Включение/выключение trace при пустом diff всё равно меняет SA-STR-024 у всех документов с AC.
  const traceModeToggled = !traceUnknown && (prevTraceIds === null) !== (newTraceIds === null);
  const traceChanged =
    previous !== undefined &&
    (traceUnknown ||
      JSON.stringify(prevTraceIds) !== JSON.stringify(newTraceIds) ||
      JSON.stringify(state.traceAcIds ?? null) !== JSON.stringify(newTraceAcIds));
  const traceDiffIds = new Set<string>();
  if (traceChanged && !traceUnknown) {
    const oldSet = new Set(prevTraceIds ?? []);
    const newSet = new Set(newTraceIds ?? []);
    for (const id of oldSet) if (!newSet.has(id)) traceDiffIds.add(id);
    for (const id of newSet) if (!oldSet.has(id)) traceDiffIds.add(id);
  }
  state.traceIds = newTraceIds;
  state.traceAcIds = newTraceAcIds;
  if (!previous || (changedFiles.length === 0 && !traceChanged)) {
    const docs = docsOfInputs(files, config);
    state.dedupWords = docs.map((d) => [d.path, [...dedupWordsOf(d)]]);
    return {
      changedFiles,
      affectedFiles: [],
      unchangedFiles: unchangedCandidates,
      report:
        previous ??
        runStructural(files, config, {
          traceRequirementIds: opts.traceRequirementIds,
          traceCoveredAcIds: opts.traceCoveredAcIds,
          rootDir: opts.rootDir,
        }),
    };
  }
  const docs = docsOfInputs(files, config);
  const prevInputsWords = new Map(
    (state.dedupWords ?? []).map(([p, words]) => [p, new Set(words)] as const),
  );
  state.dedupWords = docs.map((d) => [d.path, [...dedupWordsOf(d)]]);
  const changedDocByPath = new Map(
    docs
      .filter((d) => changedFiles.includes(d.path.split('#')[0] ?? d.path))
      .map((d) => [d.path, d] as const),
  );
  const prevFiles = new Map(previous.files.map((f) => [f.path, f]));
  const prevIdsByRoot = new Map<string, Set<string>>();
  for (const f of previous.files) {
    if (!f.id) continue;
    const root = f.path.split('#')[0] ?? f.path;
    const set = prevIdsByRoot.get(root) ?? new Set<string>();
    set.add(baseId(f.id));
    prevIdsByRoot.set(root, set);
  }
  const changedIds = new Set<string>();
  for (const doc of changedDocByPath.values()) {
    for (const id of collectDeclaredIds(doc)) changedIds.add(baseId(id));
    // P2-68: исходящие ссылки изменённого документа в changedIds не включаем —
    // диагностики других документов от них не зависят (010 смотрит свои ссылки,
    // 003 — объявленные ID, 025 — отдельная близость текстов); иначе правка любого
    // документа каскадно пересчитывала весь корпус через популярный ID.
  }
  // P1-40.2: прежние ID изменённых/удалённых файлов тоже участвуют в затронутости —
  // иначе смена ID в одном файле не пересчитает ссылающихся и владельцев прежнего ID.
  for (const root of changedFiles) {
    for (const id of prevIdsByRoot.get(root) ?? []) changedIds.add(id);
  }
  // Supersedes-граф текущего корпуса (id → целевой id) для транзитивных цепочек SA-STR-023.
  const supersedesById = new Map<string, string>();
  for (const doc of docs) {
    const target = doc.frontmatter?.supersedes;
    if (!target) continue;
    for (const id of collectDeclaredIds(doc)) {
      supersedesById.set(baseId(id), baseId(String(target)));
    }
  }
  const chainReachesChanged = (doc: ParsedDocument): boolean => {
    let cur = doc.frontmatter?.supersedes ? baseId(String(doc.frontmatter.supersedes)) : undefined;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      if (changedIds.has(cur)) return true;
      seen.add(cur);
      cur = supersedesById.get(cur);
    }
    return false;
  };
  const changedDocs = [...changedDocByPath.values()];
  // P2-49: как в правиле SA-STR-025 — документы с ID в индексе, не уникальные ID.
  const indexedDocCount = docs.filter((d) => collectDeclaredIds(d).length > 0).length;
  const dedupEnabled = indexedDocCount <= config.thresholds.dedupMaxDocs;
  // P2-68: если набор слов дедупликации изменённого документа не изменился,
  // SA-STR-025 его сходство не могло сдвинуться — не пересчитываем всех соседей.
  const wordsChangedIn = (cd: ParsedDocument): boolean => {
    const oldWords = prevInputsWords.get(cd.path);
    if (!oldWords) return true;
    const newWords = dedupWordsOf(cd);
    if (oldWords.size !== newWords.size) return true;
    for (const w of newWords) if (!oldWords.has(w)) return true;
    return false;
  };
  const effectiveChangedDocs = changedDocs.filter(wordsChangedIn);
  const similarToChanged = (doc: ParsedDocument): boolean => {
    if (!dedupEnabled || effectiveChangedDocs.length === 0) return false;
    const own = dedupWordsOf(doc);
    if (own.size === 0) return false;
    return effectiveChangedDocs.some((cd) => {
      const other = dedupWordsOf(cd);
      if (other.size === 0) return false;
      let inter = 0;
      for (const w of own) if (other.has(w)) inter++;
      const union = own.size + other.size - inter;
      return union > 0 && inter / union >= 0.85;
    });
  };
  const affectedDocs = docs.filter((doc) => {
    if (changedDocByPath.has(doc.path)) return false;
    // Владелец прежнего/текущего ID дубля (SA-STR-003) и другие ссылающиеся (SA-STR-010).
    if (collectDeclaredIds(doc).some((id) => changedIds.has(baseId(id)))) return true;
    if (extractAllReferences(doc).some((r) => changedIds.has(baseId(r.id)))) return true;
    if (chainReachesChanged(doc)) return true;
    if (similarToChanged(doc)) return true;
    // P2-68: документ с прежним SA-STR-025 пересчитываем, только если у_changed-документа
    // реально изменился набор слов дедупликации (иначе сходство и pare-notice не могли сдвинуться).
    if (dedupEnabled && effectiveChangedDocs.length > 0) {
      const prevFile = prevFiles.get(doc.path);
      if (prevFile?.diagnostics.some((d) => d.ruleId === 'SA-STR-025')) {
        const own = dedupWordsOf(doc);
        const noticeablySimilar = effectiveChangedDocs.some((cd) => {
          const other = dedupWordsOf(cd);
          if (own.size === 0 || other.size === 0) return false;
          let inter = 0;
          for (const w of own) if (other.has(w)) inter++;
          const union = own.size + other.size - inter;
          return union > 0 && inter / union >= 0.5;
        });
        if (noticeablySimilar) return true;
      }
    }
    // Удаление могло снять SA-STR-025 с парного документа, чей прежний отчёт на него ссылался.
    if (deletedFiles.length > 0) {
      const prevFile = prevFiles.get(doc.path);
      if (prevFile?.diagnostics.some((d) => d.ruleId === 'SA-STR-025')) return true;
    }
    // P1-48.1: изменился контекст trace — пересчитываем владельцев изменившихся ID,
    // документы с прежним SA-STR-024, а при неизвестном прежнем контексте — все с ID.
    if (traceChanged) {
      if (traceUnknown || traceModeToggled) {
        if (collectDeclaredIds(doc).length > 0) return true;
      } else if (collectDeclaredIds(doc).some((id) => traceDiffIds.has(baseId(id)))) {
        return true;
      }
      const prevFile = prevFiles.get(doc.path);
      if (prevFile?.diagnostics.some((d) => d.ruleId === 'SA-STR-024' || d.ruleId === 'SA-STR-036'))
        return true;
    }
    // P1-48.2: локальная markdown-ссылка на изменённый/добавленный/удалённый файл —
    // SA-STR-011 у ссылающегося документа мог появиться или исчезнуть.
    if (changedFiles.length > 0 && doc.links.length > 0) {
      const changedRoots = new Set(
        changedFiles.map((p) => (p.split('#')[0] ?? p).replaceAll('\\', '/')),
      );
      for (const link of doc.links) {
        const target = localLinkTarget(doc.path, link.url);
        if (target !== undefined && changedRoots.has(target)) return true;
      }
    }
    return false;
  });
  const affectedPaths = [...new Set(affectedDocs.map((d) => d.path))];
  const affectedSet = new Set(affectedPaths);
  const affectedRoots = new Set(affectedPaths.map((p) => p.split('#')[0] ?? p));
  // P2-66.2: корневой файл виртуальной секции в affected не может одновременно быть unchanged.
  const unchangedFiles = unchangedCandidates.filter(
    (p) => !affectedSet.has(p) && !affectedRoots.has(p),
  );
  const recheckPaths = new Set([...changedDocByPath.keys(), ...affectedPaths]);
  const recheckRoots = new Set([...recheckPaths].map((p) => p.split('#')[0] ?? p));
  const workspaceIndex = buildWorkspaceIndex(docs);
  // P2-20.3: настоящий частичный пересчёт — правила гоняются только по
  // изменённым и затронутым файлам, но с полным индексом воркспейса.
  const subsetInputs = files.filter((f) => recheckRoots.has(f.path));
  const rechecked = runStructural(subsetInputs, config, {
    indexOverride: workspaceIndex,
    // P1-40.2: без этого частичный пересчёт терял SA-STR-024 после правки файла.
    traceRequirementIds: opts.traceRequirementIds,
    traceCoveredAcIds: opts.traceCoveredAcIds,
    rootDir: opts.rootDir,
  });
  // P2-66.2: поиск по Map вместо линейного find на каждый документ (не O(N²)).
  const recheckedByPath = new Map(rechecked.files.map((f) => [f.path, f] as const));
  const mergedFiles = docs.map((doc) => {
    if (!recheckPaths.has(doc.path)) {
      const old = prevFiles.get(doc.path);
      if (old) return old;
    }
    return (
      recheckedByPath.get(doc.path) ?? {
        path: doc.path,
        id: doc.frontmatter?.id ?? null,
        score: 100,
        diagnostics: [],
      }
    );
  });
  // Пересобираем summary из смешанных отчётов: метрики пересчитываем по merged
  // файлам, а не теряем (P2-20.1); notice берём из свежего пересчёта.
  return {
    changedFiles,
    affectedFiles: affectedPaths,
    unchangedFiles,
    report: rebuildReport(
      mergedFiles,
      config,
      computeQualityMetrics(docs, mergedFiles, {
        traceRequirementIds: opts.traceRequirementIds,
      }),
      rechecked.notice ?? previous.notice,
    ),
  };
}

import { rebuildReport } from '../validator/index.js';
