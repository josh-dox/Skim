/**
 * Skim's background service worker.
 *
 * It keeps the cache, talks to the AI engines and answers messages from the YouTube script and
 * Skim's pages. The work is split into small files, loaded in this order.
 */

importScripts(
  "../shared/browser.js",
  "../shared/settings.js",
  "../shared/ai.js",
  "../shared/scoring.js",
  "cache.js",
  "prompts.js",
  "on-device.js",
  "usage.js",
  "gemini.js",
  "summarize.js",
  "shortcuts.js",
  "feedback.js",
  "housekeeping.js",
  "messages.js",
);
