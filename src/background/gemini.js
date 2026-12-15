/**
 * Gemini Flash: request pacing, slow-down handling and choosing the engine.
 */

// The free tier allows a limited number of requests per minute. Instead of firing requests in
// bursts, hitting the limit and falling back to the much slower on-device model, Skim spaces
// requests out under the limit. Whatever you're hovering goes to the front of the line.
// If Google still says "slow down", Skim waits as long as Google asks, then tries again.

const GEMINI_PARALLEL = 3;
const geminiLine = []; // { videoId, task, resolve, reject }
let geminiActive = 0;
let geminiStarts = []; // when recent requests started, for the per-minute pace
let geminiRestUntil = 0; // set when Google says "slow down"
let geminiTimer = null;
let geminiRpm = 15;

function scheduleGemini(videoId, priority, task) {
  return new Promise((resolve, reject) => {
    const item = { videoId, task, resolve, reject, priority };
    priority ? geminiLine.unshift(item) : geminiLine.push(item);
    pumpGemini();
  });
}

function pumpGemini() {
  while (geminiActive < GEMINI_PARALLEL && geminiLine.length) {
    const now = Date.now();
    geminiStarts = geminiStarts.filter((t) => now - t < 60000);
    // Pre-loading may only use part of each minute's allowance; the rest is kept for hovers.
    const reserve = Math.max(1, Math.round(geminiRpm * 0.25));
    const allowance = geminiLine[0].priority ? geminiRpm : Math.max(1, geminiRpm - reserve);
    const paceWait =
      geminiStarts.length >= allowance
        ? geminiStarts[geminiStarts.length - allowance] + 60000 - now
        : 0;
    const wait = Math.max(paceWait, geminiRestUntil - now);
    if (wait > 0) {
      if (!geminiTimer)
        geminiTimer = setTimeout(() => {
          geminiTimer = null;
          pumpGemini();
        }, wait + 50);
      return;
    }
    const item = geminiLine.shift();
    geminiStarts.push(now);
    geminiActive++;
    item
      .task()
      .then(item.resolve, item.reject)
      .finally(() => {
        geminiActive--;
        pumpGemini();
      });
  }
}

// When today's Gemini quota is used up, use the on-device model until it resets.
const GEMINI_DAILY_REST_MS = 60 * 60 * 1000;

async function getEngine() {
  const { engine, geminiKey, geminiModel, geminiDailyCap, geminiRpm: rpm } = await getSettings();
  geminiRpm = Math.max(1, rpm || 15);
  if (engine !== "gemini" || !geminiKey) return { name: "nano" };
  const { geminiPausedUntil = 0 } = await chrome.storage.local.get("geminiPausedUntil");
  if (Date.now() < geminiPausedUntil) return { name: "nano", paused: true };
  if (geminiDailyCap > 0 && (await geminiUsedToday()) >= geminiDailyCap)
    return { name: "nano", capped: true };
  return { name: "gemini", key: geminiKey, model: geminiModel };
}

// Gemini Flash: paced under the per-minute limit. A "slow down" reply means wait and retry
// (up to twice); only a used-up daily quota or a real error falls back to the on-device model.
async function summarizeWithGemini(engine, videoId, priority, req) {
  const prompt = req.prompt(req.budgets.gemini);
  for (let attempt = 0; ; attempt++) {
    try {
      const text = await scheduleGemini(videoId, priority || attempt > 0, () =>
        promptGemini(prompt, req.schema, engine.key, engine.model),
      );
      return { answers: parseAnswers(text), engine: "Gemini Flash" };
    } catch (err) {
      if (err.status !== 429 || err.daily || attempt >= 2) throw err;
      geminiRestUntil = Math.max(geminiRestUntil, Date.now() + err.retryAfterMs);
      console.info(
        `[Skim] Gemini asked to slow down; waiting ${Math.round(err.retryAfterMs / 1000)}s`,
      );
    }
  }
}

async function summarizeWithRetries(req) {
  let lastError;
  for (const budget of req.budgets.nano) {
    try {
      const text = await runModel(req.prompt(budget), req.schema);
      return { answers: parseAnswers(text), engine: "On-device" };
    } catch (err) {
      lastError = err;
      // Too much text for the small on-device model: try again with less transcript.
      if (err.name === "QuotaExceededError") continue;
      throw err;
    }
  }
  throw lastError;
}
