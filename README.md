# Architect-WASM IDE

A browser-native, serverless data science environment. Python (Pyodide), R (WebR) and SQL (DuckDB-WASM) all run in WebAssembly inside isolated Web Workers, so analysis happens on your machine and datasets are not uploaded anywhere.

Live demo: https://somebeing2.github.io/architect-ide/

## What it does

- **Code editor** with syntax highlighting, line numbers and Tab / Shift+Tab indentation.
- **Python engine**: Pyodide 0.24.1 (Python 3.11) with pandas. Plotly and openpyxl are installed best-effort through `micropip` at startup; if the CDN is unreachable the editor keeps working and a warning is shown.
- **R engine**: WebR 0.5.8 with base R. The engine is downloaded lazily the first time you switch to R mode, which takes roughly 20-60 seconds on a warm connection.
- **SQL engine**: DuckDB-WASM. Loaded CSVs are registered as a `data` table; results appear in the results grid.
- **Terminal** that separates stdout from stderr, reports errors with tracebacks, and offers Retry after a timeout or crash.
- **Plots**: a Plotly figure assigned to a variable is detected after a Python run; base R graphics are captured as a PNG after an R run.
- **Run history** in localStorage (successful runs only, with the dataset name), plus an Active Tables panel.
- **Sample data**: one-click Titanic dataset, CSV upload and drag-and-drop, Excel import (`.xlsx` via openpyxl in Python), and a local directory mount where the browser supports the File System Access API.
- **Template gallery** with curated snippets, and a **Visual Builder** that generates Plotly Python code from column/chart/aggregation choices.
- **Optional AI code generation** using your own Anthropic API key (stored in localStorage and sent only to `api.anthropic.com`).

The Data Profiler that used to ship with the project was removed: it was not reachable from any UI path and its code had been superseded by the preview table.

## Engines and known limitations

| Engine | Version | Notes |
| --- | --- | --- |
| Pyodide | 0.24.1 | Python 3.11, pandas included; plotly/openpyxl via micropip (best-effort) |
| WebR | 0.5.8 | Base R only; packages are not pre-installed |
| DuckDB-WASM | 1.33.x | SQL over CSV-loaded tables |

Known limitations, stated plainly:

- Python and R run in **separate workers with separate globals**. A `data` variable defined in Python is not visible to R and vice versa.
- The Python/R to DuckDB bridge transfers **CSV text**, not Arrow IPC buffers. pyarrow is not part of the Pyodide 0.24.1 distribution, so the bridge writes the `data` data.frame/DataFrame to CSV and DuckDB reads it with `read_csv_auto`. This is simple and works in both engines, but it serialises the data once; it is not zero-copy.
- R graphics are raster PNG captures; interactive R plots are not supported.
- Only the `data` variable is exported by the **Export to SQL** button (`python_data` or `r_data` table names). Other variables are not exported.
- Excel import relies on openpyxl being installed through micropip; without network access `.xlsx` files cannot be opened.
- The AI assistant needs an Anthropic API key and network access.
- Very large datasets are limited by browser memory and WASM heap size.

## How the Python/R to DuckDB bridge works

1. Each language worker receives a `MessagePort` connected to the DuckDB worker (`SET_PORT`).
2. **Export to SQL** runs a tiny snippet in the active engine that writes the `data` object to CSV (`write.csv` in R, `DataFrame.to_csv` in Python) and posts `{ type: 'CSV_DATA', source, tableName, csvText }` over the port.
3. The DuckDB worker registers the text as a virtual file, runs `CREATE TABLE <name> AS SELECT * FROM read_csv_auto(...)`, and replies `TABLE_LOADED`.
4. Table names are validated against `^[A-Za-z_][A-Za-z0-9_]{0,62}$` before being interpolated into SQL.

CSV files uploaded through the UI follow a different path: they are parsed in the main thread with an RFC 4180 parser, validated (ragged rows, empty files and header-only files are reported), and loaded into DuckDB as the `data` table.

## Offline behaviour

The application shell (HTML, JS, CSS, icons) is a PWA and is cached by the Workbox service worker after the first visit, so the UI loads without a network connection.

The engines are **not** bundled. Pyodide, WebR and DuckDB-WASM binaries, as well as micropip packages, are downloaded from their public CDNs on first use. Until the browser has cached them:

- Python/R execution and SQL need a network connection;
- plotly and openpyxl installation needs a network connection;
- the AI assistant always needs a network connection.

The README no longer claims full offline operation for the engines, because the repository does not self-host those binaries.

## Tech stack

React 18, TypeScript, Vite 5, Tailwind CSS and shadcn/ui components, Prism.js, Pyodide, WebR, DuckDB-WASM, vite-plugin-pwa.

## Local setup

Requires Node.js 18+.

```bash
git clone https://github.com/somebeing2/architect-ide.git
cd architect-ide
npm install
npm run dev        # http://localhost:8080
```

## Build, lint and test

```bash
npm run build      # tsc -b && vite build
npx eslint .       # zero errors expected
npx vitest run     # unit tests
npx vite preview --port 4173   # serve the production build
```

The production build is served under the `/architect-ide/` base path.

Unit tests (Vitest) cover RFC 4180 CSV parsing and validation, SQL identifier quoting, engine init/timeout state transitions, duration measurement, and parity between the Python output-capture helper and CPython.

End-to-end tests live in `tests/e2e` and drive the production preview with Playwright (Python). See `tests/e2e/README.md` for setup and how to point the suite at a running preview server.

## Deployment

`.github/workflows` builds the app and publishes `dist` to GitHub Pages on pushes to `main`.

## License

MIT — see LICENSE.
