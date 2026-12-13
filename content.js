// content.js — runs on youtube.com.
// Watches for hovers over video cards, gathers the video's details and
// transcript, asks the background worker for a summary, and shows a panel.

const HOVER_DELAY_MS = 600; // wait this long before fetching, so quick mouse passes don't cost anything
const MAX_TRANSCRIPT_CHARS = 12000; // the on-device model has a small context window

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

// Pulls the player data out of the watch page HTML (same origin, so no CORS issues).
function extractPlayerResponse(html) {
  const match = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\})\s*;\s*(?:var\s|<\/script>)/s);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

async function fetchTranscript(player) {
  const tracks =
    player?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  if (!tracks.length) return "";

  // Prefer English, then anything else.
  const track =
    tracks.find((t) => t.languageCode?.startsWith("en")) || tracks[0];

  try {
    const res = await fetch(track.baseUrl + "&fmt=json3");
    if (!res.ok) return "";
    const text = await res.text();
    if (!text) return "";
    const data = JSON.parse(text);
    return (data.events || [])
      .flatMap((e) => e.segs || [])
      .map((s) => s.utf8)
      .join("")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_TRANSCRIPT_CHARS);
  } catch {
    return "";
  }
}

async function fetchVideoData(videoId) {
  const res = await fetch(`/watch?v=${encodeURIComponent(videoId)}`, {
    credentials: "include"
  });
  const html = await res.text();
  const player = extractPlayerResponse(html);
  if (!player) throw new Error("Couldn't read this video's page.");

  const details = player.videoDetails || {};
  const transcript = await fetchTranscript(player);

  return {
    title: details.title || "",
    channel: details.author || "",
    lengthSeconds: Number(details.lengthSeconds || 0),
    description: (details.shortDescription || "").slice(0, 3000),
    transcript
  };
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
  const p = ensurePanel();
  p.replaceChildren(el("div", "yhb-error", message));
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
  row.append(
    el("span", `yhb-score ${good ? "yhb-good" : bad ? "yhb-bad" : "yhb-mid"}`, `${value}/10`)
  );
  return row;
}

function renderResult(result, hadTranscript) {
  const p = ensurePanel();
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

  if (!hadTranscript) {
    nodes.push(el("div", "yhb-note", "No transcript found, so this is based on the title and description only."));
  }
  if (result.cached) nodes.push(el("div", "yhb-note", "Cached result"));

  p.replaceChildren(...nodes);
}

function hidePanel() {
  if (panel) panel.style.display = "none";
  activeVideoId = null;
}

// ---------- Main flow ----------

async function handleHover(card) {
  const videoId = getVideoId(card);
  if (!videoId || videoId === activeVideoId) return;
  activeVideoId = videoId;

  renderLoading(card);

  try {
    const query = getSearchQuery();
    const response = await chrome.runtime.sendMessage({
      type: "summarize",
      videoId,
      query,
      // The background checks its cache first; we only fetch page data if needed.
      needData: true
    });

    let result = response;
    let hadTranscript = true;

    if (response?.needsData) {
      const data = await fetchVideoData(videoId);
      hadTranscript = Boolean(data.transcript);
      if (activeVideoId !== videoId) return; // user moved on
      result = await chrome.runtime.sendMessage({
        type: "summarize",
        videoId,
        query,
        data
      });
    }

    if (activeVideoId !== videoId) return; // user moved on while we waited
    if (result?.error) return renderError(result.error);
    renderResult(result, result.hadTranscript ?? hadTranscript);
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
