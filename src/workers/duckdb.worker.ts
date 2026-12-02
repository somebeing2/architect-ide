/// <reference lib="webworker" />
import * as duckdb from '@duckdb/duckdb-wasm';
import type { CsvPayload } from '../utils/engineBridge';
import { safeIdentifier } from '../lib/sql';

let db: duckdb.AsyncDuckDB | null = null;
let conn: duckdb.AsyncDuckDBConnection | null = null;
let fileCounter = 0;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function initDB(): Promise<void> {
  if (db) return;
  const JSDELIVR_BUNDLES = duckdb.getJsDelivrBundles();
  const bundle = await duckdb.selectBundle(JSDELIVR_BUNDLES);

  // We are already inside a Web Worker. DuckDB-WASM can instantiate its own background worker.
  const workerUrl = URL.createObjectURL(
    new Blob([`importScripts("${bundle.mainWorker!}");`], { type: 'text/javascript' }),
  );
  const worker = new Worker(workerUrl);
  const logger = new duckdb.VoidLogger();
  db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  URL.revokeObjectURL(workerUrl);
  conn = await db.connect();
}

/** Ingest CSV text exported by the Python/R engines. */
async function ingestCsv(payload: CsvPayload): Promise<void> {
  if (!db || !conn) throw new Error('DuckDB is not initialized.');

  const quoted = safeIdentifier(payload.tableName);
  if (!quoted) {
    throw new Error(`Refusing to create table: "${payload.tableName}" is not a valid identifier.`);
  }

  const fileName = `bridge_${fileCounter++}.csv`;
  await db.registerFileText(fileName, payload.csvText);
  await conn.query(`DROP TABLE IF EXISTS ${quoted}`);
  await conn.query(
    `CREATE TABLE ${quoted} AS SELECT * FROM read_csv_auto('${fileName}', header=true, null_padding=true)`,
  );
  self.postMessage({
    type: 'TABLE_LOADED',
    tableName: payload.tableName,
    source: payload.source,
    byteLength: new TextEncoder().encode(payload.csvText).byteLength,
  });
}

self.onmessage = async (e: MessageEvent) => {
  const { type, payload } = e.data as { type: string; payload: Record<string, unknown> };

  if (type === 'INIT') {
    try {
      await initDB();
      self.postMessage({ type: 'READY' });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
  } else if (type === 'SET_PORT') {
    const port = e.ports[0];
    port.onmessage = async (msg) => {
      const data = msg.data as CsvPayload;
      try {
        if (data.type === 'CSV_DATA') {
          await ingestCsv(data);
        }
      } catch (err: unknown) {
        self.postMessage({ type: 'ERROR', error: 'CSV Load Error: ' + errorMessage(err) });
      }
    };
  } else if (type === 'MOUNT_WORKSPACE') {
    if (!db) return;
    try {
      const files = payload.files as File[];
      for (const file of files) {
        try {
          await db.registerFileHandle(
            '/mnt/' + file.name,
            file,
            duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
            true,
          );
        } catch (err: unknown) {
          console.warn(`Could not register duckdb file handle for ${file.name}`, err);
        }
      }
      self.postMessage({ type: 'LOG', msg: '>>> DuckDB registered workspace files.' });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: 'Failed to parse workspace in DuckDB: ' + errorMessage(err) });
    }
  } else if (type === 'RUN_SQL') {
    if (!conn) return;
    try {
      const result = await conn.query(String(payload.sql));
      const columns = result.schema.fields.map((f) => f.name);
      const rows: string[][] = [];

      for (const batch of result.batches) {
        for (let rowIdx = 0; rowIdx < batch.numRows; rowIdx++) {
          const row: string[] = [];
          for (let colIdx = 0; colIdx < columns.length; colIdx++) {
            const vec = batch.getChildAt(colIdx);
            const val = vec?.get(rowIdx);
            row.push(val === null || val === undefined ? 'NULL' : String(val));
          }
          rows.push(row);
        }
      }

      self.postMessage({
        type: 'SQL_RESULT',
        id: payload.id,
        result: {
          columns,
          rows,
          rowCount: rows.length,
          // Duration is measured on the caller's clock (see useDuckDB.runSQL).
          durationMs: 0,
        },
      });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err), id: payload.id });
    }
  } else if (type === 'LOAD_CSV') {
    if (!db || !conn) return;
    try {
      const csvData = String(payload.csvData ?? '');
      if (csvData.trim() === '') throw new Error('The CSV is empty.');

      await db.registerFileText('data.csv', csvData);
      await conn.query('DROP TABLE IF EXISTS data');
      await conn.query(
        "CREATE TABLE data AS SELECT * FROM read_csv_auto('data.csv', header=true, null_padding=true)",
      );

      const byteLength = new TextEncoder().encode(csvData).byteLength;
      self.postMessage({ type: 'CSV_LOADED', id: payload.id, byteLength });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err), id: payload.id });
    }
  }
};
