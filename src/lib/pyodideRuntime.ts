/**
 * Python snippets executed inside the Pyodide worker.
 *
 * They live in their own module so the exact source can be unit-tested
 * against CPython (see src/lib/pyodideRuntime.test.ts).
 */

export const PYODIDE_VERSION = '0.24.1';
export const PYODIDE_CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

/**
 * stdout/stderr capture with CPython parity: raw writes are buffered in two
 * separate StringIO objects, so blank lines, `print(a, b)` separators,
 * `end=''`, carriage returns and stderr are preserved exactly.
 */
export const OUTPUT_CAPTURE_PY = `
import io, sys

_stdout_buf = io.StringIO()
_stderr_buf = io.StringIO()
sys.stdout = _stdout_buf
sys.stderr = _stderr_buf

def _take_output():
    out = _stdout_buf.getvalue()
    err = _stderr_buf.getvalue()
    _stdout_buf.seek(0)
    _stdout_buf.truncate(0)
    _stderr_buf.seek(0)
    _stderr_buf.truncate(0)
    return out, err
`;

/**
 * Package bootstrap. Pyodide 0.24.1 does not ship pyarrow and there is no
 * pure-Python wheel for it, so the data bridge is CSV-based (see EXPORT_PY).
 * Optional PyPI packages are installed individually and failures are
 * collected so they can be surfaced as terminal warnings.
 */
export const INIT_PACKAGES_PY = `
import micropip

_pkg_warnings = []

for _pkg in ('plotly', 'openpyxl'):
    try:
        await micropip.install(_pkg)
    except Exception as _exc:
        _pkg_warnings.append(f'{_pkg}: {_exc}')

import pandas as pd
`;

/** Health check used by RUN_CODE instead of the old sys.modules probe. */
export const READINESS_CHECK_PY = `import pandas as pd
True
`;

/** Detect a Plotly figure in the user's globals and render it to HTML. */
export const PLOT_DETECTION_PY = `
try:
    import plotly.graph_objects as _go_cls
    _fig_candidates = [v for v in list(globals().values()) if isinstance(v, _go_cls.Figure)]
    if '_fig' in globals() and isinstance(globals()['_fig'], _go_cls.Figure):
        _plot_html = globals()['_fig'].to_html(include_plotlyjs='cdn', full_html=False)
    elif _fig_candidates:
        _plot_html = _fig_candidates[-1].to_html(include_plotlyjs='cdn', full_html=False)
    else:
        _plot_html = ''
except Exception:
    _plot_html = ''
`;

/**
 * Export pandas DataFrames to DuckDB as CSV text. Pyodide 0.24.1 has no
 * pyarrow (and no pure-Python wheel exists), so this is the supported bridge.
 * `_export_table` is set by the worker when the user clicked "Export to SQL".
 */
export const EXPORT_PY = `
_exported = []
_export_errors = []
_csv_exports = {}

try:
    if _export_table is not None:
        # The toolbar exports the conventional 'data' DataFrame under the
        # requested DuckDB table name (python_data).
        _source_obj = globals().get('data')
        _targets = {_export_table: _source_obj} if isinstance(_source_obj, pd.DataFrame) else {}
        if not _targets:
            _export_errors.append("no pandas DataFrame named 'data' exists — assign your data to a variable called data")
    else:
        _targets = {k: v for k, v in globals().items()
                    if not k.startswith('_') and isinstance(v, pd.DataFrame)}
except Exception as _exc:
    _targets = {}
    _export_errors.append(str(_exc))

for _name, _df in _targets.items():
    try:
        _csv_exports[_name] = _df.to_csv(index=False)
        _exported.append(_name)
    except Exception as _exc:
        _export_errors.append(f'{_name}: {_exc}')
`;

/** Convert an Excel workbook to CSV text (no Arrow dependency). */
export const EXCEL_TO_CSV_PY = `
import pandas as pd
_excel_df = pd.read_excel('/data.xlsx')
_excel_csv = _excel_df.to_csv(index=False)
`;

/** Convert Parquet/JSON/Feather to CSV text for the DuckDB CSV bridge. */
export const PARQUET_TO_CSV_PY = `
import pandas as pd
_import_df = pd.read_parquet('/data.parquet')
_import_csv = _import_df.to_csv(index=False)
`;

export const JSON_TO_CSV_PY = `
import pandas as pd
_import_df = pd.read_json('/data.json')
_import_csv = _import_df.to_csv(index=False)
`;

export const FEATHER_TO_CSV_PY = `
import pandas as pd
_import_df = pd.read_feather('/data.feather')
_import_csv = _import_df.to_csv(index=False)
`;
