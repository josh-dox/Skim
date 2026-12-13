// content.js — runs on youtube.com.
// Watches for hovers over video cards, gathers the video's details and transcript,
// asks the background worker for a summary, and shows a panel.
// To feel instant, it also pre-loads summaries for the first few videos on screen.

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
  "yt-lockup-view-model"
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
  MAX_TRANSCRIPT_CHARS = settings.engine === "gemini" ? 20000 : 6000; // cloud model reads more, still fast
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

// ---------- Health: what Skim has managed on this page (shown in the pop-up) ----------

const health = { cards: 0, read: 0, noTranscript: 0, errors: 0, lastError: "", startedAt: Date.now() };

function pageType() {
  const path = location.pathname;
  if (path === "/results") return "search";
  if (path === "/") return "home";
  if (path === "/watch") return "watch";
  if (path.startsWith("/shorts")) return "shorts";
  if (path.startsWith("/@") || path.startsWith("/channel") || path.startsWith("/c/")) return "channel";
  if (path.startsWith("/playlist")) return "playlist";
  if (path.startsWith("/feed")) return "feed";
  return "other";
}

function resetHealth() {
  Object.assign(health, { cards: 0, read: 0, noTranscript: 0, errors: 0, lastError: "", startedAt: Date.now() });
}

// The pop-up asks the open YouTube tab how things are going.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "skim-status") return;
  sendResponse({
    ...health,
    cards: document.querySelectorAll("[data-skim-seen]").length,
    pageType: pageType(),
    secondsOnPage: Math.round((Date.now() - health.startedAt) / 1000),
    enabled: skimEnabled
  });
});

// A short note on the page when Skim is switched on or off (e.g. with the keyboard shortcut).
function pageToast(text) {
  let t = document.getElementById("skim-toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "skim-toast";
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(pageToast.timer);
  pageToast.timer = setTimeout(() => t.classList.remove("show"), 1800);
}

// ---------- Helpers ----------

function getVideoId(card) {
  const link = card.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]');
  if (!link) return null;
  const url = new URL(link.getAttribute("href"), location.origin);
  if (url.pathname.startsWith("/shorts/")) return url.pathname.split("/")[2] || null;
  return url.searchParams.get("v");
}

// Ads and sponsored slots are skipped entirely.
const AD_SELECTORS = [
  "ytd-ad-slot-renderer",
  "ytd-in-feed-ad-layout-renderer",
  "ytd-promoted-video-renderer",
  "ytd-promoted-sparkles-web-renderer",
  "ytd-search-pyv-renderer",
  "ytd-display-ad-renderer",
  "ytd-video-masthead-ad-v3-renderer",
  "ytd-companion-slot-renderer",
  "[class*='ad-badge']",
  "[class*='badge-style-type-ad']"
].join(", ");

function isAd(card) {
  if (card.dataset.skimAd) return card.dataset.skimAd === "1";
  let ad = Boolean(card.closest(AD_SELECTORS) || card.querySelector(AD_SELECTORS));
  if (!ad) {
    // Look for a small label that says exactly "Sponsored" or "Ad".
    for (const node of card.querySelectorAll("span, div, p, badge-shape")) {
      if (node.childElementCount === 0 && /^(sponsored|ad)$/i.test(node.textContent.trim())) {
        ad = true;
        break;
      }
    }
  }
  card.dataset.skimAd = ad ? "1" : "0";
  return ad;
}

function getSearchQuery() {
  return new URL(location.href).searchParams.get("search_query") || "";
}

// Finds `marker` in the HTML and returns the JSON object that follows it,
// matching braces properly (regexes break on "};" inside strings).
function extractJson(html, marker) {
  const at = html.indexOf(marker);
  if (at === -1) return null;
  const start = html.indexOf("{", at + marker.length);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

// Walks a JSON tree and collects every value stored under `key`.
function findAll(obj, key, out = []) {
  if (!obj || typeof obj !== "object") return out;
  if (Array.isArray(obj)) {
    for (const item of obj) findAll(item, key, out);
    return out;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === key) out.push(v);
    findAll(v, key, out);
  }
  return out;
}

