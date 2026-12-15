/**
 * The summary panel shown beside a hovered video.
 */

function ensurePanel() {
  if (panel) return panel;
  panel = document.createElement("div");
  panel.id = "yhb-panel";
  panel.addEventListener("mouseleave", hidePanel);
  document.body.appendChild(panel);
  return panel;
}

let panelAnchor = null; // the card the panel belongs to, so it can be re-placed once its content is in
let panelSide = "left";

function thumbnailOf(card) {
  return (
    card.querySelector(
      "ytd-thumbnail, a#thumbnail, yt-thumbnail-view-model, a[href*='/watch'], a[href*='/shorts/']",
    ) || card
  );
}

// Place the panel beside the video's thumbnail (left by default), always fully on screen.
function positionPanel(card = panelAnchor) {
  if (!card || !card.isConnected) return;
  panelAnchor = card;
  const p = ensurePanel();
  const thumb = thumbnailOf(card).getBoundingClientRect();
  const viewW = document.documentElement.clientWidth; // excludes the scrollbar
  const viewH = window.innerHeight;
  const width = p.offsetWidth || 320;
  const height = p.offsetHeight || 260;
  const gap = 12;
  const margin = 8;

  const leftSpot = thumb.left - width - gap;
  const rightSpot = thumb.right + gap;
  const fitsLeft = leftSpot >= margin;
  const fitsRight = rightSpot + width <= viewW - margin;

  let left;
  let top = thumb.top;
  if (panelSide === "left" ? fitsLeft : !fitsRight && fitsLeft) left = leftSpot;
  else if (fitsRight) left = rightSpot;
  else {
    // No room beside it: sit just below the thumbnail (or above if there's no room below).
    left = thumb.left;
    top =
      thumb.bottom + gap + height <= viewH - margin ? thumb.bottom + gap : thumb.top - height - gap;
  }

  left = Math.min(Math.max(margin, left), viewW - width - margin);
  top = Math.min(Math.max(margin, top), viewH - height - margin);
  p.style.left = `${left}px`;
  p.style.top = `${top}px`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // textContent = no HTML injection from model output
  return node;
}

function panelHeader(label) {
  const head = el("div", "yhb-head");
  const logo = document.createElement("img");
  try {
    logo.src = chrome.runtime.getURL("icons/icon32.png");
  } catch {
    // stale tab after an update: skip the logo
  }
  logo.alt = "";
  head.append(logo, el("span", "yhb-brand", "Skim"));
  if (label) head.append(el("span", "yhb-engine", label));
  return head;
}

function renderLoading(card) {
  const p = ensurePanel();
  const loading = el("div", "yhb-loading");
  loading.append(el("span", "yhb-spinner"), el("span", "", "Reading the video…"));
  p.replaceChildren(panelHeader(), loading);
  positionPanel(card);
  p.style.display = "block";
}

function renderError(message) {
  health.lastError = message;
  ensurePanel().replaceChildren(panelHeader(), el("div", "yhb-error", message), reportLink({}));
}

function scoreRow(label, value, invert = false) {
  const row = el("div", "yhb-row");
  row.append(el("span", "yhb-label", label));
  if (value === null || value === undefined) {
    row.append(el("span", "yhb-score", "—"));
    return row;
  }
  const good = invert ? value <= 3 : value >= 7;
  const bad = invert ? value >= 7 : value <= 3;
  row.append(
    el("span", `yhb-score ${good ? "yhb-good" : bad ? "yhb-bad" : "yhb-mid"}`, `${value}/10`),
  );
  return row;
}

// "Jump to the good part": links that open the video at the right moment.
function momentLinks(moments, videoId) {
  if (!moments || !videoId) return null;
  const box = el("div", "yhb-moments");
  const link = (seconds, icon, label, detail) => {
    const a = document.createElement("a");
    a.className = "yhb-moment";
    a.href = `/watch?v=${encodeURIComponent(videoId)}&t=${Math.floor(seconds)}s`;
    a.append(el("span", "yhb-moment-icon", icon), el("span", "yhb-moment-text", label));
    if (detail) a.append(el("span", "yhb-moment-detail", detail));
    return a;
  };
  if (moments.answerAt !== null && moments.answerAt !== undefined) {
    box.append(
      link(moments.answerAt, "▶", `Answer at ${formatTime(moments.answerAt)}`, moments.answerLabel),
    );
  }
  if (moments.introEnds !== null && moments.introEnds !== undefined) {
    box.append(
      link(moments.introEnds, "⏭", `Skip intro, starts at ${formatTime(moments.introEnds)}`),
    );
  }
  return box.childElementCount ? box : null;
}

