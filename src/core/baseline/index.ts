import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SaKitConfig } from '../config/index.js';
import { atomicWriteTextFileSync } from '../fixer/index.js';
import { baseId } from '../ids/index.js';
import { parseNfrSpec } from '../nfr/index.js';
import { acSectionRanges } from '../parser/index.js';
import { hasBusinessGoal } from '../rules/helpers.js';
import { UNIT_SRC, unitInfo } from '../rules/units.js';
import type { Diagnostic, ParsedDocument, Report } from '../types/index.js';
import { rebuildReport, scoreFor } from '../validator/index.js';
import { normalizeWorkspacePath } from '../workspace/index.js';

export interface BaselineEntry {
  fingerprint: string;
  ruleId: string;
  path: string;
  message: string;
}

export interface Baseline {
  version: 1 | 2;
  entries: BaselineEntry[];
}

/** legacy-хеш версии 1 (без ordinal) — для совместимости со старыми baseline. */
export function legacyFingerprintDiagnostic(path: string, d: Diagnostic): string {
  const normalizedMessage = d.message.replace(/\s+/g, ' ').trim();
  // P1-50: путь в хэше — нормализованный POSIX-ключ, единая для всех каналов.
  return createHash('sha256')
    .update(`${d.ruleId}|${normalizeWorkspacePath(path)}|${normalizedMessage}`)
    .digest('hex');
}

export function fingerprintDiagnostic(path: string, d: Diagnostic, ordinal = 0): string {
  const normalizedMessage = d.message.replace(/\s+/g, ' ').trim();
  return createHash('sha256')
    .update(`${d.ruleId}|${normalizeWorkspacePath(path)}|${normalizedMessage}|${ordinal}`)
    .digest('hex');
}

function ordinalsFor(report: Report): Map<Diagnostic, number> {
  const counts = new Map<string, number>();
  const result = new Map<Diagnostic, number>();
  for (const file of report.files) {
    for (const d of file.diagnostics) {
      const key = `${d.ruleId}|${file.path}|${d.message.replace(/\s+/g, ' ').trim()}`;
      const ordinal = counts.get(key) ?? 0;
      counts.set(key, ordinal + 1);
      result.set(d, ordinal);
    }
  }
  return result;
}

export function createBaseline(report: Report): Baseline {
  const byFingerprint = new Map<string, BaselineEntry>();
  const ordinals = ordinalsFor(report);
  for (const file of report.files) {
    for (const d of file.diagnostics) {
      const fingerprint = fingerprintDiagnostic(file.path, d, ordinals.get(d) ?? 0);
      if (!byFingerprint.has(fingerprint)) {
        byFingerprint.set(fingerprint, {
          fingerprint,
          ruleId: d.ruleId,
          path: file.path,
          message: d.message,
        });
      }
    }
  }
  return {
    version: 2,
    entries: [...byFingerprint.values()].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint)),
  };
}

export function applyBaseline(
  report: Report,
  baseline: Baseline,
  config: SaKitConfig,
): { report: Report; suppressed: number } {
  const known = new Set(baseline.entries.map((e) => e.fingerprint));
  const legacyKnown =
    baseline.version === 1
      ? new Set(baseline.entries.map((e) => e.fingerprint))
      : new Set<string>();
  // P1-50: fallback для baseline, записанных до нормализации путей (Windows `\` в path
  // и fingerprint): матч по (ruleId, нормализованный путь, сообщение) с тем же лимитом
  // количества вхождений, что и записи baseline.
  const tupleCounts = new Map<string, number>();
  for (const e of baseline.entries) {
    const normalizedPath = normalizeWorkspacePath(e.path);
    // Только записи со старым написанием пути: для нормализованных работает точный fingerprint.
    if (normalizedPath === e.path) continue;
    const key = `${e.ruleId}|${normalizedPath}|${e.message.replace(/\s+/g, ' ').trim()}`;
    tupleCounts.set(key, (tupleCounts.get(key) ?? 0) + 1);
  }
  const ordinals = ordinalsFor(report);
  let suppressed = 0;
  const files = report.files.map((f) => {
    const diagnostics = f.diagnostics.filter((d) => {
      if (
        known.has(fingerprintDiagnostic(f.path, d, ordinals.get(d) ?? 0)) ||
        (legacyKnown.size > 0 && legacyKnown.has(legacyFingerprintDiagnostic(f.path, d)))
      ) {
        suppressed++;
        return false;
      }
      const tupleKey = `${d.ruleId}|${normalizeWorkspacePath(f.path)}|${d.message.replace(/\s+/g, ' ').trim()}`;
      const left = tupleCounts.get(tupleKey) ?? 0;
      if (left > 0) {
        tupleCounts.set(tupleKey, left - 1);
        suppressed++;
        return false;
      }
      return true;
    });
    return diagnostics.length === f.diagnostics.length
      ? f
      : { ...f, score: scoreFor(diagnostics), diagnostics };
  });
  // Метрики и notice исходного отчёта не теряем (P2-20.1).
  return {
    report: rebuildReport(files, config, report.summary.metrics, report.notice),
    suppressed,
  };
}

