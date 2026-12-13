const statusEl = document.getElementById("status");
const detailEl = document.getElementById("detail");
const setupBtn = document.getElementById("setup");
const progressEl = document.getElementById("progress");
const cacheStatus = document.getElementById("cacheStatus");

const MESSAGES = {
  available: ["Ready", "ok", "You're all set. Hover over a video on YouTube to try it."],
  downloadable: ["Not set up yet", "warn", "Click the button to download Chrome's AI model. It's a one-time download of a few gigabytes, so use Wi-Fi."],
  downloading: ["Downloading…", "warn", "Chrome is downloading the model. Keep this page open, or click the button to watch progress."],
  unavailable: ["Not supported on this computer", "bad", "Chrome's built-in AI needs about 22 GB of free disk space and either a GPU with more than 4 GB of video memory, or 16 GB of RAM and 4+ CPU cores."],
  unsupported: ["Not available in this Chrome", "bad", "Update Chrome to version 138 or later on Windows, macOS, Linux or a Chromebook Plus."]
};

async function refresh() {
  let status;
  try {
    status = await getModelStatus();
  } catch (err) {
    status = "unavailable";
  }
  const [label, cls, detail] = MESSAGES[status] || [status, "warn", ""];
  statusEl.textContent = label;
  statusEl.className = `status ${cls}`;
  detailEl.textContent = detail;
  setupBtn.hidden = !(status === "downloadable" || status === "downloading");
}

// Creating a session needs a click from the user the first time, which starts the model download.
setupBtn.addEventListener("click", async () => {
  setupBtn.disabled = true;
  progressEl.hidden = false;
  statusEl.textContent = "Downloading…";
  try {
    const session = await LanguageModel.create({
      ...MODEL_OPTIONS,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => {
          progressEl.value = Math.round(e.loaded * 100);
        });
      }
    });
    session.destroy();
  } catch (err) {
    detailEl.textContent = `Setup failed: ${err.message}`;
  } finally {
    setupBtn.disabled = false;
    progressEl.hidden = true;
    refresh();
  }
});

document.getElementById("clear").addEventListener("click", async () => {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith("skim:") || k.startsWith("yhb:"));
  await chrome.storage.local.remove(keys);
  cacheStatus.textContent = `Cleared ${keys.length} saved summaries.`;
  setTimeout(() => (cacheStatus.textContent = ""), 2500);
});

refresh();
