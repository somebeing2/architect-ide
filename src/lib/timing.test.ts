import { describe, it, expect } from 'vitest';
import { measureDuration } from './timing';
import { validateIdentifier, quoteIdentifier, safeIdentifier } from './sql';

describe('measureDuration', () => {
  it('returns a non-negative duration measured around the promise', async () => {
    const { result, durationMs } = await measureDuration(
      () => new Promise<string>(resolve => setTimeout(() => resolve('ok'), 25)),
    );
    expect(result).toBe('ok');
    expect(durationMs).toBeGreaterThanOrEqual(15);
    expect(durationMs).toBeLessThan(1000);
  });

  it('propagates rejections', async () => {
    await expect(measureDuration(() => Promise.reject(new Error('nope')))).rejects.toThrow('nope');
  });
});

describe('SQL identifiers', () => {
  it('accepts ordinary variable names', () => {
    expect(validateIdentifier('python_data')).toEqual({ ok: true, name: 'python_data' });
    expect(quoteIdentifier('python_data')).toBe('"python_data"');
  });

  it('rejects names with spaces, quotes or SQL fragments', () => {
    expect(validateIdentifier('my df').ok).toBe(false);
    expect(validateIdentifier('x"; DROP TABLE data; --').ok).toBe(false);
    expect(validateIdentifier('1table').ok).toBe(false);
    expect(validateIdentifier('').ok).toBe(false);
  });

  it('escapes embedded double quotes when quoting directly', () => {
    expect(quoteIdentifier('a"b')).toBe('"a""b"');
  });

  it('returns null from safeIdentifier for unsafe input', () => {
    expect(safeIdentifier('bad name')).toBeNull();
    expect(safeIdentifier('good')).toBe('"good"');
  });
});
