/**
 * Hover handling: opens the panel for the video under the cursor.
 */

async function handleHover(card) {
  if (!skimEnabled || isAd(card)) return;
  const videoId = getVideoId(card);
  if (!videoId || videoId === activeVideoId) return;
  activeVideoId = videoId;

  renderLoading(card);
  try {
    try {
      chrome.runtime.sendMessage({ type: "prioritize", videoId }).catch(() => {});
    } catch {
      // stale tab; getSummary below shows the refresh message
    }
    const result = await getSummary(videoId, getSearchQuery(), true);
    if (activeVideoId !== videoId) return; // user moved on while we waited
    if (result?.error) return renderError(result.error);
    renderResult(result);
    positionPanel();
  } catch (err) {
    if (activeVideoId === videoId) {
      renderError(err.message || "Something went wrong.");
      positionPanel();
    }
  }
}

document.addEventListener("mouseover", (event) => {
  // Hovering over the panel itself shouldn't close it.
  if (panel && panel.contains(event.target)) {
    clearTimeout(hoverTimer);
    return;
  }

  const card = event.target.closest(CARD_SELECTORS);
  if (card === currentCard) return;

  clearTimeout(hoverTimer);
  currentCard = card;

  if (!card) {
    hoverTimer = setTimeout(hidePanel, 250);
    return;
  }
  hoverTimer = setTimeout(() => handleHover(card), HOVER_DELAY_MS);
});

window.addEventListener("scroll", hidePanel, { passive: true });
