/**
 * Единый CSV-эскейпинг для всех экспортов (reporter, tracer): кавычки по RFC 4180
 * плюс нейтрализация формульной инъекции (P2-22/P2-101) — ячейка, начинающаяся
 * с =, +, -, @ (после ведущих пробелов/таба) или с таба/CR, в spreadsheet
 * становится формулой, поэтому получает префикс `'`.
 */
export function csvCell(v: string | number): string {
  const s = String(v);
  const dangerous = /^[ \t]*[=+\-@]/.test(s) || s.startsWith('\t') || s.startsWith('\r');
  const safe = dangerous ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
