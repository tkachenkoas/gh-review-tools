import assert from "node:assert/strict";
import test from "node:test";

const changes = "https://github.com/acme/widgets/pull/42/changes";
const filtered = `${changes}?w=1`;

let browserState;
let onCommitted;
let onHistoryStateUpdated;
let onMessage;

globalThis.chrome = {
  webNavigation: {
    onCommitted: { addListener(listener) { onCommitted = listener; } },
    onHistoryStateUpdated: { addListener(listener) { onHistoryStateUpdated = listener; } }
  },
  runtime: { onMessage: { addListener(listener) { onMessage = listener; } } },
  storage: { sync: { get: () => browserState.getPreferences() } },
  tabs: {
    get: () => Promise.resolve({ ...browserState.tab }),
    update: (tabId, { url }) => browserState.update(tabId, url)
  }
};

await import("../background.js");

function openTab(url = changes) {
  const updates = [];
  browserState = {
    tab: { url },
    getPreferences: async () => ({ hideWhitespace: true }),
    async update(tabId, url) {
      assert.equal(tabId, 1);
      updates.push(url);
      this.tab.pendingUrl = url;
    }
  };
  return { tab: browserState.tab, updates };
}

function sendMessage(message) {
  return new Promise((resolve) => onMessage(message, { tab: { id: 1 }, frameId: 0 }, resolve));
}

test("committed, history and content script events only start one navigation", async () => {
  const { updates } = openTab();
  const details = { tabId: 1, frameId: 0, url: changes };

  await Promise.all([
    onCommitted(details),
    onHistoryStateUpdated(details),
    sendMessage({ type: "github-url-changed", url: changes })
  ]);

  assert.deepEqual(updates, [filtered]);
});

test("a delayed event cannot replace the page the user has navigated to", async () => {
  const { tab, updates } = openTab();
  const readingPreferences = Promise.withResolvers();
  const preferences = Promise.withResolvers();
  browserState.getPreferences = () => {
    readingPreferences.resolve();
    return preferences.promise;
  };

  const navigation = onHistoryStateUpdated({ tabId: 1, frameId: 0, url: changes });
  await readingPreferences.promise;
  tab.url = changes.replace("/changes", "/checks");
  preferences.resolve({ hideWhitespace: true });
  await navigation;

  assert.deepEqual(updates, []);
});

test("a content script event cannot interrupt another pending navigation", async () => {
  const { tab, updates } = openTab();
  tab.pendingUrl = changes.replace("/changes", "/checks");

  const response = await sendMessage({ type: "github-url-changed", url: changes });

  assert.deepEqual(response, { ok: true });
  assert.deepEqual(updates, []);
});

test("a popup change removes a disabled filter from the current tab", async () => {
  const { updates } = openTab(`${filtered}&diff=split#diff-file`);
  browserState.getPreferences = async () => ({ hideWhitespace: false });

  const response = await sendMessage({ type: "apply-preferences", tabId: 1 });

  assert.deepEqual(response, { ok: true });
  assert.deepEqual(updates, [`${changes}?diff=split#diff-file`]);
});