// Keeps the start, middle and end of a long transcript, so the summary covers the whole video.
function sampleText(text, budget) {
  if (text.length <= budget) return text;
  const head = Math.floor(budget * 0.45);
  const mid = Math.floor(budget * 0.3);
  const tail = budget - head - mid;
  const midStart = Math.floor(text.length / 2 - mid / 2);
  return `${text.slice(0, head)} … ${text.slice(midStart, midStart + mid)} … ${text.slice(-tail)}`;
}

function cleanText(text) {
  return text.replace(/\s+/g, " ").trim();
}

// ---------- Transcripts ----------
// Each method throws an Error with a short reason when it fails, so the panel can say what happened.

function pickTrack(tracks) {
  const en = tracks.filter((t) => t.languageCode?.startsWith("en"));
  return en.find((t) => t.kind !== "asr") || en[0] || tracks[0];
}

// Turns YouTube's caption XML (either format) into plain text.
// Captions sometimes contain leftover entities like &#39;. Decode them as plain text:
// an inert parsed document, read with textContent, never inserted into the page.
function decodeEntities(value) {
  return value.includes("&") ? new DOMParser().parseFromString(value, "text/html").documentElement.textContent : value;
}

// Turns YouTube's caption XML (either format) into timed lines: [{ start: seconds, text }].
function parseTimedTextXml(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  return [...doc.querySelectorAll("text, p")]
    .map((n) => {
      const start = n.hasAttribute("start") ? parseFloat(n.getAttribute("start")) : Number(n.getAttribute("t") || 0) / 1000;
      return { start: start || 0, text: cleanText(decodeEntities(n.textContent)) };
    })
    .filter((line) => line.text);
}

