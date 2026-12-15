/**
 * Thumbs up / down ratings, saved on this computer.
 */

let feedbackChain = Promise.resolve();
function saveFeedback(entry) {
  feedbackChain = feedbackChain
    .then(async () => {
      const { feedback = [] } = await chrome.storage.local.get("feedback");
      const i = feedback.findIndex((f) => f.videoId === entry.videoId && f.query === entry.query);
      if (i >= 0)
        feedback[i] = entry; // changing your mind replaces the old vote
      else feedback.push(entry);
      await chrome.storage.local.set({ feedback: feedback.slice(-1000) });
    })
    .catch(() => {});
}
