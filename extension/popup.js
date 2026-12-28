/**
 * Remix in Make: the toolbar popup (haxtheweb/issues#3551). What the
 * current tab is, a "Check this page" button when nothing has looked at it
 * yet (activeTab: only this tab, only now), the opt-in to find HAX sites as
 * the person browses, the Make address and the sites the offer was hidden on.
 */
"use strict";

const api = globalThis.browser || globalThis.chrome;
const ALL_SITES = { origins: ["http://*/*", "https://*/*"] };
const DEFAULT_MAKE = "https://browser.hax.cloud/";
const t = (key, subs) => api.i18n.getMessage(key, subs) || key;
const byId = (id) => document.getElementById(id);

for (const node of document.querySelectorAll("[data-i18n]")) {
  node.textContent = t(node.dataset.i18n);
}
document.title = t("name");
document.documentElement.lang = api.i18n.getUILanguage() || "en";
document.documentElement.dir = api.i18n.getMessage("@@bidi_dir") || "ltr";

// https, or http on this computer; "" when it is neither
function makeAddress(value) {
  try {
    const url = new URL(String(value));
    const local =
      url.protocol === "http:" &&
      (url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname.endsWith(".localhost"));
    if (
      (url.protocol === "https:" || local) &&
      !url.username &&
      !url.password
    ) {
      url.hash = "";
      url.search = "";
      return url.href;
    }
  } catch (e) {
    // not an address
  }
  return "";
}

async function activeTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

function isWebPage(tab) {
  return !!tab && typeof tab.url === "string" && /^https?:\/\//.test(tab.url);
}

async function askTab(tab, message) {
  try {
    return await api.tabs.sendMessage(tab.id, message);
  } catch (e) {
    return null;
  }
}

function describe(status) {
  if (!status || status.pending) {
    return t("popupLooking");
  }
  if (!status.hax) {
    return t("popupNotHax");
  }
  if (!status.remixable) {
    return t("reason_" + String(status.reason || "").replace(/-/g, "_"));
  }
  return t("popupRemixable", [String(status.title || "")]);
}

async function showStatus() {
  const tab = await activeTab();
  const line = byId("page-status");
  const check = byId("check");
  if (!isWebPage(tab)) {
    line.textContent = t("popupNotWebPage");
    check.hidden = true;
    return;
  }
  const status = await askTab(tab, { type: "status" });
  if (status === null) {
    line.textContent = t("popupNotChecked");
    check.hidden = false;
    return;
  }
  check.hidden = true;
  line.textContent = describe(status);
  if (status.pending) {
    setTimeout(showStatus, 500);
  }
}

byId("check").addEventListener("click", async () => {
  const tab = await activeTab();
  if (!isWebPage(tab)) {
    return;
  }
  byId("check").hidden = true;
  byId("page-status").textContent = t("popupLooking");
  const answer = await api.runtime.sendMessage({
    type: "check-tab",
    tabId: tab.id,
  });
  if (!answer || !answer.ok) {
    byId("page-status").textContent = t("popupCantCheck");
    return;
  }
  showStatus();
});

// find HAX sites as I browse: the optional permission for all sites;
// background.js registers the scripts when it is granted
const auto = byId("auto");
api.permissions.contains(ALL_SITES).then((granted) => {
  auto.checked = granted;
});
auto.addEventListener("change", () => {
  // asked straight from the click, as the browser requires
  const asked = auto.checked
    ? api.permissions.request(ALL_SITES)
    : api.permissions.remove(ALL_SITES).then(() => false);
  asked.then(
    (granted) => {
      auto.checked = granted;
    },
    () => {
      auto.checked = false;
    },
  );
});

// the Make that sites are sent to
const make = byId("make");
const makeStatus = byId("make-status");
api.storage.local.get(["make", "hidden"]).then((stored) => {
  make.value = typeof stored.make === "string" ? stored.make : "";
  showHidden(Array.isArray(stored.hidden) ? stored.hidden : []);
});
byId("make-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const value = make.value.trim();
  if (value === "") {
    await api.storage.local.remove("make");
    makeStatus.textContent = t("popupMakeDefault", [DEFAULT_MAKE]);
    return;
  }
  const address = makeAddress(value);
  if (address === "") {
    makeStatus.textContent = t("popupMakeInvalid");
    make.setAttribute("aria-invalid", "true");
    make.focus();
    return;
  }
  make.removeAttribute("aria-invalid");
  make.value = address;
  await api.storage.local.set({ make: address });
  makeStatus.textContent = t("popupMakeSaved", [address]);
});

function showHidden(hidden) {
  const button = byId("unhide");
  button.hidden = hidden.length === 0;
  button.textContent = t("popupUnhide", [String(hidden.length)]);
}
byId("unhide").addEventListener("click", async () => {
  await api.storage.local.remove("hidden");
  showHidden([]);
});

showStatus();
