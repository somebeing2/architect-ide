/// <reference lib="webworker" />
import {
  PYODIDE_CDN,
  OUTPUT_CAPTURE_PY,
  INIT_PACKAGES_PY,
  READINESS_CHECK_PY,
  PLOT_DETECTION_PY,
  EXPORT_PY,
  EXCEL_TO_CSV_PY,
  PARQUET_TO_CSV_PY,
  JSON_TO_CSV_PY,
  FEATHER_TO_CSV_PY,
} from '../lib/pyodideRuntime';

interface PyProxy {
  toJs(options?: unknown): unknown;
  destroy?(): void;
}

interface PyodideGlobals {
  get(name: string): unknown;
  set(name: string, value: unknown): void;
}

interface PyodideFS {
  writeFile(path: string, data: Uint8Array): void;
  mkdir(path: string): void;
  unmount(path: string): void;
  mount(fs: unknown, options: unknown, path: string): void;
  filesystems: { WORKERFS: unknown };
}

interface PyodideAPI {
  runPython(code: string): unknown;
  runPythonAsync(code: string): Promise<unknown>;
  loadPackage(packages: string[]): Promise<unknown>;
  globals: PyodideGlobals;
  FS: PyodideFS;
}

type LoadPyodide = (options: { indexURL: string }) => Promise<PyodideAPI>;

let pyodide: PyodideAPI | null = null;
let duckDbPort: MessagePort | null = null;

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/** Load Pyodide as an ES module — module workers cannot use importScripts(). */
async function loadPyodideRuntime(): Promise<PyodideAPI> {
  const moduleUrl = `${PYODIDE_CDN}pyodide.mjs`;
  const mod = (await import(/* @vite-ignore */ moduleUrl)) as { loadPyodide: LoadPyodide };
  return mod.loadPyodide({ indexURL: PYODIDE_CDN });
}

async function initPyodide(): Promise<PyodideAPI> {
  if (pyodide) return pyodide;

  const runtime = await loadPyodideRuntime();

  self.postMessage({ type: 'LOG', msg: '>>> Loading pandas and micropip…' });
  await runtime.loadPackage(['pandas', 'micropip']);

  self.postMessage({ type: 'LOG', msg: '>>> Installing plotly and openpyxl via micropip…' });
  await runtime.runPythonAsync(INIT_PACKAGES_PY);

  await runtime.runPythonAsync(OUTPUT_CAPTURE_PY);
  await runtime.runPython(READINESS_CHECK_PY);

  const warnings = runtime.globals.get('_pkg_warnings');
  const warningList = (warnings as PyProxy | null)?.toJs?.() as string[] | undefined;
  (warnings as PyProxy | null)?.destroy?.();
  for (const warning of warningList ?? []) {
    self.postMessage({ type: 'LOG', msg: `>>> [warn] optional package unavailable — ${warning}` });
  }

  pyodide = runtime;
  self.postMessage({ type: 'LOG', msg: '>>> Pyodide ready. All execution is local (WASM).' });
  return pyodide;
}

function exportCsvToDuckDB(tableName: string, csvText: string, source: 'python' | 'r'): void {
  duckDbPort?.postMessage({
    type: 'CSV_DATA',
    source,
    tableName,
    csvText,
  });
}

/** Convert an uploaded tabular file to CSV text and hand it to DuckDB. */
async function convertFileToCsv(
  payload: { buffer: ArrayBuffer },
  path: string,
  snippet: string,
  logMessage: string,
  loadedType: 'EXCEL_LOADED' | 'PARQUET_LOADED' | 'JSON_LOADED' | 'FEATHER_LOADED',
): Promise<void> {
  const runtime = pyodide;
  if (!runtime) throw new Error('Pyodide is not initialized.');

  self.postMessage({ type: 'LOG', msg: logMessage });
  runtime.FS.writeFile(path, new Uint8Array(payload.buffer));
  await runtime.runPythonAsync(snippet);

  const csvProxy = runtime.globals.get('_excel_csv') ?? runtime.globals.get('_import_csv');
  const csvText = String(csvProxy ?? '');
  (csvProxy as PyProxy | null)?.destroy?.();

  if (!csvText.trim()) throw new Error('The file contained no rows.');

  exportCsvToDuckDB('data', csvText, 'python');
  self.postMessage({ type: loadedType, csv: csvText });
}

