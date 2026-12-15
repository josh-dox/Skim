// welcome.js — the first-run page. Opens once, when Skim is installed.

const $ = (id) => document.getElementById(id);
let settings = { ...SKIM_DEFAULTS };

function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 1600);
}

function showStep2() {
  const gemini = settings.engine === "gemini";
  $("nanoSetup").hidden = gemini;
  $("geminiSetup").hidden = !gemini;
  $("step2Title").textContent = gemini
    ? "Add your free Gemini key"
    : `Get ${BROWSER.name}'s built-in AI`;
  $("step2Sub").textContent = gemini
    ? "Takes about a minute. No payment details needed."
    : "A one-time download of a few gigabytes. Use Wi-Fi.";
}

document.addEventListener("change", async (event) => {
  const el = event.target.closest("[data-setting]");
  if (!el) return;
  settings[el.dataset.setting] = el.value.trim();
  await saveSetting(el.dataset.setting, settings[el.dataset.setting]);
  showStep2();
  toast(el.dataset.setting === "geminiKey" ? "Key saved" : "Saved");
});

// ---------- On-device ----------
async function refreshNano() {
  const status = await getModelStatus().catch(() => "unavailable");
  const text = {
    available: [`✓ Ready. ${BROWSER.name}'s AI is downloaded.`, false],
    downloadable: ["Your computer can run it. Download it once to get started:", true],
    downloading: [`${BROWSER.name} is downloading the model. You can carry on to step 3.`, true],
    unavailable: [
      `This computer can't run ${BROWSER.name}'s built-in AI. Choose Gemini Flash above instead.`,
      false,
    ],
    unsupported: [
      BROWSER.isEdge
        ? "Edge's built-in AI isn't available to extensions yet. Choose Gemini Flash above instead."
        : "This version of Chrome doesn't have built-in AI. Update Chrome, or choose Gemini Flash above.",
      false,
    ],
  }[status] || ["", false];
  $("nanoStatus").textContent = text[0];
  $("nanoStatus").className =
    status === "available"
      ? "hint ok"
      : status === "unavailable" || status === "unsupported"
        ? "hint error"
        : "hint";
  $("nanoButton").hidden = !text[1];
  return status;
}

$("nanoButton").addEventListener("click", async () => {
  $("nanoButton").disabled = true;
  $("progressWrap").hidden = false;
  try {
    const session = await LanguageModel.create({
      ...MODEL_OPTIONS,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => {
          const pct = Math.round(e.loaded * 100);
          $("progressBar").style.width = `${pct}%`;
          $("progressText").textContent = `${pct}%`;
        });
      },
    });
    session.destroy();
  } catch (err) {
    $("nanoStatus").textContent = `The download didn't finish: ${err.message}`;
  } finally {
    $("nanoButton").disabled = false;
    $("progressWrap").hidden = true;
    refreshNano();
  }
});

// ---------- Gemini ----------
$("testGemini").addEventListener("click", async () => {
  const key = $("geminiKey").value.trim();
  const status = $("keyStatus");
  if (!key) {
    status.className = "hint error";
    status.textContent = "Paste your key first.";
    return;
  }
  status.className = "hint";
  status.textContent = "Testing…";
  try {
    await promptGemini(
      "TITLE: How to study\nTRANSCRIPT: Use active recall.\n\nAnswer every field.",
      false,
      key,
      "",
    );
    await saveSetting("geminiKey", key);
    status.className = "hint ok";
    status.textContent = "✓ Your key works. On to step 3.";
  } catch (err) {
    status.className = "hint error";
    status.textContent = err.message;
  }
});

// ---------- Consent (required before Skim reads anything) ----------
function showConsent() {
  $("steps").classList.toggle("locked", !settings.consented);
  $("agree").textContent = settings.consented ? "✓ Agreed, Skim is on" : "I agree, turn Skim on";
  $("agree").disabled = settings.consented;
}

$("agree").addEventListener("click", async () => {
  settings.consented = true;
  await saveSetting("consented", true);
  showConsent();
  toast("Skim is on");
  $("steps").scrollIntoView({ behavior: "smooth", block: "start" });
});

// ---------- Start ----------
getSettings().then(async (loaded) => {
  settings = loaded;
  $("geminiKey").value = settings.geminiKey;
  // Suggest Gemini if this computer can't run the on-device model.
  const status = await refreshNano();
  if ((status === "unavailable" || status === "unsupported") && settings.engine === "nano") {
    settings.engine = "gemini";
    await saveSetting("engine", "gemini");
  }
  document.querySelector(`input[name="engine"][value="${settings.engine}"]`).checked = true;
  showStep2();
  showConsent();
});
