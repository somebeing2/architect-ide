# End-to-end tests

Playwright (Python, async API) tests that drive the **production preview build** of the IDE. They exercise loading a dataset, running Python and R, plots, error handling, the CSV bridge into DuckDB, CSV validation, Excel import, persistence across reloads, and editor keyboard behaviour.

## Requirements

- Node 18+, Python 3.10+
- `pip install playwright && playwright install chromium`
- A running preview server:

```bash
npm run build
npx vite preview --port 4173 --strictPort &
```

## Running

```bash
QA_BASE=http://127.0.0.1:4173/architect-ide/ ./tests/e2e/run_all.sh
```

`QA_BASE` defaults to `http://127.0.0.1:4173/architect-ide/`. Set `QA_SHOTS` to change where screenshots are written (default: this directory).

| Script | Coverage |
| --- | --- |
| `r1_smoke.py` | app loads, engines initialise, CSV upload, first Python run, no page errors |
| `r2_features.py` | Python errors and recovery, history, Plotly, SQL, Python export bridge, Excel, quoted/ragged/empty/header-only CSV, reload persistence, no page errors |
| `r3_r.py` | lazy WebR init, R run, R data.frame, R export bridge, base R plot, R errors, no page errors |

R scripts take 30-90 seconds because WebR and its runtime are downloaded on first use; the suite retries nothing and fails loudly on page errors.

The scripts print `PASS`/`FAIL` lines and a final `FAILS: [...]` summary, and exit non-zero when a check fails.
