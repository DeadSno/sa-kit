import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SaKitConfig } from '../config/index.js';
import { atomicWriteTextFileSync } from '../fixer/index.js';
import type { Diagnostic, Report } from '../types/index.js';
import { rebuildReport, scoreFor } from '../validator/index.js';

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
  return createHash('sha256').update(`${d.ruleId}|${path}|${normalizedMessage}`).digest('hex');
}

export function fingerprintDiagnostic(path: string, d: Diagnostic, ordinal = 0): string {
  const normalizedMessage = d.message.replace(/\s+/g, ' ').trim();
  return createHash('sha256')
    .update(`${d.ruleId}|${path}|${normalizedMessage}|${ordinal}`)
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
