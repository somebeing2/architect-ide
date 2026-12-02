import { useState, useCallback, useRef, useEffect, useReducer } from 'react';
import {
  EngineError,
  initialEngineState,
  reduceEngineState,
} from '@/lib/engineState';

const INIT_TIMEOUT_MS = 120_000;
const RUN_TIMEOUT_MS = 30_000;

export interface CodeResult {
  output: string;
  stdout: string;
  stderr: string;
  success: boolean;
  plotHtml?: string;
  exportedTables: string[];
}

export function usePyodide() {
  const [engine, dispatch] = useReducer(reduceEngineState, initialEngineState);
  const workerRef = useRef<Worker | null>(null);
  const initRef = useRef<Promise<Worker> | null>(null);
  const [output, setOutput] = useState<string[]>([]);

  const appendOutput = useCallback((msg: string) => setOutput(prev => [...prev, msg]), []);
  const clearOutput = useCallback(() => setOutput([]), []);

  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      initRef.current = null;
    };
  }, []);

  /**
   * Create and initialise the module worker. Module workers cannot call
   * importScripts(), so the worker itself imports pyodide.mjs.
   * A failed or timed-out initialisation terminates the worker and clears
   * the refs, which makes the next call a real retry instead of reusing a
   * dead worker.
   */
  const startWorker = useCallback((): Promise<Worker> => {
    if (workerRef.current) return Promise.resolve(workerRef.current);
    if (initRef.current) return initRef.current;

    dispatch({ type: 'INIT_START' });
    setOutput(prev => [...prev, '>>> Initializing Pyodide Worker…']);

    const promise = new Promise<Worker>((resolve, reject) => {
      const worker = new Worker(new URL('../workers/pyodide.worker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;

      let settled = false;
      const logHandler = (event: MessageEvent) => {
        if (event.data?.type === 'LOG') {
          setOutput(prev => [...prev, String(event.data.msg)]);
        }
      };

      const cleanup = () => {
        clearTimeout(timer);
        worker.removeEventListener('message', logHandler);
        worker.removeEventListener('message', initHandler);
        worker.removeEventListener('error', errorHandler);
      };

      const fail = (message: string) => {
        if (settled) return;
        settled = true;
        cleanup();
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        initRef.current = null;
        dispatch({ type: 'INIT_FAIL', error: message });
        setOutput(prev => [...prev, `Error: Pyodide failed to initialize — ${message}`]);
        reject(new EngineError(message, 'init'));
      };

      const initHandler = (event: MessageEvent) => {
        if (settled) return;
        if (event.data?.type === 'READY') {
          settled = true;
          cleanup();
          dispatch({ type: 'INIT_OK' });
          resolve(worker);
        } else if (event.data?.type === 'ERROR') {
          fail(String(event.data.error ?? 'Unknown initialisation error'));
        }
      };

      const errorHandler = (event: ErrorEvent) => {
        fail(event.message || 'Pyodide worker crashed.');
      };

      const timer = setTimeout(() => {
        fail('Pyodide did not initialize within 120 seconds. Check your network connection.');
      }, INIT_TIMEOUT_MS);

      worker.addEventListener('message', logHandler);
      worker.addEventListener('message', initHandler);
      worker.addEventListener('error', errorHandler);
      worker.postMessage({ type: 'INIT' });
    });

    initRef.current = promise;
    // A rejected init promise must not be cached forever.
    promise.catch(() => {
      if (initRef.current === promise) initRef.current = null;
    });
    return promise;
  }, []);

  const retry = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    initRef.current = null;
    dispatch({ type: 'RESET' });
    setOutput(prev => [...prev, '>>> Restarting Pyodide…']);
    return startWorker();
  }, [startWorker]);

  const configPort = useCallback(async (port: MessagePort) => {
    const worker = await startWorker();
    worker.postMessage({ type: 'SET_PORT' }, [port]);
  }, [startWorker]);

  const loadExcel = useCallback(async (buffer: ArrayBuffer): Promise<string> => {
    const worker = await startWorker();
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        worker.removeEventListener('message', handler);
        reject(new EngineError('Excel conversion timed out after 120 seconds.', 'timeout'));
      }, INIT_TIMEOUT_MS);

      const handler = (event: MessageEvent) => {
        if (settled) return;
        if (event.data.type === 'EXCEL_LOADED') {
          settled = true;
          clearTimeout(timer);
          worker.removeEventListener('message', handler);
          resolve(String(event.data.csv ?? ''));
        } else if (event.data.type === 'ERROR') {
          settled = true;
          clearTimeout(timer);
          worker.removeEventListener('message', handler);
          reject(new EngineError(String(event.data.error), 'engine'));
        }
      };
      worker.addEventListener('message', handler);
      worker.postMessage({ type: 'LOAD_EXCEL', payload: { buffer } }, [buffer]);
    });
  }, [startWorker]);

  const runCode = useCallback(async (
    code: string,
    csvData?: string,
    exportTableName?: string,
  ): Promise<CodeResult> => {
    const worker = await startWorker();

    return new Promise((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        worker.removeEventListener('message', handler);
      };

      const handler = (event: MessageEvent) => {
        if (settled) return;
        if (event.data.type === 'CODE_RESULT') {
          settled = true;
          cleanup();
          resolve({
            output: String(event.data.output ?? ''),
            stdout: String(event.data.stdout ?? event.data.output ?? ''),
            stderr: String(event.data.stderr ?? ''),
            success: event.data.success !== false,
            plotHtml: event.data.plotHtml as string | undefined,
            exportedTables: (event.data.exportedTables as string[] | undefined) ?? [],
          });
        } else if (event.data.type === 'ERROR') {
          settled = true;
          cleanup();
          reject(new EngineError(String(event.data.error), 'engine'));
        }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        initRef.current = null;
        const message = 'Timeout: Analysis took longer than 30 seconds. Worker has been restarted.';
        dispatch({ type: 'TIMEOUT', error: message });
        void startWorker().catch(() => { /* surfaced through engine state */ });
        reject(new EngineError(message, 'timeout'));
      }, RUN_TIMEOUT_MS);

      worker.addEventListener('message', handler);
      worker.postMessage({ type: 'RUN_CODE', payload: { code, csvData, exportTableName } });
    });
  }, [startWorker]);

  const exportToSQL = useCallback(async (tableName: string): Promise<CodeResult> => {
    // Await a real CODE_RESULT so the caller can report success or failure.
    return runCode('pass', undefined, tableName);
  }, [runCode]);

  const mountWorkspace = useCallback(async (files: File[]) => {
    const worker = await startWorker();
    worker.postMessage({ type: 'MOUNT_WORKSPACE', payload: { files } });
  }, [startWorker]);

  return {
    loading: engine.status === 'loading',
    ready: engine.status === 'ready',
    error: engine.error,
    runCode,
    output,
    clearOutput,
    appendOutput,
    loadPyodide: startWorker,
    retry,
    loadExcel,
    configPort,
    exportToSQL,
    mountWorkspace,
  };
}
