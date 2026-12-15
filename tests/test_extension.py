"""End-to-end tests: the real, unpacked Skim extension running in real Chrome.

YouTube and Gemini are replaced by local stand-ins (fake_search.py, fake_long_page.py), so the tests
need no network, no API key and no on-device model.

Run:  pip install pytest playwright  &&  python -m playwright install chromium  &&  pytest tests
By default this uses Playwright's Chromium (recent Google Chrome builds block loading unpacked
extensions from the command line). Set CHROME_PATH to use a specific Chrome instead.
"""
import os
import pathlib
import shutil
import tempfile
import time

import pytest
from playwright.sync_api import sync_playwright

import fake_long_page
import fake_search

EXTENSION = str(pathlib.Path(__file__).resolve().parent.parent)
CHROME = os.environ.get("CHROME_PATH")  # None = Playwright's own Chromium
SEARCH_URL = "https://www.youtube.com/results?search_query=time+management"


@pytest.fixture
def browser():
    """Chrome with Skim loaded, set to Gemini Flash (answered by the stand-in)."""
    profile = tempfile.mkdtemp(prefix="skim-test-")
    fake_search.reset()
    with sync_playwright() as p:
        browser_choice = {"executable_path": CHROME} if CHROME else {"channel": "chromium"}
        ctx = p.chromium.launch_persistent_context(
            profile,
            **browser_choice,
            headless=True,
            viewport={"width": 1366, "height": 768},
            args=[
                f"--disable-extensions-except={EXTENSION}",
                f"--load-extension={EXTENSION}",
                "--disable-features=DisableLoadExtensionCommandLineSwitch",
                "--headless=new",
            ],
        )
        worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        worker.evaluate(
            "chrome.storage.sync.set({engine: 'gemini'}).then(() => chrome.storage.local.set({geminiKey: 'test-key', consented: true}))"
        )
        ctx.extension_id = worker.url.split("/")[2]
        ctx.worker = worker
        ctx.errors = []
        yield ctx
        ctx.close()
    shutil.rmtree(profile, ignore_errors=True)


def open_youtube(ctx, route=fake_search.route, url=SEARCH_URL):
    ctx.route("https://**/*", route)
    page = ctx.new_page()
    page.on("pageerror", lambda e: ctx.errors.append(str(e)) if "ytcfg" not in str(e) else None)
    page.goto(url)
    page.wait_for_timeout(2500)
    return page


def chips(page):
    return page.eval_on_selector_all(".skim-badge", "els => els.map(e => e.dataset.video + ':' + e.textContent)")


def test_chips_appear_and_ads_are_skipped(browser):
    page = open_youtube(browser)
    found = chips(page)
    assert any(c.startswith("GOOD123:") and "match" in c for c in found), found
    assert any(c.startswith("NOCAP99:") for c in found), found
    assert not any(c.startswith("ADVIDEO") for c in found), "ads must be skipped"
    assert browser.errors == []


def test_panel_shows_summary_reason_and_scores(browser):
    page = open_youtube(browser)
    page.locator("ytd-video-renderer:has(a[href*=GOOD123])").hover()
    page.wait_for_selector("#yhb-panel .yhb-verdict", timeout=5000)
    text = page.inner_text("#yhb-panel")
    assert "Matches your search" in text and "Clickbait" in text
    assert page.inner_text("#yhb-panel .yhb-reason")
    assert "Read the transcript" in text
    # The panel sits fully on screen, left of the thumbnail when there's room.
    box = page.evaluate("(() => { const r = document.querySelector('#yhb-panel').getBoundingClientRect(); return [r.left, r.right]; })()")
    assert box[0] >= 0 and box[1] <= 1366


def test_chapters_reach_the_ai(browser):
    open_youtube(browser)
    assert any("CHAPTERS" in p and "0:52 The weekly plan" in p for p in fake_search.PROMPTS)


def test_light_request_skips_the_watch_page(browser):
    open_youtube(browser)
    assert "GOOD123" not in fake_search.watch_hits, "video details should come from the light app request"


def test_rating_is_saved_locally(browser):
    page = open_youtube(browser)
    page.locator("ytd-video-renderer:has(a[href*=GOOD123])").hover()
    page.wait_for_selector("#yhb-panel .yhb-vote", timeout=5000)
    page.click("#yhb-panel .yhb-vote >> nth=0")
    page.wait_for_timeout(500)
    saved = browser.worker.evaluate("chrome.storage.local.get('feedback').then(r => r.feedback)")
    assert saved and saved[0]["videoId"] == "GOOD123" and saved[0]["vote"] == "up"


