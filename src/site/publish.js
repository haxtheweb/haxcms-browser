/**
 * Publish a site from the browser (haxtheweb/issues#3341, #3422).
 *
 * The dialog shows every place a site can go as a card (waypoint-cards.js):
 * Make's built-in supported list (waypoints.json) and a host connected by
 * its web address. "Waypoint" is the developer's word for such a place
 * (https://github.com/haxtheweb/waypoint-schema); people see each place's
 * own name, what it can do, who runs it and who certifies it, and "Launch"
 * for going live. A place this tab is connected to is lit; picking any
 * other shows what it is and a Connect button.
 *
 * Two kinds of place:
 * - Native: it answers the Waypoint spec's API (publish-waypoint.js). Surge
 *   is one, through this deployment's own bridge (api/waypoints/surge.js),
 *   as is any host connected by address. Connecting opens the place's own
 *   approval page; the pass that comes back is kept in this tab's memory.
 *   A connected place whose definition offers a preview (capabilities and
 *   endpoints.preview) also shows Preview before Launch: a private copy
 *   opened in a new tab, which never changes what is live. One that keeps
 *   copies (capabilities.beam with endpoints.beams and beam) also shows
 *   Save a copy, and lists the copies it keeps of this site, each of which
 *   can be opened here as a new site (site-archive.js, then HAXcms's own
 *   import through handoff.importZip). People never see "beam".
 * - Adapter: a host the page calls straight from the browser with its own
 *   code (publish-hosts.js: GitHub Pages, GitLab Pages, Codeberg Pages,
 *   Netlify, Vercel), offered when this deployment has its sign-in set up.
 *   Connecting is signing in (auth.js).
 *
 * The Worker packs the site (runtime/publish.cjs: the files the HAX CLI
 * publishes) and the site itself is never changed, with one exception the
 * person asks for: before a site's first launch, the old page addresses
 * HAXcms recorded while it was built (haxtheweb/issues#3580) can be cleared.
 * They are listed with a checkbox that starts unticked, and cleared through
 * HAXcms's own API only when it is ticked and the site is about to be packed
 * for Launch. A site launched from this browser, or with an address of its
 * own (CNAME), isn't asked about. Remembered in this
 * browser (localStorage), as a convenience: the place last used for each
 * site and the name used there. Never a password, token or pass.
 *
 * shell.js creates this with HaxcmsPublish({ send, isRunning, auth,
 * importSite, openPage, request, siteTokens, canSave }), where send talks to
 * the Worker, request and siteTokens are for HAXcms's API, canSave() says
 * whether this tab saves the sites, auth is HaxcmsAuth, importSite(zipBlob, title) is handoff.importZip (resolves the
 * new site's name) and openPage(site, slug) opens a page in the editor.
 */
