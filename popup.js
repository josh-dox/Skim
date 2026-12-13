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
  $("stateText").textContent = !settings.consented ? "Waiting for your OK" : settings.enabled ? "On for YouTube" : "Paused";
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
  if (showCap) $("capText").textContent = `${today.gemini || 0} of ${settings.geminiDailyCap} Gemini requests used today`;
}

$("openWelcome").addEventListener("click", () => {
  chrome.tabs.create({ url: "welcome.html" });
  window.close();
});

$("openSettings").addEventListener("click", (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
  window.close();
});

getSettings().then((loaded) => {
  settings = loaded;
  fillControls();
  updateDerived();
});