function formatTime(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// Joins timed lines into text with a [m:ss] marker about every 30 seconds, so the AI can say
// where in the video something happens.
function timedTranscript(lines) {
  let nextMarker = 0;
  const parts = [];
  for (const line of lines) {
    if (line.start >= nextMarker) {
      parts.push(`[${formatTime(line.start)}]`);
      nextMarker = line.start + 30;
    }
    parts.push(line.text);
  }
  return parts.join(" ");
}

// YouTube's own settings for this page (API key and web client version), read once from the page.
let pageConfigCache = null;
function pageConfig() {
  if (pageConfigCache) return pageConfigCache;
  let apiKey = "";
  let clientVersion = "";
  for (const script of document.scripts) {
    const text = script.textContent;
    if (!text.includes("INNERTUBE")) continue;
    apiKey ||= text.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || "";
    clientVersion ||= text.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || "";
    if (apiKey && clientVersion) break;
  }
  pageConfigCache = { apiKey, clientVersion: clientVersion || "2.20250101.00.00" };
  return pageConfigCache;
}

// Ask YouTube's player API as the Android app does. One small JSON reply gives the title,
// description, length and caption links, so the full watch page usually isn't needed.
async function fetchAppPlayer(videoId, apiKey) {
  const res = await fetch(`/youtubei/v1/player?prettyPrint=false${apiKey ? `&key=${apiKey}` : ""}`, {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      context: { client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 30, hl: "en" } },
      videoId
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Method 1: captions from the app's player reply. Its caption links usually aren't blocked.
async function transcriptFromAppPlayer(appPlayer) {
  if (!appPlayer) throw new Error("no player reply");
  const tracks = appPlayer.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  if (!tracks.length) throw new Error("no caption tracks");
  const xmlRes = await fetch(pickTrack(tracks).baseUrl.replace("&fmt=srv3", ""), { credentials: "omit" });
  if (!xmlRes.ok) throw new Error(`captions HTTP ${xmlRes.status}`);
  const xml = await xmlRes.text();
  if (!xml) throw new Error("empty captions");
  const lines = parseTimedTextXml(xml);
  if (!lines.length) throw new Error("no text in captions");
  return lines;
}

// Method 2: YouTube's transcript panel API (what the "Show transcript" button uses).
async function transcriptFromPanel(initialData, clientVersion) {
  const params = findAll(initialData, "getTranscriptEndpoint")[0]?.params;
  if (!params) throw new Error("no transcript button");
  const res = await fetch("/youtubei/v1/get_transcript?prettyPrint=false", {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      "x-youtube-client-name": "1",
      "x-youtube-client-version": clientVersion
    },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion, hl: "en" } },
      params
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const lines = findAll(data, "transcriptSegmentRenderer")
    .map((seg) => ({
      start: Number(seg.startMs || 0) / 1000,
      text: cleanText((seg.snippet?.runs || []).map((r) => r.text).join(""))
    }))
    .filter((line) => line.text);
  if (!lines.length) throw new Error("empty transcript");
  return lines;
}

// Method 3: the web player's caption link (often blocked now).
async function transcriptFromCaptions(player) {
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  if (!tracks.length) throw new Error("no caption tracks");
  const res = await fetch(pickTrack(tracks).baseUrl + "&fmt=json3");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.text();
  if (!body) throw new Error("empty (blocked)");
  const lines = (JSON.parse(body).events || [])
    .map((e) => ({ start: Number(e.tStartMs || 0) / 1000, text: cleanText((e.segs || []).map((s) => s.utf8).join("")) }))
    .filter((line) => line.text);
  if (!lines.length) throw new Error("no text");
  return lines;
}

async function fetchTranscript(videoId, appPlayer, getWatchPage) {
  const attempts = [
    ["app", () => transcriptFromAppPlayer(appPlayer)],
    ["panel", async () => {
      const page = await getWatchPage();
      return transcriptFromPanel(page.initialData, page.clientVersion);
    }],
    ["captions", async () => transcriptFromCaptions((await getWatchPage()).player)]
  ];
  const failures = [];
  for (const [name, method] of attempts) {
    try {
      const lines = await method();
      console.debug(`[Skim] transcript via ${name} for ${videoId}`);
      return { lines, source: name, failures };
    } catch (err) {
      failures.push(`${name}: ${err.message}`);
    }
  }
  console.debug(`[Skim] no transcript for ${videoId}`, failures);
  return { lines: [], source: null, failures };
}

// The full watch page (about 1 MB) is only downloaded if the light app request isn't enough.
async function loadWatchPage(videoId) {
  const res = await fetch(`/watch?v=${encodeURIComponent(videoId)}`, { credentials: "include" });
  const html = await res.text();
  const player = extractJson(html, "ytInitialPlayerResponse =");
  if (!player) throw new Error("Couldn't read this video's page.");
  return {
    player,
    initialData: extractJson(html, "ytInitialData ="),
    clientVersion: html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || pageConfig().clientVersion
  };
}

async function fetchVideoData(videoId) {
  let watchPage = null;
  const getWatchPage = async () => (watchPage ??= await loadWatchPage(videoId));

  let appPlayer = null;
  try {
    appPlayer = await fetchAppPlayer(videoId, pageConfig().apiKey);
  } catch {
    // fall back to the watch page below
  }

  const details = appPlayer?.videoDetails?.title ? appPlayer.videoDetails : (await getWatchPage()).player.videoDetails || {};
  const { lines, source, failures } = await fetchTranscript(videoId, appPlayer, getWatchPage);
  const words = lines.reduce((n, line) => n + line.text.split(" ").length, 0);

  return {
    title: details.title || "",
    chapters: chaptersFrom(details.shortDescription || ""),
    channel: details.author || "",
    lengthSeconds: Number(details.lengthSeconds || 0),
    description: (details.shortDescription || "").slice(0, 1500),
    transcript: lines.length ? sampleText(timedTranscript(lines), MAX_TRANSCRIPT_CHARS) : "",
    transcriptWords: words,
    transcriptSource: source,
    transcriptFailures: failures.join("; "),
    usedWatchPage: Boolean(watchPage)
  };
}

// Creators often list chapters in the description ("3:42 Active recall"). They're more precise
// than the AI's guess, so they're passed along for "Answer at" and "Skip intro".
function chaptersFrom(description) {
  const lines = description
    .split("\n")
    .map((line) => line.trim().match(/^(?:[-•▶]\s*)?\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?\s*[-–—:|]?\s*(.{2,80})$/))
    .filter(Boolean)
    .map((m) => `${m[1]} ${m[2].trim()}`);
  return lines.length >= 2 ? lines.slice(0, 40).join("\n") : ""; // a single timestamp isn't a chapter list
}

// ---------- Getting a summary (shared by hover and pre-loading) ----------

const pending = new Map(); // videoId+query -> promise, so hover can join a pre-load already running

// After Skim is reloaded or updated, this old copy on an open tab loses its connection.
const STALE_MESSAGE = "Skim was updated. Refresh this page to use the new version.";
function extensionAlive() {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

function getSummary(videoId, query, priority = false) {
  if (!extensionAlive()) return Promise.resolve({ error: STALE_MESSAGE });
  const key = `${videoId}|${query}`;
  if (pending.has(key)) return pending.get(key);

  const job = (async () => {
    let result = await chrome.runtime.sendMessage({ type: "summarize", videoId, query });
    if (result?.needsData) {
      const data = await fetchVideoData(videoId);
      result = await chrome.runtime.sendMessage({ type: "summarize", videoId, query, data, priority });
    }
    return result;
  })().catch((err) => {
    if (/context invalidated|Receiving end does not exist/i.test(err.message)) return { error: STALE_MESSAGE };
    throw err;
  });

  pending.set(key, job);
  job.then((result) => {
    if (result && !result.error && !result.needsData) {
      health.read++;
      if (result.hadTranscript === false) health.noTranscript++;
      badgeCards(videoId, result);
    } else {
      if (result?.error) {
        health.errors++;
        health.lastError = result.error;
      }
      clearPendingBadges(videoId);
    }
  }).catch((err) => {
    health.errors++;
    health.lastError = err?.message || String(err);
    clearPendingBadges(videoId);
  });
  job.finally(() => pending.delete(key)).catch(() => {}); // the job's own caller handles errors
  return job;
}

// ---------- Pre-loading the videos on screen ----------
// Chrome tells us which cards are on (or near) the screen, so Skim never has to scan or measure
// every card on a long page. Videos on screen are loaded a few at a time, top first, and keep
// loading as you scroll. Videos you scroll past before they start are dropped from the queue.

const PAGE_PREFETCH_CAP = 40; // never pre-load more than this many videos on one page

const queue = []; // video IDs waiting to start
let queued = new Set(); // every video ID queued on this page (waiting, running or done)
let startedOnPage = 0;
let workers = 0;
const visible = new Set(); // cards currently on or near the screen
let results = new Map(); // videoId -> chip info, for this page's search

function badgeHost(card) {
  return thumbnailOf(card);
}

function enqueue(videoId) {
  queued.add(videoId);
  queue.push(videoId);
  pump();
}

function pump() {
  while (workers < PREFETCH_CONCURRENCY && queue.length) {
    const videoId = queue.shift();
    workers++;
    startedOnPage++;
    getSummary(videoId, getSearchQuery())
      .catch(() => {}) // hovering will show any error
      .finally(() => {
        workers--;
        pump();
        fill();
      });
  }
}

function visibleCardsForVideo(videoId) {
  return [...visible].filter((card) => card.isConnected && getVideoId(card) === videoId);
}

// Queue the on-screen videos that haven't been read yet.
function fill() {
  if (!prefetchEnabled || !extensionAlive()) return;
  const pageCap = prefetchOnScroll ? PAGE_PREFETCH_CAP : PREFETCH_LIMIT;

  // Drop waiting videos that have scrolled out of view, so on-screen ones go first.
  const onScreen = new Set([...visible].map(getVideoId).filter(Boolean));
  for (let i = queue.length - 1; i >= 0; i--) {
    if (!onScreen.has(queue[i])) {
      const [dropped] = queue.splice(i, 1);
      queued.delete(dropped);
      clearPendingBadges(dropped);
    }
  }

  const cards = [...visible]
    .filter((card) => card.isConnected)
    .map((card) => ({ card, top: card.getBoundingClientRect().top })) // only the few visible cards
    .sort((a, b) => a.top - b.top);

  for (const { card } of cards) {
    if (queue.length + workers >= PREFETCH_LIMIT) break; // a few at a time
    if (startedOnPage + queue.length >= pageCap) break;
    if (isAd(card)) {
      card.classList.toggle("skim-dim", dimPoor); // ads fade too when dimming is on
      continue;
    }
    const videoId = getVideoId(card);
    if (!videoId || queued.has(videoId)) continue;
    markQueued(card, videoId);
    enqueue(videoId);
  }
}

// When a card comes into view: tidy its chip (YouTube re-uses cards for new videos) and
// show its result if Skim already has one.
function refreshCardBadge(card) {
  const videoId = getVideoId(card);
  const host = badgeHost(card);
  const badge = host.querySelector(":scope > .skim-badge");
  if (badge && badge.dataset.video !== videoId) badge.remove();
  if (videoId && results.has(videoId)) applyBadge(card, videoId, results.get(videoId));
}

const visibility = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        visible.add(entry.target);
        refreshCardBadge(entry.target);
      } else {
        visible.delete(entry.target);
      }
    }
    scheduleFill();
  },
  { rootMargin: "250px 0px 900px 0px" } // about a screen below, so the next rows are ready before you reach them
);

