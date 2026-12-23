/**
 * Protege células CSV contra Formula Injection (Excel / LibreOffice / Google Sheets)
 * neutralizando prefixos =, +, -, @, TAB e CR e escapando aspas duplas.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}