/**
 * F-37.2: baseline↔current diff — новые нарушения текущего отчёта и устранённые
 * записи baseline (fingerprint-семантика как в applyBaseline).
 */
export function diffBaseline(
  report: Report,
  baseline: Baseline,
): {
  newDiagnostics: { path: string; ruleId: string; severity: string; message: string }[];
  resolved: { path: string; ruleId: string; message: string }[];
  suppressed: number;
} {
  const known = new Set(baseline.entries.map((e) => e.fingerprint));
  const legacyKnown = baseline.version === 1 ? known : new Set<string>();
  const ordinals = ordinalsFor(report);
  const currentFp = new Set<string>();
  const currentLegacy = new Set<string>();
  const newDiagnostics: { path: string; ruleId: string; severity: string; message: string }[] = [];
  for (const f of report.files) {
    for (const d of f.diagnostics) {
      const fp = fingerprintDiagnostic(f.path, d, ordinals.get(d) ?? 0);
      const legacy = legacyFingerprintDiagnostic(f.path, d);
      currentFp.add(fp);
      currentLegacy.add(legacy);
      if (known.has(fp) || legacyKnown.has(legacy)) continue;
      newDiagnostics.push({
        path: f.path,
        ruleId: d.ruleId,
        severity: d.severity,
        message: d.message,
      });
    }
  }
  const resolved = baseline.entries
    .filter((e) => !currentFp.has(e.fingerprint) && !currentLegacy.has(e.fingerprint))
    .map((e) => ({ path: e.path, ruleId: e.ruleId, message: e.message }));
  const total = report.files.reduce((s, f) => s + f.diagnostics.length, 0);
  return {
    newDiagnostics: newDiagnostics.sort(
      (a, b) =>
        a.path.localeCompare(b.path) ||
        a.ruleId.localeCompare(b.ruleId) ||
        a.message.localeCompare(b.message),
    ),
    resolved,
    suppressed: total - newDiagnostics.length,
  };
}

