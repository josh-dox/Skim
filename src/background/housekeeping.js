/**
 * Housekeeping: first-run setup and deleting expired, outdated or excess summaries.
 */

// About 1 KB each, so the cache stays around 2 MB however long Skim is used.
const MAX_CACHED_RESULTS = 2000;

async function pruneCache() {
  const { cacheDays } = await getSettings();
  const all = await chrome.storage.local.get(null);
  const now = Date.now();
  const expired = (key) => cacheDays > 0 && now - (all[key]?.savedAt || 0) > cacheDays * 86400000;

  const stale = [];
  const kept = [];
  for (const key of Object.keys(all)) {
    if (key.startsWith("yhb:") || (key.startsWith("skim:") && !key.startsWith(CACHE_PREFIX))) {
      stale.push(key); // old formats
    } else if (key.startsWith(CACHE_PREFIX)) {
      (expired(key) ? stale : kept).push(key);
    }
  }
  // Over the limit: the oldest go first.
  if (kept.length > MAX_CACHED_RESULTS) {
    kept.sort((a, b) => (all[a]?.savedAt || 0) - (all[b]?.savedAt || 0));
    stale.push(...kept.slice(0, kept.length - MAX_CACHED_RESULTS));
  }
  if (stale.length) await chrome.storage.local.remove(stale);
  return stale.length;
}

let writesSincePrune = 0;
chrome.runtime.onStartup.addListener(() => pruneCache());
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install")
    chrome.tabs.create({ url: chrome.runtime.getURL("src/pages/welcome/welcome.html") }); // first-run setup
  pruneCache();
  getSettings(); // moves an old synced API key to local storage
});
