import { createHash } from 'node:crypto';
import type { SaKitConfig } from '../config/index.js';
import { baseId, buildWorkspaceIndex, extractReferences } from '../ids/index.js';
import { parseDocument, splitCollection } from '../parser/index.js';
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
}

function hash(source: string): string {
  return createHash('sha256').update(source).digest('hex');
}

function docsOf(files: InputFile[], config: SaKitConfig): ParsedDocument[] {
  return files.flatMap((f) => {
    const doc = parseDocument(f.path, f.source);
    if (config.collections.enabled && !doc.frontmatter?.id) {
      const parts = splitCollection(doc);
      if (parts.length > 0) return parts;
    }
    return [doc];
  });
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
  for (const p of [...state.hashes.keys()]) {
    if (!files.some((f) => f.path === p)) state.hashes.delete(p);
  }
  if (!previous || changedFiles.length === 0) {
    return {
      changedFiles,
      affectedFiles: [],
      unchangedFiles: unchangedCandidates,
      report: previous ?? runStructural(files, config),
    };
  }
  const docs = docsOf(files, config);
  const changedDocByPath = new Map(
    docs
      .filter((d) => changedFiles.includes(d.path.split('#')[0] ?? d.path))
      .map((d) => [d.path, d] as const),
  );
  const changedIds = new Set<string>();
  for (const doc of changedDocByPath.values()) {
    const fmId = doc.frontmatter?.id;
    if (fmId) changedIds.add(baseId(fmId));
    for (const h of doc.headings) {
      const m = h.text.match(/^(?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\b/);
      if (m?.[0]) changedIds.add(baseId(m[0]));
    }
    for (const ref of extractReferences(doc)) changedIds.add(baseId(ref.id));
  }

  const prevFiles = new Map(previous.files.map((f) => [f.path, f]));
  const affectedDocs = docs.filter((doc) => {
    if (changedDocByPath.has(doc.path)) return false;
    return extractReferences(doc).some((r) => changedIds.has(baseId(r.id)));
  });
  const affectedPaths = [...new Set(affectedDocs.map((d) => d.path))];
  const affectedSet = new Set(affectedPaths);
  const unchangedFiles = unchangedCandidates.filter((p) => !affectedSet.has(p));
  const recheckPaths = new Set([...changedDocByPath.keys(), ...affectedPaths]);
  const recheckRoots = new Set([...recheckPaths].map((p) => p.split('#')[0] ?? p));
  const workspaceIndex = buildWorkspaceIndex(docs);
  // P2-20.3: настоящий частичный пересчёт — правила гоняются только по
  // изменённым и затронутым файлам, но с полным индексом воркспейса.
  const subsetInputs = files.filter((f) => recheckRoots.has(f.path));
  const rechecked = runStructural(subsetInputs, config, {
    indexOverride: workspaceIndex,
  });
  const mergedFiles = docs.map((doc) => {
    if (!recheckPaths.has(doc.path)) {
      const old = prevFiles.get(doc.path);
      if (old) return old;
    }
    return (
      rechecked.files.find((f) => f.path === doc.path) ?? {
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
      computeQualityMetrics(docs, mergedFiles),
      rechecked.notice ?? previous.notice,
    ),
  };
}

import { rebuildReport } from '../validator/index.js';