// 👍 / 👎: saved on this computer. They build a personal test set for checking Skim's accuracy.
function feedbackRow(result) {
  const videoId = activeVideoId;
  const query = getSearchQuery();
  const row = el("div", "yhb-feedback");
  row.append(el("span", "", "Was this right?"));
  for (const [vote, icon, label] of [
    ["up", "👍", "Yes, this was right"],
    ["down", "👎", "No, this was wrong"],
  ]) {
    const button = el("button", "yhb-vote", icon);
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", () => {
      try {
        chrome.runtime
          .sendMessage({
            type: "feedback",
            entry: {
              videoId,
              query,
              vote,
              at: Date.now(),
              match: result.match_score,
              clickbait: result.clickbait_score,
              filler: result.filler_score,
              promotion: result.promotion,
              verdict: result.verdict,
              engine: result.engine,
            },
          })
          .catch(() => {});
      } catch {
        // stale tab
      }
      row.replaceChildren(
        el("span", "yhb-thanks", vote === "up" ? "Thanks! Noted." : "Thanks. Noted for tuning."),
      );
    });
    row.append(button);
  }
  return row;
}

// "Report a problem": opens a pre-filled GitHub issue the user reviews before posting.
// It includes technical details only: never the API key, search words or browsing history.
const ISSUES_URL = "https://github.com/josh-dox/Skim/issues/new";

function problemReportUrl(extra = {}) {
  let version = "?";
  try {
    version = chrome.runtime.getManifest().version;
  } catch {
    // stale tab
  }
  const lines = [
    "**What happened?**",
    "<!-- Describe what you saw and what you expected. A screenshot helps. -->",
    "",
    "",
    "**Details** (filled in by Skim; edit anything you don't want to share)",
    `- Skim: v${version}`,
    `- Browser: ${BROWSER.name} ${BROWSER.version}`,
    `- Page type: ${pageType()}`,
    `- Videos found: ${document.querySelectorAll("[data-skim-seen]").length}, read: ${health.read}, without transcript: ${health.noTranscript}, errors: ${health.errors}`,
    ...Object.entries(extra)
      .filter(([, v]) => v)
      .map(([k, v]) => `- ${k}: ${v}`),
    health.lastError ? `- Last error: ${health.lastError}` : "",
  ].filter((line) => line !== null);
  return `${ISSUES_URL}?title=${encodeURIComponent("Problem: ")}&body=${encodeURIComponent(lines.join("\n"))}`;
}

function reportLink(result) {
  const a = document.createElement("a");
  a.className = "yhb-report";
  a.textContent = "Report a problem";
  a.target = "_blank";
  a.rel = "noopener";
  a.href = problemReportUrl({
    Video: activeVideoId ? `https://www.youtube.com/watch?v=${activeVideoId}` : "",
    Engine: result.engine,
    Transcript:
      result.hadTranscript === false
        ? `not found (${result.transcriptFailures || "no details"})`
        : `read via ${result.transcriptSource || "?"}`,
  });
  return a;
}

function renderResult(result) {
  const nodes = [panelHeader(result.engine || "")];
  if (result.verdict) nodes.push(el("div", "yhb-verdict", result.verdict));
  nodes.push(el("p", "yhb-summary", result.summary || "No summary available."));
  const moments = momentLinks(result.moments, activeVideoId);
  if (moments) nodes.push(moments);

  const scores = el("div", "yhb-scores");
  if (result.match_score !== null && result.match_score !== undefined) {
    scores.append(scoreRow("Matches your search", result.match_score));
  }
  scores.append(scoreRow("Clickbait", result.clickbait_score, true));
  scores.append(scoreRow("Filler", result.filler_score, true));
  nodes.push(scores);
  if (result.reason) nodes.push(el("p", "yhb-reason", result.reason));

  if (result.is_advertisement) {
    nodes.push(
      el(
        "div",
        "yhb-note yhb-warn",
        `Looks like an ad or sales pitch${result.promo_note ? `: ${result.promo_note}` : "."}`,
      ),
    );
  } else if (result.promotion === "self_promo") {
    nodes.push(
      el(
        "div",
        "yhb-note",
        `Plugs the creator's own stuff${result.promo_note ? `: ${result.promo_note}` : "."}`,
      ),
    );
  } else if (result.promotion === "sponsor_segment") {
    nodes.push(
      el(
        "div",
        "yhb-note",
        `Has a sponsor segment${result.promo_note ? `: ${result.promo_note}` : "."}`,
      ),
    );
  }
  if (result.hadTranscript === false) {
    nodes.push(
      el(
        "div",
        "yhb-note",
        "No transcript found, so this is based on the title and description only.",
      ),
    );
    if (showDiagnostics && result.transcriptFailures)
      nodes.push(el("div", "yhb-note yhb-debug", `Tried ${result.transcriptFailures}`));
  } else if (result.transcriptWords) {
    nodes.push(
      el(
        "div",
        "yhb-note yhb-ok",
        `✓ Read the transcript (${result.transcriptWords.toLocaleString()} words, via ${result.transcriptSource})`,
      ),
    );
  }
  nodes.push(feedbackRow(result));
  nodes.push(reportLink(result));
  if (showDiagnostics) {
    nodes.push(
      el(
        "div",
        "yhb-note yhb-debug",
        result.cached
          ? "Remembered: shown instantly"
          : `Read in ${((result.elapsedMs || 0) / 1000).toFixed(1)}s`,
      ),
    );
  }
  ensurePanel().replaceChildren(...nodes);
}

function hidePanel() {
  if (panel) panel.style.display = "none";
  activeVideoId = null;
}
