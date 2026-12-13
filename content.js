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

getSettings().then((settings) => {
  prefetchEnabled = settings.prefetch && settings.prefetchCount > 0;
  PREFETCH_LIMIT = settings.prefetchCount;
  HOVER_DELAY_MS = settings.hoverDelay;
  panelSide = settings.panelSide;
  showDiagnostics = settings.showDiagnostics;
  showBadges = settings.showBadges;
  if (settings.engine === "gemini") MAX_TRANSCRIPT_CHARS = 20000; // cloud model reads more, still fast
  if (prefetchEnabled) observeCards();
});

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
function parseTimedTextXml(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const nodes = [...doc.querySelectorAll("text, p")];
  const decoder = document.createElement("textarea");
  return cleanText(
    nodes
      .map((n) => {
        decoder.innerHTML = n.textContent; // decodes leftover entities like &#39;
        return decoder.value;
      })
      .join(" ")
  );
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
  const text = parseTimedTextXml(xml);
  if (!text) throw new Error("no text in captions");
  return text;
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
  const text = cleanText(
    findAll(data, "transcriptSegmentRenderer")
      .map((seg) => (seg.snippet?.runs || []).map((r) => r.text).join(""))
      .join(" ")
  );
  if (!text) throw new Error("empty transcript");
  return text;
}

// Method 3: the web player's caption link (often blocked now).
async function transcriptFromCaptions(player) {
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  if (!tracks.length) throw new Error("no caption tracks");
  const res = await fetch(pickTrack(tracks).baseUrl + "&fmt=json3");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.text();
  if (!body) throw new Error("empty (blocked)");
  const text = cleanText(
    (JSON.parse(body).events || [])
      .flatMap((e) => e.segs || [])
      .map((s) => s.utf8)
      .join("")
  );
  if (!text) throw new Error("no text");
  return text;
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
      const text = await method();
      console.debug(`[Skim] transcript via ${name} for ${videoId}`);
      return { text, source: name, failures };
    } catch (err) {
      failures.push(`${name}: ${err.message}`);
    }
  }
  console.debug(`[Skim] no transcript for ${videoId}`, failures);
  return { text: "", source: null, failures };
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
  const { text: transcript, source, failures } = await fetchTranscript(videoId, appPlayer, getWatchPage);

  return {
    title: details.title || "",
    channel: details.author || "",
    lengthSeconds: Number(details.lengthSeconds || 0),
    description: (details.shortDescription || "").slice(0, 1500),
    transcript: sampleText(transcript, MAX_TRANSCRIPT_CHARS),
    transcriptWords: transcript ? transcript.split(" ").length : 0,
    transcriptSource: source,
    transcriptFailures: failures.join("; "),
    usedWatchPage: Boolean(watchPage)
  };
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
    if (result && !result.error && !result.needsData) badgeCards(videoId, result);
    else clearPendingBadges(videoId);
  }).catch(() => clearPendingBadges(videoId));
  job.finally(() => pending.delete(key));
  return job;
}

// ---------- Pre-loading visible videos ----------

const queue = [];
let queued = new Set();
let workers = 0;

function enqueue(videoId) {
  if (!videoId || queued.has(videoId) || queued.size >= PREFETCH_LIMIT) return;
  queued.add(videoId);
  queue.push(videoId);
  pump();
}

function pump() {
  while (workers < PREFETCH_CONCURRENCY && queue.length) {
    const videoId = queue.shift();
    workers++;
    getSummary(videoId, getSearchQuery())
      .catch(() => {}) // hovering will show any error
      .finally(() => {
        workers--;
        pump();
      });
  }
}

// ---------- Badges: a small chip on each thumbnail once its summary is ready ----------

function badgeInfo(result) {
  if (result.is_advertisement) return { text: "Ad", level: "bad" };
  if (result.match_score !== null && result.match_score !== undefined) {
    const v = result.match_score;
    return { text: `${v}/10 match`, level: v >= 7 ? "good" : v <= 3 ? "bad" : "mid" };
  }
  const v = result.clickbait_score ?? 5;
  return { text: v >= 7 ? "Clickbait" : v <= 3 ? "Legit" : "So-so", level: v <= 3 ? "good" : v >= 7 ? "bad" : "mid" };
}

