import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { OUTPUT_CAPTURE_PY } from './pyodideRuntime';

const pythonAvailable = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0;

interface CaptureResult {
  stdout: string;
  stderr: string;
}

/**
 * Runs the exact capture snippet shipped to Pyodide inside CPython and
 * returns what a program would have written to stdout/stderr.
 */
function runWithCapture(body: string): CaptureResult {
  const script = [
    'import json, sys',
    OUTPUT_CAPTURE_PY,
    '_real_stdout = sys.__stdout__',
    '_take_output()',
    body,
    'out, err = _take_output()',
    '_real_stdout.write(json.dumps({"stdout": out, "stderr": err}))',
    '_real_stdout.flush()',
  ].join('\n');
  const output = execFileSync('python3', ['-c', script], { encoding: 'utf8' });
  return JSON.parse(output) as CaptureResult;
}

describe.skipIf(!pythonAvailable)('OutputCapture CPython parity', () => {
  it('preserves blank lines', () => {
    expect(runWithCapture("print('a'); print(); print('b')").stdout).toBe('a\n\nb\n');
  });

  it('preserves print separators', () => {
    expect(runWithCapture("print('b', 'c')").stdout).toBe('b c\n');
  });

  it('honours end=""', () => {
    expect(runWithCapture("print('no-newline', end=''); print('X', end='')").stdout)
      .toBe('no-newlineX');
  });

  it('keeps stderr separate from stdout', () => {
    const result = runWithCapture("sys.stderr.write('ERR\\n'); print('after')");
    expect(result.stdout).toBe('after\n');
    expect(result.stderr).toBe('ERR\n');
  });

  it('does not use the lossy join-based implementation', () => {
    expect(OUTPUT_CAPTURE_PY).toContain('io.StringIO()');
    expect(OUTPUT_CAPTURE_PY).not.toContain("'\\n'.join");
    expect(OUTPUT_CAPTURE_PY).not.toContain('text.strip()');
  });
});
