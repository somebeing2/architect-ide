import asyncio, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import *

D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data") + "/"


async def term(page):
    try:
        return await page.inner_text("div.flex-1.overflow-y-auto.p-3")
    except Exception:
        return "<no terminal>"


async def main():
    s = Session("r1")
    async with async_playwright() as pw:
        browser, ctx, page = await new_page(pw, s)
        await page.goto(BASE, wait_until="domcontentloaded")
        t0 = time.time()
        while time.time() - t0 < 240:
            await page.wait_for_timeout(3000)
            footer = await page.inner_text("footer")
            if "Pyodide Ready" in footer or "Pyodide Failed" in footer:
                break
        print("FOOTER:", footer.replace("\n", " | "), flush=True)
        await s.shot(page, "ready")

        await page.set_input_files("input[type=file]", D + "people.csv")
        await page.wait_for_timeout(1500)
        body = await page.inner_text("body")
        print("CHIP:", await page.locator("[data-testid=file-name]").inner_text(), flush=True)
        print("PREVIEW has Pune, MH:", '"Pune, MH"' in body or 'Pune, MH' in body, flush=True)
        await s.shot(page, "csv")

        code = (
            "import pandas as pd\n"
            "df = pd.read_csv('/data.csv')\n"
            "print(df.shape)\n"
            "print('a'); print(); print('b')\n"
            "print('x', 'y')\n"
            "print('end', end='')\n"
        )
        await page.fill("textarea", code)
        await page.click("button:has-text('Run')")
        t1 = time.time()
        while time.time() - t1 < 120:
            await page.wait_for_timeout(1500)
            btn = page.locator("button:has-text('Run')").first
            if await btn.is_enabled():
                break
        out = await term(page)
        print("TERMINAL>>>", out, flush=True)
        await s.shot(page, "ran")

        print("PAGEERRORS:", [l for l in s.logs if l["kind"] == "pageerror"], flush=True)
        dump(s, "r1_logs")
        await browser.close()

asyncio.run(main())
