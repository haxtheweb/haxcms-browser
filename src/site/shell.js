/**
 * Host page for HAXcms in the browser (haxtheweb/issues#3331).
 *
 * This page owns the Worker that runs haxcms-nodejs, and shows HAXcms in an
 * iframe mounted at ./app/<session>/. The service worker (sw.js) sends every
 * request those iframe pages make back to this page, which passes it to the
 * Worker and returns the answer. Because the Worker belongs to this page,
 * HAXcms keeps running while the iframe moves between the dashboard and
 * sites.
 *
 * It also decides where sites are saved, and says so in the bar:
 *   a folder on this computer   the user picked it ("Save to a folder");
 *                               each site is a normal HAXsite folder in it
 *   this browser                the browser's private file system for this
 *                               page; the default, one tab at a time
 *   the cloud                   Google Drive, OneDrive, Dropbox, Box or a
 *                               WebDAV server ("Save to the cloud",
 *                               accounts.js; runtime/remote.cjs); the
 *                               choice is remembered, the sign-in lasts
 *                               until the tab closes
 *   nowhere (memory only)       when neither is possible; gone on reload
 * The Worker loads the sites from there on start and writes every change
 * back before it answers the request that made it (see runtime/worker.cjs).
 *
 * Publish (publish.js) puts a site on the web through this deployment's
 * publish broker (api/), or straight to hosts people sign in to.
 *
 * Sign in (accounts.js, auth.js): when someone has signed in, each site
 * they make gets their name, email and picture as its author, set through
 * HAXcms's own SEO settings route right after the site is created.
 *
 * A goggles replay link (#replay=, replay.js) starts HAXcms with nothing
 * saved, makes a scratch site holding only the replayed content, and opens
 * it with the goggles on the reported piece.
 *
 * The page can be installed as an app and kept for use with no connection
 * (offline.js), and installed it takes what other apps share to it
 * (share.js).
 */
