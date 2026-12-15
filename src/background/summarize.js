/**
 * Summarising a video: remembered results first, then Gemini or the on-device model.
 */

async function summarize({ videoId, query = "", data, priority = false }) {
  const key = cacheKey(videoId, query);

  const { strictness, cacheDays } = await getSettings();
  const forDisplay = (stored) => ({
    ...stored,
    ...scoreAnswers(stored.answers, stored.meta, query, strictness),
  });

  const isFresh = (entry) =>
    entry?.answers && (cacheDays === 0 || Date.now() - entry.savedAt < cacheDays * 86400000);
  const vKey = videoKey(videoId);
  const { [key]: cached, [vKey]: knownVideo } = await chrome.storage.local.get([key, vKey]);
  if (isFresh(cached)) {
    bumpUsage("cached"); // a request saved
    return { ...forDisplay(cached), cached: true };
  }
  // No search on this page (home, sidebar, channel): any earlier summary of the video will do.
  if (!query && isFresh(knownVideo)) {
    bumpUsage("cached");
    return {
      ...forDisplay({ ...knownVideo, meta: { ...knownVideo.meta, coverage: 1 } }),
      cached: true,
    };
  }
  const known = query && isFresh(knownVideo) ? knownVideo.answers : null;

  // First pass from the content script: no data yet, so ask it to fetch some.
  if (!data) return { needsData: true };

  if (inFlight.has(key)) return inFlight.get(key);

  const job = (async () => {
    const started = Date.now();
    const engine = await getEngine();
    const req = makeRequest(data, query, known);
    let result;
    if (engine.name === "gemini") {
      try {
        result = await summarizeWithGemini(engine, videoId, priority, req);
        bumpUsage("gemini");
      } catch (err) {
        const daily = err.status === 429 && err.daily;
        if (daily)
          await chrome.storage.local.set({ geminiPausedUntil: Date.now() + GEMINI_DAILY_REST_MS });
        console.warn("[Skim] Gemini failed, using on-device AI:", err.message);
        const backup = await onDeviceBackup(
          videoId,
          priority,
          req,
          daily
            ? "Today's free Gemini quota is used up, and on-device AI isn't available on this computer. Skim will try Gemini again in an hour."
            : err.status === 429
              ? "Gemini is busy (free per-minute limit), and on-device AI isn't available on this computer. Hover again in a moment."
              : `${err.message} On-device AI isn't available here as a backup.`,
        );
        bumpUsage("nano");
        result = {
          ...backup,
          engine: daily
            ? "On-device · Gemini quota used up today"
            : "On-device · Gemini unavailable",
        };
      }
    } else {
      result =
        engine.capped || engine.paused
          ? await onDeviceBackup(
              videoId,
              priority,
              req,
              engine.capped
                ? "You've reached today's Gemini cap, and on-device AI isn't available on this computer. Raise the cap in Skim's settings, or try again tomorrow."
                : "Today's free Gemini quota is used up, and on-device AI isn't available on this computer. Skim will try Gemini again in an hour.",
            )
          : await enqueueModel(videoId, priority, () => summarizeWithRetries(req));
      if (engine.capped) result.engine = "On-device · your daily Gemini cap reached";
      if (engine.paused) result.engine = "On-device · Gemini quota used up today";
      bumpUsage("nano");
    }
    if (req.matchOnly) result.answers = { ...known, ...result.answers }; // remembered summary + fresh match
    const stored = {
      ...result,
      matchOnly: req.matchOnly,
      elapsedMs: Date.now() - started,
      meta: buildMeta(data, query),
      hadTranscript: Boolean(data.transcript),
      transcriptWords: data.transcriptWords || 0,
      transcriptSource: data.transcriptSource || null,
      transcriptFailures: data.transcriptFailures || "",
      savedAt: Date.now(),
    };
    const writes = { [key]: stored };
    if (!req.matchOnly) {
      writes[vKey] = {
        ...stored,
        answers: pickVideoFields(stored.answers),
        meta: buildMeta(data, ""),
      };
    }
    await chrome.storage.local.set(writes);
    if (++writesSincePrune >= 25) {
      writesSincePrune = 0;
      pruneCache();
    }
    return forDisplay(stored);
  })();

  inFlight.set(key, job);
  try {
    return await job;
  } finally {
    inFlight.delete(key);
  }
}

// When Gemini can't be used, fall back to the on-device model; if that's unavailable too,
// explain the Gemini problem rather than the on-device one.
async function onDeviceBackup(videoId, priority, req, messageIfUnavailable) {
  try {
    return await enqueueModel(videoId, priority, () => summarizeWithRetries(req));
  } catch (err) {
    if (/built-in AI|on-device AI|Chrome 138|Gemini Flash with a free key/i.test(err.message))
      throw new Error(messageIfUnavailable, { cause: err });
    throw err;
  }
}