def test_popup_changes_apply_instantly_without_new_ai_requests(browser):
    page = open_youtube(browser)
    before = len(fake_search.gem)
    popup = browser.new_page()
    popup.goto(f"chrome-extension://{browser.extension_id}/src/pages/popup/popup.html")
    popup.wait_for_timeout(400)
    popup.click(".segmented label:has(input[value=strict])")
    page.wait_for_timeout(1500)
    assert len(fake_search.gem) == before, "re-scoring must not cost AI requests"
    popup.click(".head .switch")  # pause Skim
    page.wait_for_timeout(1000)
    assert chips(page) == []


def test_api_key_never_syncs(browser):
    # An install from before v0.9 kept the key in synced storage.
    browser.worker.evaluate("chrome.storage.local.remove('geminiKey').then(() => chrome.storage.sync.set({geminiKey: 'old-synced-key'}))")
    settings = browser.new_page()
    settings.goto(f"chrome-extension://{browser.extension_id}/src/pages/options/options.html")
    settings.wait_for_timeout(600)
    stored = browser.worker.evaluate(
        "Promise.all([chrome.storage.sync.get('geminiKey'), chrome.storage.local.get('geminiKey')])"
        ".then(([s, l]) => ({ sync: s.geminiKey || null, local: l.geminiKey }))"
    )
    assert stored == {"sync": None, "local": "old-synced-key"}


def test_preloading_follows_the_screen_and_jump_links_work(browser):
    # Raise the per-minute allowance so pacing doesn't hold back this scrolling test.
    browser.worker.evaluate("chrome.storage.sync.set({geminiRpm: 200})")
    page = open_youtube(browser, route=fake_long_page.route, url="https://www.youtube.com/results?search_query=how+to+study+for+exams")
    for _ in range(2):
        page.mouse.wheel(0, 1300)
        page.wait_for_timeout(2000)
    on_screen = page.evaluate(
        "[...document.querySelectorAll('ytd-video-renderer')].filter(c => { const r = c.getBoundingClientRect(); "
        "return r.bottom > 0 && r.top < innerHeight; }).map(c => c.querySelector('a').href.split('v=')[1])"
    )
    done = {c.split(":")[0] for c in chips(page) if "Reading" not in c}
    assert any(v in done for v in on_screen), "videos scrolled into view should be pre-loaded"

    card = page.locator("ytd-video-renderer").filter(has=page.locator(".skim-badge:not([data-level=pending])")).last
    card.hover()
    page.wait_for_selector("#yhb-panel a.yhb-moment", timeout=5000)
    links = page.eval_on_selector_all("#yhb-panel a.yhb-moment", "els => els.map(a => a.getAttribute('href'))")
    assert any("&t=222s" in l for l in links), links  # "Answer at 3:42"
    assert browser.errors == []


def test_nothing_is_read_before_consent(browser):
    browser.worker.evaluate("chrome.storage.local.set({consented: false})")
    page = open_youtube(browser)
    page.locator("ytd-video-renderer:has(a[href*=GOOD123])").hover()
    page.wait_for_timeout(1200)
    assert chips(page) == [] and fake_search.gem == [] and fake_search.PROMPTS == [], "no reading or AI requests before consent"
    popup = browser.new_page()
    popup.goto(f"chrome-extension://{browser.extension_id}/src/pages/popup/popup.html")
    popup.wait_for_timeout(400)
    assert popup.is_visible("#consentBanner")
    welcome = browser.new_page()
    welcome.goto(f"chrome-extension://{browser.extension_id}/src/pages/welcome/welcome.html")
    welcome.wait_for_timeout(600)
    welcome.click("#agree")
    page.wait_for_timeout(2500)
    assert any(c.startswith("GOOD123:") for c in chips(page)), "agreeing turns Skim on straight away"


def test_known_videos_are_reused_across_pages_and_searches(browser):
    open_youtube(browser)  # search: both videos get full summaries
    full_requests = len(fake_search.gem)
    home = open_youtube(browser, url="https://www.youtube.com/")
    assert len(fake_search.gem) == full_requests, "the home page should reuse remembered summaries"
    assert any(c.startswith("GOOD123:") for c in chips(home))
    open_youtube(browser, url="https://www.youtube.com/results?search_query=study+plan")
    new_prompts = fake_search.PROMPTS[full_requests:]
    assert new_prompts and all("WHAT THE VIDEO COVERS" in p for p in new_prompts), "a new search only asks the match questions"