// Only look at cards Skim hasn't seen before, so the work doesn't grow with the page.
const UNSEEN_CARDS = CARD_SELECTORS.split(", ").map((sel) => `${sel}:not([data-skim-seen])`).join(", ");
function registerNewCards() {
  for (const card of document.querySelectorAll(UNSEEN_CARDS)) {
    card.dataset.skimSeen = "1";
    visibility.observe(card);
  }
}

let fillTimer = null;
function scheduleFill() {
  if (fillTimer) return;
  fillTimer = setTimeout(() => {
    fillTimer = null;
    fill();
  }, 150);
}

let registerTimer = null;
new MutationObserver(() => {
  if (registerTimer) return;
  registerTimer = setTimeout(() => {
    registerTimer = null;
    if (extensionAlive()) registerNewCards();
  }, 400);
}).observe(document.documentElement, { childList: true, subtree: true });

function observeCards() {
  registerNewCards();
  fill();
}

setInterval(() => extensionAlive() && registerNewCards(), 3000); // cheap safety net: only touches new cards

// YouTube is a single-page app: start fresh when the page or search changes.
function resetPage(delay = 0) {
  resetHealth();
  queue.length = 0;
  queued = new Set();
  results = new Map();
  startedOnPage = 0;
  hidePanel();
  document.querySelectorAll(".skim-badge").forEach((b) => b.remove());
  document.querySelectorAll(".skim-dim").forEach((c) => c.classList.remove("skim-dim"));
  setTimeout(observeCards, delay);
}

