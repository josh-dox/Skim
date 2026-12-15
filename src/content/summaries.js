/**
 * Getting a summary for a video, shared by hovering and pre-loading.
 */

const pending = new Map(); // videoId+query -> promise, so hover can join a pre-load already running

// After Skim is reloaded or updated, this old copy on an open tab loses its connection.
const STALE_MESSAGE = "Skim was updated. Refresh this page to use the new version.";
function extensionAlive() {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

function getSummary(videoId, query, priority = false) {
  if (!extensionAlive()) return Promise.resolve({ error: STALE_MESSAGE });
  const key = `${videoId}|${query}`;
  if (pending.has(key)) return pending.get(key);

  const job = (async () => {
    let result = await chrome.runtime.sendMessage({ type: "summarize", videoId, query });
    if (result?.needsData) {
      const data = await fetchVideoData(videoId);
      result = await chrome.runtime.sendMessage({
        type: "summarize",
        videoId,
        query,
        data,
        priority,
      });
    }
    return result;
  })().catch((err) => {
    if (/context invalidated|Receiving end does not exist/i.test(err.message))
      return { error: STALE_MESSAGE };
    throw err;
  });

  pending.set(key, job);
  job
    .then((result) => {
      if (result && !result.error && !result.needsData) {
        health.read++;
        if (result.hadTranscript === false) health.noTranscript++;
        badgeCards(videoId, result);
      } else {
        if (result?.error) {
          health.errors++;
          health.lastError = result.error;
        }
        clearPendingBadges(videoId);
      }
    })
    .catch((err) => {
      health.errors++;
      health.lastError = err?.message || String(err);
      clearPendingBadges(videoId);
    });
  job.finally(() => pending.delete(key)).catch(() => {}); // the job's own caller handles errors
  return job;
}
