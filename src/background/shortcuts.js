/**
 * Keyboard shortcut: Alt+Shift+S turns Skim on or off.
 */

async function toggleSkim() {
  const { enabled } = await getSettings();
  await chrome.storage.sync.set({ enabled: !enabled }); // open YouTube tabs react instantly
  return !enabled;
}

chrome.commands.onCommand.addListener((command) => {
  if (command === "toggle-skim") toggleSkim();
});
