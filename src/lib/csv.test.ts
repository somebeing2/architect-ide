import { describe, it, expect } from 'vitest';
import { parseCSV, validateCSV, sniffDelimiter } from './csv';

describe('parseCSV (RFC 4180)', () => {
  it('parses quoted commas without shifting columns', () => {
    const { headers, rows } = parseCSV('id,name,city,score\n1,Asha,"Pune, MH",91\n');
    expect(headers).toEqual(['id', 'name', 'city', 'score']);
    expect(rows[0]).toEqual(['1', 'Asha', 'Pune, MH', '91']);
  });

  it('parses embedded newlines inside quoted fields', () => {
    const { rows } = parseCSV('id,note\n1,"line one\nline two"\n2,ok\n');
    expect(rows).toHaveLength(2);
    expect(rows[0][1]).toBe('line one\nline two');
    expect(rows[1]).toEqual(['2', 'ok']);
  });

  it('decodes escaped double quotes', () => {
    const { headers, rows } = parseCSV('a,b\n"say ""hi""",2\n');
    expect(headers).toEqual(['a', 'b']);
    expect(rows[0]).toEqual(['say "hi"', '2']);
  });

  it('strips a UTF-8 BOM', () => {
    const { headers } = parseCSV('\uFEFFname,age\nAda,36\n');
    expect(headers).toEqual(['name', 'age']);
  });

  it('handles CRLF and CR line endings', () => {
    expect(parseCSV('a,b\r\n1,2\r\n').rows).toEqual([['1', '2']]);
    expect(parseCSV('a,b\r1,2\r').rows).toEqual([['1', '2']]);
  });

  it('does not emit a phantom row for a trailing newline', () => {
    expect(parseCSV('a,b\n1,2\n').rows).toHaveLength(1);
  });

  it('sniffs semicolon and tab delimiters', () => {
    expect(sniffDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(sniffDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    const { headers, rows } = parseCSV('a;b\n1;2\n');
    expect(headers).toEqual(['a', 'b']);
    expect(rows[0]).toEqual(['1', '2']);
  });

  it('respects maxRows for previews', () => {
    const { rows, truncated } = parseCSV('a\n1\n2\n3\n', { maxRows: 2 });
    expect(rows).toHaveLength(2);
    expect(truncated).toBe(true);
  });
});

describe('validateCSV', () => {
  it('accepts a well-formed file', () => {
    const result = validateCSV('a,b\n1,2\n3,4\n');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rowCount).toBe(2);
  });

  it('rejects an empty file', () => {
    const result = validateCSV('   \n');
    expect(result).toEqual({ ok: false, error: 'The file is empty.' });
  });

  it('rejects a header-only file', () => {
    const result = validateCSV('a,b,c\n');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/no data rows/i);
  });

  it('rejects ragged rows with the row number', () => {
    const result = validateCSV('a,b,c\n1,2,3\n4,5\n');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('Row 3');
      expect(result.error).toContain('2 fields');
      expect(result.error).toContain('header has 3');
    }
  });
});