function badgeCards(videoId, result) {
  if (!showBadges) return;
  const { text, level } = badgeInfo(result);
  for (const card of document.querySelectorAll(CARD_SELECTORS)) {
    if (getVideoId(card) !== videoId) continue;
    const host = card.querySelector("ytd-thumbnail, a#thumbnail, yt-thumbnail-view-model, a[href*='/watch']") || card;
    let badge = host.querySelector(":scope > .skim-badge");
    if (!badge) {
      badge = document.createElement("div");
      badge.className = "skim-badge";
      if (getComputedStyle(host).position === "static") host.style.position = "relative";
      host.appendChild(badge);
    }
    badge.dataset.video = videoId;
    badge.dataset.level = level;
    badge.textContent = text;
  }
}

// If a summary failed, don't leave a "Reading…" chip spinning forever.
function clearPendingBadges(videoId) {
  for (const badge of document.querySelectorAll(`.skim-badge[data-level="pending"][data-video="${CSS.escape(videoId)}"]`)) {
    badge.remove();
  }
}

// YouTube re-uses card elements; drop badges that now sit on a different video.
function clearStaleBadges() {
  for (const badge of document.querySelectorAll(".skim-badge")) {
    const card = badge.closest(CARD_SELECTORS);
    if (!card || getVideoId(card) !== badge.dataset.video) badge.remove();
  }
}

// Every so often, look for videos on (or just below) the screen and queue them, top to bottom.
// A steady scan works on YouTube, whose page never stops changing, where "wait until quiet" never fires.
function isNearViewport(card) {
  const r = card.getBoundingClientRect();
  return r.height > 0 && r.bottom > -100 && r.top < window.innerHeight + 300;
}

function observeCards() {
  if (!extensionAlive()) return; // stop quietly on a stale tab
  clearStaleBadges();
  if (!prefetchEnabled || queued.size >= PREFETCH_LIMIT) return;
  for (const card of document.querySelectorAll(CARD_SELECTORS)) {
    if (queued.size >= PREFETCH_LIMIT) break;
    if (!isNearViewport(card) || isAd(card)) continue;
    const videoId = getVideoId(card);
    if (videoId && !queued.has(videoId)) {
      markQueued(card, videoId);
      enqueue(videoId);
    }
  }
}

// A grey "Reading…" chip while a video waits or is being summarized.
function markQueued(card, videoId) {
  if (!showBadges) return;
  const host = card.querySelector("ytd-thumbnail, a#thumbnail, yt-thumbnail-view-model, a[href*='/watch']") || card;
  if (host.querySelector(":scope > .skim-badge")) return;
  const badge = document.createElement("div");
  badge.className = "skim-badge";
  badge.dataset.video = videoId;
  badge.dataset.level = "pending";
  badge.textContent = "Reading…";
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  host.appendChild(badge);
}

let lastScan = 0;
let scanTimer = null;
function scheduleScan() {
  const wait = Math.max(0, 500 - (Date.now() - lastScan)); // at most twice a second
  if (scanTimer) return;
  scanTimer = setTimeout(() => {
    scanTimer = null;
    lastScan = Date.now();
    observeCards();
  }, wait);
}

new MutationObserver(scheduleScan).observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener("scroll", scheduleScan, { passive: true });
setInterval(observeCards, 2000); // safety net

// YouTube is a single-page app: reset the pre-load budget when the page changes.
document.addEventListener("yt-navigate-finish", () => {
  queue.length = 0;
  queued = new Set();
  hidePanel();
  setTimeout(observeCards, 500);
});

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
  logo.src = chrome.runtime.getURL("icons/icon32.png");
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
  ensurePanel().replaceChildren(panelHeader(), el("div", "yhb-error", message));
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

function renderResult(result) {
  const nodes = [panelHeader(result.engine || "")];
  if (result.verdict) nodes.push(el("div", "yhb-verdict", result.verdict));
  nodes.push(el("p", "yhb-summary", result.summary || "No summary available."));

  const scores = el("div", "yhb-scores");
  if (result.match_score !== null && result.match_score !== undefined) {
    scores.append(scoreRow("Matches your search", result.match_score));
  }
  scores.append(scoreRow("Clickbait", result.clickbait_score, true));
  scores.append(scoreRow("Filler", result.filler_score, true));
  nodes.push(scores);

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
  ensurePanel().replaceChildren(...nodes);
}

function hidePanel() {
  if (panel) panel.style.display = "none";
  activeVideoId = null;
}

// ---------- Hover ----------

async function handleHover(card) {
  if (isAd(card)) return;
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
