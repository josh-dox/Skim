/**
 * Settings for the YouTube page script.
 *
 * Skim's YouTube script runs inside YouTube's page, so it never reads extension storage directly
 * (that's where the Gemini key lives). It asks the background service worker for its settings,
 * which arrive with the key removed, and re-applies them whenever they change.
 */

let HOVER_DELAY_MS = 350; // short pause so quick mouse passes don't trigger anything (from settings)
let MAX_TRANSCRIPT_CHARS = 6000; // on-device model: smaller input = much faster (Gemini Flash gets more, see below)
let PREFETCH_LIMIT = 5; // how many on-screen videos to pre-load per page (from settings)
const PREFETCH_CONCURRENCY = 3; // page/transcript downloads in parallel (the AI itself runs one at a time)

// YouTube uses different card elements on different pages (search, home, sidebar).
const CARD_SELECTORS = [
  "ytd-video-renderer",
  "ytd-rich-item-renderer",
  "ytd-compact-video-renderer",
  "ytd-grid-video-renderer",
  "yt-lockup-view-model",
].join(", ");

let hoverTimer = null;
let currentCard = null;
let panel = null;
let activeVideoId = null;
let prefetchEnabled = true;
let showBadges = true;
let showDiagnostics = false;
let prefetchOnScroll = true;
let dimPoor = false;
let onDevice = true; // true when the AI runs on this computer rather than Gemini's servers

let skimEnabled = true;
let appliedSettings = null;

function applySettings(settings) {
  skimEnabled = settings.enabled && settings.consented; // nothing is read until the user has agreed
  prefetchEnabled = skimEnabled && settings.prefetch && settings.prefetchCount > 0;
  PREFETCH_LIMIT = settings.prefetchCount;
  HOVER_DELAY_MS = settings.hoverDelay;
  panelSide = settings.panelSide;
  showDiagnostics = settings.showDiagnostics;
  prefetchOnScroll = settings.prefetchOnScroll;
  showBadges = settings.showBadges;
  dimPoor = skimEnabled && settings.dimPoor;
  onDevice = !(settings.engine === "gemini" && settings.hasGeminiKey);
  MAX_TRANSCRIPT_CHARS = onDevice ? 6000 : 20000; // the cloud model reads more and is still fast
  appliedSettings = settings;
}

// Settings come from Skim's background, which leaves out the API key: this script runs inside
// YouTube's page and never needs (or can read) the key.
async function loadSettings() {
  const settings = await chrome.runtime.sendMessage({ type: "get-settings" });
  if (!settings) throw new Error("Couldn't load Skim's settings.");
  return settings;
}

loadSettings().then((settings) => {
  applySettings(settings);
  if (prefetchEnabled) observeCards();
});

// Changes from the toolbar pop-up or settings page apply to this page straight away.
// Settings that change what a chip says (strictness, engine, on/off, chips) redraw the page's chips;
// remembered summaries are simply re-scored, so this doesn't cost extra AI requests.
const REDRAW_ON = ["enabled", "consented", "strictness", "engine", "showBadges", "dimPoor"];
async function onSettingsChanged() {
  if (!extensionAlive()) return;
  const before = appliedSettings;
  try {
    applySettings(await loadSettings());
  } catch {
    return;
  }
  if (before && before.enabled !== appliedSettings.enabled && appliedSettings.consented) {
    pageToast(appliedSettings.enabled ? "Skim is on" : "Skim is paused");
  }
  if (!before || REDRAW_ON.some((key) => before[key] !== appliedSettings[key])) {
    resetPage();
  } else {
    fill(); // e.g. more videos at once, or pre-loading switched on
  }
}

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "sync") onSettingsChanged();
});
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "skim-settings-changed") onSettingsChanged(); // consent and other local-only settings
});
