// offscreen.js — a hidden extension page that runs the on-device model
// when the service worker can't reach the Prompt API itself.

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen" || message.type !== "prompt") return;

  promptOnDevice(message.prompt, message.hasQuery) // true/false or a schema
    .then((text) => sendResponse({ text }))
    .catch((err) => sendResponse({ error: err.message || String(err), name: err.name }));

  return true; // async reply
});
