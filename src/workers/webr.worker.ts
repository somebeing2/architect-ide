/// <reference lib="webworker" />
import { WebR, ChannelType } from 'webr';

let webr: WebR | null = null;
let ready = false;
let duckDbPort: MessagePort | null = null;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Escape arbitrary text for embedding in an R double-quoted string. */
function escapeRString(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Publish data.frame(s) in globalenv to DuckDB as CSV tables. */
async function exportDataFrames(targetName?: string): Promise<string[]> {
  const exported: string[] = [];
  if (!webr) return exported;
  if (!duckDbPort) {
    self.postMessage({ type: 'LOG', msg: '>>> [warn] DuckDB bridge is not connected; R tables were not exported' });
    return exported;
  }

  // Enumerate names as one delimited string: RObject.toJs() shape differs
  // between WebR releases, while toString() is stable.
  let names: string[];
  if (targetName) {
    names = [targetName];
  } else {
    const listed = await webr.evalR(
      "paste(Filter(function(x) is.data.frame(get(x)), ls()), collapse='|')",
    );
    const text = String(await listed.toString());
    names = text ? text.split('|').filter(Boolean) : [];
  }

  for (const name of names) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name)) {
      self.postMessage({
        type: 'LOG',
        msg: `>>> [warn] skipping R data.frame '${name}' — not a valid SQL identifier`,
      });
      continue;
    }
    const sourceName = targetName ? 'data' : name;
    const path = `/export_${name}.csv`;
    try {
      const wrote = await webr.evalR(
        `if (exists(${JSON.stringify(sourceName)}) && is.data.frame(get(${JSON.stringify(sourceName)}))) ` +
          `{ write.csv(get(${JSON.stringify(sourceName)}), ${JSON.stringify(path)}, row.names=FALSE, na=""); "ok" } else "missing"`,
      );
      if (String(await wrote.toString()).trim() !== 'ok') {
        if (targetName) {
          self.postMessage({ type: 'LOG', msg: ">>> [warn] no R data.frame named 'data' to export" });
        }
        continue;
      }
      const bytes = await webr.FS.readFile(path);
      const csvText = new TextDecoder().decode(bytes);
      duckDbPort.postMessage({ type: 'CSV_DATA', source: 'r', tableName: name, csvText });
      exported.push(name);
      try { await webr.FS.unlink(path); } catch { /* ignore */ }
    } catch (err: unknown) {
      self.postMessage({
        type: 'LOG',
        msg: `>>> [warn] could not export R data.frame '${name}' — ${errorMessage(err)}`,
      });
    }
  }
  return exported;
}

self.onmessage = async (e: MessageEvent) => {
  const { type, payload } = e.data as { type: string; payload: Record<string, unknown> };

  if (type === 'INIT') {
    try {
      webr = new WebR({ channelType: ChannelType.PostMessage });
      await webr.init();

      // Capture helper: R output is returned as one string; errors propagate.
      await webr.evalRVoid(`
        .capture_output <- function(code) {
          out <- capture.output({
            eval(parse(text=code), envir = globalenv())
          })
          paste(out, collapse = "\\n")
        }
      `);

      ready = true;
      self.postMessage({ type: 'LOG', msg: '>>> WebR ready. All execution is local (WASM).' });
      self.postMessage({ type: 'READY' });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
  } else if (type === 'SET_PORT') {
    duckDbPort = e.ports[0];
  } else if (type === 'MOUNT_WORKSPACE') {
    if (!webr) return;
    self.postMessage({ type: 'LOG', msg: '>>> Mounting local directory to WebR /mnt...' });
    try {
      try { await webr.FS.mkdir('/mnt'); } catch { /* exists */ }
      try { await webr.FS.unmount('/mnt'); } catch { /* not mounted */ }
      await webr.FS.mount('WORKERFS', { files: payload.files as File[] }, '/mnt');
      self.postMessage({ type: 'LOG', msg: '>>> Workspace mounted.' });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: 'Failed to mount workspace in WebR: ' + errorMessage(err) });
    }
  } else if (type === 'RUN_CODE') {
    if (!webr) {
      self.postMessage({ type: 'ERROR', error: 'WebR is not initialized.' });
      return;
    }
    self.postMessage({ type: 'LOG', msg: '>>> Running R analysis…' });
    try {
      const csvData = payload.csvData as string | undefined;
      if (csvData) {
        await webr.FS.writeFile('/data.csv', new TextEncoder().encode(csvData));
      }

      const code = String(payload.code ?? '');
      const escapedCode = escapeRString(code);
      const plotFile = '/plot.png';

      let capturedOutput = '';
      let failed = false;
      try {
        await webr.evalRVoid(`png("${plotFile}", width=800, height=600)`);
        try {
          const res = await webr.evalR(`.capture_output("${escapedCode}")`);
          capturedOutput = await res.toString();
        } finally {
          await webr.evalRVoid('dev.off()');
        }
      } catch (execErr: unknown) {
        failed = true;
        capturedOutput = `Error: ${errorMessage(execErr)}`;
      }

      // Read the plot straight from the WebR filesystem: a WebR logical
      // returned by evalR is a truthy object and must never be used in an
      // `if`, which previously broke every non-plotting run.
      let plotHtml: string | undefined;
      try {
        const bytes = await webr.FS.readFile(plotFile);
        if (bytes && bytes.length > 8) {
          plotHtml = `<img src="data:image/png;base64,${bytesToBase64(bytes)}" style="width:100%;height:100%;object-fit:contain" />`;
        }
      } catch {
        // No plot was produced — expected for non-plotting scripts.
      } finally {
        try { await webr.FS.unlink(plotFile); } catch { /* no plot file */ }
      }

      const exportedTables = await exportDataFrames(payload.exportTableName as string | undefined);
      if (exportedTables.length > 0) {
        self.postMessage({ type: 'LOG', msg: `>>> Exported to DuckDB: ${exportedTables.join(', ')}` });
      }

      self.postMessage({
        type: 'CODE_RESULT',
        output: capturedOutput || (failed ? '' : 'Analysis complete.'),
        stdout: failed ? '' : capturedOutput,
        stderr: failed ? capturedOutput : '',
        success: !failed,
        plotHtml,
        exportedTables,
      });
    } catch (err: unknown) {
      self.postMessage({ type: 'ERROR', error: errorMessage(err) });
    }
  }
};
