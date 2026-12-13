// background.js — the extension's service worker.
// Holds the cache and runs the on-device AI, either directly or through an offscreen document.

importScripts("ai.js");

const CACHE_PREFIX = "skim:v4:";
const TRANSCRIPT_BUDGETS = [6000, 3500, 2000]; // characters; shrink and retry if the model's context is full
const inFlight = new Map(); // avoids duplicate work if you hover the same video twice quickly

function cacheKey(videoId, query) {
  return `${CACHE_PREFIX}${videoId}:${query.trim().toLowerCase()}`;
}

function buildPrompt(data, query, maxTranscriptChars) {
  const minutes = Math.round((data.lengthSeconds || 0) / 60);
  const transcript = (data.transcript || "").slice(0, maxTranscriptChars);
  const source = transcript
    ? `TRANSCRIPT (may be cut short):\n${transcript}`
    : "NO TRANSCRIPT AVAILABLE. Judge from the title and description only, and be cautious.";

  return `${query ? `The viewer searched for: "${query}"` : "The viewer did not search for anything specific."}

TITLE: ${data.title}
CHANNEL: ${data.channel}
LENGTH: about ${minutes} minutes
DESCRIPTION:
${(data.description || "").slice(0, 800)}

${source}

Give:
- verdict: a punchy 3-8 word verdict, e.g. "Solid, practical, gets to the point"
- summary: 2 short sentences on what the video actually covers and any concrete takeaways
${query ? "- match_score: 0-10, how well the video answers the viewer's search\n" : ""}- clickbait_score: 0-10, how much the title overpromises compared with the content (10 = pure bait)
- filler_score: 0-10, how much of the video is intro, sponsor reads, padding or repetition (10 = mostly filler)`;
}

function parseResult(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("The AI didn't return a readable answer.");
  const obj = JSON.parse(match[0]);
  const toScore = (v) =>
    v === null || v === undefined || v === "" || Number.isNaN(Number(v))
      ? null
      : Math.max(0, Math.min(10, Math.round(Number(v))));
  return {
    verdict: String(obj.verdict || ""),
    summary: String(obj.summary || ""),
    match_score: toScore(obj.match_score),
    clickbait_score: toScore(obj.clickbait_score),
    filler_score: toScore(obj.filler_score)
  };
}

// ---------- Running the model ----------
// The Prompt API isn't guaranteed in service workers, so fall back to an offscreen document
// (a hidden extension page) when it's missing here.

let creatingOffscreen = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      reasons: ["DOM_PARSER"],
      justification: "Runs Chrome's built-in on-device AI (Prompt API), which isn't available in the service worker."
    })
    .finally(() => (creatingOffscreen = null));
  await creatingOffscreen;
}

async function runModel(prompt, hasQuery) {
  if (hasBuiltInAI()) {
    return promptOnDevice(prompt, hasQuery);
  }
  await ensureOffscreen();
  const reply = await chrome.runtime.sendMessage({ target: "offscreen", type: "prompt", prompt, hasQuery });
  if (!reply) throw new Error("The on-device AI didn't respond.");
  if (reply.error) {
    const err = new Error(reply.error);
    err.name = reply.name || "Error";
    throw err;
  }
  return reply.text;
}

// The on-device model works best one prompt at a time, so prompts wait in a queue.
// Whatever the user is hovering over goes to the front.
const modelQueue = [];
let modelBusy = false;

function enqueueModel(videoId, priority, task) {
  return new Promise((resolve, reject) => {
    const item = { videoId, task, resolve, reject };
    priority ? modelQueue.unshift(item) : modelQueue.push(item);
    drainModelQueue();
  });
}

function prioritize(videoId) {
  const i = modelQueue.findIndex((item) => item.videoId === videoId);
  if (i > 0) modelQueue.unshift(...modelQueue.splice(i, 1));
}

async function drainModelQueue() {
  if (modelBusy) return;
  modelBusy = true;
  while (modelQueue.length) {
    const item = modelQueue.shift();
    try {
      item.resolve(await item.task());
    } catch (err) {
      item.reject(err);
    }
  }
  modelBusy = false;
}

async function summarizeWithRetries(data, query) {
  let lastError;
  for (const budget of TRANSCRIPT_BUDGETS) {
    try {
      const text = await runModel(buildPrompt(data, query, budget), Boolean(query));
      return parseResult(text);
    } catch (err) {
      lastError = err;
      // Too much text for the small on-device model: try again with less transcript.
      if (err.name === "QuotaExceededError") continue;
      throw err;
    }
  }
  throw lastError;
}

// ---------- Messages from the content script ----------

async function summarize({ videoId, query = "", data, priority = false }) {
  const key = cacheKey(videoId, query);

  const cached = (await chrome.storage.local.get(key))[key];
  if (cached) return { ...cached, cached: true };

  // First pass from the content script: no data yet, so ask it to fetch some.
  if (!data) return { needsData: true };

  if (inFlight.has(key)) return inFlight.get(key);

  const job = (async () => {
    const result = await enqueueModel(videoId, priority, () => summarizeWithRetries(data, query));
    const stored = { ...result, hadTranscript: Boolean(data.transcript), transcriptWords: data.transcriptWords || 0, transcriptSource: data.transcriptSource || null, transcriptFailures: data.transcriptFailures || "", savedAt: Date.now() };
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
  if (message?.type === "prioritize") {
    prioritize(message.videoId);
    return;
  }
  if (message?.type !== "summarize") return;
  summarize(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ error: err.message || String(err) }));
  return true; // keep the message channel open for the async reply
});

// Clicking the toolbar icon opens settings.
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
