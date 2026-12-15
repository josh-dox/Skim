"""Measure how much memory and processor time Skim adds to a YouTube page.

Opens the stand-in YouTube results page (tests/fake_long_page.py) twice, once without Skim and
once with it, scrolls the same way both times, then sits idle. Prints the difference.

The on-device AI model isn't measured here: it isn't available in test browsers. Gemini Flash
replies come from the stand-in, so this measures Skim's own work on the page.

Run:  python scripts/measure.py          (set CHROME_PATH to use a specific Chrome)
"""

import os
import pathlib
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
import fake_long_page  # noqa: E402

URL = "https://www.youtube.com/results?search_query=how+to+study+for+exams"
CHROME = os.environ.get("CHROME_PATH")
IDLE_SECONDS = 20


def metrics(cdp):
    return {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}


def run(with_skim):
    profile = tempfile.mkdtemp(prefix="skim-measure-")
    args = ["--headless=new"]
    if with_skim:
        args += [
            f"--disable-extensions-except={ROOT}",
            f"--load-extension={ROOT}",
            "--disable-features=DisableLoadExtensionCommandLineSwitch",
        ]
    with sync_playwright() as p:
        choice = {"executable_path": CHROME} if CHROME else {"channel": "chromium"}
        ctx = p.chromium.launch_persistent_context(
            profile, **choice, headless=True, viewport={"width": 1366, "height": 768}, args=args
        )
        worker = None
        if with_skim:
            worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            worker.evaluate(
                "chrome.storage.sync.set({engine: 'gemini', geminiRpm: 200})"
                ".then(() => chrome.storage.local.set({geminiKey: 'test-key', consented: true}))"
            )
        ctx.route("https://**/*", fake_long_page.route)
        page = ctx.new_page()
        cdp = ctx.new_cdp_session(page)
        cdp.send("Performance.enable")
        page.goto(URL)
        page.wait_for_timeout(3000)

        start = metrics(cdp)
        for _ in range(6):
            page.mouse.wheel(0, 1300)
            page.wait_for_timeout(1000)
        page.wait_for_timeout(4000)
        scrolled = metrics(cdp)

        page.wait_for_timeout(IDLE_SECONDS * 1000)
        idle = metrics(cdp)

        cdp.send("HeapProfiler.collectGarbage")
        heap = metrics(cdp)["JSHeapUsedSize"]
        stored = worker.evaluate("chrome.storage.local.getBytesInUse(null)") if worker else 0
        chips = page.locator(".skim-badge").count()
        ctx.close()
    shutil.rmtree(profile, ignore_errors=True)
    return {
        "heap_mb": heap / 1e6,
        "scroll_cpu_ms": (scrolled["TaskDuration"] - start["TaskDuration"]) * 1000,
        "idle_cpu_ms_per_min": (idle["TaskDuration"] - scrolled["TaskDuration"]) * 1000 * 60 / IDLE_SECONDS,
        "stored_kb": stored / 1000,
        "chips": chips,
    }


if __name__ == "__main__":
    without = run(False)
    with_skim = run(True)
    rows = [
        ("Page memory after scrolling (MB)", "heap_mb", "{:.1f}"),
        ("Processor time while scrolling (ms)", "scroll_cpu_ms", "{:.0f}"),
        ("Processor time while idle (ms per minute)", "idle_cpu_ms_per_min", "{:.0f}"),
        ("Skim's stored data (KB)", "stored_kb", "{:.0f}"),
        ("Videos with a score chip", "chips", "{:.0f}"),
    ]
    print(f"{'':44}{'Without Skim':>14}{'With Skim':>12}{'Added':>10}")
    for label, key, fmt in rows:
        a, b = without[key], with_skim[key]
        print(f"{label:44}{fmt.format(a):>14}{fmt.format(b):>12}{fmt.format(b - a):>10}")