self.onmessage = async (e: MessageEvent) => {
  const { type, payload } = e.data as { type: string; payload: Record<string, unknown> };

  if (type === 'INIT') {
    try {
      await initPyodide();
      self.postMessage({ type: 'READY' });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
    return;
  }

  if (type === 'SET_PORT') {
    duckDbPort = e.ports[0];
    return;
  }

  if (type === 'LOAD_EXCEL') {
    try {
      await convertFileToCsv(
        payload as unknown as { buffer: ArrayBuffer },
        '/data.xlsx',
        EXCEL_TO_CSV_PY,
        '>>> Converting Excel file to CSV…',
        'EXCEL_LOADED',
      );
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
    return;
  }

  if (type === 'LOAD_PARQUET') {
    try {
      await convertFileToCsv(
        payload as unknown as { buffer: ArrayBuffer },
        '/data.parquet',
        PARQUET_TO_CSV_PY,
        '>>> Converting Parquet file to CSV…',
        'PARQUET_LOADED',
      );
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
    return;
  }

  if (type === 'LOAD_JSON') {
    try {
      await convertFileToCsv(
        payload as unknown as { buffer: ArrayBuffer },
        '/data.json',
        JSON_TO_CSV_PY,
        '>>> Converting JSON file to CSV…',
        'JSON_LOADED',
      );
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
    return;
  }

  if (type === 'LOAD_FEATHER') {
    try {
      await convertFileToCsv(
        payload as unknown as { buffer: ArrayBuffer },
        '/data.feather',
        FEATHER_TO_CSV_PY,
        '>>> Converting Feather file to CSV…',
        'FEATHER_LOADED',
      );
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
    return;
  }

  if (type === 'MOUNT_WORKSPACE') {
    self.postMessage({ type: 'LOG', msg: '>>> Mounting local directory to Pyodide /mnt...' });
    try {
      const runtime = pyodide;
      if (!runtime) throw new Error('Pyodide is not initialized.');
      try { runtime.FS.mkdir('/mnt'); } catch { /* already exists */ }
      try { runtime.FS.unmount('/mnt'); } catch { /* not mounted */ }
      runtime.FS.mount(runtime.FS.filesystems.WORKERFS, { files: payload.files }, '/mnt');
      self.postMessage({ type: 'LOG', msg: '>>> Workspace mounted.' });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: 'Failed to mount workspace in Pyodide: ' + errorMessage(err) });
    }
    return;
  }

  if (type === 'RUN_CODE') {
    self.postMessage({ type: 'LOG', msg: '>>> Running analysis…' });
    try {
      const runtime = pyodide;
      if (!runtime) throw new Error('Pyodide is not initialized. Restart the engine and try again.');

      // Real health check: import pandas (loadPackage alone does not import it).
      runtime.runPython(READINESS_CHECK_PY);

      const csvData = payload.csvData as string | undefined;
      if (csvData) {
        runtime.FS.writeFile('/data.csv', new TextEncoder().encode(csvData));
      }

      const code = String(payload.code ?? '');
      const exportTableName = (payload.exportTableName as string | undefined) ?? null;
      runtime.globals.set('_export_table', exportTableName);

      runtime.runPython('_take_output()');

      const execSource = [
        '_exec_failed = False',
        'try:',
        `    exec(compile(${JSON.stringify(code)}, '<analysis>', 'exec'), globals())`,
        'except Exception:',
        '    _exec_failed = True',
        '    import traceback',
        '    traceback.print_exc()',
        '_stdout, _stderr = _take_output()',
      ].join('\n');

      await runtime.runPythonAsync(execSource);

      const stdout = String(runtime.globals.get('_stdout') ?? '');
      const stderr = String(runtime.globals.get('_stderr') ?? '');
      const failed = Boolean(runtime.globals.get('_exec_failed'));

      let plotHtml: string | undefined;
      try {
        await runtime.runPythonAsync(PLOT_DETECTION_PY);
        plotHtml = String(runtime.globals.get('_plot_html') ?? '') || undefined;
      } catch { /* plotting is optional */ }

      const exportedTables: string[] = [];
      try {
        await runtime.runPythonAsync(EXPORT_PY);

        const errorsProxy = runtime.globals.get('_export_errors');
        const exportErrors = (errorsProxy as PyProxy | null)?.toJs?.() as string[] | undefined;
        (errorsProxy as PyProxy | null)?.destroy?.();
        for (const msg of exportErrors ?? []) {
          self.postMessage({ type: 'LOG', msg: `>>> [warn] export failed — ${msg}` });
        }

        const csvProxy = runtime.globals.get('_csv_exports') as PyProxy | null;
        if (csvProxy && duckDbPort) {
          const csvMap = csvProxy.toJs() as Map<string, string>;
          for (const [name, text] of csvMap.entries()) {
            exportCsvToDuckDB(name, String(text), 'python');
            exportedTables.push(name);
          }
        }
        csvProxy?.destroy?.();

        if (exportedTables.length > 0) {
          self.postMessage({
            type: 'LOG',
            msg: `>>> Exported to DuckDB: ${exportedTables.join(', ')}`,
          });
        } else if (exportTableName) {
          self.postMessage({
            type: 'LOG',
            msg: `>>> No DataFrame named "${exportTableName}" was found to export.`,
          });
        }
      } catch (err: unknown) {
        self.postMessage({ type: 'LOG', msg: `>>> [warn] export failed — ${errorMessage(err)}` });
      }

      const combined = stderr && stdout && !stdout.endsWith('\n')
        ? `${stdout}\n${stderr}`
        : `${stdout}${stderr}`;

      self.postMessage({
        type: 'CODE_RESULT',
        output: combined || (failed ? '' : 'Analysis complete.'),
        stdout,
        stderr,
        success: !failed,
        plotHtml,
        exportedTables,
      });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
  }
};
