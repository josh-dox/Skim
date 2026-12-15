// options.js — the settings page. Every control with data-setting saves itself on change.

const $ = (id) => document.getElementById(id);
let settings = { ...SKIM_DEFAULTS };

document.getElementById("version").textContent = chrome.runtime.getManifest().version;

// ---------- Toast ----------
let toastTimer = null;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1600);
}

// ---------- Generic settings binding ----------
function readValue(el) {
  if (el.type === "checkbox") return el.checked;
  if (el.type === "range" || el.type === "number" || "number" in el.dataset)
    return Number(el.value) || 0;
  return el.value.trim();
}

function fillControls() {
  for (const el of document.querySelectorAll("[data-setting]")) {
    const value = settings[el.dataset.setting];
    if (el.type === "checkbox") el.checked = Boolean(value);
    else if (el.type === "radio") el.checked = String(value) === el.value;
    else el.value = value;
  }
}

document.addEventListener("change", async (event) => {
  const el = event.target.closest("[data-setting]");
  if (!el) return;
  const key = el.dataset.setting;
  settings[key] = readValue(el);
  await saveSetting(key, settings[key]);
  updateDerived();
  toast(key === "geminiKey" ? "API key saved" : "Saved");
});

document.addEventListener("input", (event) => {
  if (event.target.type === "range") paintRange(event.target);
});

// ---------- Things that depend on settings ----------
const STRICTNESS_HINTS = {
  lenient:
    "Gives videos the benefit of the doubt. Only obvious ads and off-topic videos score low.",
  balanced:
    "Recommended. Good videos score well; ads, clickbait and off-topic videos are marked down.",
  strict:
    "High scores must be earned. Self-promotion and missing transcripts count against a video.",
};

function paintRange(input) {
  const pct = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty("--fill", `${pct}%`);
  if (input.id === "prefetchCount") {
    $("prefetchCountOut").textContent = input.value;
    $("prefetchHint").textContent =
      settings.engine === "gemini"
        ? `Skim reads ${input.value} on-screen videos at a time. Each uses one Gemini request, even if you don't hover it.`
        : `Skim reads ${input.value} on-screen videos at a time. Lower is gentler on your computer.`;
  }
  if (input.id === "hoverDelay") $("hoverDelayOut").textContent = `${input.value} ms`;
}

function updateDerived() {
  $("consentCard").hidden = settings.consented;
  const gemini = settings.engine === "gemini";
  $("geminiFields").hidden = !gemini;
  $("strictnessHint").textContent = STRICTNESS_HINTS[settings.strictness] || "";
  $("prefetchRow").classList.toggle("disabled", !settings.prefetch);
  document.querySelectorAll('input[type="range"]').forEach(paintRange);

  const hero = $("heroEngine");
  const missingKey = gemini && !settings.geminiKey;
  $("heroEngineText").textContent = missingKey
    ? "Gemini Flash · add a key"
    : gemini
      ? "Gemini Flash"
      : "On-device AI";
  hero.classList.toggle("warn", missingKey);
  renderUsage();
}

// ---------- Usage ----------
function dayKey(date) {
  return date.toLocaleDateString("en-CA");
}

async function renderUsage() {
  const { usage = {} } = await chrome.storage.local.get("usage");
  const today = usage[dayKey(new Date())] || {};
  $("statGemini").textContent = today.gemini || 0;
  $("statNano").textContent = today.nano || 0;
  $("statCached").textContent = today.cached || 0;

  const cap = settings.geminiDailyCap;
  const showQuota = settings.engine === "gemini" && cap > 0;
  $("quotaRow").hidden = !showQuota;
  if (showQuota) {
    const used = today.gemini || 0;
    $("quotaText").textContent = `${used} / ${cap}`;
    $("quotaBar").style.width = `${Math.min(100, (used / cap) * 100)}%`;
    $("quotaBar").classList.toggle("full", used >= cap);
  }

  // Seven-day stacked bars.
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({ date: d, ...(usage[dayKey(d)] || {}) });
  }
  const max = Math.max(1, ...days.map((d) => (d.gemini || 0) + (d.nano || 0) + (d.cached || 0)));
  $("chart").replaceChildren(
    ...days.map((d, i) => {
      const col = document.createElement("div");
      col.className = `day${i === 6 ? " today" : ""}`;
      const bar = document.createElement("div");
      bar.className = "day-bar";
      const total = (d.gemini || 0) + (d.nano || 0) + (d.cached || 0);
      bar.style.height = `${Math.max(4, (total / max) * 100)}%`;
      bar.title = `${d.gemini || 0} Gemini · ${d.nano || 0} on-device · ${d.cached || 0} from memory`;
      for (const [cls, n] of [
        ["g", d.gemini],
        ["n", d.nano],
        ["c", d.cached],
      ]) {
        if (!n) continue;
        const seg = document.createElement("i");
        seg.className = cls;
        seg.style.height = `${(n / total) * 100}%`;
        bar.append(seg);
      }
      const label = document.createElement("span");
      label.textContent =
        i === 6 ? "Today" : d.date.toLocaleDateString(undefined, { weekday: "short" });
      col.append(bar, label);
      return col;
    }),
  );
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.usage) renderUsage();
  countCache();
  countFeedback();
});