document.addEventListener("yt-navigate-finish", () => resetPage(500));

// ---------- Badges: a small chip on each thumbnail ----------

function badgeInfo(result) {
  if (result.is_advertisement) return { text: "Ad", level: "bad" };
  if (result.match_score !== null && result.match_score !== undefined) {
    const v = result.match_score;
    return { text: `${v}/10 match`, level: v >= 7 ? "good" : v <= 3 ? "bad" : "mid" };
  }
  const v = result.clickbait_score ?? 5;
  return { text: v >= 7 ? "Clickbait" : v <= 3 ? "Legit" : "So-so", level: v <= 3 ? "good" : v >= 7 ? "bad" : "mid" };
}

function applyBadge(card, videoId, info) {
  // "Dim poor matches": fade weak videos and ads so the good ones stand out.
  card.classList.toggle("skim-dim", dimPoor && info.level === "bad");
  if (!showBadges) return;
  const host = badgeHost(card);
  let badge = host.querySelector(":scope > .skim-badge");
  if (!badge) {
    badge = document.createElement("div");
    badge.className = "skim-badge";
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    host.appendChild(badge);
  }
  badge.dataset.video = videoId;
  badge.dataset.level = info.level;
  badge.textContent = info.text;
}

function badgeCards(videoId, result) {
  const info = badgeInfo(result);
  results.set(videoId, info);
  for (const card of visibleCardsForVideo(videoId)) applyBadge(card, videoId, info);
}

