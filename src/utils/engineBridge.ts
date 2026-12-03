/**
 * CSV payload sent over a MessageChannel between web workers
 * (Pyodide -> DuckDB, WebR -> DuckDB). DuckDB ingests it with its own
 * CSV reader, so no Apache Arrow IPC extension is required.
 */
export interface CsvPayload {
  type: 'CSV_DATA';
  source: 'python' | 'r';
  tableName: string;
  csvText: string;
}
