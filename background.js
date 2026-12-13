// background.js — the extension's service worker.
// Holds the cache and makes the AI calls, so the API key never touches the YouTube page.

const DEFAULT_MODEL = "claude-haiku-5-5";
const CACHE_PREFIX = "yhb:v1:";
const inFlight = new Map(); // avoids duplicate calls if you hover the same video twice quickly

function cacheKey(videoId, query) {
  return `${CACHE_PREFIX}${videoId}:${query.trim().toLowerCase()}`;
}

function buildPrompt(data, query) {
  const minutes = Math.round((data.lengthSeconds || 0) / 60);
  const source = data.transcript
    ? `TRANSCRIPT:\n${data.transcript}`
    : `NO TRANSCRIPT AVAILABLE. Judge from the title and description only, and be cautious.`;

  return `You help people decide whether a YouTube video is worth watching before they click.

${query ? `The viewer searched for: "${query}"` : "The viewer did not search for anything specific."}

TITLE: ${data.title}
CHANNEL: ${data.channel}
LENGTH: about ${minutes} minutes
DESCRIPTION:
${data.description}

${source}

Reply with ONLY a JSON object, no other text, in exactly this shape:
{
  "verdict": "a punchy 3-8 word verdict, e.g. 'Solid, practical, gets to the point'",
  "summary": "2-3 sentences on what the video actually covers and any concrete takeaways",
  "match_score": ${query ? "0-10, how well the video answers the viewer's search" : "null"},
  "clickbait_score": "0-10, how much the title overpromises compared with the content (10 = pure bait)",
  "filler_score": "0-10, how much of the video is intro, sponsor reads, padding or repetition (10 = mostly filler)"
}
Scores must be integers (or null where stated). Be honest and specific.`;
}

function parseModelJson(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("The model didn't return a readable answer.");
  const obj = JSON.parse(match[0]);
  const toScore = (v) => (v === null || v === undefined || v === "" ? null : Math.max(0, Math.min(10, Math.round(Number(v)))));
  return {
    verdict: String(obj.verdict || ""),
    summary: String(obj.summary || ""),
    match_score: toScore(obj.match_score),
    clickbait_score: toScore(obj.clickbait_score),
    filler_score: toScore(obj.filler_score)
  };
}

async function callModel(prompt) {
  const { apiKey, model } = await chrome.storage.sync.get(["apiKey", "model"]);
  if (!apiKey) {
    throw new Error("Add your Anthropic API key in the extension's options page first.");
  }

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      // Required for calls from a browser context. Fine for personal use;
      // for a real product, move this call to your own backend (see README).
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify({
      model: model || DEFAULT_MODEL,
      max_tokens: 500,
      messages: [{ role: "user", content: prompt }]
    })
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API error ${res.status}: ${body.slice(0, 200)}`);
  }

  const json = await res.json();
  const text = (json.content || []).map((c) => c.text || "").join("");
  return parseModelJson(text);
}

async function summarize({ videoId, query = "", data }) {
  const key = cacheKey(videoId, query);

  const cached = (await chrome.storage.local.get(key))[key];
  if (cached) return { ...cached, cached: true };

  // First pass from the content script: no data yet, so ask it to fetch some.
  if (!data) return { needsData: true };

  if (inFlight.has(key)) return inFlight.get(key);

  const job = (async () => {
    const result = await callModel(buildPrompt(data, query));
    const stored = { ...result, hadTranscript: Boolean(data.transcript), savedAt: Date.now() };
    await chrome.storage.local.set({ [key]: stored });
    return stored;
  })();

  inFlight.set(key, job);
  try {
    return await job;
  } finally {
    inFlight.delete(key);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "summarize") return;
  summarize(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ error: err.message || String(err) }));
  return true; // keep the message channel open for the async reply
});

// Clicking the toolbar icon opens settings.
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
