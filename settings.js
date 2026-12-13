// settings.js — every user setting and its default, shared by all parts of Skim.

const SKIM_DEFAULTS = {
  enabled: true,             // master switch, in the toolbar pop-up
  consented: false,          // the user has read what Skim reads and sends, and agreed (required by store policy)
  engine: "nano",            // "nano" (on-device) or "gemini"
  geminiKey: "",
  geminiModel: "",           // blank = default model
  geminiDailyCap: 200,       // max Gemini requests per day, then on-device takes over (0 = no cap)
  geminiRpm: 15,             // Gemini requests per minute; Skim spaces requests to stay under this
  strictness: "balanced",    // "lenient" | "balanced" | "strict"
  prefetch: true,            // summarize videos on screen before you hover
  prefetchCount: 5,          // how many to load at once
  prefetchOnScroll: true,    // keep pre-loading as you scroll (up to 40 per page)
  hoverDelay: 350,           // ms to rest on a video before its panel opens
  panelSide: "left",         // which side of the thumbnail the panel prefers: "left" or "right"
  showBadges: true,          // score chips on thumbnails
  dimPoor: false,            // fade poor matches and ads on the page
  cacheDays: 7,              // how long to remember summaries (0 = forever)
  showDiagnostics: false     // show why a transcript couldn't be read, in the panel
};

// Settings that must stay on this computer and never sync to the user's Google account.
const LOCAL_ONLY = ["geminiKey", "consented"]; // consent is given per computer

async function getSettings() {
  const syncDefaults = { ...SKIM_DEFAULTS };
  for (const key of LOCAL_ONLY) delete syncDefaults[key];
  const [synced, local] = await Promise.all([
    chrome.storage.sync.get({ ...syncDefaults, geminiKey: "" }), // geminiKey here only to migrate old installs
    chrome.storage.local.get(Object.fromEntries(LOCAL_ONLY.map((key) => [key, SKIM_DEFAULTS[key]])))
  ]);
  // One-time move: versions before 0.9 kept the API key in synced storage.
  if (synced.geminiKey) {
    if (!local.geminiKey) {
      local.geminiKey = synced.geminiKey;
      await chrome.storage.local.set({ geminiKey: synced.geminiKey });
    }
    await chrome.storage.sync.remove("geminiKey");
  }
  delete synced.geminiKey;
  return { ...synced, ...local };
}

async function saveSetting(key, value) {
  const area = LOCAL_ONLY.includes(key) ? chrome.storage.local : chrome.storage.sync;
  await area.set({ [key]: value });
}