// If a summary failed or was dropped, don't leave a "Reading…" chip spinning.
function clearPendingBadges(videoId) {
  for (const badge of document.querySelectorAll(`.skim-badge[data-level="pending"][data-video="${CSS.escape(videoId)}"]`)) {
    badge.remove();
  }
}

// A grey "Reading…" chip while a video waits or is being summarized.
function markQueued(card, videoId) {
  if (!showBadges) return;
  const host = badgeHost(card);
  if (host.querySelector(":scope > .skim-badge")) return;
  applyBadge(card, videoId, { text: "Reading…", level: "pending" });
}

// ---------- Panel ----------

function ensurePanel() {
  if (panel) return panel;
  panel = document.createElement("div");
  panel.id = "yhb-panel";
  panel.addEventListener("mouseleave", hidePanel);
  document.body.appendChild(panel);
  return panel;
}

let panelAnchor = null; // the card the panel belongs to, so it can be re-placed once its content is in
let panelSide = "left";

function thumbnailOf(card) {
  return card.querySelector("ytd-thumbnail, a#thumbnail, yt-thumbnail-view-model, a[href*='/watch'], a[href*='/shorts/']") || card;
}

// Place the panel beside the video's thumbnail (left by default), always fully on screen.
function positionPanel(card = panelAnchor) {
  if (!card || !card.isConnected) return;
  panelAnchor = card;
  const p = ensurePanel();
  const thumb = thumbnailOf(card).getBoundingClientRect();
  const viewW = document.documentElement.clientWidth; // excludes the scrollbar
  const viewH = window.innerHeight;
  const width = p.offsetWidth || 320;
  const height = p.offsetHeight || 260;
  const gap = 12;
  const margin = 8;

  const leftSpot = thumb.left - width - gap;
  const rightSpot = thumb.right + gap;
  const fitsLeft = leftSpot >= margin;
  const fitsRight = rightSpot + width <= viewW - margin;

  let left;
  let top = thumb.top;
  if (panelSide === "left" ? fitsLeft : !fitsRight && fitsLeft) left = leftSpot;
  else if (fitsRight) left = rightSpot;
  else {
    // No room beside it: sit just below the thumbnail (or above if there's no room below).
    left = thumb.left;
    top = thumb.bottom + gap + height <= viewH - margin ? thumb.bottom + gap : thumb.top - height - gap;
  }

  left = Math.min(Math.max(margin, left), viewW - width - margin);
  top = Math.min(Math.max(margin, top), viewH - height - margin);
  p.style.left = `${left}px`;
  p.style.top = `${top}px`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // textContent = no HTML injection from model output
  return node;
}

function panelHeader(label) {
  const head = el("div", "yhb-head");
  const logo = document.createElement("img");
  try {
    logo.src = chrome.runtime.getURL("icons/icon32.png");
  } catch {
    // stale tab after an update: skip the logo
  }
  logo.alt = "";
  head.append(logo, el("span", "yhb-brand", "Skim"));
  if (label) head.append(el("span", "yhb-engine", label));
  return head;
}

function renderLoading(card) {
  const p = ensurePanel();
  const loading = el("div", "yhb-loading");
  loading.append(el("span", "yhb-spinner"), el("span", "", "Reading the video…"));
  p.replaceChildren(panelHeader(), loading);
  positionPanel(card);
  p.style.display = "block";
}

function renderError(message) {
  health.lastError = message;
  ensurePanel().replaceChildren(panelHeader(), el("div", "yhb-error", message), reportLink({}));
}

