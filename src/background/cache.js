/**
 * Where summaries are remembered, and the size limits for what the AI reads.
 */

const CACHE_PREFIX = "skim:v8:";
const TRANSCRIPT_BUDGETS = [6000, 3500, 2000]; // on-device model
const GEMINI_BUDGET = 20000; // cloud model has room for much more // characters; shrink and retry if the model's context is full
const inFlight = new Map(); // avoids duplicate work if you hover the same video twice quickly

function cacheKey(videoId, query) {
  return `${CACHE_PREFIX}${videoId}:${query.trim().toLowerCase()}`;
}
