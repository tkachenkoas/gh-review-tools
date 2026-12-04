import { getChangesUrlWithPreferences } from "./url.js";

const githubFilter = { url: [{ hostEquals: "github.com" }] };
const preferenceUpdates = new Map();

// Wait for the destination to commit before applying filters to a full navigation.
chrome.webNavigation.onCommitted.addListener(redirectToDefaults, githubFilter);
chrome.webNavigation.onHistoryStateUpdated.addListener(redirectToDefaults, githubFilter);

async function redirectToDefaults(details) {
  if (details.frameId !== 0) {
    return;
  }

  try {
    await applyPreferences(details.tabId, details.url);
  } catch (error) {
    console.warn("Could not apply GitHub diff preferences", error);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let update;
  if (message?.type === "apply-preferences" && Number.isInteger(message.tabId)) {
    update = applyPreferences(message.tabId);
  } else if (message?.type === "github-url-changed" && sender.frameId === 0 &&
      Number.isInteger(sender.tab?.id) && typeof message.url === "string") {
    update = applyPreferences(sender.tab.id, message.url);
  } else {
    return;
  }

  update.then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});

async function applyPreferences(tabId, reportedUrl) {
  // Multiple notifications can describe the same URL. Let each check see the
  // navigation requested by the preceding update before deciding what to do.
  const previous = preferenceUpdates.get(tabId) ?? Promise.resolve();
  const update = previous.catch(() => {}).then(() => updateCurrentUrl(tabId, reportedUrl));
  preferenceUpdates.set(tabId, update);

  try {
    await update;
  } finally {
    if (preferenceUpdates.get(tabId) === update) {
      preferenceUpdates.delete(tabId);
    }
  }
}

async function updateCurrentUrl(tabId, reportedUrl) {
  const preferences = await chrome.storage.sync.get(["hideWhitespace", "hideViewedFiles"]);
  const { url, pendingUrl } = await chrome.tabs.get(tabId);
  if (pendingUrl || (reportedUrl !== undefined && reportedUrl !== url)) {
    return;
  }

  const targetUrl = getChangesUrlWithPreferences(url, preferences);

  if (targetUrl) {
    await chrome.tabs.update(tabId, { url: targetUrl });
  }
}
