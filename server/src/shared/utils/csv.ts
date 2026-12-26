/**
 * Strict RFC-4180 + spreadsheet formula-injection-safe CSV cell serializer.
 *
 * - Collapses CR/LF inside a cell so an injected newline cannot start an unescaped formula row.
 * - Neutralizes leading formula trigger characters (`=`, `+`, `-`, `@`, `\t`, `\r`) even when
 *   preceded by ASCII whitespace or control chars, while leaving valid signed numbers (`-42.5`) intact.
 * - Wraps every cell in double quotes and doubles internal double quotes (`""`).
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = value instanceof Date ? value.toISOString() : String(value);
  const singleLine = raw.replace(/\r\n|\r|\n/g, ' ');
  const isNegativeNumber = /^\s*-[0-9]+(?:\.[0-9]+)?\s*$/.test(singleLine);
  let i = 0;
  while (i < singleLine.length && singleLine.charCodeAt(i) <= 32) i += 1;
  const firstNonCtrl = singleLine[i] || '';
  if (!isNegativeNumber && (singleLine.startsWith('\t') || singleLine.startsWith('\r') || '=+-@'.includes(firstNonCtrl))) {
    return `'${singleLine}`;
  }
  return singleLine;
}

export function csvSafeCell(value: unknown): string {
  const safe = sanitizeCsvCell(value);
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map((h) => csvSafeCell(h)).join(',');
  if (rows.length === 0) return headerLine;
  const rowLines = rows.map((cols) => cols.map((c) => csvSafeCell(c)).join(','));
  return [headerLine, ...rowLines].join('\n');
}