// ---------- Gemini key test ----------
$("testGemini").addEventListener("click", async () => {
  const key = $("geminiKey").value.trim();
  const status = $("keyStatus");
  if (!key) {
    status.className = "hint error";
    status.textContent = "Paste your API key first.";
    return;
  }
  status.className = "hint";
  status.textContent = "Testing…";
  try {
    const started = performance.now();
    await promptGemini(
      "TITLE: How to study for exams\nTRANSCRIPT: Use active recall and spaced repetition.\n\nAnswer every field.",
      false,
      key,
      $("geminiModel").value.trim(),
    );
    status.className = "hint ok";
    status.textContent = `✓ Key works. Answered in ${((performance.now() - started) / 1000).toFixed(1)}s.`;
  } catch (err) {
    status.className = "hint error";
    status.textContent = err.message;
  }
});

// ---------- On-device model status ----------
const MESSAGES = {
  available: ["Ready", "ok", "Downloaded and ready to use."],
  downloadable: [
    "Not set up",
    "warn",
    `Download ${BROWSER.name}'s AI model once (a few gigabytes) to use it or as a backup.`,
  ],
  downloading: [
    "Downloading",
    "warn",
    `${BROWSER.name} is downloading the model. You can keep browsing.`,
  ],
  unavailable: [
    "Not supported",
    "bad",
    `This computer can't run ${BROWSER.name}'s built-in AI. Use Gemini Flash instead.`,
  ],
  unsupported: BROWSER.isEdge
    ? [
        "Not available",
        "bad",
        "Edge's built-in AI isn't available to extensions yet. Use Gemini Flash instead.",
      ]
    : ["Update Chrome", "bad", "Update Chrome to version 138 or later, or use Gemini Flash."],
};

function setProgress(fraction) {
  const pct = Math.round(fraction * 100);
  $("progressWrap").hidden = false;
  $("progressBar").style.width = `${pct}%`;
  $("progressText").textContent = `${pct}%`;
}

async function refreshModel() {
  let status;
  try {
    status = await getModelStatus();
  } catch {
    status = "unavailable";
  }
  const [label, cls, detail] = MESSAGES[status] || [status, "warn", ""];
  $("status").textContent = label;
  $("status").className = `pill ${cls}`;
  $("detail").textContent = detail;
  $("setup").hidden = !(status === "downloadable" || status === "downloading");
  $("setup").textContent =
    status === "downloading" ? "Show download progress" : "Set up on-device AI";
  if (status === "available") $("progressWrap").hidden = true;
  return status;
}

$("setup").addEventListener("click", async () => {
  $("setup").disabled = true;
  setProgress(0);
  try {
    const session = await LanguageModel.create({
      ...MODEL_OPTIONS,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => setProgress(e.loaded));
      },
    });
    session.destroy();
    setProgress(1);
  } catch (err) {
    $("detail").textContent = `Setup didn't finish: ${err.message}`;
  } finally {
    $("setup").disabled = false;
    refreshModel();
  }
});

// ---------- Memory ----------
async function countCache() {
  const all = await chrome.storage.local.get(null);
  const n = Object.keys(all).filter((k) => k.startsWith("skim:") && !k.includes(":vid:")).length;
  $("cacheCount").textContent = n === 1 ? "1 video remembered." : `${n} videos remembered.`;
}

$("clear").addEventListener("click", async () => {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith("skim:") || k.startsWith("yhb:"));
  await chrome.storage.local.remove(keys);
  toast(keys.length === 1 ? "Cleared 1 summary" : `Cleared ${keys.length} summaries`);
  countCache();
  countFeedback();
});

// ---------- Feedback ratings ----------
async function countFeedback() {
  const { feedback = [] } = await chrome.storage.local.get("feedback");
  const up = feedback.filter((f) => f.vote === "up").length;
  $("feedbackCount").textContent = feedback.length
    ? `${feedback.length} rated: ${up} right, ${feedback.length - up} wrong (${Math.round((up / feedback.length) * 100)}% agreement).`
    : "None yet. Rate summaries in the panel on YouTube.";
  $("exportFeedback").disabled = !feedback.length;
}

$("exportFeedback").addEventListener("click", async () => {
  const { feedback = [] } = await chrome.storage.local.get("feedback");
  const blob = new Blob([JSON.stringify(feedback, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `skim-ratings-${new Date().toLocaleDateString("en-CA")}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.feedback) countFeedback();
});

// ---------- Start ----------
if (BROWSER.isEdge) {
  $("nanoDescription").textContent =
    "Built into Edge. Offline and free, but slower, and not yet available in every version.";
}

getSettings().then((loaded) => {
  settings = loaded;
  fillControls();
  updateDerived();
  countCache();
  countFeedback();
});

refreshModel().then((status) => {
  if (status === "downloading" || status === "downloadable") {
    const timer = setInterval(async () => {
      if ((await refreshModel()) === "available") clearInterval(timer);
    }, 5000);
  }
});
