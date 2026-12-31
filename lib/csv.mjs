import { HeyzineError } from './client.mjs';

// `columns` turns on the checks for a file that will be acted on: names it does not know and rows
// with too many values are errors, because a shifted or misspelled column would be lost quietly.
export function parseCsv(text, { columns } = {}) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let s = String(text ?? '');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1); // a byte order mark, which Excel writes
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 1; } else {
          quoted = false;
          // Two stray quotes pair up, and the rows between them would become one value.
          if (columns && !/^[ \t]*(?:[,\r\n]|$)/.test(s.slice(i + 1))) throw new HeyzineError('usage', `there is text after a closing quote in record ${rows.length + 1}. Write a quote inside a value as two quotes`);
        }
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') { quoted = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      rows.push(row); row = [];
      continue;
    }
    field += ch;
  }
  // The rest of the file would otherwise sit inside one value, and its rows would vanish.
  if (quoted) throw new HeyzineError('usage', `a quoted value is never closed, on or after record ${rows.length + 1}`);
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (!nonEmpty.length) return [];
  const header = nonEmpty[0].map((h) => h.trim());
  if (columns) {
    // A spreadsheet often exports empty columns at the end.
    const used = (i) => nonEmpty.some((r) => (r[i] ?? '').trim() !== '');
    const nameless = header.findIndex((h, i) => h === '' && used(i));
    if (nameless !== -1) throw new HeyzineError('usage', `column ${nameless + 1} has values and no name`);
    const unknown = header.filter((h) => h !== '' && !columns.includes(h));
    if (unknown.length) throw new HeyzineError('usage', `unknown column: ${unknown.join(', ')}. The columns are: ${columns.join(', ')}`);
    const long = nonEmpty.slice(1).findIndex((r) => r.slice(header.length).some((c) => c.trim() !== ''));
    if (long !== -1) throw new HeyzineError('usage', `row ${long + 1} has more values than columns. Put a value that contains a comma inside double quotes`);
    // Two stray quotes can also pair up in front of a comma. Then a row sits inside a value of the row before it.
    const swallowed = (r) => header.some((h, i) => /[\r\n]/.test((r[i] ?? '').trim()) && (h === 'name' || h === 'source' || /[\r\n](?:[^,\r\n]*,\s*(?:https?:|[\w-]{25,}\s*(?:,|$))|\s*https?:[^\s,]+\s*,)/.test(r[i])));
    const broken = nonEmpty.slice(1).findIndex(swallowed);
    if (broken !== -1) throw new HeyzineError('usage', `row ${broken + 1} seems to hold the row after it too. Look for a stray quote, and write a quote inside a value as two quotes. If the value is right, write it on one line`);
  }
  return nonEmpty.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

function cell(value) {
  const v = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(rows, columns) {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((c) => cell(row[c])).join(','));
  return `${lines.join('\n')}\n`;
}
