/**
 * RFC 4180 compliant CSV parsing used by the preview, the Visual Builder,
 * the AI schema builder and file validation.
 *
 * Handles quoted fields, escaped quotes (""), embedded commas and newlines,
 * CRLF/CR/LF line endings, a UTF-8 BOM and semicolon/tab delimited files.
 */

export interface ParsedCSV {
  headers: string[];
  rows: string[][];
  truncated: boolean;
}

export interface CSVParseOptions {
  /** Maximum number of data rows to return (header is always returned). */
  maxRows?: number;
  /** Field delimiter. When omitted it is sniffed from the header line. */
  delimiter?: string;
}

export interface CSVValidation {
  ok: boolean;
  headers?: string[];
  rows?: string[][];
  rowCount?: number;
  error?: string;
}

/** Remove a leading UTF-8 BOM if present. */
export function stripBOM(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Sniff the delimiter from the first logical line. Only commas, semicolons
 * and tabs are considered; commas win ties (the common case).
 */
export function sniffDelimiter(text: string): string {
  const firstLine = text.split(/\r\n|\n|\r/, 1)[0] ?? '';
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && ch in counts) {
      counts[ch]++;
    }
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

/**
 * Parse CSV text into a header row and data rows.
 * Trailing newlines do not produce an empty record.
 */
export function parseCSV(input: string, options: CSVParseOptions = {}): ParsedCSV {
  const text = stripBOM(input);
  const delimiter = options.delimiter ?? sniffDelimiter(text);
  const maxRows = options.maxRows ?? Number.POSITIVE_INFINITY;

  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let inQuotes = false;
  let sawAnyChar = false;

  const pushField = () => {
    record.push(field);
    field = '';
  };
  const pushRecord = () => {
    pushField();
    // Ignore a completely empty line (e.g. the final newline of a file).
    if (!(record.length === 1 && record[0] === '')) {
      records.push(record);
    }
    record = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    sawAnyChar = true;

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === '\n') {
      pushRecord();
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      pushRecord();
    } else {
      field += ch;
    }
  }

  if (field !== '' || record.length > 0) {
    pushRecord();
  } else if (!sawAnyChar) {
    return { headers: [], rows: [], truncated: false };
  }

  const headers = (records.shift() ?? []).map(h => h.trim());
  const dataRows = records;
  const truncated = dataRows.length > maxRows;
  const rows = Number.isFinite(maxRows) ? dataRows.slice(0, maxRows) : dataRows;

  return { headers, rows, truncated };
}

/**
 * Validate an uploaded CSV before it is accepted into application state.
 * Rejects empty files, header-only files and rows with an inconsistent
 * column count so downstream consumers (preview, DuckDB, pandas) never
 * receive silent garbage.
 */
export function validateCSV(input: string): CSVValidation {
  const text = stripBOM(input);
  if (text.trim() === '') {
    return { ok: false, error: 'The file is empty.' };
  }

  const { headers, rows } = parseCSV(text);
  if (headers.length === 0 || (headers.length === 1 && headers[0] === '')) {
    return { ok: false, error: 'No header row was found.' };
  }
  if (rows.length === 0) {
    return { ok: false, error: 'The file has a header row but no data rows.' };
  }

  for (let i = 0; i < rows.length; i++) {
    if (rows[i].length !== headers.length) {
      return {
        ok: false,
        error:
          `Row ${i + 2} has ${rows[i].length} field${rows[i].length === 1 ? '' : 's'}, ` +
          `but the header has ${headers.length}. Fix the file or re-export it with consistent columns.`,
      };
    }
  }

  return { ok: true, headers, rows, rowCount: rows.length };
}

/** Return the first data row as an object keyed by column name. */
export function firstRowAsRecord(parsed: ParsedCSV): Record<string, string> {
  const record: Record<string, string> = {};
  parsed.headers.forEach((h, i) => {
    record[h] = parsed.rows[0]?.[i] ?? '';
  });
  return record;
}