function scoreRow(label, value, invert = false) {
  const row = el("div", "yhb-row");
  row.append(el("span", "yhb-label", label));
  if (value === null || value === undefined) {
    row.append(el("span", "yhb-score", "—"));
    return row;
  }
  const good = invert ? value <= 3 : value >= 7;
  const bad = invert ? value >= 7 : value <= 3;
  row.append(el("span", `yhb-score ${good ? "yhb-good" : bad ? "yhb-bad" : "yhb-mid"}`, `${value}/10`));
  return row;
}

// "Jump to the good part": links that open the video at the right moment.
function momentLinks(moments, videoId) {
  if (!moments || !videoId) return null;
  const box = el("div", "yhb-moments");
  const link = (seconds, icon, label, detail) => {
    const a = document.createElement("a");
    a.className = "yhb-moment";
    a.href = `/watch?v=${encodeURIComponent(videoId)}&t=${Math.floor(seconds)}s`;
    a.append(el("span", "yhb-moment-icon", icon), el("span", "yhb-moment-text", label));
    if (detail) a.append(el("span", "yhb-moment-detail", detail));
    return a;
  };
  if (moments.answerAt !== null && moments.answerAt !== undefined) {
    box.append(link(moments.answerAt, "▶", `Answer at ${formatTime(moments.answerAt)}`, moments.answerLabel));
  }
  if (moments.introEnds !== null && moments.introEnds !== undefined) {
    box.append(link(moments.introEnds, "⏭", `Skip intro, starts at ${formatTime(moments.introEnds)}`));
  }
  return box.childElementCount ? box : null;
}

// 👍 / 👎: saved on this computer. They build a personal test set for checking Skim's accuracy.
function feedbackRow(result) {
  const videoId = activeVideoId;
  const query = getSearchQuery();
  const row = el("div", "yhb-feedback");
  row.append(el("span", "", "Was this right?"));
  for (const [vote, icon, label] of [["up", "👍", "Yes, this was right"], ["down", "👎", "No, this was wrong"]]) {
    const button = el("button", "yhb-vote", icon);
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", () => {
      try {
        chrome.runtime.sendMessage({
          type: "feedback",
          entry: {
            videoId, query, vote, at: Date.now(),
            match: result.match_score, clickbait: result.clickbait_score, filler: result.filler_score,
            promotion: result.promotion, verdict: result.verdict, engine: result.engine
          }
        }).catch(() => {});
      } catch {
        // stale tab
      }
      row.replaceChildren(el("span", "yhb-thanks", vote === "up" ? "Thanks! Noted." : "Thanks. Noted for tuning."));
    });
    row.append(button);
  }
  return row;
}

// "Report a problem": opens a pre-filled GitHub issue the user reviews before posting.
// It includes technical details only: never the API key, search words or browsing history.
const ISSUES_URL = "https://github.com/josh-dox/Skim/issues/new";

function problemReportUrl(extra = {}) {
  let version = "?";
  try {
    version = chrome.runtime.getManifest().version;
  } catch {
    // stale tab
  }
  const chrome_ = navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] || "?";
  const lines = [
    "**What happened?**",
    "<!-- Describe what you saw and what you expected. A screenshot helps. -->",
    "",
    "",
    "**Details** (filled in by Skim; edit anything you don't want to share)",
    `- Skim: v${version}`,
    `- Chrome: ${chrome_}`,
    `- Page type: ${pageType()}`,
    `- Videos found: ${document.querySelectorAll("[data-skim-seen]").length}, read: ${health.read}, without transcript: ${health.noTranscript}, errors: ${health.errors}`,
    ...Object.entries(extra).filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`),
    health.lastError ? `- Last error: ${health.lastError}` : ""
  ].filter((line) => line !== null);
  return `${ISSUES_URL}?title=${encodeURIComponent("Problem: ")}&body=${encodeURIComponent(lines.join("\n"))}`;
}

function reportLink(result) {
  const a = document.createElement("a");
  a.className = "yhb-report";
  a.textContent = "Report a problem";
  a.target = "_blank";
  a.rel = "noopener";
  a.href = problemReportUrl({
    "Video": activeVideoId ? `https://www.youtube.com/watch?v=${activeVideoId}` : "",
    "Engine": result.engine,
    "Transcript": result.hadTranscript === false ? `not found (${result.transcriptFailures || "no details"})` : `read via ${result.transcriptSource || "?"}`
  });
  return a;
}

