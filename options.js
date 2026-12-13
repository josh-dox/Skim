const apiKeyInput = document.getElementById("apiKey");
const modelInput = document.getElementById("model");
const status = document.getElementById("status");

function flash(text) {
  status.textContent = text;
  setTimeout(() => (status.textContent = ""), 2000);
}

chrome.storage.sync.get(["apiKey", "model"]).then(({ apiKey, model }) => {
  apiKeyInput.value = apiKey || "";
  modelInput.value = model || "";
});

document.getElementById("save").addEventListener("click", async () => {
  await chrome.storage.sync.set({
    apiKey: apiKeyInput.value.trim(),
    model: modelInput.value.trim()
  });
  flash("Saved.");
});

document.getElementById("clear").addEventListener("click", async () => {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith("yhb:"));
  await chrome.storage.local.remove(keys);
  flash(`Cleared ${keys.length} cached summaries.`);
});
