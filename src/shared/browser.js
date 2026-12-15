/**
 * Which browser Skim is running in.
 *
 * Skim works in Chrome and Microsoft Edge. They share the same extension APIs, but each has its own
 * built-in AI model and its own settings pages, so messages use these names instead of assuming
 * Chrome. Works in pages, content scripts and the service worker.
 */

const BROWSER = (() => {
  const brands = navigator.userAgentData?.brands?.map((entry) => entry.brand) ?? [];
  const isEdge = brands.includes("Microsoft Edge") || /\bEdg\//.test(navigator.userAgent);
  const version =
    navigator.userAgent.match(isEdge ? /\bEdg\/([\d.]+)/ : /\bChrome\/([\d.]+)/)?.[1] ?? "?";

  if (isEdge) {
    return {
      name: "Edge",
      isEdge: true,
      version,
      modelName: "Edge's built-in model",
      shortcutsPage: "edge://extensions/shortcuts",
    };
  }
  return {
    name: "Chrome",
    isEdge: false,
    version,
    modelName: "Gemini Nano",
    shortcutsPage: "chrome://extensions/shortcuts",
  };
})();
