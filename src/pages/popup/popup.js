// popup.js — the small panel that opens from Skim's toolbar icon.
// Every control with data-setting saves itself; open YouTube tabs pick changes up straight away.

const $ = (id) => document.getElementById(id);
let settings = { ...SKIM_DEFAULTS };

function readValue(el) {
  if (el.type === "checkbox") return el.checked;
  if (el.type === "range") return Number(el.value);
  return el.value;
}

function fillControls() {
  for (const el of document.querySelectorAll("[data-setting]")) {
    const value = settings[el.dataset.setting];
    if (el.type === "checkbox") el.checked = Boolean(value);
    else if (el.type === "radio") el.checked = String(value) === el.value;
    else el.value = value;
  }
}

function paintRange() {
  const input = $("prefetchCount");
  const pct = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty("--fill", `${pct}%`);
  $("prefetchCountOut").textContent = input.value;
}

function updateDerived() {
  $("consentBanner").hidden = settings.consented;
  $("body").classList.toggle("off", !settings.enabled || !settings.consented);
  $("stateText").textContent = !settings.consented
    ? "Waiting for your OK"
    : settings.enabled
      ? "On for YouTube"
      : "Paused";
  $("prefetchControls").classList.toggle("disabled", !settings.prefetch);
  $("keyWarning").hidden = !(settings.engine === "gemini" && !settings.geminiKey);
  paintRange();
  renderUsage();
}

let savedTimer = null;
function flashSaved(text = "Saved · applied") {
  const el = $("saved");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => el.classList.remove("show"), 1400);
}

document.addEventListener("change", async (event) => {
  const el = event.target.closest("[data-setting]");
  if (!el) return;
  const key = el.dataset.setting;
  settings[key] = readValue(el);
  await saveSetting(key, settings[key]);
  updateDerived();
  flashSaved(key === "enabled" ? (settings.enabled ? "Skim is on" : "Skim is paused") : undefined);
});

document.addEventListener("input", (event) => {
  if (event.target.id === "prefetchCount") paintRange();
});

async function renderUsage() {
  const { usage = {} } = await chrome.storage.local.get("usage");
  const today = usage[new Date().toLocaleDateString("en-CA")] || {};
  $("statGemini").textContent = today.gemini || 0;
  $("statNano").textContent = today.nano || 0;
  $("statCached").textContent = today.cached || 0;
  const showCap = settings.engine === "gemini" && settings.geminiDailyCap > 0;
  $("capText").hidden = !showCap;
  if (showCap)
    $("capText").textContent =
      `${today.gemini || 0} of ${settings.geminiDailyCap} Gemini requests used today`;
}

$("openWelcome").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("src/pages/welcome/welcome.html") });
  window.close();
});

$("openSettings").addEventListener("click", (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
  window.close();
});

// ---------- How Skim is doing on the open YouTube tab ----------
let pageHealth = null;

async function checkPage() {
  const el = $("pageStatus");
  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    pageHealth = await chrome.tabs.sendMessage(tab.id, { type: "skim-status" });
  } catch {
    pageHealth = null;
  }
  el.hidden = false;
  el.className = "status";
  if (!pageHealth) {
    el.textContent = "Open a YouTube page to see Skim at work here.";
    return;
  }
  const h = pageHealth;
  const videoPages = ["search", "home", "channel", "feed", "watch", "playlist"];
  if (!settings.consented) {
    el.hidden = true;
  } else if (!h.enabled) {
    el.textContent = "Skim is paused on YouTube.";
  } else if (h.cards === 0 && h.secondsOnPage > 5 && videoPages.includes(h.pageType)) {
    el.className = "status warn";
    el.textContent =
      "Skim can't find any videos on this page. YouTube may have changed its layout. Please use Report a problem below.";
  } else if (h.errors > 0 && h.read === 0) {
    el.className = "status warn";
    el.textContent = `Skim ran into a problem here: ${h.lastError || "unknown error"}`;
  } else if (h.read >= 4 && h.noTranscript / h.read >= 0.5) {
    el.className = "status warn";
    el.textContent = `Most videos here had no transcript (${h.noTranscript} of ${h.read}), so their scores come from titles and descriptions only.`;
  } else if (h.read > 0) {
    el.className = "status ok";
    el.textContent = `✓ Working: ${h.read} video${h.read === 1 ? "" : "s"} read on this page.`;
  } else {
    el.textContent = h.cards
      ? `Ready: ${h.cards} videos found. Hover one, or wait for pre-loading.`
      : "Waiting for videos to appear…";
  }
}

$("report").addEventListener("click", (event) => {
  event.preventDefault();
  const h = pageHealth || {};
  const body = [
    "**What happened?**",
    "<!-- Describe what you saw and what you expected. A screenshot helps. -->",
    "",
    "",
    "**Details** (filled in by Skim; edit anything you don't want to share)",
    `- Skim: v${chrome.runtime.getManifest().version}`,
    `- Browser: ${BROWSER.name} ${BROWSER.version}`,
    `- Engine: ${settings.engine === "gemini" ? "Gemini Flash" : "On-device"} · Strictness: ${settings.strictness}`,
    pageHealth
      ? `- Page type: ${h.pageType} · Videos found: ${h.cards}, read: ${h.read}, without transcript: ${h.noTranscript}, errors: ${h.errors}`
      : "- Not on a YouTube page",
    h.lastError ? `- Last error: ${h.lastError}` : "",
  ].join("\n");
  chrome.tabs.create({
    url: `https://github.com/josh-dox/Skim/issues/new?title=${encodeURIComponent("Problem: ")}&body=${encodeURIComponent(body)}`,
  });
  window.close();
});

getSettings().then((loaded) => {
  settings = loaded;
  fillControls();
  updateDerived();
  checkPage();
});
