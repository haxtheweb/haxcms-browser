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
// only the button is registered; it asks for remix.js (the page's own
// world) on HAX pages alone, through executeScript, which every engine
// supports (a registered script in world MAIN is Chromium and Firefox only)
const SCRIPTS = [
  {
    id: "hax-remix-in-make-button",
    js: ["content.js"],
    matches: ALL_SITES.origins,
    runAt: "document_idle",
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

// registered again each time the browser starts (sync), so it does not rely
// on persistAcrossSessions, which not every engine keeps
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
function injectPage(target) {
  return api.scripting.executeScript({
    target,
    files: ["remix.js"],
    world: "MAIN",
  });
}

async function checkTab(tabId) {
  await injectPage({ tabId });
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
  // the button found a HAX page: remix.js into that page's own world, in the
  // frame that asked (the top one; the button runs nowhere else)
  if (
    message &&
    message.type === "inject" &&
    sender.tab &&
    typeof sender.tab.id === "number"
  ) {
    injectPage({
      tabId: sender.tab.id,
      frameIds: [typeof sender.frameId === "number" ? sender.frameId : 0],
    }).then(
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
