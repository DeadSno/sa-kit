import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SaKitConfig } from '../config/index.js';
import type { Diagnostic, Report } from '../types/index.js';
import { rebuildReport, scoreFor } from '../validator/index.js';

export interface BaselineEntry {
  fingerprint: string;
  ruleId: string;
  path: string;
  message: string;
}

export interface Baseline {
  version: 1;
  entries: BaselineEntry[];
}

export function fingerprintDiagnostic(path: string, d: Diagnostic): string {
  const normalizedMessage = d.message.replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(`${d.ruleId}|${path}|${normalizedMessage}`).digest('hex');
}

export function createBaseline(report: Report): Baseline {
  const byFingerprint = new Map<string, BaselineEntry>();
  for (const file of report.files) {
    for (const d of file.diagnostics) {
      const fingerprint = fingerprintDiagnostic(file.path, d);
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
    version: 1,
    entries: [...byFingerprint.values()].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint)),
  };
}

export function applyBaseline(
  report: Report,
  baseline: Baseline,
  config: SaKitConfig,
): { report: Report; suppressed: number } {
  const known = new Set(baseline.entries.map((e) => e.fingerprint));
  let suppressed = 0;
  const files = report.files.map((f) => {
    const diagnostics = f.diagnostics.filter((d) => {
      if (known.has(fingerprintDiagnostic(f.path, d))) {
        suppressed++;
        return false;
      }
      return true;
    });
    return diagnostics.length === f.diagnostics.length
      ? f
      : { ...f, score: scoreFor(diagnostics), diagnostics };
  });
  return { report: rebuildReport(files, config), suppressed };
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
  return { version: 1, entries: entries as BaselineEntry[] };
}

export function saveBaseline(path: string, baseline: Baseline): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
}
