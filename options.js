const statusEl = document.getElementById("status");
const detailEl = document.getElementById("detail");
const setupBtn = document.getElementById("setup");
const progressWrap = document.getElementById("progressWrap");
const progressBar = document.getElementById("progressBar");
const progressText = document.getElementById("progressText");
const cacheStatus = document.getElementById("cacheStatus");

document.getElementById("version").textContent = chrome.runtime.getManifest().version;

const MESSAGES = {
  available: ["Ready", "ok", "You're all set. Hover over a video on YouTube to try it."],
  downloadable: ["Not set up", "warn", "Download Chrome's AI model to get started. It's a one-time download of a few gigabytes, so use Wi-Fi."],
  downloading: ["Downloading", "warn", "Chrome is downloading the AI model. This can take a few minutes. You can keep browsing in the meantime."],
  unavailable: ["Not supported", "bad", "Chrome's built-in AI needs about 22 GB of free disk space and either a GPU with more than 4 GB of video memory, or 16 GB of RAM and 4+ CPU cores."],
  unsupported: ["Update Chrome", "bad", "Update Chrome to version 138 or later on Windows, macOS, Linux or a Chromebook Plus."]
};

function setProgress(fraction) {
  const pct = Math.round(fraction * 100);
  progressWrap.hidden = false;
  progressBar.style.width = `${pct}%`;
  progressText.textContent = `${pct}%`;
}

async function refresh() {
  let status;
  try {
    status = await getModelStatus();
  } catch {
    status = "unavailable";
  }
  const [label, cls, detail] = MESSAGES[status] || [status, "warn", ""];
  statusEl.textContent = label;
  statusEl.className = `pill ${cls}`;
  detailEl.textContent = detail;
  setupBtn.hidden = !(status === "downloadable" || status === "downloading");
  setupBtn.textContent = status === "downloading" ? "Show download progress" : "Set up on-device AI";
  if (status === "available") progressWrap.hidden = true;
  return status;
}

// Creating a session needs a click from the user the first time, which starts (or attaches to) the model download.
setupBtn.addEventListener("click", async () => {
  setupBtn.disabled = true;
  statusEl.textContent = "Downloading";
  statusEl.className = "pill warn";
  setProgress(0);
  try {
    const session = await LanguageModel.create({
      ...MODEL_OPTIONS,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => setProgress(e.loaded));
      }
    });
    session.destroy();
    setProgress(1);
  } catch (err) {
    detailEl.textContent = `Setup didn't finish: ${err.message}`;
  } finally {
    setupBtn.disabled = false;
    refresh();
  }
});

document.getElementById("clear").addEventListener("click", async () => {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith("skim:") || k.startsWith("yhb:"));
  await chrome.storage.local.remove(keys);
  cacheStatus.textContent = keys.length === 1 ? "Cleared 1 summary" : `Cleared ${keys.length} summaries`;
  setTimeout(() => (cacheStatus.textContent = ""), 2500);
});

// Keep the status fresh while the model downloads in the background.
refresh().then((status) => {
  if (status === "downloading" || status === "downloadable") {
    const timer = setInterval(async () => {
      if ((await refresh()) === "available") clearInterval(timer);
    }, 5000);
  }
});
