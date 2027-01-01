import type { Frontmatter } from '../types/index.js';

/**
 * F-76.3: effective dating требований — поля frontmatter `validFrom`/`validTo`
 * задают окно действия версии документа. Обе границы включительны; даты — ГГГГ-ММ-ДД.
 * Срез корпуса на дату (`lint --as-of`) исключает документы вне этого окна.
 */

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Строгий разбор ГГГГ-ММ-ДД: отсекает не только формат, но и несуществующие даты (2026-02-31). */
export function parseIsoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  const m = ISO_DATE_RE.exec(s);
  if (!m) return null;
  const [year, month, day] = s.split('-').map(Number) as [number, number, number];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() + 1 !== month || d.getUTCDate() !== day) {
    return null;
  }
  return s;
}

export interface ValidityWindow {
  validFrom?: string;
  validTo?: string;
}

/** Извлечь валидные даты окна из frontmatter (битые значения игнорируются — граница отсутствует). */
export function validityWindowOf(fm: Frontmatter | null | undefined): ValidityWindow {
  const validFrom = parseIsoDate(fm?.validFrom);
  const validTo = parseIsoDate(fm?.validTo);
  return {
    ...(validFrom ? { validFrom } : {}),
    ...(validTo ? { validTo } : {}),
  };
}

export type ValidityExclusionReason = 'not-yet-valid' | 'expired';

/**
 * Причина исключения документа на дату `asOf` или `null`, если документ действителен.
 * ISO-даты сравниваются лексикографически (формат это позволяет).
 */
export function validityExclusion(
  fm: Frontmatter | null | undefined,
  asOf: string,
): ValidityExclusionReason | null {
  const { validFrom, validTo } = validityWindowOf(fm);
  if (validFrom && asOf < validFrom) return 'not-yet-valid';
  if (validTo && asOf > validTo) return 'expired';
  return null;
}
