/**
 * Rows as CSV (RFC 4180) for files people open in a spreadsheet. Text that would be read as a formula there (= + - @,
 * a tab or line break first) gets a leading apostrophe, so text someone else typed can't run on the reader's computer.
 * Numbers, and text that only looks like a formula (-5, +12%, +855 12 345 678), are left alone. Server twin:
 * server/src/shared/spreadsheet_safe.py.
 */
const HARMLESS = /^[+-]?[\d\s.,()%/-]+$/;

export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (typeof value !== 'number' && s.length > 1 && /^[=+\-@\t\r\n]/.test(s) && !HARMLESS.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns: string[], rows: unknown[][], newline = '\r\n'): string {
  return [columns, ...rows].map((r) => r.map(csvCell).join(',')).join(newline);
}

/** Records (one object per row) as CSV; the first row's keys unless columns are given. */
export function recordsToCsv(rows: Record<string, unknown>[], columns: string[] = Object.keys(rows[0] ?? {})): string {
  return toCsv(columns, rows.map((r) => columns.map((c) => r[c])));
}
