/**
 * Page health: what Skim has managed on the current page.
 *
 * The toolbar pop-up asks for these numbers to show "Working: 8 videos read", or to warn when
 * YouTube's layout has changed and no videos can be found.
 */

const health = {
  cards: 0,
  read: 0,
  noTranscript: 0,
  errors: 0,
  lastError: "",
  startedAt: Date.now(),
};

function pageType() {
  const path = location.pathname;
  if (path === "/results") return "search";
  if (path === "/") return "home";
  if (path === "/watch") return "watch";
  if (path.startsWith("/shorts")) return "shorts";
  if (path.startsWith("/@") || path.startsWith("/channel") || path.startsWith("/c/"))
    return "channel";
  if (path.startsWith("/playlist")) return "playlist";
  if (path.startsWith("/feed")) return "feed";
  return "other";
}

function resetHealth() {
  Object.assign(health, {
    cards: 0,
    read: 0,
    noTranscript: 0,
    errors: 0,
    lastError: "",
    startedAt: Date.now(),
  });
}

// The pop-up asks the open YouTube tab how things are going.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "skim-status") return;
  sendResponse({
    ...health,
    cards: document.querySelectorAll("[data-skim-seen]").length,
    pageType: pageType(),
    secondsOnPage: Math.round((Date.now() - health.startedAt) / 1000),
    enabled: skimEnabled,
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
