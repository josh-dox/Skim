/**
 * Pre-loading the videos on screen, so answers are ready before you hover.
 */

// The browser tells us which cards are on (or near) the screen, so Skim never has to scan or measure
// every card on a long page. Videos on screen are loaded a few at a time, top first, and keep
// loading as you scroll. Videos you scroll past before they start are dropped from the queue.

const PAGE_PREFETCH_CAP = 40; // never pre-load more than this many videos on one page
const ON_DEVICE_PAGE_CAP = 12; // fewer when the AI runs on this computer, to keep it light

// Nothing is pre-loaded in a tab you aren't looking at; it picks up when you come back.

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
  while (!document.hidden && workers < PREFETCH_CONCURRENCY && queue.length) {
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
  if (!prefetchEnabled || document.hidden || !extensionAlive()) return;
  const scrollCap = onDevice ? ON_DEVICE_PAGE_CAP : PAGE_PREFETCH_CAP;
  const pageCap = prefetchOnScroll ? scrollCap : PREFETCH_LIMIT;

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
  { rootMargin: "250px 0px 900px 0px" }, // about a screen below, so the next rows are ready before you reach them
);

// Only look at cards Skim hasn't seen before, so the work doesn't grow with the page.
const UNSEEN_CARDS = CARD_SELECTORS.split(", ")
  .map((sel) => `${sel}:not([data-skim-seen])`)
  .join(", ");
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

setInterval(() => !document.hidden && extensionAlive() && registerNewCards(), 3000); // cheap safety net: only touches new cards
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  pump();
  fill();
});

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
