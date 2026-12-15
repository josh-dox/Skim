/**
 * Running the browser's on-device model (Gemini Nano in Chrome), one prompt at a time.
 */

// The Prompt API isn't guaranteed in service workers, so fall back to an offscreen document
// (a hidden extension page) when it's missing here.

let creatingOffscreen = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: "src/pages/offscreen/offscreen.html",
      reasons: ["DOM_PARSER"],
      justification:
        "Runs the browser's built-in on-device AI (Prompt API), which isn't available in the service worker.",
    })
    .finally(() => (creatingOffscreen = null));
  await creatingOffscreen;
}

async function runModel(prompt, hasQuery) {
  clearTimeout(offscreenCloseTimer);
  if (hasBuiltInAI()) {
    return promptOnDevice(prompt, hasQuery);
  }
  await ensureOffscreen();
  const reply = await chrome.runtime.sendMessage({
    target: "offscreen",
    type: "prompt",
    prompt,
    hasQuery,
  });
  if (!reply) throw new Error("The on-device AI didn't respond.");
  if (reply.error) {
    const err = new Error(reply.error);
    err.name = reply.name || "Error";
    throw err;
  }
  return reply.text;
}

// The on-device model works best one prompt at a time, so prompts wait in a queue.
// Whatever the user is hovering over goes to the front.
// Pre-loads rest briefly between prompts, so the model never runs flat out in the background;
// a hover ends the rest straight away.
const modelQueue = [];
let modelBusy = false;
const PRELOAD_REST_MS = 1500;
let endRest = null;

function enqueueModel(videoId, priority, task) {
  return new Promise((resolve, reject) => {
    const item = { videoId, task, resolve, reject, priority };
    priority ? modelQueue.unshift(item) : modelQueue.push(item);
    if (priority) endRest?.();
    drainModelQueue();
  });
}

function restBetweenPreloads() {
  return new Promise((resolve) => {
    endRest = resolve;
    setTimeout(resolve, PRELOAD_REST_MS);
  }).finally(() => (endRest = null));
}

// The offscreen page is closed once the model has been released (see MODEL_IDLE_MS in ai.js).
let offscreenCloseTimer = null;

function closeOffscreenLater() {
  clearTimeout(offscreenCloseTimer);
  offscreenCloseTimer = setTimeout(async () => {
    if (modelBusy || modelQueue.length) return;
    if (await chrome.offscreen.hasDocument())
      await chrome.offscreen.closeDocument().catch(() => {});
  }, MODEL_IDLE_MS + 5000);
}

function prioritize(videoId) {
  const g = geminiLine.findIndex((item) => item.videoId === videoId);
  if (g >= 0) {
    const [item] = geminiLine.splice(g, 1);
    item.priority = true; // a hover may use the reserved allowance
    geminiLine.unshift(item);
    pumpGemini();
  }
  const i = modelQueue.findIndex((item) => item.videoId === videoId);
  if (i >= 0) {
    const [item] = modelQueue.splice(i, 1);
    item.priority = true;
    modelQueue.unshift(item);
    endRest?.();
  }
}

async function drainModelQueue() {
  if (modelBusy) return;
  modelBusy = true;
  while (modelQueue.length) {
    const item = modelQueue.shift();
    try {
      item.resolve(await item.task());
    } catch (err) {
      item.reject(err);
    }
    if (modelQueue.length && !modelQueue[0].priority) await restBetweenPreloads();
  }
  modelBusy = false;
  closeOffscreenLater();
}
