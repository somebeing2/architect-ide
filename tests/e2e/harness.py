import asyncio, json, time, sys, os
from playwright.async_api import async_playwright

BASE = os.environ.get("QA_BASE", "http://127.0.0.1:8080/architect-ide/")
OUT = os.environ.get("QA_SHOTS", os.path.dirname(os.path.abspath(__file__)))
os.makedirs(OUT, exist_ok=True)


class Session:
    def __init__(self, name):
        self.name = name
        self.logs = []
        self.t0 = time.time()
        self.shot_n = 0

    def log(self, kind, text, loc=None):
        entry = {"t": round(time.time() - self.t0, 2), "kind": kind, "text": text}
        if loc:
            entry["loc"] = loc
        self.logs.append(entry)
        print(f"[{entry['t']:7.2f}s] {kind.upper():6} {text[:400]}", flush=True)

    async def shot(self, page, label):
        self.shot_n += 1
        p = f"{OUT}/shots_{self.name}_{self.shot_n:02d}_{label}.png"
        await page.screenshot(path=p, full_page=False)
        print(f"  -> screenshot {p}", flush=True)
        return p


async def new_page(pw, sess, storage=None):
    browser = await pw.chromium.launch(
        headless=True,
        args=[
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--enable-features=SharedArrayBuffer",
            "--js-flags=--experimental-wasm-threads",
            "--enable-unsafe-webgpu",
            "--autoplay-policy=no-user-gesture-required",
        ],
    )
    ctx = await browser.new_context(viewport={"width": 1600, "height": 1000},
                                    storage_state=storage)
    page = await ctx.new_page()
    page.on("console", lambda m: sess.log("console." + m.type, m.text))
    page.on("pageerror", lambda e: sess.log("pageerror", str(e)))
    page.on("requestfailed", lambda r: sess.log("reqfail", f"{r.url} :: {r.failure}"))
    page.on("worker", lambda w: sess.log("worker", f"spawned {w.url}"))
    return browser, ctx, page


async def wait_text(page, selector, contains, timeout=240):
    return await page.wait_for_function(
        """([sel, txt]) => {
            const els = [...document.querySelectorAll(sel)];
            return els.some(e => (e.innerText || '').includes(txt));
        }""",
        arg=[selector, contains], timeout=timeout * 1000)


def dump(sess, fname):
    with open(f"{OUT}/{fname}.json", "w") as f:
        json.dump(sess.logs, f, indent=1)


ORIG = "importScripts('https://cdn.jsdelivr.net/pyodide/v0.24.1/full/pyodide.js');"
PATCH = ("const __py = await import('https://cdn.jsdelivr.net/pyodide/v0.24.1/full/pyodide.mjs');"
         " self.loadPyodide = __py.loadPyodide;")


async def patch_worker(route):
    """Test-only shim: fixes the two init blockers in the SERVED worker (repo untouched)."""
    resp = await route.fetch()
    body = await resp.text()
    body = body.replace(ORIG, PATCH)
    body = body.replace("await micropip.install(['plotly', 'openpyxl', 'pyarrow'])",
                        "await micropip.install(['plotly', 'openpyxl'])")
    body = body.replace("loadPackage(['pandas', 'micropip'])",
                        "loadPackage(['pandas', 'micropip', 'pyarrow'])")
    await route.fulfill(response=resp, body=body, headers={**resp.headers, "content-type": "application/javascript"})


async def patch_worker_full(route):
    """patch_worker + import pandas in globals (needed because the readiness guard never passes)."""
    resp = await route.fetch()
    body = await resp.text()
    body = body.replace(ORIG, PATCH)
    body = body.replace("await micropip.install(['plotly', 'openpyxl', 'pyarrow'])",
                        "await micropip.install(['plotly', 'openpyxl'])")
    body = body.replace("loadPackage(['pandas', 'micropip'])",
                        "loadPackage(['pandas', 'micropip', 'pyarrow'])")
    body = body.replace('"import sys; \'pandas\' in sys.modules"',
                        '"import sys\\nimport pandas as pd\\nTrue"')
    await route.fulfill(response=resp, body=body, headers={**resp.headers, "content-type": "application/javascript"})


async def patch_webr_fast(route):
    resp = await route.fetch()
    body = await resp.text()
    body = body.replace("await webr.installPackages(['arrow', 'base64enc']);",
                        "await webr.installPackages(['base64enc']);")
    await route.fulfill(response=resp, body=body, headers={**resp.headers, "content-type": "application/javascript"})


async def patch_layout(route):
    """TEST-ONLY: wrap the un-guarded run calls so a Python error does not wedge `running` forever."""
    resp = await route.fetch()
    body = await resp.text()
    body = body.replace("result = await runR(rCode, csvData);",
                        "try { result = await runR(rCode, csvData); appendR('[[OUT]] ' + JSON.stringify(result.output)); } catch (e) { appendR('Error: ' + e.message); result = {}; }")
    body = body.replace("result = await runPy(code, csvData);",
                        "try { result = await runPy(code, csvData); appendPy('[[OUT]] ' + JSON.stringify(result.output)); } catch (e) { appendPy('Error: ' + e.message); result = {}; }")
    await route.fulfill(response=resp, body=body, headers={**resp.headers, "content-type": "application/javascript"})


async def patch_webr_skip(route):
    """TEST-ONLY: fail WebR fast so webrLoading does not gate the Run button."""
    resp = await route.fetch()
    body = await resp.text()
    body = body.replace("await webr.init();", "throw new Error('WebR disabled for test');")
    await route.fulfill(response=resp, body=body, headers={**resp.headers, "content-type": "application/javascript"})
