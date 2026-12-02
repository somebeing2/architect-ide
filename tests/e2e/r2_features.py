import asyncio, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import *

D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data") + "/"
FAILS = []


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + ((" :: " + str(detail)[:300]) if detail else ""), flush=True)
    if not cond:
        FAILS.append(name)


async def term(page):
    try:
        return await page.inner_text("div.flex-1.overflow-y-auto.p-3")
    except Exception:
        return "<no terminal>"


async def clear_term(page):
    try:
        await page.click("[aria-label='Clear terminal']")
        await page.wait_for_timeout(300)
    except Exception:
        pass


async def wait_ready(page, limit=240):
    t0 = time.time()
    footer = ""
    while time.time() - t0 < limit:
        await page.wait_for_timeout(2000)
        footer = await page.inner_text("footer")
        if "Pyodide Ready" in footer or "Pyodide Failed" in footer:
            return footer
    return footer


async def run(page, code, limit=150):
    await page.fill("textarea", code)
    await page.click("button:has-text('Run')")
    # Wait until React has flipped the button to Running, then until it returns.
    btn = page.locator("button:has-text('Run')").first
    for _ in range(30):
        if not await btn.is_enabled():
            break
        await page.wait_for_timeout(100)
    t0 = time.time()
    while time.time() - t0 < limit:
        await page.wait_for_timeout(1200)
        if await page.locator("button:has-text('Run')").first.is_enabled():
            return time.time() - t0
    return -1


async def main():
    s = Session("r2")
    async with async_playwright() as pw:
        browser, ctx, page = await new_page(pw, s)
        await page.goto(BASE, wait_until="domcontentloaded")
        footer = await wait_ready(page)
        check("pyodide ready", "Pyodide Ready" in footer, footer)

        await page.set_input_files("input[type=file]", D + "people.csv")
        await page.wait_for_timeout(1200)

        # 1. runtime error must surface and release the UI
        dt = await run(page, "# failing run\n1/0\n")
        out = await term(page)
        check("error shown", "ZeroDivisionError" in out, out[-300:])
        check("run released after error", dt >= 0, dt)
        check("failed run not in history", "failing run" not in (await page.inner_text("aside")), "history contains failing run")

        # 2. successful run recorded in history
        dt = await run(page, "# successful run\nprint('ok')\n")
        check("success output", "ok" in (await term(page)), await term(page))
        check("success in history", "successful run" in (await page.inner_text("aside")), "history missing entry")

        # 3. plotly figure renders
        await run(page, (
            "import pandas as pd\n"
            "import plotly.express as px\n"
            "df = pd.read_csv('/data.csv')\n"
            "fig = px.scatter(df, x='age', y='score')\n"
            "print('plotted', len(df))\n"
        ), limit=120)
        try:
            await page.wait_for_selector("iframe", timeout=30000)
            frame = page.frame_locator("iframe").first
            await frame.locator(".js-plotly-plot").wait_for(timeout=30000)
            check("plotly rendered", True)
        except Exception as e:
            check("plotly rendered", False, str(e)[:200])

        # 4. SQL duration is non-negative
        await page.click("button:has-text('SQL')")
        await clear_term(page)
        await page.fill("textarea", "SELECT count(*) AS n FROM data;")
        await page.click("button:has-text('Run')")
        await page.wait_for_timeout(4000)
        out = await term(page)
        m = re.search(r"1 row\(s\) — (-?\d+)ms", out)
        check("sql duration non-negative", bool(m) and int(m.group(1)) >= 0, out[-300:])
        check("sql result 500", bool(m) and "| 500" in out, out[-300:])

        # 5. export python dataframe -> DuckDB (the button exports `data`)
        await page.click("button:has-text('Python')")
        await run(page, "import pandas as pd\ndata = pd.read_csv('/data.csv')\nprint(data.shape)\n")
        await clear_term(page)
        await page.click("button:has-text('Export to SQL')")
        await page.wait_for_timeout(6000)
        out = await term(page)
        check("export reported", "Exported python_data" in out, out[-400:])
        await page.click("button:has-text('SQL')")
        await clear_term(page)
        await page.fill("textarea", "SELECT count(*) AS n FROM python_data;")
        await page.click("button:has-text('Run')")
        await page.wait_for_timeout(4000)
        out = await term(page)
        check("python_data queryable", "SQL Error" not in out and "| 500" in out, out[-300:])

        # 6. Excel upload -> CSV text, chip, preview
        await page.click("button:has-text('Python')")
        await page.set_input_files("input[aria-label='Replace dataset']", D + "test.xlsx")
        await page.wait_for_timeout(12000)
        try:
            chip = await page.locator("[data-testid=file-name]").inner_text()
        except Exception:
            chip = "<none>"
        body = await page.inner_text("body")
        check("excel chip", chip == "test.csv", chip)
        check("excel preview", "Preview (" in body, body[:200])
        check("excel values", "n1" in body and "7.5" in body, "no workbook values in preview")

        # 7. quoted CSV preview keeps columns aligned
        await page.set_input_files("input[aria-label='Replace dataset']", D + "valid_quotes.csv")
        await page.wait_for_timeout(1200)
        body = await page.inner_text("body")
        check("quoted preview", "col,1" in body and 'a "b"' in body and "col2" in body, body[:600])

        # 8. edge-case CSVs show an inline error and keep previous data
        for name, expect in [("ragged.csv", "field"), ("empty.csv", "empty"), ("header_only.csv", "no data rows")]:
            await page.set_input_files("input[aria-label='Replace dataset']", D + name)
            await page.wait_for_timeout(1200)
            try:
                alert = await page.locator("[role=alert]").inner_text()
            except Exception:
                alert = ""
            check(f"{name} rejected", expect.lower() in alert.lower(), alert)

        # 9. persistence: filename + preview restored
        await page.set_input_files("input[aria-label='Replace dataset']", D + "people.csv")
        await page.wait_for_timeout(1200)
        await page.reload(wait_until="domcontentloaded")
        await page.wait_for_timeout(4000)
        body = await page.inner_text("body")
        try:
            chip = await page.locator("[data-testid=file-name]").inner_text()
        except Exception:
            chip = "<none>"
        check("reload preview", "Preview (" in body, body[:300])
        check("reload filename", chip == "people.csv", chip)
        check("reload clear button", await page.locator("[aria-label='Clear dataset']").count() == 1)

        errs = [l for l in s.logs if l["kind"] == "pageerror"]
        check("no page errors", not errs, errs)
        print("FAILS:", FAILS, flush=True)
        dump(s, "r2_logs")
        await browser.close()

asyncio.run(main())