function renderResult(result) {
  const nodes = [panelHeader(result.engine || "")];
  if (result.verdict) nodes.push(el("div", "yhb-verdict", result.verdict));
  nodes.push(el("p", "yhb-summary", result.summary || "No summary available."));
  const moments = momentLinks(result.moments, activeVideoId);
  if (moments) nodes.push(moments);

  const scores = el("div", "yhb-scores");
  if (result.match_score !== null && result.match_score !== undefined) {
    scores.append(scoreRow("Matches your search", result.match_score));
  }
  scores.append(scoreRow("Clickbait", result.clickbait_score, true));
  scores.append(scoreRow("Filler", result.filler_score, true));
  nodes.push(scores);
  if (result.reason) nodes.push(el("p", "yhb-reason", result.reason));

  if (result.is_advertisement) {
    nodes.push(el("div", "yhb-note yhb-warn", `Looks like an ad or sales pitch${result.promo_note ? `: ${result.promo_note}` : "."}`));
  } else if (result.promotion === "self_promo") {
    nodes.push(el("div", "yhb-note", `Plugs the creator's own stuff${result.promo_note ? `: ${result.promo_note}` : "."}`));
  } else if (result.promotion === "sponsor_segment") {
    nodes.push(el("div", "yhb-note", `Has a sponsor segment${result.promo_note ? `: ${result.promo_note}` : "."}`));
  }
  if (result.hadTranscript === false) {
    nodes.push(el("div", "yhb-note", "No transcript found, so this is based on the title and description only."));
    if (showDiagnostics && result.transcriptFailures) nodes.push(el("div", "yhb-note yhb-debug", `Tried ${result.transcriptFailures}`));
  } else if (result.transcriptWords) {
    nodes.push(el("div", "yhb-note yhb-ok", `✓ Read the transcript (${result.transcriptWords.toLocaleString()} words, via ${result.transcriptSource})`));
  }
  nodes.push(feedbackRow(result));
  nodes.push(reportLink(result));
  if (showDiagnostics) {
    nodes.push(el("div", "yhb-note yhb-debug", result.cached ? "Remembered: shown instantly" : `Read in ${((result.elapsedMs || 0) / 1000).toFixed(1)}s`));
  }
  ensurePanel().replaceChildren(...nodes);
}

function hidePanel() {
  if (panel) panel.style.display = "none";
  activeVideoId = null;
}

// ---------- Hover ----------

async function handleHover(card) {
  if (!skimEnabled || isAd(card)) return;
  const videoId = getVideoId(card);
  if (!videoId || videoId === activeVideoId) return;
  activeVideoId = videoId;

  renderLoading(card);
  try {
    try {
      chrome.runtime.sendMessage({ type: "prioritize", videoId }).catch(() => {});
    } catch {
      // stale tab; getSummary below shows the refresh message
    }
    const result = await getSummary(videoId, getSearchQuery(), true);
    if (activeVideoId !== videoId) return; // user moved on while we waited
    if (result?.error) return renderError(result.error);
    renderResult(result);
    positionPanel();
  } catch (err) {
    if (activeVideoId === videoId) {
      renderError(err.message || "Something went wrong.");
      positionPanel();
    }
  }
}

document.addEventListener("mouseover", (event) => {
  // Hovering over the panel itself shouldn't close it.
  if (panel && panel.contains(event.target)) {
    clearTimeout(hoverTimer);
    return;
  }

  const card = event.target.closest(CARD_SELECTORS);
  if (card === currentCard) return;

  clearTimeout(hoverTimer);
  currentCard = card;

  if (!card) {
    hoverTimer = setTimeout(hidePanel, 250);
    return;
  }
  hoverTimer = setTimeout(() => handleHover(card), HOVER_DELAY_MS);
});

window.addEventListener("scroll", hidePanel, { passive: true });
