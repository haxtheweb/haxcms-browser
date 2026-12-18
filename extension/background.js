/**
 * Remix in Make: the background (haxtheweb/issues#3551).
 *
 * Keeps the "Find HAX sites as I browse" scripts registered exactly while
 * the person has granted access to all sites (an optional permission they
 * turn on from the toolbar), and marks the toolbar button on tabs that are
 * remixable HAX sites. Without that permission nothing runs on any page
 * until the person clicks the toolbar button (activeTab).
 */
"use strict";

const api = globalThis.browser || globalThis.chrome;
const ALL_SITES = { origins: ["http://*/*", "https://*/*"] };
const SCRIPTS = [
  {
    id: "hax-remix-in-make-page",
    js: ["remix.js"],
    matches: ALL_SITES.origins,
    runAt: "document_idle",
    world: "MAIN",
    persistAcrossSessions: true,
  },
  {
    id: "hax-remix-in-make-button",
    js: ["content.js"],
    matches: ALL_SITES.origins,
    runAt: "document_idle",
    persistAcrossSessions: true,
  },
];

async function sync() {
  const granted = await api.permissions.contains(ALL_SITES);
  const ids = SCRIPTS.map((script) => script.id);
  const registered = (
    await api.scripting.getRegisteredContentScripts({ ids })
  ).map((script) => script.id);
  if (granted && registered.length !== ids.length) {
    if (registered.length > 0) {
      await api.scripting.unregisterContentScripts({ ids: registered });
    }
    await api.scripting.registerContentScripts(SCRIPTS);
  } else if (!granted && registered.length > 0) {
    await api.scripting.unregisterContentScripts({ ids: registered });
  }
}

function syncLater() {
  sync().catch((error) => console.warn("[remix-in-make]", error));
}

api.runtime.onInstalled.addListener(syncLater);
api.runtime.onStartup.addListener(syncLater);
api.permissions.onAdded.addListener(syncLater);
api.permissions.onRemoved.addListener(syncLater);

/**
 * "Check this page" from the toolbar: puts the page-side script and the
 * button into that one tab (activeTab, granted by the person's click on the
 * toolbar button) and asks the button to show its answer, even when the site
 * can't be remixed or its offer was hidden. Running twice is harmless: each
 * script runs once per page.
 */
async function checkTab(tabId) {
  await api.scripting.executeScript({
    target: { tabId },
    files: ["remix.js"],
    world: "MAIN",
  });
  await api.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
  });
  await api.tabs.sendMessage(tabId, { type: "check" });
}
globalThis.checkTab = checkTab;

api.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    message &&
    message.type === "check-tab" &&
    !sender.tab &&
    typeof message.tabId === "number"
  ) {
    checkTab(message.tabId).then(
      () => reply({ ok: true }),
      (error) => reply({ ok: false, error: String(error && error.message) }),
    );
    return true;
  }
  if (
    !message ||
    message.type !== "status" ||
    !sender.tab ||
    typeof sender.tab.id !== "number"
  ) {
    return undefined;
  }
  const tabId = sender.tab.id;
  const remixable = message.remixable === true;
  api.action
    .setBadgeText({ tabId, text: remixable ? "✓" : "" })
    .catch(() => {});
  api.action
    .setBadgeBackgroundColor({ tabId, color: "#001e44" })
    .catch(() => {});
  api.action
    .setTitle({
      tabId,
      title: api.i18n.getMessage(
        remixable ? "actionTitleRemixable" : "actionTitle",
      ),
    })
    .catch(() => {});
  return undefined;
});
