/**
 * Housekeeping: first-run setup and deleting expired or outdated summaries.
 */

async function pruneCache() {
  const { cacheDays } = await getSettings();
  const all = await chrome.storage.local.get(null);
  const now = Date.now();
  const stale = Object.keys(all).filter((key) => {
    if (key.startsWith("yhb:") || (key.startsWith("skim:") && !key.startsWith(CACHE_PREFIX)))
      return true; // old formats
    if (!key.startsWith(CACHE_PREFIX) || cacheDays === 0) return false;
    return now - (all[key]?.savedAt || 0) > cacheDays * 86400000;
  });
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
