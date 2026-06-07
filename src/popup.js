/* Threads Feed Blocker - popup.
 *
 * The popup only reads/writes chrome.storage.sync. The content script reacts via
 * chrome.storage.onChanged, so no direct tab messaging is needed (plan §8). */

const DEFAULTS = { enabled: true, hideSearch: false, hideActivity: false };
const KEYS = Object.keys(DEFAULTS);

const statusEl = document.getElementById("status");

function statusText(enabled) {
  return enabled
    ? "Feed hidden. Post instead of scrolling."
    : "Off. The feed is visible.";
}

function render(settings) {
  for (const key of KEYS) {
    const input = document.getElementById(key);
    if (input) input.checked = !!settings[key];
  }
  statusEl.textContent = statusText(settings.enabled);
}

// Load current state and reflect it in the checkboxes.
chrome.storage.sync.get(DEFAULTS, (saved) => render({ ...DEFAULTS, ...saved }));

// Write changes back on toggle. The content script picks them up via onChanged.
for (const key of KEYS) {
  const input = document.getElementById(key);
  if (!input) continue;
  input.addEventListener("change", () => {
    chrome.storage.sync.set({ [key]: input.checked });
    if (key === "enabled") {
      statusEl.textContent = statusText(input.checked);
    }
  });
}

// Keep the popup in sync if another surface (or another tab's popup) changes it.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  chrome.storage.sync.get(DEFAULTS, (saved) => render({ ...DEFAULTS, ...saved }));
});
