/**
 * Score chips on video thumbnails ("9/10 match", "Clickbait", "Reading…").
 */

function badgeInfo(result) {
  if (result.is_advertisement) return { text: "Ad", level: "bad" };
  if (result.match_score !== null && result.match_score !== undefined) {
    const v = result.match_score;
    return { text: `${v}/10 match`, level: v >= 7 ? "good" : v <= 3 ? "bad" : "mid" };
  }
  const v = result.clickbait_score ?? 5;
  return {
    text: v >= 7 ? "Clickbait" : v <= 3 ? "Legit" : "So-so",
    level: v <= 3 ? "good" : v >= 7 ? "bad" : "mid",
  };
}

function applyBadge(card, videoId, info) {
  // "Dim poor matches": fade weak videos and ads so the good ones stand out.
  card.classList.toggle("skim-dim", dimPoor && info.level === "bad");
  if (!showBadges) return;
  const host = badgeHost(card);
  let badge = host.querySelector(":scope > .skim-badge");
  if (!badge) {
    badge = document.createElement("div");
    badge.className = "skim-badge";
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    host.appendChild(badge);
  }
  badge.dataset.video = videoId;
  badge.dataset.level = info.level;
  badge.textContent = info.text;
}

function badgeCards(videoId, result) {
  const info = badgeInfo(result);
  results.set(videoId, info);
  for (const card of visibleCardsForVideo(videoId)) applyBadge(card, videoId, info);
}

// If a summary failed or was dropped, don't leave a "Reading…" chip spinning.
function clearPendingBadges(videoId) {
  for (const badge of document.querySelectorAll(
    `.skim-badge[data-level="pending"][data-video="${CSS.escape(videoId)}"]`,
  )) {
    badge.remove();
  }
}

// A grey "Reading…" chip while a video waits or is being summarized.
function markQueued(card, videoId) {
  if (!showBadges) return;
  const host = badgeHost(card);
  if (host.querySelector(":scope > .skim-badge")) return;
  applyBadge(card, videoId, { text: "Reading…", level: "pending" });
}
