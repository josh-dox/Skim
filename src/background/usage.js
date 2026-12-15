/**
 * Daily usage counts for the settings page and the pop-up.
 */

function todayKey() {
  return new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in local time
}

let usageChain = Promise.resolve(); // one update at a time, so counts never get lost
function bumpUsage(kind) {
  usageChain = usageChain
    .then(async () => {
      const { usage = {} } = await chrome.storage.local.get("usage");
      const day = todayKey();
      usage[day] ??= { gemini: 0, nano: 0, cached: 0 };
      usage[day][kind] = (usage[day][kind] || 0) + 1;
      for (const old of Object.keys(usage).sort().slice(0, -14)) delete usage[old]; // keep two weeks
      await chrome.storage.local.set({ usage });
    })
    .catch(() => {});
  return usageChain;
}

async function geminiUsedToday() {
  const { usage = {} } = await chrome.storage.local.get("usage");
  return usage[todayKey()]?.gemini || 0;
}
