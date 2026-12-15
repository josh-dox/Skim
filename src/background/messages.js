/**
 * Security and messaging.
 *
 * Only Skim's own YouTube script and pages may send messages here. Everything they send is
 * checked, typed and size-limited before use, and the YouTube script never receives the API key.
 */

// Local storage (which holds the Gemini key) is readable only by Skim's own pages and this
// background worker, never by the script running inside YouTube pages.
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});

// The YouTube script gets its settings from here instead, with the key removed.
async function settingsForPage() {
  const { geminiKey, ...rest } = await getSettings();
  return { ...rest, hasGeminiKey: Boolean(geminiKey) };
}

// Let open YouTube tabs know when a local-only setting (like consent) changes.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !(changes.consented || changes.geminiKey)) return;
  for (const tab of await chrome.tabs.query({ url: "https://www.youtube.com/*" }).catch(() => [])) {
    chrome.tabs.sendMessage(tab.id, { type: "skim-settings-changed" }).catch(() => {});
  }
});

// Messages are only accepted from Skim itself: its YouTube script or its own pages.
function trustedSender(sender) {
  if (sender.id !== chrome.runtime.id) return false;
  const url = sender.url || "";
  if (url.startsWith(chrome.runtime.getURL(""))) return true; // Skim's own pages, in a tab or not
  return Boolean(sender.tab) && /^https:\/\/www\.youtube\.com\//.test(url); // Skim's script on YouTube
}

const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
const text = (value, max) => String(value ?? "").slice(0, max);

// Everything from a web page is treated as untrusted: checked, typed and size-limited.
function cleanVideoData(data) {
  if (!data || typeof data !== "object") return undefined;
  return {
    title: text(data.title, 300),
    channel: text(data.channel, 120),
    lengthSeconds: Math.max(0, Math.min(86400 * 2, Number(data.lengthSeconds) || 0)),
    description: text(data.description, 3000),
    chapters: text(data.chapters, 4000),
    transcript: text(data.transcript, 25000),
    transcriptWords: Math.max(0, Number(data.transcriptWords) || 0),
    transcriptSource: text(data.transcriptSource, 20) || null,
    transcriptFailures: text(data.transcriptFailures, 500),
    usedWatchPage: Boolean(data.usedWatchPage),
  };
}

function cleanFeedback(entry) {
  if (!entry || !VIDEO_ID.test(entry.videoId) || !["up", "down"].includes(entry.vote)) return null;
  const score = (v) =>
    v === null || v === undefined ? null : Math.max(0, Math.min(10, Number(v) || 0));
  return {
    videoId: entry.videoId,
    query: text(entry.query, 200),
    vote: entry.vote,
    at: Date.now(),
    match: score(entry.match),
    clickbait: score(entry.clickbait),
    filler: score(entry.filler),
    promotion: text(entry.promotion, 20),
    verdict: text(entry.verdict, 120),
    engine: text(entry.engine, 80),
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!trustedSender(sender) || !message || typeof message !== "object") return;

  if (message.type === "get-settings") {
    settingsForPage().then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (message.type === "feedback") {
    const entry = cleanFeedback(message.entry);
    if (entry) saveFeedback(entry);
    return;
  }
  if (message.type === "prioritize") {
    if (VIDEO_ID.test(message.videoId)) prioritize(message.videoId);
    return;
  }
  if (message.type !== "summarize") return;
  if (!VIDEO_ID.test(message.videoId)) {
    sendResponse({ error: "That doesn't look like a YouTube video." });
    return;
  }
  summarize({
    videoId: message.videoId,
    query: text(message.query, 200),
    data: cleanVideoData(message.data),
    priority: Boolean(message.priority),
  })
    .then(sendResponse)
    .catch((err) => sendResponse({ error: err.message || String(err) }));
  return true; // keep the message channel open for the async reply
});