(function () {
  "use strict";

  const { t } = globalThis.HaxcmsI18n;

  const statusText = document.getElementById("status");
  const dot = document.getElementById("dot");
  const note = document.getElementById("note");
  const storageText = document.getElementById("storage-text");
  const storageLabel = document.getElementById("storage-label");
  const storageIcon = document.getElementById("storage-icon");
  const frame = document.getElementById("app");
  const message = document.getElementById("message");
  const loading = document.getElementById("loading");
  const loadingStep = document.getElementById("loading-step");
  const loadingSlow = document.getElementById("loading-slow");
  const detailsButton = document.getElementById("details-button");
  const details = document.getElementById("details");
  const detailsList = document.getElementById("details-list");
  const folderButton = document.getElementById("folder-button");
  const reopenButton = document.getElementById("reopen-button");
  const browserButton = document.getElementById("browser-button");
  const cloudButton = document.getElementById("cloud-button");

  const scope = new URL("./", globalThis.location.href).pathname;
  // one random id per host page, so two tabs never answer for each other
  const session = Array.from(
    globalThis.crypto.getRandomValues(new Uint8Array(8)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  const mount = scope + "app/" + session + "/";
  // a link that asks to start a site (?skeleton=&name=) or to remix a
  // published one (?remix=), read once
  let pendingCreate = takeCreateLink();
  // a goggles replay (#replay=), read once; it never opens the person's sites
  const replayer = globalThis.HaxcmsReplay({
    request: signedInRequest,
    siteTokens,
    userTokens,
  });
  let pendingReplay = replayer.take();

  // asked for each time, because translations arrive after this file runs
  const runningText = () => t("HAXcms is running in your browser");
  // The version of the Worker bundle and its snapshot this page was built
  // with (scripts/build-site.mjs). Asking for them at ?v=<version> lets the
  // browser keep them cached until a build changes them (haxtheweb/issues#3452).
  const runtimeTag = document.querySelector('meta[name="haxcms-runtime"]');
  const runtimeVersion = runtimeTag
    ? String(runtimeTag.getAttribute("content") || "")
    : "";
  const runtimeQuery = /^[0-9a-f]{16}$/.test(runtimeVersion)
    ? "?v=" + runtimeVersion
    : "";
  const notSaved = () => t("Not saved: your last change did not reach storage");
  const BROWSER_STORE = "haxcms-sites";
  const BROWSER_LOCK = "haxcms-browser:browser-storage";
  // the cloud storage last used (no secrets): { provider, label, webdav: { url, username } }
  const CLOUD_CHOICE = "haxcms-browser:cloud";
  const canPickFolder = typeof globalThis.showDirectoryPicker === "function";

  // where sites are saved:
  // { kind: "folder" | "browser" | "cloud" | "memory", handle, remote, label, reason }
  let storage = { kind: "memory", handle: null, reason: "" };
  // a folder used before that needs the user's go-ahead to open again
  let remembered = null;
  // cloud storage used before that needs signing in again
  let rememberedCloud = null;
  let snapshot = null;
  let version = {};
  let running = false;
  const auth = globalThis.HaxcmsAuth();
  const publisher = globalThis.HaxcmsPublish({
    send,
    isRunning: () => running,
    auth,
    // a copy pulled back from a Waypoint goes through the same import as a
    // site from Open in HAX (handoff is made just below)
    importSite: (zip, title) => handoff.importZip(zip, title),
    openPage,
    request: signedInRequest,
    siteTokens,
    canSave: () => !storage.elsewhere,
  });
  const accounts = globalThis.HaxcmsAccounts({
    auth,
    isRunning: () => running,
    useCloud,
  });
  const offline = globalThis.HaxcmsOffline({ toast });
  const sharer = globalThis.HaxcmsShare({
    request: signedInRequest,
    siteTokens,
    send,
    isRunning: () => running,
    canSave: () => !storage.elsewhere,
    openPage,
    notify,
  });
  // a site handed over by the tab that opened this one (?handoff=1)
  const handoff = globalThis.HaxcmsHandoff({
    request: signedInRequest,
    userTokens,
    siteTokens,
    canSave: () => !storage.elsewhere,
    openPage,
    notify,
  });
  handoff.take();
  // the last change could not be written to storage
  let saveProblem = false;

  function setStatus(text, state) {
    statusText.textContent = text;
    dot.dataset.state = state || "";
  }

  // The panel over the stage while HAXcms starts. On a phone the bar's
  // status is the dot alone, so this is where the words are seen; each step
  // also goes to #status, the live region.
  let slowTimer = 0;
  function showLoading(step) {
    setStatus(step, "");
    loadingStep.textContent = step;
    loading.hidden = false;
    if (!slowTimer) {
      loadingSlow.hidden = true;
      slowTimer = setTimeout(() => {
        loadingSlow.hidden = false;
      }, 20000);
    }
  }
  function hideLoading() {
    clearTimeout(slowTimer);
    slowTimer = 0;
    loading.hidden = true;
  }

  function fail(title, error) {
    running = false;
    publisher.show(false);
    accounts.show(false);
    sharer.hide();
    setStatus(t("HAXcms could not start"), "error");
    hideLoading();
    frame.hidden = true;
    message.hidden = false;
    message.textContent = "";
    const heading = document.createElement("h1");
    heading.textContent = title;
    const text = document.createElement("pre");
    // Chrome's stack starts with the error's message; Firefox's and WebKit's
    // is only the frames, so the message is put first when it is missing
    const stack = String((error && error.stack) || "");
    const summary = String(error || "");
    text.textContent =
      stack && stack.indexOf(summary) === -1
        ? summary + "\n" + stack
        : stack || summary;
    message.append(heading, text);
  }

  // a short notice in the page, for things the user asked for that did not
  // happen (the wrong kind of folder, permission not given)
  let noticeTimer = null;
  function notify(text) {
    note.textContent = text;
    note.dataset.state = "notice";
    clearTimeout(noticeTimer);
    // then go back to saying where sites are saved
    noticeTimer = setTimeout(() => {
      if (running) {
        showStorage();
      }
    }, 15000);
  }

  // A notice with one thing to do about it, in the corner of the page:
  // toast({ text, action, run, dismiss }). A new one replaces the last.
  const toastBox = document.getElementById("toast");
  const toastText = document.getElementById("toast-text");
  const toastAction = document.getElementById("toast-action");
  const toastDismiss = document.getElementById("toast-dismiss");
  let toastRun = null;
  let toastOnDismiss = null;
  function toast(options) {
    toastRun = options.run || null;
    toastOnDismiss = options.onDismiss || null;
    toastAction.hidden = !options.action;
    toastAction.textContent = options.action || "";
    toastDismiss.textContent = options.dismiss || t("Not now");
    // shown first, then filled, so screen readers announce the text
    toastBox.hidden = false;
    toastText.textContent = options.text;
  }
  toastAction.addEventListener("click", () => {
    const run = toastRun;
    toastOnDismiss = null;
    toastBox.hidden = true;
    if (run) {
      run();
    }
  });
  function dismissToast() {
    const onDismiss = toastOnDismiss;
    toastOnDismiss = null;
    toastBox.hidden = true;
    if (onDismiss) {
      onDismiss();
    }
  }
  toastDismiss.addEventListener("click", dismissToast);
  toastBox.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      dismissToast();
    }
  });

  // what the runtime could not load, as the features people know
  const FEATURES = {
    "git-interface": () => t("revisions (git history)"),
    // PDF export falls back to the browser's print dialog instead
    // (haxtheweb/issues#3389)
    "puppeteer-core": () =>
      t("PDFs made on a server (use Save as PDF when printing)"),
  };
  // works only part of the way here: the browser makes these requests, and
  // only sites that allow requests from other websites answer them
  // (src/runtime/shims/outbound.cjs, haxtheweb/issues#3389)
  const limited = () =>
    t(
      "Anything fetched from a web address (importing a site from its address, adding a file from a link, video details, link checks) only works for sites that allow requests from other websites. Otherwise, download the file and upload it.",
    );

  function unavailableFeatures(names) {
    const features = (names || [])
      .filter((name) => Object.prototype.hasOwnProperty.call(FEATURES, name))
      .map((name) => FEATURES[name]());
    return features.length ? features.join(", ") : t("nothing");
  }

  function showDetailsPanel(open) {
    details.hidden = !open;
    detailsButton.setAttribute("aria-expanded", String(open));
  }
  detailsButton.addEventListener("click", () => {
    showDetailsPanel(details.hidden);
  });
  // Escape closes Details from inside it, back on the button that opened it
  details.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      showDetailsPanel(false);
      detailsButton.focus();
    }
  });

  // --- where sites are saved ---------------------------------------------

  function storageSentence() {
    if (storage.kind === "folder") {
      return t(
        'Saving to the folder "{folder}" on this computer. Nothing is sent to a server.',
        { folder: storage.handle.name },
      );
    }
    if (storage.kind === "cloud") {
      return storage.remote.provider === "webdav"
        ? t("Saving to {place}.", { place: storage.label })
        : t('Saving to {place}, in a "HAXcms sites" folder there.', {
            place: storage.label,
          });
    }
    if (storage.kind === "browser") {
      return canPickFolder
        ? t(
            "Saved in this browser, on this computer. Browsers can clear this storage when space runs low: save to a folder or the cloud to keep your sites.",
          )
        : t(
            "Saved in this browser, on this computer. Browsers can clear this storage when space runs low: save to the cloud to keep your sites.",
          );
    }
    return t(
      "Not being saved: {reason}. Sites made here are gone when you reload or close this tab.",
      {
        reason:
          storage.reason || t("this browser has no storage this page can use"),
      },
    );
  }

  // the bar's short name for where sites are saved, and its icon
  function storagePlace() {
    if (storage.kind === "folder") {
      return { label: storage.handle.name, icon: "folder" };
    }
    if (storage.kind === "cloud") {
      return { label: storage.label, icon: "cloud" };
    }
    if (storage.kind === "browser") {
      return { label: t("This browser"), icon: "browser" };
    }
    return { label: t("Not saved"), icon: "memory" };
  }

  function showStorage() {
    const sentence = storageSentence();
    const place = storagePlace();
    // the note under the bar shows only when it is a warning or a notice;
    // the sentence is always in Details, beside the ways to change it
    note.textContent = sentence;
    note.dataset.state = storage.kind === "memory" ? "warning" : "";
    storageText.textContent = sentence;
    storageLabel.textContent = place.label;
    storageIcon.setAttribute("href", "#i-where-" + place.icon);
    detailsButton.dataset.where = place.icon;
    folderButton.hidden = !canPickFolder;
    folderButton.textContent =
      storage.kind === "folder" ? t("Change folder") : t("Save to a folder");
    browserButton.hidden =
      storage.kind !== "folder" && storage.kind !== "cloud";
    browserButton.textContent =
      storage.kind === "cloud"
        ? t("Stop using {place}", { place: storage.label })
        : t("Stop using the folder");
    cloudButton.textContent =
      storage.kind === "cloud"
        ? t("Change cloud storage")
        : t("Save to the cloud");
    if (rememberedCloud && storage.kind !== "cloud") {
      reopenButton.hidden = false;
      reopenButton.textContent = t("Reconnect {place}", {
        place: rememberedCloud.label,
      });
    } else {
      reopenButton.hidden = !(remembered && storage.kind !== "folder");
      if (remembered) {
        reopenButton.textContent = t('Reopen folder "{folder}"', {
          folder: remembered.name,
        });
      }
    }
  }

  // --- cloud storage ---------------------------------------------------
  function loadCloudChoice() {
    try {
      const value = JSON.parse(
        globalThis.localStorage.getItem(CLOUD_CHOICE) || "null",
      );
      return value && typeof value.provider === "string" ? value : null;
    } catch (e) {
      return null;
    }
  }

  function saveCloudChoice(choice) {
    try {
      if (choice) {
        globalThis.localStorage.setItem(
          CLOUD_CHOICE,
          JSON.stringify({
            provider: choice.remote.provider,
            label: choice.label,
            webdav: choice.remote.webdav
              ? {
                  url: choice.remote.webdav.url,
                  username: choice.remote.webdav.username,
                }
              : null,
          }),
        );
      } else {
        globalThis.localStorage.removeItem(CLOUD_CHOICE);
      }
    } catch (e) {
      // storage can be off: the choice then lasts until reload
    }
  }

  // the remembered cloud choice as a storage, if it can be used without
  // asking (still signed in in this tab); null otherwise
  function cloudFromChoice(choice) {
    if (!choice) {
      return null;
    }
    if (choice.provider === "webdav") {
      // the app password is never stored: reconnecting asks for it again
      return null;
    }
    if (!auth.signedIn(choice.provider)) {
      return null;
    }
    return {
      kind: "cloud",
      remote: { provider: choice.provider },
      label: choice.label,
      reason: "",
    };
  }

  // Move HAXcms onto cloud storage (accounts.js calls this once signed in).
  // Empty there: the sites open now are copied in. Sites there already:
  // HAXcms starts again from them, like opening a folder of sites.
  async function useCloud(choice) {
    const chosen = {
      kind: "cloud",
      remote: choice.remote,
      label: choice.label,
      reason: "",
    };
    const inspected = await send("inspectRemote", { remote: choice.remote });
    saveCloudChoice(chosen);
    rememberedCloud = null;
    await forgetFolder();
    remembered = null;
    if (inspected.entries === 0 && running) {
      setStatus(
        t("Saving your sites to {place}…", { place: choice.label }),
        "",
      );
      await send("useStorage", { remote: choice.remote });
      storage = chosen;
      setStatus(runningText(), "ready");
      showStorage();
      showDetails();
      return;
    }
    try {
      await restart(chosen);
    } catch (error) {
      // don't leave HAXcms stopped: back to this browser's storage
      saveCloudChoice(null);
      await restart(await browserStorage());
      throw error;
    }
  }

  // Answer the Worker's requests for a sign-in token (cloud storage).
  function answerTokenRequest(data) {
    auth
      .token(data.provider, data.force)
      .catch(() => null)
      .then((token) => {
        if (worker) {
          worker.postMessage({
            type: "token-reply",
            requestId: data.requestId,
            token: token || "",
          });
        }
      });
  }

  // The folder last used is remembered in this browser (IndexedDB can hold a
  // folder handle), so coming back is one click instead of picking it again.
  function handleStore(mode, work) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("haxcms-browser", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("handles");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const transaction = db.transaction("handles", mode);
        const request = work(transaction.objectStore("handles"));
        transaction.oncomplete = () => {
          db.close();
          resolve(request ? request.result : undefined);
        };
        transaction.onerror = () => {
          db.close();
          reject(transaction.error);
        };
      };
    });
  }
  const recallFolder = () =>
    handleStore("readonly", (store) => store.get("folder")).catch(() => null);
  const rememberFolder = (handle) =>
    handleStore("readwrite", (store) => store.put(handle, "folder")).catch(
      () => {},
    );
  const forgetFolder = () =>
    handleStore("readwrite", (store) => store.delete("folder")).catch(() => {});

  async function permission(handle, ask) {
    const options = { mode: "readwrite" };
    if (ask && typeof handle.requestPermission === "function") {
      return handle.requestPermission(options);
    }
    if (typeof handle.queryPermission === "function") {
      return handle.queryPermission(options);
    }
    return "granted";
  }

  // Browser storage is used by one tab at a time: two runtimes writing the
  // same files would undo each other. The lock is held until the tab closes.
  let browserLock = null;
  function holdBrowserLock() {
    if (browserLock) {
      return browserLock;
    }
    if (!navigator.locks) {
      browserLock = Promise.resolve(true);
      return browserLock;
    }
    browserLock = new Promise((resolve) => {
      navigator.locks
        .request(BROWSER_LOCK, { ifAvailable: true }, (lock) => {
          resolve(!!lock);
          // keep it for as long as this page lives
          return lock ? new Promise(() => {}) : undefined;
        })
        .catch(() => resolve(false));
    });
    return browserLock;
  }

  async function browserStorage() {
    if (!navigator.storage || !navigator.storage.getDirectory) {
      return {
        kind: "memory",
        handle: null,
        reason: t("this browser has no storage this page can use"),
      };
    }
    if (!(await holdBrowserLock())) {
      return {
        kind: "memory",
        handle: null,
        reason: t(
          "HAXcms is already open in another tab, which is the one saving",
        ),
        elsewhere: true,
      };
    }
    try {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getDirectoryHandle(BROWSER_STORE, {
        create: true,
      });
      if (navigator.storage.persist) {
        // ask the browser not to clear this page's storage when space is short
        navigator.storage.persist().catch(() => {});
      }
      return { kind: "browser", handle, reason: "" };
    } catch (error) {
      return {
        kind: "memory",
        handle: null,
        reason: t("this browser would not open its storage for this page"),
      };
    }
  }

  async function chooseStorage() {
    const cloudChoice = loadCloudChoice();
    if (cloudChoice) {
      const cloud = cloudFromChoice(cloudChoice);
      if (cloud) {
        return cloud;
      }
      // sign in again first; meanwhile this browser's storage
      rememberedCloud = cloudChoice;
    }
    remembered = await answerSoon(recallFolder(), null);
    if (
      remembered &&
      (await answerSoon(permission(remembered, false), "prompt")) === "granted"
    ) {
      return { kind: "folder", handle: remembered, reason: "" };
    }
    // a folder that is not granted, or whose permission never answers, is
    // kept: the Reopen folder button asks for it again
    return browserStorage();
  }

  // Start-up never waits on the browser for long. Chrome can leave
  // queryPermission() on a remembered folder pending for good, and a start
  // that waited on it would never begin. Whatever has not answered in
  // STARTUP_WAIT counts as the fallback, and start-up carries on.
  const STARTUP_WAIT = 2000;
  function answerSoon(promise, fallback) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(fallback), STARTUP_WAIT);
      Promise.resolve(promise).then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        () => {
          clearTimeout(timer);
          resolve(fallback);
        },
      );
    });
  }

  // What is in a folder the user picked: "empty", "sites" (every folder in it
  // is a HAXsite), "site" (it is itself one HAXsite) or "other".
  async function inspectFolder(handle) {
    let sites = 0;
    for await (const [name, entry] of handle.entries()) {
      if (name.charAt(0) === ".") {
        continue;
      }
      if (entry.kind === "file") {
        return name === "site.json" ? "site" : "other";
      }
      const isSite = await entry
        .getFileHandle("site.json")
        .then(() => true)
        .catch(() => false);
      if (!isSite) {
        return "other";
      }
      sites += 1;
    }
    return sites ? "sites" : "empty";
  }

  async function useFolder(handle) {
    if ((await permission(handle, true)) !== "granted") {
      notify(t("HAXcms was not given permission to save to that folder."));
      return;
    }
    const contents = await inspectFolder(handle);
    if (contents === "site") {
      notify(
        t(
          'The folder "{folder}" is a single HAX site. Pick the folder it sits in, so HAXcms can keep each site in its own folder there.',
          { folder: handle.name },
        ),
      );
      return;
    }
    if (contents === "other") {
      notify(
        t(
          'The folder "{folder}" has other things in it. Pick an empty folder, or one that only holds HAX sites.',
          { folder: handle.name },
        ),
      );
      return;
    }
    if (
      contents === "sites" &&
      running &&
      (storage.kind === "browser" || storage.kind === "memory")
    ) {
      // the sites kept in this browser go into the folder beside the ones
      // already there (haxtheweb/issues#3458)
      await moveSitesInto(handle);
      return;
    }
    await rememberFolder(handle);
    remembered = handle;
    saveCloudChoice(null);
    rememberedCloud = null;
    if (contents === "empty" && running) {
      // keep working: the sites open now are written into the new folder
      setStatus(t("Saving your sites to the folder…"), "");
      await send("useStorage", { handle });
      storage = { kind: "folder", handle, reason: "" };
      setStatus(runningText(), "ready");
      showStorage();
      showDetails();
      return;
    }
    // the folder already holds sites: start HAXcms again from it
    await restart({ kind: "folder", handle, reason: "" });
  }

  // Moving the sites open here into a folder that already holds HAX sites
  // (haxtheweb/issues#3458). A site whose name the folder already has is
  // copied with HAXcms's own clone, which names it the way HAXcms names any
  // duplicate (-1, -2, ...) and keeps its files working under the new name;
  // the folder's own sites are left as they are. The storage the sites came
  // from (this browser's) is never changed, so if anything fails HAXcms
  // starts again from it.
  async function moveSitesInto(handle) {
    const previous = storage;
    setStatus(t("Moving your sites into the folder…"), "");
    const { clashes } = await send("beginMerge", { handle });
    const clones = [];
    try {
      for (const name of clashes) {
        const answer = await signedInRequest({
          method: "POST",
          url: "/system/api/v1/sites/" + encodeURIComponent(name) + "/clone",
          headers: Object.assign(
            { "content-type": "application/json" },
            await userTokens(),
          ),
          body: new TextEncoder().encode(JSON.stringify({ site: { name } }))
            .buffer,
        });
        const made =
          answer.json && answer.json.data && answer.json.data.name
            ? String(answer.json.data.name)
            : "";
        if (answer.status !== 200 || !made) {
          throw new Error(
            t('HAXcms could not copy "{name}" ({status})', {
              name,
              status: answer.status,
            }),
          );
        }
        clones.push({ from: name, to: made });
      }
    } catch (error) {
      await send("finishMerge", {
        cancel: true,
        clones: clones.map((clone) => clone.to),
      }).catch(() => {});
      setStatus(runningText(), "ready");
      notify(
        t("Your sites were not moved into the folder. {error}", {
          error: String((error && error.message) || error),
        }),
      );
      return;
    }
    try {
      await send("finishMerge", {});
    } catch (error) {
      // this browser's storage is as it was: start again from it
      await restart(previous);
      notify(
        t(
          "Your sites could not all be written into the folder, so HAXcms is still saving them in this browser. {error}",
          { error: String((error && error.message) || error) },
        ),
      );
      return;
    }
    await rememberFolder(handle);
    remembered = handle;
    saveCloudChoice(null);
    rememberedCloud = null;
    storage = { kind: "folder", handle, reason: "" };
    setStatus(runningText(), "ready");
    showStorage();
    showDetails();
    if (frame.getAttribute("src") && frame.contentWindow) {
      // the dashboard lists the folder's sites too now
      frame.contentWindow.location.reload();
    }
    notify(
      clones.length
        ? t(
            "Your sites are in the folder now. The folder already had a site with the same name as {sites}.",
            {
              sites: clones
                .map(
                  (clone) =>
                    '"' + clone.from + '" (saved as "' + clone.to + '")',
                )
                .join(", "),
            },
          )
        : t("Your sites are in the folder now."),
    );
  }

  folderButton.addEventListener("click", () => {
    globalThis
      .showDirectoryPicker({ mode: "readwrite", id: "haxcms-sites" })
      .then(useFolder)
      .catch((error) => {
        if (!error || error.name !== "AbortError") {
          notify(
            t("That folder could not be opened. {error}", {
              error: String(error),
            }),
          );
        }
      });
  });
  reopenButton.addEventListener("click", () => {
    if (rememberedCloud && storage.kind !== "cloud") {
      const choice = rememberedCloud;
      if (choice.provider === "webdav") {
        // the app password isn't remembered: ask for it again
        accounts.prefillWebdav(choice.webdav);
        return;
      }
      // straight from the click, so the sign-in popup isn't blocked
      auth
        .signIn(choice.provider)
        .then(() =>
          useCloud({
            remote: { provider: choice.provider },
            label: choice.label,
          }),
        )
        .catch((error) =>
          notify(
            t("Could not reconnect {place}. {error}", {
              place: choice.label,
              error: String((error && error.message) || error),
            }),
          ),
        );
      return;
    }
    useFolder(remembered).catch((error) =>
      notify(
        t("That folder could not be opened. {error}", { error: String(error) }),
      ),
    );
  });
  browserButton.addEventListener("click", () => {
    saveCloudChoice(null);
    rememberedCloud = null;
    forgetFolder()
      .then(() => {
        remembered = null;
        return browserStorage();
      })
      .then(restart)
      .catch((error) => fail(t("HAXcms could not start"), error));
  });

  // --- the Worker that runs haxcms-nodejs ------------------------------
  let worker = null;
  let nextId = 0;
  const pending = new Map();

  function send(type, args, transfer) {
    return new Promise((resolve, reject) => {
      if (!worker) {
        reject(new Error(t("HAXcms is restarting")));
        return;
      }
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      worker.postMessage(Object.assign({ id, type }, args), transfer || []);
    });
  }

  function startWorker() {
    worker = new Worker("./haxcms-worker.js" + runtimeQuery);
    worker.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === "token-request") {
        answerTokenRequest(data);
        return;
      }
      const waiting = pending.get(data.id);
      if (!waiting) {
        return;
      }
      pending.delete(data.id);
      if (data.ok) {
        waiting.resolve(data.result);
      } else {
        waiting.reject(new Error(data.error));
      }
    };
    worker.onerror = (event) => {
      fail(t("The HAXcms runtime stopped"), event.message);
    };
  }

  function stopWorker() {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    for (const waiting of pending.values()) {
      waiting.reject(new Error(t("HAXcms is restarting")));
    }
    pending.clear();
  }

  // --- cookies -----------------------------------------------------------
  // A service worker cannot set real cookies on the responses it builds, and
  // HAXcms keeps the signed-in session in one. So this page keeps the
  // session's cookies itself, in memory: it remembers what the runtime sets
  // and sends it back on later requests, as a browser would.
  const cookies = new Map();

  function rememberCookies(headers) {
    const setCookie = headers && headers["set-cookie"];
    if (!setCookie) {
      return;
    }
    for (const line of Array.isArray(setCookie) ? setCookie : [setCookie]) {
      const parts = String(line).split(";");
      const pair = parts[0];
      const equals = pair.indexOf("=");
      if (equals < 1) {
        continue;
      }
      const name = pair.slice(0, equals).trim();
      const value = pair.slice(equals + 1).trim();
      let expired = value === "";
      for (const attribute of parts.slice(1)) {
        const [key, attributeValue] = attribute.trim().split("=");
        if (/^max-age$/i.test(key) && Number(attributeValue) <= 0) {
          expired = true;
        }
        if (
          /^expires$/i.test(key) &&
          Date.parse(attributeValue) <= Date.now()
        ) {
          expired = true;
        }
      }
      if (expired) {
        cookies.delete(name);
      } else {
        cookies.set(name, value);
      }
    }
    delete headers["set-cookie"];
  }

  function cookieHeader() {
    return Array.from(cookies, ([name, value]) => name + "=" + value).join(
      "; ",
    );
  }

  // --- the signed-in person as the author of new sites -------------------
  // Right after HAXcms makes a site, the author from the sign-in is saved
  // through the same route the site editor's SEO settings use
  // (PATCH x/api/v1/site/seo), with the site token HAXcms gives that site.
  function decodeBody(body) {
    if (!body) {
      return "";
    }
    return new TextDecoder().decode(
      body instanceof ArrayBuffer ? new Uint8Array(body) : body,
    );
  }

  async function applyAuthor(siteName) {
    const identity = auth.identity();
    if (!identity || !(identity.name || identity.email)) {
      return;
    }
    const author = {};
    if (identity.name) {
      author.name = identity.name;
    }
    if (identity.email) {
      author.email = identity.email;
    }
    if (/^https:\/\//.test(identity.image || "")) {
      author.image = identity.image;
    }
    const tokens = await siteTokens(siteName);
    const saved = await signedInRequest({
      method: "PATCH",
      url: "/_sites/" + encodeURIComponent(siteName) + "/x/api/v1/site/seo",
      headers: Object.assign({ "content-type": "application/json" }, tokens),
      body: new TextEncoder().encode(
        JSON.stringify({ site: { name: siteName }, author }),
      ).buffer,
    });
    if (saved.status !== 200) {
      console.warn(
        "[haxcms-browser] the author could not be filled in (" +
          saved.status +
          ")",
      );
    }
  }

  // --- an About page and a first post, from the sign-in ------------------
  // After the author, a new site gets an About page with the person's name
  // and picture when it has no About page of its own, and a short first
  // post when it is a blog (the blog skeleton or a blog theme). Both are
  // added through HAXcms's items API, the request the editor's Add page
  // makes, so they are saved and sanitized like any page; the skeleton's own
  // pages are never changed.
  const BLOG_THEMES = ["simple-blog", "haxor-slevin", "vhs-blog-theme"];
  const ABOUT_SLUGS = ["about", "about-me", "about-us"];

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isAboutPage(item) {
    const slug = String((item && item.slug) || "")
      .split("/")
      .pop();
    const title = String((item && item.title) || "").trim();
    return ABOUT_SLUGS.indexOf(slug) !== -1 || /^about( me| us)?$/i.test(title);
  }

  function starterPages(identity, manifest, skeleton) {
    const name = identity.name;
    const items = (manifest && manifest.items) || [];
    const theme =
      manifest && manifest.metadata && manifest.metadata.theme
        ? manifest.metadata.theme.element
        : "";
    const pages = [];
    if (!items.some(isAboutPage)) {
      const picture = /^https:\/\//.test(identity.image || "")
        ? '<p><img src="' +
          escapeHtml(identity.image) +
          '" alt="' +
          escapeHtml(name) +
          '" width="160" height="160" loading="lazy"></p>\n'
        : "";
      pages.push({
        title: "About",
        contents: picture + "<p>This site is by " + escapeHtml(name) + ".</p>",
      });
    }
    if (skeleton === "blog" || BLOG_THEMES.indexOf(theme) !== -1) {
      pages.push({
        title: "Hello from " + name,
        contents:
          "<p>This is the first post on this site. Edit it to say hello, or delete it and write your own.</p>",
      });
    }
    return pages;
  }

  async function addStarterPages(site) {
    const identity = auth.identity();
    if (!identity || !identity.name) {
      return;
    }
    const read = await signedInRequest({
      method: "GET",
      url: "/_sites/" + encodeURIComponent(site.name) + "/site.json",
      headers: {},
    });
    if (read.status !== 200 || !read.json) {
      return;
    }
    const pages = starterPages(identity, read.json, site.skeleton);
    if (!pages.length) {
      return;
    }
    const tokens = await siteTokens(site.name);
    for (const page of pages) {
      const added = await signedInRequest({
        method: "POST",
        url: "/_sites/" + encodeURIComponent(site.name) + "/x/api/v1/items",
        headers: Object.assign({ "content-type": "application/json" }, tokens),
        body: new TextEncoder().encode(
          JSON.stringify({ site: { name: site.name }, node: page }),
        ).buffer,
      });
      if (added.status !== 200) {
        console.warn(
          "[haxcms-browser] " +
            page.title +
            " could not be added (" +
            added.status +
            ")",
        );
      }
    }
  }

  // the skeleton a create-site request names, or "". Read before the request
  // is sent: its body is handed to the Worker and is empty afterwards.
  function requestedSkeleton(request) {
    if (
      request.method !== "POST" ||
      !/\/system\/api\/v1\/sites\/?$/.test(String(request.url).split("?")[0])
    ) {
      return "";
    }
    try {
      const body = JSON.parse(decodeBody(request.body));
      const build = (body && body.build) || {};
      return typeof build.skeletonMachineName === "string"
        ? build.skeletonMachineName
        : "";
    } catch (e) {
      return "";
    }
  }

  // the site a successful create-site response is for, or ""
  function createdSite(request, response) {
    if (
      request.method !== "POST" ||
      !/\/system\/api\/v1\/sites\/?$/.test(String(request.url).split("?")[0]) ||
      response.status !== 200
    ) {
      return "";
    }
    try {
      const body = JSON.parse(decodeBody(response.body));
      const link = String((body && body.link) || "");
      const match = /\/_sites\/([^/]+)\/?$/.exec(link);
      return match ? decodeURIComponent(match[1]) : "";
    } catch (e) {
      return "";
    }
  }

  // --- requests relayed by the service worker --------------------------
  function onServiceWorkerMessage(event) {
    // only this origin's service worker can reach this listener
    if (event.origin && event.origin !== globalThis.location.origin) {
      return;
    }
    const data = event.data || {};
    if (data.type !== "haxcms-request" || data.session !== session) {
      return; // another tab's session: that tab answers
    }
    const port = event.ports[0];
    port.postMessage({ ack: true });
    dispatch(data.request)
      .then((response) => {
        port.postMessage({ response }, response.body ? [response.body] : []);
      })
      .catch((error) => {
        console.error("[haxcms-browser]", error);
        port.postMessage({ error: String((error && error.message) || error) });
      });
  }

  // One request to HAXcms, with the session's cookies, the way the service
  // worker's relayed requests and this page's own both go.
  function dispatch(original) {
    const request = Object.assign({}, original, { binary: true });
    const skeleton = requestedSkeleton(request);
    request.headers = Object.assign({}, request.headers);
    if (cookies.size) {
      request.headers.cookie = cookieHeader();
    }
    return send("request", request, request.body ? [request.body] : []).then(
      async (response) => {
        rememberCookies(response.headers);
        const newSite = createdSite(request, response);
        if (newSite) {
          // before answering, so the dashboard opens the site with its
          // author and pages
          await applyAuthor(newSite).catch((error) =>
            console.warn("[haxcms-browser]", error),
          );
          await addStarterPages({ name: newSite, skeleton }).catch((error) =>
            console.warn("[haxcms-browser]", error),
          );
        }
        if (response.saveFailed) {
          // HAXcms shows its own error; the bar says why, until a later
          // change is saved
          saveProblem = true;
          setStatus(notSaved(), "error");
        } else if (
          saveProblem &&
          !/^(GET|HEAD|OPTIONS)$/.test(request.method)
        ) {
          saveProblem = false;
          setStatus(runningText(), "ready");
        }
        return response;
      },
    );
  }

  // A request this page makes itself (share.js), as a page inside the
  // session would: same origin, answered as { status, json }.
  async function signedInRequest(request) {
    const response = await dispatch({
      method: request.method,
      url: request.url,
      headers: Object.assign(
        {
          origin: globalThis.location.origin,
          referer: globalThis.location.origin + mount,
        },
        request.headers,
      ),
      body: request.body || null,
    });
    let json = null;
    try {
      json = JSON.parse(new TextDecoder().decode(response.body));
    } catch (e) {
      json = null;
    }
    return { status: response.status, json };
  }

  // The tokens HAXcms wants on a change to a site, for the local user: the
  // same ones it hands the editor on a site's pages. The sign-in from when
  // HAXcms started is used while it lasts, then the user is signed in again.
  let sessionJwt = "";
  function rememberSignIn(signedIn) {
    rememberCookies(signedIn.headers);
    try {
      sessionJwt = JSON.parse(globalThis.atob(signedIn.body)).jwt || "";
    } catch (e) {
      sessionJwt = "";
    }
  }
  async function siteTokens(site) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!sessionJwt || attempt) {
        rememberSignIn(await send("signIn", {}));
      }
      const answer = await signedInRequest({
        method: "GET",
        url:
          "/system/api/v1/session/connection-test?siteName=" +
          encodeURIComponent(site),
        headers: { authorization: "Bearer " + sessionJwt },
      });
      const granted = answer.json || {};
      if (granted.authenticated && granted.jwt && granted.siteToken) {
        return {
          authorization: "Bearer " + granted.jwt,
          "x-haxcms-site-token": granted.siteToken,
        };
      }
    }
    throw new Error(t("HAXcms did not open the site for writing"));
  }

  // the headers HAXcms wants on a request that is not for one site (making a
  // site): the session's jwt and the local user's request token
  async function userTokens() {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!sessionJwt || attempt) {
        rememberSignIn(await send("signIn", {}));
      }
      const answer = await signedInRequest({
        method: "GET",
        url: "/system/api/v1/session/connection-test",
        headers: { authorization: "Bearer " + sessionJwt },
      });
      const granted = answer.json || {};
      if (granted.authenticated && granted.jwt && granted.userToken) {
        return {
          authorization: "Bearer " + granted.jwt,
          "x-haxcms-user-token": granted.userToken,
        };
      }
    }
    throw new Error("HAXcms did not sign in the local user");
  }

  // show a page of a site in the frame
  function openPage(site, slug) {
    if (running && frame.contentWindow) {
      frame.contentWindow.location.assign(
        mount +
          "_sites/" +
          encodeURIComponent(site) +
          "/" +
          String(slug || "")
            .split("/")
            .map(encodeURIComponent)
            .join("/"),
      );
    }
  }

  async function registerServiceWorker() {
    let registration;
    try {
      registration = await navigator.serviceWorker.register("./sw.js", {
        scope: "./",
        // always ask the web server for sw.js itself: a fixed service
        // worker has to be able to reach every browser
        updateViaCache: "none",
      });
    } catch (error) {
      // with no connection the browser cannot look for a newer sw.js; the
      // one already running this page is the one to use
      if (!navigator.serviceWorker.controller) {
        throw error;
      }
    }
    return registration || navigator.serviceWorker.ready;
  }

  async function loadJson(url, cache) {
    const response = await fetch(url, { cache: cache || "no-cache" });
    if (!response.ok) {
      throw new Error(
        t("{url} answered {status}", { url, status: response.status }),
      );
    }
    return response.json();
  }

  // --- starting (and restarting) HAXcms ---------------------------------
  let lastBoot = null;

  function showDetails() {
    detailsList.textContent = "";
    const add = (label, value) => {
      const term = document.createElement("dt");
      term.textContent = label;
      const description = document.createElement("dd");
      description.textContent = value;
      // each pair is a tile: a div is the one wrapper a dl allows
      const row = document.createElement("div");
      row.append(term, description);
      detailsList.append(row);
    };
    if (lastBoot) {
      add(
        t("Running"),
        t(
          "haxcms-nodejs in this browser tab ({mode} mode), started in {seconds} s",
          { mode: lastBoot.mode, seconds: lastBoot.seconds },
        ),
      );
    }
    add(
      t("Saving to"),
      storage.kind === "folder"
        ? t(
            'The folder "{folder}" on this computer. Each site is its own folder in it.',
            { folder: storage.handle.name },
          )
        : storage.kind === "cloud"
          ? storage.remote.provider === "webdav"
            ? t("{place}, at {url}. Each site is its own folder in it.", {
                place: storage.label,
                url: storage.remote.webdav.url,
              })
            : t(
                '{place}, in the "HAXcms sites" folder HAXcms made there. Each site is its own folder in it.',
                { place: storage.label },
              )
          : storage.kind === "browser"
            ? t(
                "This browser's storage for this page. Clearing site data for this page removes it.",
              )
            : t("Nowhere: {reason}", { reason: storage.reason }),
    );
    if (lastBoot) {
      add(t("Not available here"), unavailableFeatures(lastBoot.unavailable));
      add(t("Limited here"), limited());
    }
    add(
      t("Build"),
      "haxcms-browser " +
        (version.haxcmsBrowser || "local") +
        ", haxcms-nodejs " +
        (version.haxcmsNodejs || "local") +
        (version.built ? ", " + version.built : ""),
    );
  }

  // ?skeleton=<machine name>&name=<site name> on this page's address opens
  // the dashboard's create step with that starter picked and the name filled
  // in (haxtheweb/issues#3374): the landing page's picker and agents hand
  // people this link. Read once and taken out of the address, so a reload
  // does not start over. Nothing is created until the person confirms.
  function takeCreateLink() {
    let url;
    try {
      url = new URL(globalThis.location.href);
    } catch (e) {
      return null;
    }
    const skeleton = url.searchParams.get("skeleton");
    const name = url.searchParams.get("name");
    const remix = url.searchParams.get("remix");
    if (skeleton === null && name === null && remix === null) {
      return null;
    }
    url.searchParams.delete("skeleton");
    url.searchParams.delete("name");
    url.searchParams.delete("remix");
    globalThis.history.replaceState(globalThis.history.state, "", url.href);
    // ?remix=<address of a published HAX site>: the remix_site tool and form
    // every published HAX site carries hand people this. It opens the
    // dashboard's From a URL import with the address and the HAXcms kind
    // filled in; nothing is fetched or made until the person continues.
    if (remix !== null) {
      const address = remixAddress(remix);
      return address === "" ? null : { remix: address };
    }
    // a machine name, checked against HAXcms's skeleton list before use
    if (skeleton === null || !/^[a-z0-9-]{1,100}$/.test(skeleton)) {
      return null;
    }
    return { skeleton, name: String(name || "").slice(0, 200) };
  }

  // the scratch site's replayed page with the goggles on, or the dashboard
  // with a notice when the replay cannot be opened
  async function replayAddress(replay) {
    try {
      const opened = await replayer.open(replay);
      notify(
        [
          t(
            "Goggles replay: a scratch site in this tab only. Nothing is saved.",
          ),
        ]
          .concat(opened.notes)
          .join(" "),
      );
      return (
        mount +
        "_sites/" +
        encodeURIComponent(opened.site) +
        "/" +
        String(opened.slug).split("/").map(encodeURIComponent).join("/") +
        "?" +
        opened.query
      );
    } catch (error) {
      console.warn("[haxcms-browser] replay", error);
      notify(
        t("The goggles replay could not be opened: {error}", {
          error: String((error && error.message) || error),
        }),
      );
      return mount;
    }
  }

  // the address a remix link names, as an http(s) URL without a login,
  // query or fragment, or "" when it is not one
  function remixAddress(value) {
    if (typeof value !== "string" || value.length > 2048) {
      return "";
    }
    let url;
    try {
      url = new URL(value.trim());
    } catch (e) {
      return "";
    }
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username !== "" ||
      url.password !== ""
    ) {
      return "";
    }
    url.search = "";
    url.hash = "";
    return url.href;
  }

  // the dashboard address for a create or remix link, or the dashboard
  // itself when HAXcms has no enabled skeleton by that machine name
  async function dashboardAddress(link) {
    if (!link) {
      return mount;
    }
    if (link.remix) {
      // app-hax's own deep link into the From a URL import
      const query = new URLSearchParams({
        "import-url": link.remix,
        "import-type": "haxcms",
      });
      return mount + "?" + query.toString();
    }
    let listed = [];
    try {
      const answer = await signedInRequest({
        method: "GET",
        url: "/system/api/v1/skeletons",
        headers: { authorization: "Bearer " + sessionJwt },
      });
      const data = answer.status === 200 && answer.json && answer.json.data;
      listed = Array.isArray(data) ? data : [];
    } catch (error) {
      console.warn("[haxcms-browser] skeletons", error);
    }
    const known = listed.some(
      (item) =>
        item &&
        typeof item.machineName === "string" &&
        item.machineName === link.skeleton,
    );
    if (!known) {
      return mount;
    }
    // the dashboard's own deep link: it picks the starter, fills in the
    // name (it cleans that itself) and waits for the person to confirm
    const query = new URLSearchParams({ "use-case": link.skeleton });
    if (link.name) {
      query.set("name", link.name);
    }
    return mount + "?" + query.toString();
  }

  async function boot(chosen) {
    const began = performance.now();
    storage = chosen;
    showLoading(t("Downloading HAXcms and starting it in this tab…"));
    // the first start made the Worker as the page loaded (see start)
    if (!worker) {
      startWorker();
    }
    const booted = await send("boot", {
      snapshot,
      root: "/haxcms",
      basePath: mount,
      origin: globalThis.location.origin,
      // what this tab can do that HAXcms elsewhere can't, for its tips
      features: { folder: canPickFolder },
      // The browser's own storage goes by name and the Worker opens it:
      // WebKit cannot send a directory handle to a Worker. Only a folder
      // the person picked (Chromium only) is sent as a handle.
      storage: storage.remote
        ? { remote: storage.remote }
        : storage.kind === "browser"
          ? { browser: BROWSER_STORE }
          : storage.handle
            ? { handle: storage.handle }
            : null,
    });
    // one local user, so sign in for them: HAXcms then opens signed in
    showLoading(t("Signing you in…"));
    const signedIn = await send("signIn", {});
    if (signedIn.status !== 200) {
      throw new Error(
        t("could not sign in the local user ({status})", {
          status: signedIn.status,
        }),
      );
    }
    rememberSignIn(signedIn);
    lastBoot = {
      mode: booted.mode,
      unavailable: booted.unavailable,
      seconds: ((performance.now() - began) / 1000).toFixed(1),
    };
    running = true;
    publisher.show(true);
    accounts.show(true);
    showStorage();
    showDetails();
    sharer
      .start()
      .catch((error) => console.warn("[haxcms-browser] share", error));
    // a create link opens once, on the first start that can take it
    const link = pendingCreate;
    pendingCreate = null;
    showLoading(t("Opening the HAX dashboard…"));
    let address = await dashboardAddress(link);
    const replay = pendingReplay;
    pendingReplay = null;
    if (replay) {
      address = await replayAddress(replay);
    }
    message.hidden = true;
    frame.hidden = false;
    if (frame.getAttribute("src")) {
      frame.contentWindow.location.replace(address);
    } else {
      frame.src = address;
    }
    handoff.started();
  }

  // Take the HAXcms page out of the frame and wait until it is gone. A page
  // left open across a restart keeps asking for things: its requests fail
  // while HAXcms is down, it signs itself out, and that sign-out lands on
  // the HAXcms that has just started (the user then meets a sign-in form).
  function emptyFrame() {
    if (!frame.getAttribute("src")) {
      return Promise.resolve();
    }
    frame.hidden = true;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      frame.addEventListener(
        "load",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      frame.contentWindow.location.replace("about:blank");
    });
  }

  async function restart(chosen) {
    running = false;
    publisher.show(false);
    accounts.show(false);
    sharer.hide();
    saveProblem = false;
    showLoading(t("Starting HAXcms in your browser…"));
    await emptyFrame();
    stopWorker();
    cookies.clear();
    sessionJwt = "";
    await boot(chosen);
  }

  async function start() {
    await globalThis.HaxcmsI18n.ready;
    if (!("serviceWorker" in navigator) || !globalThis.Worker) {
      fail(
        t("This browser can't run HAXcms in a tab"),
        t(
          "It needs service workers and web workers. Private windows in some browsers turn service workers off.",
        ),
      );
      return;
    }
    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage);
    showLoading(t("Getting things ready…"));
    // Make the Worker now, so its script (the biggest file here) downloads
    // and compiles while the service worker, the snapshot and the storage
    // choice are settled; boot is sent to it once they are
    // (haxtheweb/issues#3452). A message sent before its script runs waits.
    startWorker();
    frame.addEventListener("load", () => {
      if (running) {
        hideLoading();
        setStatus(
          saveProblem ? notSaved() : runningText(),
          saveProblem ? "error" : "ready",
        );
      }
    });
    const loaded = await Promise.all([
      registerServiceWorker(),
      runtimeQuery
        ? loadJson("./haxcms-snapshot.json" + runtimeQuery, "default")
        : loadJson("./haxcms-snapshot.json"),
      loadJson("./version.json").catch(() => ({})),
      // a replay starts with nothing saved, whatever was used last time
      pendingReplay
        ? Promise.resolve({
            kind: "memory",
            handle: null,
            reason: t("this is a goggles replay"),
          })
        : chooseStorage(),
    ]);
    snapshot = loaded[1];
    version = loaded[2];
    offline
      .start()
      .catch((error) => console.warn("[haxcms-browser] offline", error));
    try {
      await boot(loaded[3]);
    } catch (error) {
      if (loaded[3].kind === "cloud") {
        console.warn("[haxcms-browser]", error);
        rememberedCloud = loadCloudChoice();
        await restart(await browserStorage());
        notify(
          t(
            "{place} could not be opened, so HAXcms started from this browser's storage. {error}",
            {
              place: loaded[3].label,
              error: String((error && error.message) || error),
            },
          ),
        );
        return;
      }
      if (loaded[3].kind !== "folder") {
        throw error;
      }
      // the remembered folder is gone or unreadable: carry on without it
      console.warn("[haxcms-browser]", error);
      await forgetFolder();
      remembered = null;
      await restart(await browserStorage());
      notify(
        t(
          "The folder used last time could not be opened, so HAXcms started from this browser's storage.",
        ),
      );
    }
  }

  // A folder can be changed by other programs while this tab is in the
  // background; pick that up when the user comes back.
  let refreshing = false;
  function refreshFromFolder() {
    if (
      !running ||
      refreshing ||
      storage.kind !== "folder" ||
      document.visibilityState !== "visible"
    ) {
      return;
    }
    refreshing = true;
    send("refreshStorage", {})
      .then((result) => {
        if (result.updated || result.removed) {
          notify(
            t(
              "Picked up changes made in the folder outside HAXcms ({count} file(s)). Reload the page you are on to see them.",
              { count: result.updated + result.removed },
            ),
          );
        }
      })
      .catch((error) => console.warn("[haxcms-browser]", error))
      .finally(() => {
        refreshing = false;
      });
  }
  document.addEventListener("visibilitychange", refreshFromFolder);
  globalThis.addEventListener("focus", refreshFromFolder);

  // with nowhere to save, closing or reloading loses the sites: say so first
  globalThis.addEventListener("beforeunload", (event) => {
    if (running && storage.kind === "memory") {
      event.preventDefault();
    }
  });

  start().catch((error) => fail(t("HAXcms could not start"), error));
})();
