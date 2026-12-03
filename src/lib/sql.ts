/** Maximum identifier length accepted from user code (Postgres/DuckDB use 63). */
export const MAX_IDENTIFIER_LENGTH = 63;

export interface IdentifierValidation {
  ok: boolean;
  name?: string;
  error?: string;
}

/**
 * Validate a table name that originates from user code (a Python/R variable
 * name). DuckDB-WASM does not support parameterised identifiers, so names are
 * restricted to a conservative ASCII identifier pattern before being quoted.
 */
export function validateIdentifier(raw: string): IdentifierValidation {
  const name = raw.trim();
  if (name.length === 0) {
    return { ok: false, error: 'Table name is empty.' };
  }
  if (name.length > MAX_IDENTIFIER_LENGTH) {
    return { ok: false, error: `Table name "${name}" is longer than ${MAX_IDENTIFIER_LENGTH} characters.` };
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return {
      ok: false,
      error: `Table name "${name}" is not a valid SQL identifier (letters, digits and underscores only, not starting with a digit).`,
    };
  }
  return { ok: true, name };
}

/**
 * Quote an already validated identifier for DuckDB.
 * Embedded double quotes are escaped as required by the SQL standard.
 */
export function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Validate and quote in one step. Returns null when the identifier is unsafe
 * so callers can surface a precise error instead of executing SQL.
 */
export function safeIdentifier(raw: string): string | null {
  const validation = validateIdentifier(raw);
  if (!validation.ok || !validation.name) return null;
  return quoteIdentifier(validation.name);
}