(function () {
  "use strict";

  const { t, nodes } = globalThis.HaxcmsI18n;

  const HOST_KEY = "haxcms-browser:publish-hosts";
  const CUSTOM = "waypoint";
  // how many old page addresses are listed before "And {count} more"
  const OLD_SHOWN = 5;

  function byId(id) {
    return document.getElementById(id);
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 * 1024) {
      return (bytes / (1024 * 1024)).toFixed(1) + " MB";
    }
    return Math.max(1, Math.round(bytes / 1024)) + " KB";
  }

  // per site: the place last used and the name used there, with
  // launched: false while only copies were saved
  function rememberedHosts() {
    try {
      const value = JSON.parse(
        globalThis.localStorage.getItem(HOST_KEY) || "{}",
      );
      return value && typeof value === "object" ? value : {};
    } catch (e) {
      return {};
    }
  }

  function rememberHost(site, host, name, launched) {
    try {
      const all = rememberedHosts();
      const before = all[site];
      all[site] = { host, name };
      if (!launched && (!before || before.launched === false)) {
        all[site].launched = false;
      }
      globalThis.localStorage.setItem(HOST_KEY, JSON.stringify(all));
    } catch (e) {
      // only a convenience
    }
  }

  function webUrl(value) {
    try {
      const url = new URL(String(value));
      return /^https?:$/.test(url.protocol) ? url : null;
    } catch (e) {
      return null;
    }
  }

  function anchor(href, text) {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = text;
    return link;
  }

  globalThis.HaxcmsPublish = function HaxcmsPublish(options) {
    const send = options.send;
    const isRunning = options.isRunning;
    // a copy pulled back from a place: HAXcms's import (handoff.importZip),
    // then the new site opened in the editor
    const importSite = options.importSite;
    const openPage = options.openPage;
    const auth = options.auth;
    const request = options.request;
    const siteTokens = options.siteTokens;
    const canSave = options.canSave;
    const hostsApi = globalThis.HaxcmsPublishHosts;
    const waypointApi = globalThis.HaxcmsPublishWaypoint;
    const cards = globalThis.HaxcmsWaypointCards;

    const button = byId("publish-button");
    const dialog = byId("publish");
    const form = byId("publish-form");
    const none = byId("publish-none");
    const offlineNote = byId("publish-offline");
    const fields = byId("publish-fields");
    const siteSelect = byId("publish-site");
    const cardList = byId("publish-cards");
    const hostSelect = byId("publish-host");
    const aboutPanel = byId("publish-about");
    const connectButton = byId("publish-connect");
    const disconnectButton = byId("publish-disconnect");
    const ownLink = byId("publish-own");
    const accountPart = byId("publish-account-host");
    const nameInput = byId("publish-name");
    const hostAccountText = byId("publish-host-account-text");
    const waypointPart = byId("publish-waypoint");
    const addressPart = byId("publish-waypoint-address-part");
    const waypointAddress = byId("publish-waypoint-address");
    const waypointName = byId("publish-waypoint-name");
    const waypointNameHelp = byId("publish-waypoint-name-help");
    const status = byId("publish-status");
    const submit = byId("publish-submit");
    const visitLink = byId("publish-visit");
    const previewButton = byId("publish-preview");
    const storeButton = byId("publish-store");
    const copiesPart = byId("publish-copies");
    const copiesButton = byId("publish-copies-show");
    const copiesList = byId("publish-copies-list");
    const archiveApi = globalThis.HaxcmsSiteArchive;
    const cancel = byId("publish-cancel");
    const pluginsPart = byId("publish-plugins");
    const pluginsAbout = byId("publish-plugins-about");
    const pluginsList = byId("publish-plugins-list");
    // the site's plugins that need a server: { site, list } once read
    let needing = { site: "", list: [] };
    const oldPart = byId("publish-old");
    const oldList = byId("publish-old-list");
    const oldClear = byId("publish-old-clear");

    // the places this page can launch to now:
    // [{ id, kind: "native" | "adapter", source, provider, info, certified,
    //    maxBytes, preview, store, installUrl }]
    let hosts = [];
    let chosen = "";
    let sites = [];
    let busy = false;
    // the place and site the name fields were last filled for: they are
    // filled again only when either changes, never over what was typed
    let filledFor = "";
    // what a busy dialog is doing: "Launching…", "Previewing…", "Saving…",
    // "Opening…" or "Connecting…"
    let doing = "";
    let supported = null;
    // the last launch that worked: { href, key }, where key is the place,
    // site and name it went to. While those are still picked, the dialog
    // offers Visit site (the live address) and Launch again
    let live = null;
    let focusVisit = false;

    function setStatus(text, state) {
      status.textContent = text;
      status.dataset.state = state || "";
    }

    function currentHost() {
      return hosts.find((host) => host.id === chosen) || null;
    }

    function isConnected(host) {
      if (!host) {
        return false;
      }
      if (host.kind === "adapter") {
        return !!auth && auth.signedIn(host.provider);
      }
      return !!host.source && waypointApi.connected(host.source);
    }

    function setBusy(value, label) {
      busy = value;
      doing = value ? label || t("Launching…") : "";
      for (const control of [
        submit,
        previewButton,
        storeButton,
        copiesButton,
        siteSelect,
        cancel,
        nameInput,
        waypointAddress,
        waypointName,
        connectButton,
        disconnectButton,
        oldClear,
      ]) {
        control.disabled = value;
      }
      for (const radio of cardList.querySelectorAll("input")) {
        radio.disabled = value;
      }
      for (const open of copiesList.querySelectorAll("button")) {
        open.disabled = value;
      }
      showActions();
    }

    // what a launch goes to now: the place, the site and the name typed
    function launchKey() {
      const host = currentHost();
      if (!host) {
        return "";
      }
      const name =
        host.kind === "adapter" ? nameInput.value.trim() : waypointName.value;
      return host.id + "|" + siteSelect.value + "|" + name;
    }

    // after a launch: Visit site opens it, and the submit button becomes
    // Launch again, until the place, site or name changes
    function showLive() {
      const isLive = !!live && !busy && live.key === launchKey();
      visitLink.hidden = !isLive;
      if (isLive) {
        visitLink.href = live.href;
      }
      submit.classList.toggle("primary", !isLive);
      if (busy && doing === t("Launching…")) {
        submit.textContent = doing;
      } else {
        submit.textContent = isLive ? t("Launch again") : t("Launch");
      }
      if (isLive && focusVisit) {
        focusVisit = false;
        visitLink.focus();
      }
    }

    // Launch when connected; until then the picked place shows Connect
    function showActions() {
      const host = currentHost();
      const ready = isConnected(host);
      submit.disabled = busy || !ready;
      showLive();
      // Preview only where the place offers it, once connected
      previewButton.hidden = !(
        host &&
        host.kind === "native" &&
        host.preview &&
        ready
      );
      previewButton.textContent =
        busy && doing === t("Previewing…") ? doing : t("Preview");
      previewButton.disabled = busy || !ready;
      // keeping a copy (and pulling one back) where the place offers it
      const keeps = !!(host && host.kind === "native" && host.store && ready);
      storeButton.hidden = !keeps;
      storeButton.textContent =
        busy && doing === t("Saving…") ? doing : t("Save a copy");
      storeButton.disabled = busy || !ready;
      copiesPart.hidden = !keeps;
      if (!keeps) {
        copiesList.textContent = "";
      }
      connectButton.hidden = !host || ready;
      disconnectButton.hidden = !host || !ready;
      if (
        host &&
        busy &&
        [
          t("Launching…"),
          t("Previewing…"),
          t("Saving…"),
          t("Opening…"),
        ].indexOf(doing) === -1
      ) {
        connectButton.textContent = doing;
      } else if (host) {
        connectButton.textContent =
          host.id === CUSTOM && !host.source
            ? t("Connect a host")
            : t("Connect {place}", { place: host.info.name });
        disconnectButton.textContent =
          host.kind === "adapter" ? t("Use another account") : t("Disconnect");
      }
    }

    function drawCards() {
      cards.render(
        cardList,
        hosts.map((host) => ({
          id: host.id,
          info: host.info,
          certified: host.certified,
          connected: isConnected(host),
          note: host.id === CUSTOM && !host.source ? t("Needs an address") : "",
        })),
        chosen,
        (id) => {
          chosen = id;
          hostSelect.value = id;
          showHost();
        },
      );
      hostSelect.textContent = "";
      for (const host of hosts) {
        const option = document.createElement("option");
        option.value = host.id;
        option.textContent = host.info.name;
        hostSelect.append(option);
      }
      hostSelect.value = chosen;
    }

    function showHostAccount(host) {
      const session = auth.session(host.provider);
      const profile = session && session.profile;
      const who = profile && (profile.login || profile.name);
      const place = auth.label(host.provider);
      hostAccountText.textContent = !session
        ? t("Connect to sign in to {place}.", { place })
        : who
          ? t("Launching as {who} on {place}.", { who, place })
          : t("Launching as your account on {place}.", { place });
    }

    // What happens at the picked place to the plugins the site has on that
    // need a server (haxtheweb/issues#3563). A place without a live runtime
    // gets a static copy, and each plugin says what that does instead. One
    // that runs live code may have them, but nothing it publishes says which,
    // so only that is said.
    function showPlugins(host) {
      const list =
        needing.site && needing.site === siteSelect.value ? needing.list : [];
      pluginsPart.hidden = !host || list.length === 0;
      pluginsList.textContent = "";
      if (pluginsPart.hidden) {
        return;
      }
      const unknown = host.id === CUSTOM && !host.source;
      const runs = !!(host.info.can && host.info.can.liveRuntime);
      pluginsAbout.textContent = unknown
        ? t(
            "These need a server. Once you connect, this says what they do there.",
          )
        : runs
          ? t(
              "{place} can run plugins. After launching, check there that these are turned on. Their settings don't go with the site.",
              { place: host.info.name },
            )
          : t(
              "{place} shows a finished copy of the site, with no server behind it. There:",
              { place: host.info.name },
            );
      for (const plugin of list) {
        const item = document.createElement("li");
        const title = document.createElement("strong");
        title.textContent = plugin.title;
        item.append(title);
        if (!unknown && !runs) {
          const said = [];
          if (plugin.instead) {
            said.push(plugin.instead);
          }
          if (plugin.pages) {
            said.push(
              plugin.pages === 1
                ? t(
                    "A note that it needs the live site shows in its place on 1 page.",
                  )
                : t(
                    "A note that it needs the live site shows in its place on {pages} pages.",
                    { pages: plugin.pages },
                  ),
            );
          }
          item.append(": " + said.join(" "));
        }
        pluginsList.append(item);
      }
    }

    async function readPlugins() {
      const site = siteSelect.value;
      let list = [];
      try {
        const answer = await send("sitePlugins", {
          name: site,
          lang: document.documentElement.lang,
        });
        list = (answer && answer.needsServer) || [];
      } catch (e) {
        // launching works without it
        console.warn("[haxcms-browser] site plugins", e);
      }
      // another site was picked meanwhile
      if (site === siteSelect.value) {
        needing = { site, list };
        showPlugins(currentHost());
      }
    }

    // one call to HAXcms's redirects API for a site; the list it answers
    async function redirects(site, method, query) {
      const answer = await request({
        method,
        url:
          "/_sites/" + encodeURIComponent(site) + "/x/api/v1/redirects" + query,
        headers: await siteTokens(site),
      });
      const data = answer.json && answer.json.data;
      if (answer.status !== 200 || !data || !Array.isArray(data.redirects)) {
        throw new Error("redirects: " + answer.status);
      }
      return data.redirects;
    }

    // Before a site's first launch: the old addresses of pages that moved
    // while it was built, and whether to clear them (haxtheweb/issues#3580)
    async function readOldAddresses() {
      const name = siteSelect.value;
      const site = sites.find((item) => item.name === name);
      const remembered = rememberedHosts()[name];
      oldPart.hidden = true;
      oldClear.checked = false;
      if (
        !site ||
        site.domain ||
        (remembered && remembered.launched !== false) ||
        !canSave()
      ) {
        return;
      }
      let old = [];
      try {
        old = (await redirects(name, "GET", "")).filter(
          (entry) => entry.source === "auto",
        );
      } catch (e) {
        // launching works without it
        console.warn("[haxcms-browser] old page addresses", e);
      }
      // another site was picked meanwhile
      if (name !== siteSelect.value || !old.length) {
        return;
      }
      oldList.textContent = "";
      const shown = old.length > OLD_SHOWN + 1 ? OLD_SHOWN : old.length;
      for (const entry of old.slice(0, shown)) {
        const item = document.createElement("li");
        const address = document.createElement("bdi");
        address.textContent = "/" + entry.from;
        item.append(address);
        oldList.append(item);
      }
      if (shown < old.length) {
        const more = document.createElement("li");
        more.textContent = t("And {count} more", { count: old.length - shown });
        oldList.append(more);
      }
      oldPart.hidden = false;
    }

    // send, for a launch: the old addresses are cleared, when that was asked
    // for, right before the site is packed, so a launch that stops earlier
    // clears nothing. If they can't be cleared nothing is launched.
    function sendForLaunch(site) {
      const clear = !oldPart.hidden && oldClear.checked;
      return async (type, args) => {
        if (clear && (type === "packSite" || type === "siteFiles")) {
          try {
            await redirects(site, "DELETE", "?source=auto");
          } catch (e) {
            console.warn("[haxcms-browser] old page addresses", e);
            throw new Error(
              t(
                "The old page addresses could not be cleared, so nothing was launched. Try again.",
              ),
            );
          }
          oldPart.hidden = true;
          oldClear.checked = false;
        }
        return send(type, args);
      };
    }

    // the picked place: its About panel and the fields it needs
    function showHost(keepStatus) {
      const host = currentHost();
      drawCards();
      if (!host) {
        return;
      }
      cards.about(
        aboutPanel,
        Object.assign({}, host, {
          info: Object.assign({}, host.info),
        }),
      );
      if (host.maxBytes) {
        const note = document.createElement("p");
        note.className = "publish-help";
        note.textContent = t(
          "Takes sites up to {size} once packed. For bigger sites, use Download site and publish with the HAX CLI, which has no size limit.",
          { size: formatBytes(host.maxBytes) },
        );
        aboutPanel.append(note);
      }
      showPlugins(host);
      const site = siteSelect.value;
      const fill = filledFor !== host.id + "|" + site;
      filledFor = host.id + "|" + site;
      const remembered = rememberedHosts()[site];
      const kept =
        remembered && remembered.host === host.id ? remembered.name : "";
      accountPart.hidden = host.kind !== "adapter";
      waypointPart.hidden = host.kind !== "native";
      addressPart.hidden = host.id !== CUSTOM;
      ownLink.hidden = host.id !== CUSTOM;
      if (host.kind === "adapter") {
        if (fill) {
          nameInput.value = kept || hostsApi.slugName(site);
        }
        showHostAccount(host);
      } else {
        if (fill) {
          waypointName.value =
            waypointApi.cleanName(
              kept ||
                (host.source && waypointApi.rememberedName(host.source, site)),
            ) || waypointApi.suggestName(site);
        }
        waypointNameHelp.textContent =
          host.id === "surge"
            ? t(
                "A name becomes name.surge.sh; or enter a domain you pointed at Surge. Launching to the same name again replaces what is there.",
              )
            : t(
                "The name becomes the site's web address on that host. Launching to a name you already have replaces what is there.",
              );
        if (host.id === CUSTOM && !waypointAddress.value) {
          waypointAddress.value =
            waypointApi.cleanAddress(waypointApi.remembered().address) || "";
        }
      }
      if (!keepStatus) {
        setStatus("", "");
      }
      showActions();
    }

    async function loadSupported() {
      if (supported) {
        return supported;
      }
      const response = await fetch(
        new URL("waypoints.json", globalThis.location.href),
        { cache: "no-cache" },
      );
      const body = response.ok ? await response.json() : null;
      supported = body && Array.isArray(body.waypoints) ? body.waypoints : [];
      return supported;
    }

    // a host connected by its address: what it said about itself last time,
    // or what this card is for
    async function customHost() {
      const address = waypointApi.cleanAddress(
        waypointApi.remembered().address,
      );
      if (address) {
        try {
          const found = await waypointApi.describe(address);
          return {
            id: CUSTOM,
            kind: "native",
            source: found.source,
            info: found.info,
            certified: "",
            maxBytes: found.maxBytes,
            preview: found.preview,
            store: found.store,
          };
        } catch (e) {
          // not answering now: offer the empty card
        }
      }
      return {
        id: CUSTOM,
        kind: "native",
        source: "",
        info: waypointApi.summary(
          {
            identity: {
              name: t("A host you connect by address"),
              description: t(
                "Launch to a host you connect to by its web address, such as one your organization runs. You keep editing here.",
              ),
            },
            capabilities: {
              authenticate: { available: true },
              broadcast: { available: true },
            },
          },
          "",
        ),
        certified: "",
        maxBytes: 0,
      };
    }

    // Can the web server be reached at all? A copy without a broker answers
    // 404 here, which is fine; only no answer means there's no connection
    // (an offline copy can still serve this page and its lists).
    async function reachable() {
      if (navigator.onLine === false) {
        return false;
      }
      try {
        await fetch(new URL("/api/status", globalThis.location.origin), {
          cache: "no-store",
        });
        return true;
      } catch (e) {
        return false;
      }
    }

    async function open() {
      setStatus("", "");
      filledFor = "";
      // the dialog opens fresh: Launch, not what the last launch left
      live = null;
      focusVisit = false;
      const offline = !(await reachable());
      hosts = [];
      if (!offline) {
        let list = [];
        try {
          list = await loadSupported();
        } catch (e) {
          list = [];
        }
        const providers = auth ? await auth.list() : [];
        for (const entry of list) {
          if (!entry || typeof entry.id !== "string") {
            continue;
          }
          if (typeof entry.definition === "string") {
            try {
              const found = await waypointApi.describe(entry.definition);
              hosts.push({
                id: entry.id,
                kind: "native",
                source: found.source,
                info: found.info,
                certified: String(entry.certified || ""),
                maxBytes: found.maxBytes,
                preview: found.preview,
                store: found.store,
              });
            } catch (e) {
              // not set up on this copy (Surge needs this deployment's
              // bridge): not offered
            }
          } else if (
            entry.definition &&
            providers.some(
              (provider) =>
                provider.id === entry.id &&
                provider.uses.indexOf("publish") !== -1,
            ) &&
            hostsApi &&
            Object.prototype.hasOwnProperty.call(hostsApi.HOSTS, entry.id)
          ) {
            const provider = providers.find((p) => p.id === entry.id);
            hosts.push({
              id: entry.id,
              kind: "adapter",
              provider: hostsApi.HOSTS[entry.id].provider,
              info: waypointApi.summary(entry.definition, ""),
              certified: String(entry.certified || ""),
              installUrl: (provider && provider.installUrl) || "",
            });
          }
        }
        hosts.push(await customHost());
      }
      const available = hosts.length > 0;
      offlineNote.hidden = !offline;
      none.hidden = true;
      fields.hidden = !available;
      submit.hidden = !available;
      if (available) {
        try {
          sites = await send("listSites", {});
        } catch (e) {
          sites = [];
        }
        const previous = siteSelect.value;
        siteSelect.textContent = "";
        for (const site of sites) {
          const option = document.createElement("option");
          option.value = site.name;
          option.textContent =
            site.title === site.name
              ? site.name
              : site.title + " (" + site.name + ")";
          siteSelect.append(option);
        }
        if (previous && sites.some((site) => site.name === previous)) {
          siteSelect.value = previous;
        }
        if (!sites.length) {
          fields.hidden = true;
          submit.hidden = true;
          setStatus(
            t("There are no sites yet. Make one from the dashboard first."),
            "",
          );
        } else {
          // most often read before the dialog shows, so nothing in it moves
          // under someone's pointer; one that takes long is added after
          await Promise.race([
            pickForSite(),
            new Promise((resolve) => setTimeout(resolve, 1000)),
          ]);
        }
      }
      dialog.showModal();
      (available && sites.length ? siteSelect : cancel).focus();
    }

    // the place this site went last, else the one picked in this dialog,
    // else the first connected one, else the first. Resolves once the site's
    // old addresses are read
    function pickForSite() {
      readPlugins();
      const read = readOldAddresses();
      const remembered = rememberedHosts()[siteSelect.value];
      const has = (id) => hosts.some((host) => host.id === id);
      chosen =
        (remembered && has(remembered.host) ? remembered.host : "") ||
        (has(chosen) ? chosen : "") ||
        (hosts.find((host) => isConnected(host)) || {}).id ||
        hosts[0].id;
      showHost();
      return read;
    }

    // Connect: sign in at the picked place. Anything that opens a window
    // runs before the first await, or the browser blocks it.
    async function connect() {
      const host = currentHost();
      if (!host || busy) {
        return;
      }
      if (host.kind === "adapter") {
        const signingIn = auth.signIn(host.provider);
        setBusy(true, t("Connecting…"));
        try {
          setStatus(
            t("Signing in to {place}…", { place: auth.label(host.provider) }),
            "busy",
          );
          await signingIn;
          setStatus(
            t("Connected to {place}.", { place: host.info.name }),
            "ready",
          );
        } catch (error) {
          setStatus(String((error && error.message) || error), "error");
        } finally {
          setBusy(false);
          showHost(true);
        }
        return;
      }
      let source = host.source;
      if (host.id === CUSTOM) {
        const address = waypointApi.cleanAddress(waypointAddress.value);
        if (!address) {
          setStatus(
            t("Enter the host's web address, like https://sites.example.edu."),
            "error",
          );
          waypointAddress.focus();
          return;
        }
        source = waypointApi.definitionAddress(address);
      }
      if (!waypointApi.supported()) {
        setStatus(
          t(
            "This browser cannot connect from here. Use Download site, then send the file on the host's own pages.",
          ),
          "error",
        );
        return;
      }
      const opened = waypointApi.openWindow();
      if (!opened) {
        setStatus(
          t(
            "The browser blocked the window that host needs. Allow pop-ups for this page and try again.",
          ),
          "error",
        );
        return;
      }
      setBusy(true, t("Connecting…"));
      try {
        const found = await waypointApi.connect({
          source,
          setStatus,
          popup: opened.popup,
          id: opened.id,
        });
        if (host.id === CUSTOM) {
          Object.assign(host, {
            source: found.source,
            info: found.info,
            maxBytes: found.maxBytes,
            preview: found.preview,
            store: found.store,
          });
        } else {
          host.preview = found.preview;
          host.store = found.store;
        }
        setStatus(t("Connected to {place}.", { place: found.name }), "ready");
      } catch (error) {
        setStatus(String((error && error.message) || error), "error");
      } finally {
        try {
          opened.popup.close();
        } catch (e) {
          // already gone
        }
        setBusy(false);
        showHost(true);
        if (!status.dataset.state || status.dataset.state === "ready") {
          submit.focus();
        }
      }
    }

    function disconnect() {
      const host = currentHost();
      if (!host || busy) {
        return;
      }
      if (host.kind === "adapter") {
        auth.signOut(host.provider);
      } else {
        waypointApi.disconnect(host.source);
      }
      showHost();
      connectButton.focus();
      showLive();
    }

    function launched(href, note) {
      status.textContent = "";
      status.dataset.state = "ready";
      const url = webUrl(href);
      live = url ? { href: url.href, key: launchKey() } : null;
      focusVisit = !!url;
      if (url) {
        status.append(
          ...nodes("Launched. Your site is live at {address}.", {
            address: anchor(url.href, url.origin + url.pathname),
          }),
          " ",
        );
      } else {
        status.append(t("Launched."), " ");
      }
      if (note) {
        status.append(note);
      }
    }

    // launch to a host that signs in (publish-hosts.js)
    async function launchToAdapter(host) {
      const site = siteSelect.value;
      const name = nameInput.value.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)) {
        setStatus(
          t("Enter a name with letters, numbers, dots, dashes or underscores."),
          "error",
        );
        nameInput.focus();
        return;
      }
      setBusy(true);
      try {
        setStatus(t("Gathering the files of {site}…", { site }), "busy");
        const gathered = await sendForLaunch(site)("siteFiles", {
          name: site,
        });
        const result = await hostsApi.publish(host.id, {
          auth,
          name,
          files: gathered.files,
          status: (text) => setStatus(text, "busy"),
        });
        rememberHost(site, host.id, name, true);
        oldPart.hidden = true;
        launched(result.url, result.note);
      } catch (error) {
        setStatus(String((error && error.message) || error), "error");
        const installUrl = webUrl(host.installUrl);
        if (
          error &&
          error.action === "install-github-app" &&
          installUrl &&
          installUrl.protocol === "https:"
        ) {
          status.append(
            " ",
            anchor(installUrl.href, t("Install the HAX app on GitHub")),
          );
        }
      } finally {
        setBusy(false);
        showActions();
      }
    }

    // the site name typed for a Waypoint, or null after saying what is wrong
    function waypointSiteName() {
      const name = waypointApi.cleanName(waypointName.value);
      if (!name) {
        setStatus(
          t(
            "Enter a site name: 3 to 40 characters, a lowercase letter, then lowercase letters, numbers or hyphens; or a whole domain.",
          ),
          "error",
        );
        waypointName.focus();
      }
      return name;
    }

    // Preview at a Waypoint that offers it: a private copy in a new tab.
    // The tab is opened here, in the click, or the browser blocks it; it is
    // cut off from this page before it goes anywhere, and only sent to an
    // address previewLink allows. What is live is never changed.
    async function previewAtWaypoint() {
      const host = currentHost();
      if (
        busy ||
        !host ||
        host.kind !== "native" ||
        !host.preview ||
        !isConnected(host) ||
        !siteSelect.value
      ) {
        return;
      }
      const site = sites.find((item) => item.name === siteSelect.value);
      const name = waypointSiteName();
      if (!name) {
        return;
      }
      let tab = null;
      try {
        tab = globalThis.open("", "_blank");
      } catch (e) {
        tab = null;
      }
      if (tab) {
        try {
          tab.opener = null;
          tab.document.title = t("Preview");
          tab.document.body.textContent = t("Getting the preview ready…");
        } catch (e) {
          // a blank tab is enough
        }
      }
      const closeTab = () => {
        if (tab) {
          try {
            tab.close();
          } catch (e) {
            // already gone
          }
        }
      };
      setBusy(true, t("Previewing…"));
      setStatus(t("Getting ready to preview…"), "busy");
      try {
        const result = await waypointApi.preview({
          send,
          site,
          source: host.source,
          name,
          setStatus,
        });
        if (!result.link) {
          closeTab();
          throw new Error(
            t(
              "{place} made a preview, but at an address this page does not open.",
              { place: result.name },
            ),
          );
        }
        // the person may have closed the waiting tab: then the link below
        // is enough
        if (tab && !tab.closed) {
          tab.location.replace(result.link);
        }
        const url = new URL(result.link);
        status.textContent = "";
        status.dataset.state = "ready";
        status.append(
          ...nodes("Preview ready at {address}.", {
            address: anchor(url.href, url.origin + url.pathname),
          }),
          " ",
          result.expires ? result.expires + " " : "",
          t("The host keeps a preview separate from the live site."),
        );
      } catch (error) {
        closeTab();
        setStatus(String((error && error.message) || error), "error");
      } finally {
        setBusy(false);
        showHost(true);
      }
    }

    // Save a copy at a place that keeps them: stored there, never live.
    async function storeAtWaypoint() {
      const host = currentHost();
      if (
        busy ||
        !host ||
        host.kind !== "native" ||
        !host.store ||
        !isConnected(host) ||
        !siteSelect.value
      ) {
        return;
      }
      const site = sites.find((item) => item.name === siteSelect.value);
      const name = waypointSiteName();
      if (!name) {
        return;
      }
      setBusy(true, t("Saving…"));
      setStatus(t("Getting ready to save a copy…"), "busy");
      let saved = false;
      try {
        const result = await waypointApi.store({
          send,
          site,
          source: host.source,
          name,
          setStatus,
        });
        rememberHost(site.name, host.id, name, false);
        setStatus(
          t(
            "Saved a copy at {place}. Nothing went live; launch when you're ready.",
            { place: result.name },
          ),
          "ready",
        );
        saved = true;
      } catch (error) {
        setStatus(String((error && error.message) || error), "error");
      } finally {
        setBusy(false);
        showHost(true);
      }
      if (saved) {
        await listCopies(true);
      }
    }

    function copyDate(value) {
      const when = new Date(value);
      return isNaN(when.getTime())
        ? String(value || "")
        : when.toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          });
    }

    // the copies the picked place keeps of this site, each with Open
    async function listCopies(quiet) {
      const host = currentHost();
      if (busy || !host || !host.store || !isConnected(host)) {
        return;
      }
      const name = waypointSiteName();
      if (!name) {
        return;
      }
      copiesList.textContent = "";
      if (!quiet) {
        setStatus(
          t("Asking {place} which copies it keeps…", { place: host.info.name }),
          "busy",
        );
      }
      try {
        const found = await waypointApi.copies({ source: host.source, name });
        if (!found.length) {
          const none = document.createElement("li");
          none.textContent = t("No copies of {name} kept there yet.", { name });
          copiesList.append(none);
        }
        for (const copy of found) {
          const item = document.createElement("li");
          const when = copyDate(copy.created);
          const about = document.createElement("span");
          about.textContent =
            when +
            (copy.bytes ? ", " + formatBytes(copy.bytes) : "") +
            (copy.live ? " " + t("(live now)") : "") +
            (copy.note ? ": " + copy.note : "");
          const open = document.createElement("button");
          open.type = "button";
          open.textContent = t("Open in Make");
          open.setAttribute(
            "aria-label",
            t("Open the copy from {when}", { when }),
          );
          open.addEventListener("click", () => openCopy(name, copy, when));
          item.append(about, " ", open);
          copiesList.append(item);
        }
        if (!quiet) {
          setStatus("", "");
        }
      } catch (error) {
        setStatus(String((error && error.message) || error), "error");
      }
    }

    // Pull a kept copy back as a new site here: the host's archive is
    // unpacked and checked in this page (site-archive.js), then goes through
    // HAXcms's own import, as a site from Open in HAX does. Nothing the
    // place keeps is changed.
    async function openCopy(name, copy, when) {
      const host = currentHost();
      if (busy || !host || !host.store || !isConnected(host)) {
        return;
      }
      if (!isRunning() || typeof importSite !== "function" || !archiveApi) {
        setStatus(t("HAX is still starting. Try again in a moment."), "error");
        return;
      }
      setBusy(true, t("Opening…"));
      setStatus(t("Getting the copy from {when}…", { when }), "busy");
      try {
        const body = await waypointApi.fetchCopy({
          source: host.source,
          name,
          id: copy.id,
          maxBytes: archiveApi.LIMITS.bytes,
        });
        setStatus(t("Checking the copy…"), "busy");
        const unpacked = await archiveApi.tarGzToZip(body);
        setStatus(t("Opening the copy as a new site…"), "busy");
        const made = await importSite(unpacked.zip, name);
        setStatus(
          t("Opened the copy from {when} as {site}.", { when, site: made }),
          "ready",
        );
        dialog.close();
        if (typeof openPage === "function") {
          openPage(made, "");
        }
      } catch (error) {
        setStatus(String((error && error.message) || error), "error");
      } finally {
        setBusy(false);
        if (dialog.open) {
          showHost(true);
        }
      }
    }

    // launch to a Waypoint this tab is connected to (publish-waypoint.js)
    async function launchToWaypoint(host) {
      const site = sites.find((item) => item.name === siteSelect.value);
      const name = waypointSiteName();
      if (!name) {
        return;
      }
      setBusy(true);
      setStatus(t("Getting ready to launch…"), "busy");
      try {
        const result = await waypointApi.launch({
          send: sendForLaunch(site.name),
          site,
          source: host.source,
          name,
          setStatus,
        });
        rememberHost(site.name, host.id, name, true);
        oldPart.hidden = true;
        if (!webUrl(result.link)) {
          throw new Error(
            t("Launched, but {place} did not say where.", {
              place: result.name,
            }),
          );
        }
        launched(result.link, "");
      } catch (error) {
        setStatus(String((error && error.message) || error), "error");
      } finally {
        setBusy(false);
        showHost(true);
      }
    }

    function launch(event) {
      event.preventDefault();
      const host = currentHost();
      if (busy || !host || !siteSelect.value) {
        return;
      }
      if (!isConnected(host)) {
        connectButton.focus();
        return;
      }
      if (host.kind === "adapter") {
        launchToAdapter(host);
      } else {
        launchToWaypoint(host);
      }
    }

    button.addEventListener("click", () => {
      if (isRunning()) {
        open();
      }
    });
    form.addEventListener("submit", launch);
    // with Preview or Save a copy offered beside Launch, Enter in a field
    // picks none of them
    form.addEventListener("keydown", (event) => {
      if (
        event.key === "Enter" &&
        (!previewButton.hidden || !storeButton.hidden) &&
        event.target &&
        event.target.tagName === "INPUT"
      ) {
        event.preventDefault();
      }
    });
    siteSelect.addEventListener("change", pickForSite);
    // a new name is a new launch: back to Launch
    nameInput.addEventListener("input", showLive);
    waypointName.addEventListener("input", showLive);
    hostSelect.addEventListener("change", () => {
      chosen = hostSelect.value;
      showHost();
    });
    connectButton.addEventListener("click", connect);
    previewButton.addEventListener("click", previewAtWaypoint);
    storeButton.addEventListener("click", storeAtWaypoint);
    copiesButton.addEventListener("click", () => listCopies(false));
    disconnectButton.addEventListener("click", disconnect);
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", (event) => {
      if (busy) {
        event.preventDefault();
      }
    });
    dialog.addEventListener("close", () => {
      button.focus();
    });

    return {
      show(running) {
        button.hidden = !running;
      },
    };
  };
})();
