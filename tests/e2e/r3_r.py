import asyncio, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import *

D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data") + "/"
FAILS = []


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + ((" :: " + str(detail)[:400]) if detail else ""), flush=True)
    if not cond:
        FAILS.append(name)


async def term(page):
    try:
        return await page.inner_text("div.flex-1.overflow-y-auto.p-3")
    except Exception:
        return "<no terminal>"


async def clear(page):
    try:
        await page.click("[aria-label='Clear terminal']")
        await page.wait_for_timeout(300)
    except Exception:
        pass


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
        await page.wait_for_timeout(1500)
        if await page.locator("button:has-text('Run')").first.is_enabled():
            return time.time() - t0
    return -1


async def main():
    s = Session("r3")
    async with async_playwright() as pw:
        browser, ctx, page = await new_page(pw, s)
        await page.goto(BASE, wait_until="domcontentloaded")
        t0 = time.time()
        while time.time() - t0 < 240:
            await page.wait_for_timeout(2000)
            if "Pyodide Ready" in await page.inner_text("footer"):
                break
        await page.set_input_files("input[type=file]", D + "people.csv")
        await page.wait_for_timeout(1000)

        await page.click('button:text-is("R")')
        t0 = time.time()
        footer = ""
        while time.time() - t0 < 260:
            await page.wait_for_timeout(4000)
            footer = await page.inner_text("footer")
            if "WebR Ready" in footer or "WebR Failed" in footer:
                break
        print("R INIT", round(time.time() - t0), "s", footer.replace("\n", " | "), flush=True)
        await s.shot(page, "r_ready")
        if "WebR Ready" not in footer:
            check("webr init", False, footer)
            print("FAILS:", FAILS, flush=True)
            dump(s, "r3_logs")
            await browser.close()
            return

        # non-plotting run must succeed
        await clear(page)
        dt = await run(page, "1+1\n")
        out = await term(page)
        check("R non-plot run", "2" in out and "cannot open the connection" not in out, out[-400:])
        check("R run released", dt >= 0, dt)

        # dataframe + export
        await run(page, "data <- read.csv('/data.csv')\nprint(nrow(data))\nprint(mean(data$age, na.rm=TRUE))\n")
        out = await term(page)
        check("R dataframe", "500" in out, out[-400:])
        await clear(page)
        await page.click("button:has-text('Export to SQL')")
        await page.wait_for_timeout(8000)
        out = await term(page)
        check("R export reported", "Exported r_data" in out, out[-500:])

        # plot
        await run(page, "plot(1:5, main='R plot')\n")
        try:
            await page.wait_for_selector("iframe[title=Plot]", timeout=20000)
            check("R plot rendered", True)
        except Exception as e:
            check("R plot rendered", False, str(e)[:200])
        await s.shot(page, "r_plot")

        # R error surfaces without wedging
        await clear(page)
        dt = await run(page, "stop('boom')\n")
        out = await term(page)
        check("R error shown", "boom" in out, out[-300:])
        check("R error released", dt >= 0, dt)

        # r_data queryable from SQL
        await page.click("button:has-text('SQL')")
        await clear(page)
        await page.fill("textarea", "SELECT count(*) AS n FROM r_data;")
        await page.click("button:has-text('Run')")
        await page.wait_for_timeout(5000)
        out = await term(page)
        check("r_data queryable", "| 500" in out and "SQL Error" not in out, out[-400:])

        errs = [l for l in s.logs if l["kind"] == "pageerror"]
        check("no page errors", not errs, errs)
        print("FAILS:", FAILS, flush=True)
        dump(s, "r3_logs")
        await browser.close()

asyncio.run(main())