export function loadBaseline(path: string): Baseline {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (err) {
    throw new Error(
      `Не читается baseline ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const entries = (raw as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) throw new Error(`Baseline ${path}: отсутствует массив entries`);
  const version = (raw as { version?: unknown }).version === 2 ? 2 : 1;
  return { version, entries: entries as BaselineEntry[] };
}

/** F-52: снимок документа для семантического diff (AC, пороги с единицами, NFR-цели, слова). */
export interface SemanticDocSnapshot {
  key: string;
  id?: string;
  path: string;
  ac: string[];
  thresholds: string[];
  nfrTargets: Record<string, string>;
  words: string[];
  textHash: string;
  /** F-51.3: есть ли бизнес-цель/источник (для scope-creep новых документов). */
  hasGoal?: boolean;
}

export interface SemanticSnapshot {
  version: 1;
  docs: SemanticDocSnapshot[];
}

export interface SemanticDiff {
  addedDocs: string[];
  removedDocs: string[];
  acAdded: { id: string; ac: string }[];
  acRemoved: { id: string; ac: string }[];
  thresholdsAdded: { id: string; threshold: string }[];
  thresholdsRemoved: { id: string; threshold: string }[];
  nfrTargetsChanged: { id: string; field: string; before?: string; after?: string }[];
  rewritten: { id: string; similarity: number }[];
  /** F-51.3: новые документы без бизнес-цели относительно снимка (scope creep). */
  scopeCreep: { id: string; path: string }[];
}

const normalizeAcText = (raw: string): string =>
  raw
    .replace(/^\s*(?:[-*]|\d+\.)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();

function docThresholds(doc: ParsedDocument): string[] {
  const re = new RegExp(
    `(?<![A-Za-zА-Яа-яЁё0-9])(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_SRC})(?![A-Za-zА-Яа-яЁё0-9])`,
    'giu',
  );
  const out: string[] = [];
  for (const segment of doc.segments) {
    for (const m of segment.text.matchAll(re)) {
      const info = unitInfo(m[2] ?? '');
      if (!info) continue;
      const value = Number((m[1] ?? '').replace(',', '.')) * info.factor;
      out.push(`${info.dim}:${Math.round(value * 1e6) / 1e6} (${m[0].trim()})`);
    }
  }
  return out.sort();
}

function docWords(doc: ParsedDocument): string[] {
  const words = new Set<string>();
  for (const segment of doc.segments) {
    for (const w of segment.text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (w.length >= 3) words.add(w);
    }
  }
  return [...words].sort();
}

/** F-52.1: снимок воркспейса для будущего семантического diff. */
export function createSemanticSnapshot(docs: ParsedDocument[]): SemanticSnapshot {
  const byKey = new Map<string, SemanticDocSnapshot>();
  for (const doc of docs) {
    const id = doc.frontmatter?.id ? baseId(String(doc.frontmatter.id)) : undefined;
    const key = id ?? normalizeWorkspacePath(doc.path.split('#')[0] ?? doc.path);
    const lines = doc.source.split('\n');
    const ac: string[] = [];
    for (const range of acSectionRanges(doc)) {
      for (let i = range.fromLine - 1; i < range.toLine; i++) {
        const line = lines[i] ?? '';
        if (!/^\s*([-*]|(\d+)\.)\s+/.test(line)) continue;
        const text = normalizeAcText(line);
        if (text) ac.push(text);
      }
    }
    const spec = parseNfrSpec(doc);
    const nfrTargets: Record<string, string> = {};
    for (const [field, value] of Object.entries(spec.fields)) {
      if (value) nfrTargets[field] = String(value).replace(/\s+/g, ' ').trim();
    }
    if (spec.target) nfrTargets.target = String(spec.target).replace(/\s+/g, ' ').trim();
    byKey.set(key, {
      key,
      ...(id ? { id } : {}),
      path: doc.path,
      ac: ac.sort(),
      thresholds: docThresholds(doc),
      nfrTargets,
      words: docWords(doc),
      textHash: createHash('sha256').update(doc.source).digest('hex'),
      hasGoal: hasBusinessGoal(doc),
    });
  }
  return { version: 1, docs: [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key)) };
}

function multisetDiff(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const counts = new Map<string, number>();
  for (const v of before) counts.set(v, (counts.get(v) ?? 0) + 1);
  const added: string[] = [];
  for (const v of after) {
    const left = counts.get(v) ?? 0;
    if (left > 0) counts.set(v, left - 1);
    else added.push(v);
  }
  const removed: string[] = [];
  for (const [v, left] of counts) for (let i = 0; i < left; i++) removed.push(v);
  return { added: added.sort(), removed: removed.sort() };
}

/** F-52.1: что изменилось в смысле между двумя снимками. */
export function diffSemanticSnapshots(
  before: SemanticSnapshot,
  after: SemanticSnapshot,
): SemanticDiff {
  const beforeByKey = new Map(before.docs.map((d) => [d.key, d] as const));
  const afterByKey = new Map(after.docs.map((d) => [d.key, d] as const));
  const addedDocs = [...afterByKey.keys()].filter((k) => !beforeByKey.has(k)).sort();
  const removedDocs = [...beforeByKey.keys()].filter((k) => !afterByKey.has(k)).sort();
  const acAdded: SemanticDiff['acAdded'] = [];
  const acRemoved: SemanticDiff['acRemoved'] = [];
  const thresholdsAdded: SemanticDiff['thresholdsAdded'] = [];
  const thresholdsRemoved: SemanticDiff['thresholdsRemoved'] = [];
  const nfrTargetsChanged: SemanticDiff['nfrTargetsChanged'] = [];
  const rewritten: SemanticDiff['rewritten'] = [];
  for (const [key, afterDoc] of afterByKey) {
    const beforeDoc = beforeByKey.get(key);
    if (!beforeDoc) continue;
    const acDiff = multisetDiff(beforeDoc.ac, afterDoc.ac);
    for (const ac of acDiff.added) acAdded.push({ id: key, ac });
    for (const ac of acDiff.removed) acRemoved.push({ id: key, ac });
    const thDiff = multisetDiff(beforeDoc.thresholds, afterDoc.thresholds);
    for (const threshold of thDiff.added) thresholdsAdded.push({ id: key, threshold });
    for (const threshold of thDiff.removed) thresholdsRemoved.push({ id: key, threshold });
    const fields = new Set([
      ...Object.keys(beforeDoc.nfrTargets),
      ...Object.keys(afterDoc.nfrTargets),
    ]);
    for (const field of fields) {
      if (beforeDoc.nfrTargets[field] !== afterDoc.nfrTargets[field]) {
        nfrTargetsChanged.push({
          id: key,
          field,
          ...(beforeDoc.nfrTargets[field] ? { before: beforeDoc.nfrTargets[field] } : {}),
          ...(afterDoc.nfrTargets[field] ? { after: afterDoc.nfrTargets[field] } : {}),
        });
      }
    }
    if (
      beforeDoc.textHash !== afterDoc.textHash &&
      acDiff.added.length === 0 &&
      acDiff.removed.length === 0
    ) {
      const a = new Set(beforeDoc.words);
      const b = new Set(afterDoc.words);
      let inter = 0;
      for (const w of a) if (b.has(w)) inter++;
      const union = a.size + b.size - inter;
      rewritten.push({
        id: key,
        similarity: union === 0 ? 1 : Math.round((inter / union) * 100) / 100,
      });
    }
  }
  const byId = (x: { id: string }, y: { id: string }): number => x.id.localeCompare(y.id);
  // F-51.3: scope creep — документы, появившиеся после снимка и не объявившие
  // бизнес-цели/источника (тот же предикат, что SA-STR-047 без opt-in гейта).
  const scopeCreep = addedDocs
    .flatMap((key) => {
      const d = afterByKey.get(key);
      return d && d.hasGoal !== true ? [{ id: d.key, path: d.path }] : [];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    addedDocs,
    removedDocs,
    scopeCreep,
    acAdded: acAdded.sort(byId),
    acRemoved: acRemoved.sort(byId),
    thresholdsAdded: thresholdsAdded.sort(byId),
    thresholdsRemoved: thresholdsRemoved.sort(byId),
    nfrTargetsChanged: nfrTargetsChanged.sort(byId),
    rewritten: rewritten.sort((a, b) => a.similarity - b.similarity || byId(a, b)),
  };
}

export function loadSemanticSnapshot(path: string): SemanticSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (err) {
    throw new Error(
      `Не читается семантический снимок ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const docs = (raw as { docs?: unknown }).docs;
  if (!Array.isArray(docs))
    throw new Error(`Семантический снимок ${path}: отсутствует массив docs`);
  return { version: 1, docs: docs as SemanticDocSnapshot[] };
}

export function saveSemanticSnapshot(path: string, snapshot: SemanticSnapshot): void {
  mkdirSync(dirname(path), { recursive: true });
  atomicWriteTextFileSync(path, `${JSON.stringify(snapshot, null, 2)}\n`);
}

export function saveBaseline(path: string, baseline: Baseline): void {
  mkdirSync(dirname(path), { recursive: true });
  // P2-44: атомарная запись (tmp+rename), чтобы обрыв не оставлял битый baseline.
  atomicWriteTextFileSync(path, `${JSON.stringify(baseline, null, 2)}\n`);
}
