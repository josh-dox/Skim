// content.js — runs on youtube.com.
// Watches for hovers over video cards, gathers the video's details and transcript,
// asks the background worker for a summary, and shows a panel.
// To feel instant, it also pre-loads summaries for the first few videos on screen.

const HOVER_DELAY_MS = 350; // short pause so quick mouse passes don't trigger anything
const MAX_TRANSCRIPT_CHARS = 6000; // smaller input = much faster on-device model
const PREFETCH_LIMIT = 8; // how many on-screen videos to pre-load per page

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

chrome.storage.sync.get({ prefetch: true }).then(({ prefetch }) => {
  prefetchEnabled = prefetch;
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

// Method 1: YouTube's own transcript panel API (what the "Show transcript" button uses).
async function transcriptFromPanel(initialData, clientVersion) {
  const params = findAll(initialData, "getTranscriptEndpoint")[0]?.params;
  if (!params) return "";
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
  if (!res.ok) return "";
  const data = await res.json();
  return cleanText(
    findAll(data, "transcriptSegmentRenderer")
      .map((seg) => (seg.snippet?.runs || []).map((r) => r.text).join(""))
      .join(" ")
  );
}

// Method 2: the caption track URL from the player data (often blocked now, kept as a fallback).
async function transcriptFromCaptions(player) {
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  if (!tracks.length) return "";
  const track = tracks.find((t) => t.languageCode?.startsWith("en")) || tracks[0];
  const res = await fetch(track.baseUrl + "&fmt=json3");
  if (!res.ok) return "";
  const text = await res.text();
  if (!text) return "";
  const data = JSON.parse(text);
  return cleanText(
    (data.events || [])
      .flatMap((e) => e.segs || [])
      .map((s) => s.utf8)
      .join("")
  );
}

async function fetchTranscript(initialData, player, clientVersion) {
  for (const method of [
    () => transcriptFromPanel(initialData, clientVersion),
    () => transcriptFromCaptions(player)
  ]) {
    try {
      const text = await method();
      if (text) return text;
    } catch {
      // try the next method
    }
  }
  return "";
}

async function fetchVideoData(videoId) {
  const res = await fetch(`/watch?v=${encodeURIComponent(videoId)}`, { credentials: "include" });
  const html = await res.text();
  const player = extractJson(html, "ytInitialPlayerResponse =");
  if (!player) throw new Error("Couldn't read this video's page.");
  const initialData = extractJson(html, "ytInitialData =");
  const clientVersion =
    html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || "2.20250101.00.00";

  const details = player.videoDetails || {};
  const transcript = await fetchTranscript(initialData, player, clientVersion);

  return {
    title: details.title || "",
    channel: details.author || "",
    lengthSeconds: Number(details.lengthSeconds || 0),
    description: (details.shortDescription || "").slice(0, 1500),
    transcript: sampleText(transcript, MAX_TRANSCRIPT_CHARS),
    transcriptWords: transcript ? transcript.split(" ").length : 0
  };
}

// ---------- Getting a summary (shared by hover and pre-loading) ----------

const pending = new Map(); // videoId+query -> promise, so hover can join a pre-load already running

function getSummary(videoId, query) {
  const key = `${videoId}|${query}`;
  if (pending.has(key)) return pending.get(key);

  const job = (async () => {
    let result = await chrome.runtime.sendMessage({ type: "summarize", videoId, query });
    if (result?.needsData) {
      const data = await fetchVideoData(videoId);
      result = await chrome.runtime.sendMessage({ type: "summarize", videoId, query, data });
    }
    return result;
  })();

  pending.set(key, job);
  job.finally(() => pending.delete(key));
  return job;
}

// ---------- Pre-loading visible videos ----------

const queue = [];
let queued = new Set();
let pumping = false;

function enqueue(videoId) {
  if (!videoId || queued.has(videoId) || queued.size >= PREFETCH_LIMIT) return;
  queued.add(videoId);
  queue.push(videoId);
  pump();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  while (queue.length) {
    const videoId = queue.shift();
    try {
      await getSummary(videoId, getSearchQuery());
    } catch {
      // ignore; hovering will show any error
    }
  }
  pumping = false;
}

const visibility = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) enqueue(getVideoId(entry.target));
    }
  },
  { rootMargin: "100px" }
);

function observeCards() {
  if (!prefetchEnabled) return;
  for (const card of document.querySelectorAll(CARD_SELECTORS)) {
    if (!card.dataset.skimObserved) {
      card.dataset.skimObserved = "1";
      visibility.observe(card);
    }
  }
}

let observeTimer = null;
new MutationObserver(() => {
  clearTimeout(observeTimer);
  observeTimer = setTimeout(observeCards, 300);
}).observe(document.documentElement, { childList: true, subtree: true });

// YouTube is a single-page app: reset the pre-load budget when the page changes.
document.addEventListener("yt-navigate-finish", () => {
  queue.length = 0;
  queued = new Set();
  hidePanel();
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

function positionPanel(card) {
  const p = ensurePanel();
  const rect = card.getBoundingClientRect();
  const width = 320;
  const gap = 12;

  let left = rect.right + gap;
  if (left + width > window.innerWidth - 8) left = rect.left - width - gap;
  if (left < 8) left = Math.max(8, window.innerWidth - width - 8);

  let top = Math.max(8, rect.top);
  if (top + 260 > window.innerHeight) top = Math.max(8, window.innerHeight - 268);

  p.style.left = `${left}px`;
  p.style.top = `${top}px`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // textContent = no HTML injection from model output
  return node;
}

function renderLoading(card) {
  const p = ensurePanel();
  p.replaceChildren(el("div", "yhb-loading", "Reading the video…"));
  positionPanel(card);
  p.style.display = "block";
}

function renderError(message) {
  ensurePanel().replaceChildren(el("div", "yhb-error", message));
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
  const nodes = [];
  if (result.verdict) nodes.push(el("div", "yhb-verdict", result.verdict));
  nodes.push(el("p", "yhb-summary", result.summary || "No summary available."));

  const scores = el("div", "yhb-scores");
  if (result.match_score !== null && result.match_score !== undefined) {
    scores.append(scoreRow("Matches your search", result.match_score));
  }
  scores.append(scoreRow("Clickbait", result.clickbait_score, true));
  scores.append(scoreRow("Filler", result.filler_score, true));
  nodes.push(scores);

  if (result.hadTranscript === false) {
    nodes.push(el("div", "yhb-note", "No transcript found, so this is based on the title and description only."));
  } else if (result.transcriptWords) {
    nodes.push(el("div", "yhb-note yhb-ok", `✓ Read the transcript (${result.transcriptWords.toLocaleString()} words)`));
  }
  ensurePanel().replaceChildren(...nodes);
}

function hidePanel() {
  if (panel) panel.style.display = "none";
  activeVideoId = null;
}

// ---------- Hover ----------

async function handleHover(card) {
  const videoId = getVideoId(card);
  if (!videoId || videoId === activeVideoId) return;
  activeVideoId = videoId;

  renderLoading(card);
  try {
    const result = await getSummary(videoId, getSearchQuery());
    if (activeVideoId !== videoId) return; // user moved on while we waited
    if (result?.error) return renderError(result.error);
    renderResult(result);
  } catch (err) {
    if (activeVideoId === videoId) renderError(err.message || "Something went wrong.");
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
