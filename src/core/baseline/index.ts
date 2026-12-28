import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SaKitConfig } from '../config/index.js';
import { atomicWriteTextFileSync } from '../fixer/index.js';
import type { Diagnostic, Report } from '../types/index.js';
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

export function saveBaseline(path: string, baseline: Baseline): void {
  mkdirSync(dirname(path), { recursive: true });
  // P2-44: атомарная запись (tmp+rename), чтобы обрыв не оставлял битый baseline.
  atomicWriteTextFileSync(path, `${JSON.stringify(baseline, null, 2)}\n`);
}
