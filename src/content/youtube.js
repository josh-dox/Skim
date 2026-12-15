/**
 * Helpers for reading YouTube pages: video cards, video IDs, ads, and the JSON YouTube embeds in
 * its HTML.
 */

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
  "[class*='badge-style-type-ad']",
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
