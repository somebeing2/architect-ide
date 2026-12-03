import { useState, useRef, useCallback, useEffect } from 'react';
import { measureDuration } from '@/lib/timing';

export interface QueryResult {
  columns: string[];
  rows: string[][];
  rowCount: number;
  durationMs: number;
}

export interface ActiveTable {
  tableName: string;
  source: 'python' | 'r' | 'csv';
  byteLength?: number;
}

export function useDuckDB() {
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTables, setActiveTables] = useState<ActiveTable[]>([]);
  const workerRef = useRef<Worker | null>(null);
  const initRef = useRef<Promise<{ worker: Worker; pyodidePort: MessagePort; webrPort: MessagePort }> | null>(null);
  const pyodidePortRef = useRef<MessagePort | null>(null);
  const webrPortRef = useRef<MessagePort | null>(null);
  const loadedCsvRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      initRef.current = null;
      loadedCsvRef.current = null;
    };
  }, []);

  const initDB = useCallback((): Promise<{ worker: Worker; pyodidePort: MessagePort; webrPort: MessagePort }> => {
    if (workerRef.current && pyodidePortRef.current && webrPortRef.current) {
      return Promise.resolve({
        worker: workerRef.current,
        pyodidePort: pyodidePortRef.current,
        webrPort: webrPortRef.current,
      });
    }
    // Concurrent callers share one worker; previously each created its own
    // and the first was leaked.
    if (initRef.current) return initRef.current;

    setLoading(true);
    setError(null);

    const promise = new Promise<{ worker: Worker; pyodidePort: MessagePort; webrPort: MessagePort }>((resolve, reject) => {
      const worker = new Worker(new URL('../workers/duckdb.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;

      worker.onmessage = (e) => {
        if (e.data.type === 'READY') {
          const pyChannel = new MessageChannel();
          pyodidePortRef.current = pyChannel.port1;
          worker.postMessage({ type: 'SET_PORT' }, [pyChannel.port2]);

          const rChannel = new MessageChannel();
          webrPortRef.current = rChannel.port1;
          worker.postMessage({ type: 'SET_PORT' }, [rChannel.port2]);

          setReady(true);
          setLoading(false);
          resolve({ worker, pyodidePort: pyodidePortRef.current, webrPort: webrPortRef.current });
        } else if (e.data.type === 'TABLE_LOADED') {
          setActiveTables(prev => {
            const temp = prev.filter(t => t.tableName !== e.data.tableName);
            return [...temp, { tableName: e.data.tableName, source: e.data.source, byteLength: e.data.byteLength }];
          });
        } else if (e.data.type === 'ERROR') {
          setError(String(e.data.error));
          setLoading(false);
          reject(new Error(String(e.data.error)));
        }
      };

      worker.postMessage({ type: 'INIT' });
    });

    initRef.current = promise;
    promise.catch(() => {
      if (initRef.current === promise) initRef.current = null;
    });
    return promise;
  }, []);

  const loadCSV = useCallback(async (csvData: string): Promise<void> => {
    if (loadedCsvRef.current === csvData) return;
    const { worker } = await initDB();
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const handler = (e: MessageEvent) => {
        if (e.data.id !== id) return;
        worker.removeEventListener('message', handler);
        if (e.data.type === 'CSV_LOADED') {
          loadedCsvRef.current = csvData;
          setActiveTables(prev => {
            const temp = prev.filter(t => t.tableName !== 'data');
            return [...temp, { tableName: 'data', source: 'csv', byteLength: e.data.byteLength }];
          });
          resolve();
        } else if (e.data.type === 'ERROR') {
          loadedCsvRef.current = null;
          reject(new Error(String(e.data.error)));
        }
      };
      worker.addEventListener('message', handler);
      worker.postMessage({ type: 'LOAD_CSV', payload: { id, csvData } });
    });
  }, [initDB]);

  const runSQL = useCallback(async (sql: string): Promise<QueryResult> => {
    const { worker } = await initDB();
    const id = crypto.randomUUID();

    // Measure on this timeline, not inside the worker: mixing performance.now()
    // origins produced negative durations.
    const { result, durationMs } = await measureDuration<QueryResult>(() => new Promise((resolve, reject) => {
      const handler = (e: MessageEvent) => {
        if (e.data.id !== id) return;
        worker.removeEventListener('message', handler);
        if (e.data.type === 'SQL_RESULT') resolve(e.data.result as QueryResult);
        else if (e.data.type === 'ERROR') reject(new Error(String(e.data.error)));
      };
      worker.addEventListener('message', handler);
      worker.postMessage({ type: 'RUN_SQL', payload: { id, sql } });
    }));

    return { ...result, durationMs };
  }, [initDB]);

  const clearError = useCallback(() => setError(null), []);

  const mountWorkspace = useCallback(async (files: File[]) => {
    const { worker } = await initDB();
    worker.postMessage({ type: 'MOUNT_WORKSPACE', payload: { files } });
  }, [initDB]);

  return {
    loading,
    ready,
    error,
    clearError,
    initDB,
    loadCSV,
    runSQL,
    activeTables,
    mountWorkspace,
  };
}

export function formatQueryResult({ columns, rows, rowCount, durationMs }: QueryResult): string {
  if (rowCount === 0) return `Query returned 0 rows. (${durationMs}ms)`;
  const widths = columns.map((col, ci) =>
    Math.max(col.length, ...rows.map(r => (r[ci] ?? '').length)),
  );
  const sep = '+' + widths.map(w => '-'.repeat(w + 2)).join('+') + '+';
  const head = '|' + columns.map((col, ci) => ` ${col.padEnd(widths[ci])} `).join('|') + '|';
  const dataLines = rows.slice(0, 200).map(row =>
    '|' + row.map((cell, ci) => ` ${(cell ?? '').padEnd(widths[ci])} `).join('|') + '|',
  );
  const truncNote = rowCount > 200 ? [`  (showing 200 of ${rowCount} rows)`] : [];
  return [sep, head, sep, ...dataLines, sep, ...truncNote, `${rowCount} row(s) — ${durationMs}ms`].join('\n');
}