def test_report_link_has_details_but_no_private_data(browser):
    from urllib.parse import unquote
    page = open_youtube(browser)
    page.locator("ytd-video-renderer:has(a[href*=GOOD123])").hover()
    page.wait_for_selector("#yhb-panel .yhb-report", timeout=5000)
    url = unquote(page.get_attribute("#yhb-panel .yhb-report", "href"))
    assert url.startswith("https://github.com/josh-dox/Skim/issues/new")
    assert "Skim: v" in url and "Page type: search" in url
    assert "test-key" not in url and "time management" not in url and "time+management" not in url


def test_page_status_is_reported(browser):
    open_youtube(browser)
    status = browser.worker.evaluate("""chrome.tabs.query({}).then(async (tabs) => {
        for (const t of tabs) { try { return await chrome.tabs.sendMessage(t.id, {type: 'skim-status'}); } catch (e) {} }
        return null; })""")
    assert status and status["pageType"] == "search" and status["read"] >= 2 and status["cards"] >= 2


def test_shortcut_toggles_skim(browser):
    page = open_youtube(browser)
    assert chips(page)
    browser.worker.evaluate("toggleSkim()")
    page.wait_for_timeout(1000)
    assert chips(page) == [] and "paused" in page.inner_text("#skim-toast")
    browser.worker.evaluate("toggleSkim()")
    page.wait_for_timeout(2000)
    assert chips(page), "turning Skim back on restores the chips"


def test_security_key_is_kept_from_youtube_pages_and_bad_messages_are_rejected(browser):
    page = open_youtube(browser)
    assert any("untrusted" in p for p in fake_search.PROMPTS), "prompts must flag video text as untrusted"
    # Local storage (with the key) is restricted to Skim's own pages and worker.
    assert browser.worker.evaluate("typeof chrome.storage.local.setAccessLevel") == "function"
    popup = browser.new_page()
    popup.goto(f"chrome-extension://{browser.extension_id}/src/pages/popup/popup.html")
    page_settings = popup.evaluate("chrome.runtime.sendMessage({type: 'get-settings'})")
    assert "geminiKey" not in page_settings and page_settings["hasGeminiKey"] is True
    bad = popup.evaluate("chrome.runtime.sendMessage({type: 'summarize', videoId: '../../etc', query: 'x'})")
    assert "error" in bad
    # The YouTube script still works without ever seeing the key.
    assert any(c.startswith("GOOD123:") for c in chips(page))


def test_cache_is_capped_oldest_first(browser):
    stored = browser.worker.evaluate(
        """(async () => {
            const entries = {};
            for (let i = 0; i < MAX_CACHED_RESULTS + 50; i++) entries[`${CACHE_PREFIX}VID${i}:`] = { answers: {}, savedAt: Date.now() - 1000 + i };
            await chrome.storage.local.set(entries);
            await pruneCache();
            const keys = Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith(CACHE_PREFIX));
            return { count: keys.length, oldestKept: keys.includes(`${CACHE_PREFIX}VID0:`), newestKept: keys.includes(`${CACHE_PREFIX}VID${MAX_CACHED_RESULTS + 49}:`) };
        })()"""
    )
    assert stored == {"count": 2000, "oldestKept": False, "newestKept": True}, stored


def test_preloads_rest_between_ai_runs_but_hovers_skip_the_wait(browser):
    timings = browser.worker.evaluate(
        """(async () => {
            const t0 = Date.now(), done = {};
            const job = (name) => enqueueModel(name, false, async () => { done[name] = Date.now() - t0; });
            const a = job('A'), b = job('B');
            await a;
            await new Promise((r) => setTimeout(r, 200)); // B is resting now
            await enqueueModel('HOVER', true, async () => { done.HOVER = Date.now() - t0; });
            await b;
            return done;
        })()"""
    )
    assert timings["HOVER"] < 1000, timings  # a hover isn't held up by the rest
    assert timings["B"] >= timings["HOVER"], timings  # and goes ahead of waiting pre-loads


def test_on_device_model_is_released_when_idle(browser):
    # Test browsers have no built-in AI, so a stand-in model records what Skim does with it.
    result = browser.worker.evaluate(
        """(async () => {
            const log = { baseDestroyed: false };
            globalThis.LanguageModel = {
                availability: async () => 'available',
                create: async () => ({
                    clone: async () => ({ prompt: async () => '{}', destroy() {} }),
                    destroy() { log.baseDestroyed = true; },
                }),
            };
            knownAvailable = false;
            await promptOnDevice('test', false);
            log.loadedAfterPrompt = baseSession !== null;
            log.releaseScheduled = releaseTimer !== null;
            await releaseModel(); // what the idle timer runs after a minute
            log.releasedAfterIdle = baseSession === null;
            return log;
        })()"""
    )
    assert result == {
        "baseDestroyed": True,
        "loadedAfterPrompt": True,
        "releaseScheduled": True,
        "releasedAfterIdle": True,
    }, result
