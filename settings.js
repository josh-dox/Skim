// settings.js — every user setting and its default, shared by all parts of Skim.

const SKIM_DEFAULTS = {
  engine: "nano",            // "nano" (on-device) or "gemini"
  geminiKey: "",
  geminiModel: "",           // blank = default model
  geminiDailyCap: 200,       // max Gemini requests per day, then on-device takes over (0 = no cap)
  strictness: "balanced",    // "lenient" | "balanced" | "strict"
  prefetch: true,            // summarize videos on screen before you hover
  prefetchCount: 5,          // how many per page
  hoverDelay: 350,           // ms to rest on a video before its panel opens
  panelSide: "left",         // which side of the thumbnail the panel prefers: "left" or "right"
  showBadges: true,          // score chips on thumbnails
  cacheDays: 7               // how long to remember summaries (0 = forever)
};

async function getSettings() {
  return chrome.storage.sync.get(SKIM_DEFAULTS);
}
