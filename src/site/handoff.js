/**
 * Open in HAX: a site handed over by the tab that opened this one
 * (haxtheweb/issues#3405).
 *
 * A site generator (GeoCities Generator, anything that builds a HAXcms site
 * in the browser) opens this page as ?handoff=1 with window.open and sends
 * the finished site zip with postMessage. Nothing passes through a server:
 * the zip moves from that tab's memory to this one, then into HAXcms through
 * its own import and create routes (site/import/haxcms with an uploaded site
 * zip, then sites), the same requests the dashboard makes, so it is checked
 * and sanitized like any import. The site then opens in the editor.
 *
 * The contract is protocol "hax-handoff", version 1 (README, "Open in HAX"):
 *   ready    this page -> opener     { versions: [1] }
 *   offer    opener                  { generator: { name, url }, title, format: "haxcms-zip", size, kit?, lineage? }
 *   consent  this page               { allowed }
 *   payload  opener                  { data: Blob | ArrayBuffer }
 *   result   this page               { ok, name } or { ok: false, error }
 *
 * Rules this file keeps:
 * - Messages are taken only from the window that opened this tab, and after
 *   the first offer only from that offer's origin. One handoff per tab;
 *   ?handoff is taken out of the address once read.
 * - Nothing is read from a payload until the person allows the offer in the
 *   dialog, which names the sending origin (the browser's, not the sender's
 *   claim) and the site's title.
 * - A payload bigger than its offer said, or than MAX_BYTES, is refused.
 * - Unknown versions and types are ignored; every wait has a time limit.
 * - An offer may name the Kit it came from, kit: { supplier, id }
 *   (https://github.com/haxtheweb/kit-schema). The supplier definition is
 *   read only from the sending origin (anything else is ignored), without
 *   credentials, within KIT_WAIT_MS and KIT_MAX_BYTES; the dialog then shows
 *   its logo (https only), name, the Kit and what it can do as text, and
 *   whether it is certified (kit-suppliers.json). Nothing in it runs.
 *
 * - An offer may carry the site's lineage (kit-schema, Lineage;
 *   haxtheweb/issues#2743). One whose last entry's source is not on the
 *   sending origin is ignored. One that breaks a lineage rule, or whose last
 *   license allows no derivatives (ND), is refused with
 *   license-forbids-remix before the person is asked or anything is taken.
 *   Otherwise the dialog shows the last entry's author and license as text,
 *   and says so when any license is ShareAlike (SA). The new site keeps the
 *   offer's lineage when it extends the one in the zip, and the zip's
 *   otherwise, so attribution is only ever added to. HAXcms checks it again
 *   when it saves it.
 *
 * - A Kit's plugins (haxtheweb/issues#3521): when the Kit's supplier says
 *   its Kits can ask for plugins, the ids the Kit names (kit-schema
 *   includes.plugins) are shown as checkboxes that start checked. After the
 *   site is made, the checked ones are turned on through HAXcms's own site
 *   plugin routes, so only plugins Make ships turn on and their dependency
 *   rules apply; any that don't are named, with the reason. A Kit never
 *   installs code.
 *
 * shell.js creates this with HaxcmsHandoff({ request, userTokens,
 * siteTokens, canSave, openPage, notify }), calls take() once at start-up
 * and started() each time HAXcms is running. request sends one request
 * through the Worker as the signed-in local user and resolves
 * { status, json }; siteTokens(site) resolves the headers for one site.
 */
(function () {
  "use strict";

  const { t, nodes } = globalThis.HaxcmsI18n;

  const PROTOCOL = "hax-handoff";
  const VERSION = 1;
  const FORMAT = "haxcms-zip";
  const MAX_BYTES = 100 * 1024 * 1024;
  const WAIT_MS = 2 * 60 * 1000;
  const KIT_WAIT_MS = 4000;
  const KIT_MAX_BYTES = 64 * 1024;
  const KIT_SUPPLIERS = "kit-suppliers.json";
  // kit-schema: a plugin id a Kit can name
  const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
  const MAX_KIT_PLUGINS = 20;

  function byId(id) {
    return document.getElementById(id);
  }

  // "1.2 MB" and the like
  function size(bytes) {
    if (bytes < 1024) {
      return bytes + " bytes";
    }
    if (bytes < 1024 * 1024) {
      return Math.round(bytes / 1024) + " KB";
    }
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function text(value, max) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  }

  // an http(s) address, or ""
  function webAddress(value) {
    try {
      const url = new URL(String(value));
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.href
        : "";
    } catch (e) {
      return "";
    }
  }

  function httpsAddress(value) {
    try {
      const url = new URL(String(value));
      return url.protocol === "https:" ? url.href : "";
    } catch (e) {
      return "";
    }
  }

  // the kit an offer names: { supplier, id } when the supplier definition is
  // on the sender's own origin, else null
  function kitOf(value, senderOrigin) {
    if (!value || typeof value !== "object") {
      return null;
    }
    const id = typeof value.id === "string" ? value.id : "";
    let supplier;
    try {
      supplier = new URL(String(value.supplier));
    } catch (e) {
      return null;
    }
    if (
      supplier.origin !== senderOrigin ||
      supplier.username ||
      supplier.password ||
      !/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)
    ) {
      return null;
    }
    return { supplier: supplier.origin + supplier.pathname, id };
  }

  // the lineage rules (kit-schema SPEC.md, Lineage; haxcms-nodejs
  // lib/lineage.js lineageProblem): null when the entries keep them
  const LICENSE_ID = /^[A-Za-z0-9][A-Za-z0-9.+-]{0,63}$/;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const NO_DERIVATIVES = /(^|-)ND(-|$)/i;
  const SHARE_ALIKE = /(^|-)SA(-|$)/i;
  const isObject = (value) =>
    !!value && typeof value === "object" && !Array.isArray(value);
  function lineageProblem(entries) {
    if (
      !Array.isArray(entries) ||
      entries.length === 0 ||
      entries.length > 100
    ) {
      return "size";
    }
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (
        !isObject(entry) ||
        typeof entry.title !== "string" ||
        !isObject(entry.author) ||
        typeof entry.author.name !== "string" ||
        !isObject(entry.license) ||
        !LICENSE_ID.test(String(entry.license.id)) ||
        typeof entry.modified !== "boolean" ||
        typeof entry.date !== "string" ||
        !DATE.test(entry.date)
      ) {
        return "entry";
      }
      const addresses = [
        entry.source,
        entry.license.url,
        entry.author.url,
        isObject(entry.assembledBy) ? entry.assembledBy.url : undefined,
        isObject(entry.generator) ? entry.generator.url : undefined,
        isObject(entry.kit) ? entry.kit.supplier : undefined,
      ];
      for (let a = 0; a < addresses.length; a++) {
        if (
          (a < 2 || addresses[a] !== undefined) &&
          !webAddress(addresses[a])
        ) {
          return "address";
        }
      }
      if (i === 0 && entry.modified !== false) {
        return "first-modified";
      }
      if (i > 0 && NO_DERIVATIVES.test(String(entries[i - 1].license.id))) {
        return "after-nd";
      }
    }
    return NO_DERIVATIVES.test(String(entries[entries.length - 1].license.id))
      ? "nd"
      : null;
  }

  // an offer's lineage: { entries } to keep, { refused: true } when it may
  // not be remixed, or null when there is none or it isn't the sender's
  function lineageOf(value, senderOrigin) {
    if (!Array.isArray(value) || value.length === 0) {
      return null;
    }
    const last = value[value.length - 1];
    let source;
    try {
      source = new URL(String(isObject(last) ? last.source : ""));
    } catch (e) {
      return null;
    }
    if (source.origin !== senderOrigin) {
      return null;
    }
    if (lineageProblem(value) !== null) {
      return { refused: true };
    }
    return { entries: JSON.parse(JSON.stringify(value)) };
  }

  // the same entries, field for field (key order does not matter)
  function canonical(value) {
    if (Array.isArray(value)) {
      return value.map(canonical);
    }
    if (isObject(value)) {
      const out = {};
      for (const key of Object.keys(value).sort()) {
        out[key] = canonical(value[key]);
      }
      return out;
    }
    return value;
  }

  // what the new site keeps: the offer's lineage when it extends the zip's
  // (every zip entry, unchanged and in order, at its start), else the zip's
  function keptLineage(offered, carried) {
    const zip = Array.isArray(carried) ? carried : [];
    if (
      Array.isArray(offered) &&
      offered.length >= zip.length &&
      zip.every(
        (entry, i) =>
          JSON.stringify(canonical(entry)) ===
          JSON.stringify(canonical(offered[i])),
      )
    ) {
      return offered;
    }
    return zip.length > 0 ? zip : null;
  }

  // the last entry's author and license, and the ShareAlike notice
  function showLineage(box, entries) {
    box.textContent = "";
    if (!entries) {
      box.hidden = true;
      return;
    }
    const last = entries[entries.length - 1];
    const credit = document.createElement("p");
    const license = document.createElement("a");
    license.href = webAddress(last.license.url);
    license.rel = "license noopener noreferrer";
    license.target = "_blank";
    license.textContent = text(String(last.license.id), 64);
    credit.append(
      ...nodes("Made by {name}, licensed {license}.", {
        name: text(last.author.name, 200),
        license,
      }),
    );
    box.append(credit);
    if (
      entries.some(
        (entry) =>
          isObject(entry.license) && SHARE_ALIKE.test(String(entry.license.id)),
      )
    ) {
      const note = document.createElement("p");
      note.className = "publish-help";
      note.textContent = t(
        "This is ShareAlike: if you share your remix, share it under the same license and keep the credit to who made it.",
      );
      box.append(note);
    }
    box.hidden = false;
  }

  // fetch with a time limit and a size cap; null on any failure
  async function readJson(address, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), KIT_WAIT_MS);
    try {
      const response = await fetch(
        address,
        Object.assign({ signal: controller.signal }, options || {}),
      );
      if (!response.ok) {
        return null;
      }
      const body = await response.text();
      if (body.length > KIT_MAX_BYTES) {
        return null;
      }
      return JSON.parse(body);
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // What the dialog shows about a Kit, from its supplier's definition, as
  // plain values: { name, logo, owner, kit, can, certifiedBy } or null.
  async function describeKit(kit, senderOrigin) {
    const definition = await readJson(kit.supplier, {
      credentials: "omit",
      cache: "no-store",
    });
    if (
      !definition ||
      definition.kitSupplier !== 1 ||
      !definition.identity ||
      !Array.isArray(definition.kits)
    ) {
      return null;
    }
    const found = definition.kits.find(
      (item) => item && typeof item === "object" && item.id === kit.id,
    );
    if (!found) {
      return null;
    }
    const identity = definition.identity;
    const can = definition.capabilities || {};
    const includes = found.includes || {};
    const flag = (value) => !!value && value.available === true;
    const machineName = text(identity.machineName, 253);
    let certifiedBy = "";
    const list = await readJson(
      new URL(KIT_SUPPLIERS, globalThis.location.href).href,
      { cache: "no-cache" },
    );
    if (list && Array.isArray(list.suppliers)) {
      const listed = list.suppliers.some(
        (entry) =>
          entry &&
          entry.origin === senderOrigin &&
          entry.machineName === machineName,
      );
      certifiedBy = listed ? text(list.certifiedBy, 60) : "";
    }
    // the plugins this Kit asks for: only when its supplier declares that
    // its Kits can ask (capabilities.plugins), only ids kit-schema allows,
    // each once, at most MAX_KIT_PLUGINS
    const asked = Array.isArray(includes.plugins) ? includes.plugins : [];
    const plugins = [];
    if (flag(can.plugins)) {
      for (const id of asked) {
        if (
          typeof id === "string" &&
          PLUGIN_ID.test(id) &&
          !plugins.includes(id) &&
          plugins.length < MAX_KIT_PLUGINS
        ) {
          plugins.push(id);
        }
      }
    } else if (asked.length > 0) {
      console.info(
        "[haxcms-browser] handoff: this Kit names plugins, but its supplier " +
          "doesn't say its Kits can ask for plugins, so none are offered",
      );
    }
    return {
      name: text(identity.name, 60) || new URL(senderOrigin).host,
      owner: text(identity.owner, 120),
      logo: httpsAddress(identity.icon),
      source: httpsAddress(identity.source),
      kit: text(found.name, 60),
      kitDescription: text(found.description, 280),
      can: {
        buildsInBrowser: flag(can.buildsInBrowser),
        customCode: includes.customCode === true,
        plugins: plugins.length > 0,
        choices: includes.choices === true,
      },
      plugins,
      certifiedBy,
    };
  }

  // the Kit block in the dialog; everything set as text
  function showKit(box, info) {
    box.textContent = "";
    if (!info) {
      box.hidden = true;
      return;
    }
    const cards = globalThis.HaxcmsWaypointCards;
    const head = document.createElement("div");
    head.className = "kit-head";
    if (info.logo) {
      const img = document.createElement("img");
      img.className = "wp-logo";
      img.src = info.logo;
      img.alt = "";
      img.width = 40;
      img.height = 40;
      img.referrerPolicy = "no-referrer";
      head.append(img);
    }
    const titles = document.createElement("div");
    const name = document.createElement("p");
    name.className = "kit-name";
    name.textContent = info.kit ? info.kit + " Kit" : info.name;
    const by = document.createElement("p");
    by.className = "kit-by";
    by.textContent = info.owner
      ? t("From {place}, made by {owner}", {
          place: info.name,
          owner: info.owner,
        })
      : t("From {place}", { place: info.name });
    titles.append(name, by);
    head.append(titles);
    box.append(head);
    if (info.kitDescription) {
      const description = document.createElement("p");
      description.className = "kit-description";
      description.textContent = info.kitDescription;
      box.append(description);
    }
    if (cards) {
      const chips = document.createElement("p");
      chips.className = "wp-chips";
      if (info.can.buildsInBrowser) {
        chips.append(cards.chip("browser", t("Built in your browser")));
      }
      if (info.can.choices) {
        chips.append(cards.chip("question", t("Asked you questions")));
      }
      if (info.can.customCode) {
        chips.append(cards.chip("code", t("Carries its own code")));
      }
      if (info.can.plugins) {
        chips.append(cards.chip("plug", t("Turns on plugins")));
      }
      chips.append(
        info.certifiedBy
          ? cards.chip(
              "shield",
              t("Certified by {list}", { list: info.certifiedBy }),
              "wp-trust",
            )
          : cards.chip("alert", t("Not certified"), "wp-trust wp-untrusted"),
      );
      box.append(chips);
    }
    if (info.plugins && info.plugins.length > 0) {
      // the plugins it asks for, each a checkbox that starts checked; only
      // plugins Make ships can turn on, and the person is told about any
      // that can't once the site is made
      const set = pluginChecks(
        t("Turn on these plugins for the site"),
        info.plugins,
      );
      const help = document.createElement("p");
      help.className = "publish-help";
      help.setAttribute("role", "status");
      help.textContent = t(
        "Make turns on the ones it has. Any it can't are listed after the site opens.",
      );
      set.append(help);
      box.append(set);
    }
    if (info.can.customCode) {
      const note = document.createElement("p");
      note.className = "publish-help";
      note.textContent = t(
        "This site comes with its own code (a custom theme), which runs when the site is shown.",
      );
      box.append(note);
    }
    box.hidden = false;
  }

  // plugins to turn on, each a checkbox that starts checked
  function pluginChecks(title, ids) {
    const set = document.createElement("fieldset");
    set.className = "kit-plugins";
    const legend = document.createElement("legend");
    legend.textContent = title;
    set.append(legend);
    for (const id of ids) {
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = true;
      check.value = id;
      check.name = "kit-plugin";
      const name = document.createElement("span");
      name.textContent = id;
      label.append(check, name);
      set.append(label);
    }
    return set;
  }

  const checkedIn = (box) =>
    Array.from(box.querySelectorAll('input[name="kit-plugin"]'))
      .filter((input) => input.checked)
      .map((input) => input.value);

  function isMessage(data, type) {
    return (
      !!data &&
      typeof data === "object" &&
      data.protocol === PROTOCOL &&
      data.version === VERSION &&
      data.type === type
    );
  }

  // what an import refusal's reason means for the sender
  function importError(json) {
    const reason = json && json.data && json.data.reason;
    if (reason === "NOT_A_ZIP") {
      return "not-a-zip";
    }
    if (reason === "INVALID_SITE") {
      return "invalid-site";
    }
    if (reason === "ZIP_BUDGET") {
      return "too-large";
    }
    return "import-failed";
  }

  globalThis.HaxcmsHandoff = function (options) {
    const dialog = byId("handoff");
    const from = byId("handoff-from");
    const title = byId("handoff-site");
    const details = byId("handoff-details");
    const kitBox = byId("handoff-kit");
    const lineageBox = byId("handoff-lineage");
    const status = byId("handoff-status");
    const allowButton = byId("handoff-allow");
    const declineButton = byId("handoff-decline");
    const pluginsDialog = byId("site-plugins");
    const pluginsBox = byId("site-plugins-list");
    const pluginsOn = byId("site-plugins-on");
    const pluginsSkip = byId("site-plugins-skip");

    let opener = null;
    let origin = "";
    let offer = null;
    let state = "off"; // waiting-offer, asking, waiting-payload, importing, done
    // the Kit plugins to turn on once the site is made
    let kitPlugins = [];
    // and every one its prompt asked about, checked or not
    let kitAsked = [];
    let timer = null;
    let markRunning = null;
    const running = new Promise((resolve) => {
      markRunning = resolve;
    });

    function post(type, fields) {
      if (!opener || opener.closed) {
        return;
      }
      try {
        opener.postMessage(
          Object.assign({ protocol: PROTOCOL, version: VERSION, type }, fields),
          // nothing but "ready" (no data) goes out before an origin is known
          origin || "*",
        );
      } catch (e) {
        console.warn("[haxcms-browser] handoff", e);
      }
    }

    function wait(next) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (state === "waiting-offer" || state === "waiting-payload") {
          finish({ ok: false, error: "timeout" });
          options.notify(
            t("The site that was being sent did not arrive in time."),
          );
        }
      }, WAIT_MS);
      state = next;
    }

    function finish(result) {
      clearTimeout(timer);
      state = "done";
      globalThis.removeEventListener("message", onMessage);
      if (dialog.open) {
        dialog.close();
      }
      post("result", result);
    }

    function ask() {
      const sender = new URL(origin).host;
      from.textContent = sender;
      title.textContent = offer.title || t("Untitled site");
      details.textContent =
        (offer.generator.name
          ? t("It says it comes from {name}.", {
              name: offer.generator.name,
            }) + " "
          : "") +
        t(
          "Size: {size}. It becomes a new site here, in this browser; nothing is sent anywhere else.",
          { size: size(offer.size) },
        );
      status.textContent = "";
      state = "asking";
      clearTimeout(timer);
      dialog.showModal();
      allowButton.focus();
    }

    function onMessage(event) {
      if (state === "done" || event.source !== opener) {
        return;
      }
      if (origin && event.origin !== origin) {
        return;
      }
      const data = event.data;
      if (state === "waiting-offer" && isMessage(data, "offer")) {
        const declared = Number(data.size);
        const generator =
          data.generator && typeof data.generator === "object"
            ? data.generator
            : {};
        origin = event.origin;
        offer = {
          title: text(data.title, 200),
          generator: {
            name: text(generator.name, 100),
            url: webAddress(generator.url),
          },
          size: Number.isFinite(declared) && declared > 0 ? declared : 0,
          kit: kitOf(data.kit, event.origin),
          lineage: lineageOf(data.lineage, event.origin),
        };
        if (data.format !== FORMAT) {
          finish({ ok: false, error: "not-a-zip" });
          return;
        }
        if (offer.size === 0 || offer.size > MAX_BYTES) {
          finish({ ok: false, error: "too-large" });
          options.notify(
            t(
              "A site was offered from {place}, but it is larger than {size}. Download it there and upload it here instead.",
              { place: new URL(origin).host, size: size(MAX_BYTES) },
            ),
          );
          return;
        }
        if (offer.lineage && offer.lineage.refused) {
          finish({ ok: false, error: "license-forbids-remix" });
          options.notify(
            t(
              "A site was offered from {place}, but its license does not allow remixing it, so it was not opened.",
              { place: new URL(origin).host },
            ),
          );
          return;
        }
        showLineage(lineageBox, offer.lineage ? offer.lineage.entries : null);
        if (offer.kit) {
          // ask once what the supplier says about itself; an answer that
          // doesn't come in time leaves the dialog as it always was
          state = "checking-kit";
          describeKit(offer.kit, origin)
            .catch(() => null)
            .then((info) => {
              if (state !== "checking-kit") {
                return;
              }
              showKit(kitBox, info);
              explainKitPlugins();
              ask();
            });
          return;
        }
        showKit(kitBox, null);
        ask();
        return;
      }
      if (state === "waiting-payload" && isMessage(data, "payload")) {
        receive(data.data);
      }
    }

    async function receive(data) {
      state = "importing";
      clearTimeout(timer);
      const blob =
        data instanceof Blob
          ? data
          : data instanceof ArrayBuffer
            ? new Blob([data])
            : null;
      if (!blob) {
        finish({ ok: false, error: "not-a-zip" });
        return;
      }
      if (blob.size > offer.size || blob.size > MAX_BYTES) {
        finish({ ok: false, error: "too-large" });
        options.notify(t("The site that arrived was larger than offered."));
        return;
      }
      options.notify(
        t("Opening the site from {place}...", { place: new URL(origin).host }),
      );
      await running;
      if (!options.canSave()) {
        finish({ ok: false, error: "import-failed" });
        options.notify(
          t(
            "HAX is open in another tab, which saves your sites. Close it and send the site again.",
          ),
        );
        return;
      }
      try {
        const { name, plugins } = await importSite(
          blob,
          offer.title,
          offer.lineage ? offer.lineage.entries : null,
        );
        finish({ ok: true, name });
        const wanted = kitPlugins.concat(
          await askSitePlugins(plugins, kitAsked),
        );
        if (wanted.length > 0) {
          await enablePlugins(name, wanted);
        }
        options.openPage(name, "");
      } catch (error) {
        console.warn("[haxcms-browser] handoff", error);
        finish({ ok: false, error: error.handoff || "import-failed" });
        options.notify(
          t("The site from {place} could not be opened: {error}", {
            place: new URL(origin).host,
            error: String((error && error.message) || error),
          }),
        );
      }
    }

    // The plugins HAXcms has, once it runs, or null when the list can't be
    // read.
    async function pluginRegistry() {
      try {
        await running;
        const listed = await options.request({
          method: "GET",
          url: "/system/api/v1/plugins",
          headers: await options.userTokens(),
        });
        const list = listed.status === 200 && listed.json && listed.json.data;
        return Array.isArray(list) ? list : null;
      } catch (error) {
        console.warn("[haxcms-browser] plugin list", error);
        return null;
      }
    }

    // What HAXcms knows about each plugin offered in a pluginChecks list: its
    // name, what won't work in a browser, and why one can't turn on (the
    // registry entry's limited and unfit, haxcms-plugins spec/14). Answers
    // how many can't.
    function explainPlugins(box, registry) {
      const reasons = (list) =>
        (Array.isArray(list) ? list : [])
          .map((item) => text(item && item.message, 200))
          .filter((item) => item)
          .join(". ");
      let stopped = 0;
      box.querySelectorAll('input[name="kit-plugin"]').forEach((check, i) => {
        const entry = registry.find((item) => item && item.id === check.value);
        const label = check.closest("label");
        const server =
          entry && entry.targets && entry.targets.server === "full"
            ? " " + t("It works fully on a hosted HAXcms server.")
            : "";
        let why = "";
        let note = "";
        if (!entry) {
          why = t("Make doesn't have it, so it can't be turned on here.");
        } else if (reasons(entry.unfit)) {
          why =
            t("Can't be turned on here. {reasons}.", {
              reasons: reasons(entry.unfit),
            }) + server;
        } else if (
          Array.isArray(entry.enableScopes) &&
          !entry.enableScopes.includes("site")
        ) {
          why = t("It isn't turned on site by site.");
        } else if (reasons(entry.limited)) {
          note =
            t("Limited here. {reasons}.", { reasons: reasons(entry.limited) }) +
            server;
        }
        if (entry && text(entry.title, 100)) {
          label.querySelector("span").textContent = text(entry.title, 100);
        }
        if (why) {
          check.checked = false;
          check.disabled = true;
          stopped++;
        }
        if (why || note) {
          const about = document.createElement("p");
          about.className = "publish-help";
          about.id = box.id + "-about-" + i;
          about.textContent = why || note;
          check.setAttribute("aria-describedby", about.id);
          label.after(about);
        }
      });
      return stopped;
    }

    // Until HAXcms runs, and when its list can't be read, a Kit's plugins are
    // offered by id and enablePlugins names what didn't turn on.
    async function explainKitPlugins() {
      const set = kitBox.querySelector(".kit-plugins");
      if (!set) {
        return;
      }
      const registry = await pluginRegistry();
      // a second consent (another offer) may have replaced the list
      if (!registry || state !== "asking" || !set.isConnected) {
        return;
      }
      const stopped = explainPlugins(kitBox, registry);
      const count = set.querySelectorAll('input[name="kit-plugin"]').length;
      set.querySelector('[role="status"]').textContent =
        stopped === 0
          ? t("Make turns these on once the site is made.")
          : stopped === count
            ? t(
                "None of these can be turned on here. The site is made without them.",
              )
            : t("Make turns on the checked ones once the site is made.");
    }

    // The plugins a site had on where it came from (its own list, which the
    // import reads), offered once it is made here: importing alone turns
    // nothing on (haxcms-plugins spec/03). Resolves with the ones to turn on.
    // asked: ids a Kit's prompt already asked about.
    async function askSitePlugins(ids, asked) {
      const wanted = (Array.isArray(ids) ? ids : [])
        .filter(
          (id) =>
            typeof id === "string" && PLUGIN_ID.test(id) && !asked.includes(id),
        )
        .slice(0, 50);
      if (wanted.length === 0 || pluginsDialog.open) {
        return [];
      }
      const registry = await pluginRegistry();
      pluginsBox.textContent = "";
      pluginsBox.append(pluginChecks(t("Turn on for this site"), wanted));
      const stopped = registry ? explainPlugins(pluginsBox, registry) : 0;
      const all = stopped === wanted.length;
      pluginsOn.hidden = all;
      pluginsSkip.textContent = all ? t("Open the site") : t("Not now");
      pluginsDialog.showModal();
      (all ? pluginsSkip : pluginsOn).focus();
      return new Promise((resolve) => {
        pluginsDialog.addEventListener(
          "close",
          () =>
            resolve(
              pluginsDialog.returnValue === "on" ? checkedIn(pluginsBox) : [],
            ),
          { once: true },
        );
      });
    }
    // Escape is "Not now"
    pluginsDialog.addEventListener("cancel", () => {
      pluginsDialog.returnValue = "";
    });
    pluginsOn.addEventListener("click", () => pluginsDialog.close("on"));
    pluginsSkip.addEventListener("click", () => pluginsDialog.close("skip"));

    // what a plugin needs goes before it, whatever order they are named in
    function dependenciesFirst(ids, registry) {
      const order = [];
      const visit = (id, above) => {
        if (order.includes(id) || above.includes(id)) {
          return;
        }
        const entry = registry.find((item) => item && item.id === id);
        const needs =
          entry && Array.isArray(entry.dependencies) ? entry.dependencies : [];
        for (const need of needs) {
          if (ids.includes(need)) {
            visit(need, above.concat(id));
          }
        }
        order.push(id);
      };
      ids.forEach((id) => visit(id, []));
      return order;
    }

    // Turn on, for the new site, the plugins the person kept checked,
    // through HAXcms's own site plugin routes (the same as Extend > Plugins),
    // so its dependency and deployment rules apply. Only plugins Make ships
    // can turn on; any that can't are named with the reason, never skipped
    // quietly. The site is kept whatever happens here.
    async function enablePlugins(name, ids) {
      const problems = [];
      try {
        const tokens = await options.siteTokens(name);
        const base =
          "/_sites/" + encodeURIComponent(name) + "/x/api/v1/plugins";
        const listed = await options.request({
          method: "GET",
          url: base,
          headers: tokens,
        });
        const registry =
          listed.status === 200 &&
          listed.json &&
          Array.isArray(listed.json.data)
            ? listed.json.data
            : [];
        for (const id of dependenciesFirst(ids, registry)) {
          const entry = registry.find(
            (item) => item && typeof item === "object" && item.id === id,
          );
          if (!entry) {
            problems.push(t("{id} (Make doesn't have it)", { id }));
            continue;
          }
          const enabled = await options.request({
            method: "POST",
            url: base + "/" + encodeURIComponent(id) + "/enable",
            headers: Object.assign(
              { "content-type": "application/json" },
              tokens,
            ),
            body: new TextEncoder().encode("{}").buffer,
          });
          if (enabled.status !== 200) {
            const body = enabled.json || {};
            const message =
              body.data && typeof body.data.message === "string"
                ? body.data.message
                : typeof body.message === "string"
                  ? body.message
                  : "";
            const why = text(message, 160) || t("it could not be turned on");
            problems.push(id + " (" + why + ")");
          }
        }
      } catch (error) {
        console.warn("[haxcms-browser] handoff plugins", error);
        problems.push(
          t("{plugins} (Make could not reach the site)", {
            plugins: ids.join(", "),
          }),
        );
      }
      if (problems.length > 0) {
        options.notify(
          t("The site is open, but these plugins are not on: {plugins}.", {
            plugins: problems.join("; "),
          }),
        );
      }
      return problems;
    }

    // the zip through HAXcms's import, then a new site from what it read,
    // with the site config its _config kept and its lineage (the offer's
    // when that extends the zip's). fallbackTitle names it when the zip's
    // site.json has no title. Also used for a copy pulled back from a
    // Waypoint (importZip, below).
    async function importSite(blob, fallbackTitle, offeredLineage) {
      const form = new FormData();
      form.append("file", blob, "site.zip");
      // let the browser write the multipart body and its boundary
      const packed = new Request("https://handoff.invalid/", {
        method: "POST",
        body: form,
      });
      const imported = await options.request({
        method: "POST",
        url: "/system/api/v1/site/import/haxcms",
        headers: Object.assign(
          { "content-type": packed.headers.get("content-type") },
          await options.userTokens(),
        ),
        body: await packed.arrayBuffer(),
      });
      const read = imported.json && imported.json.data;
      if (imported.status !== 200 || !read || !Array.isArray(read.items)) {
        const error = new Error(
          (read && read.error) || t("HAXcms could not read the site"),
        );
        error.handoff = importError(imported.json);
        throw error;
      }
      const about = read.site && typeof read.site === "object" ? read.site : {};
      const lineage = keptLineage(offeredLineage, read.lineage);
      const name = text(read.filename, 200) || fallbackTitle || "my-site";
      const make = async (theme) => {
        const site = {
          name,
          // the site's own title (createSite keeps it as plain text), else
          // the one the person was shown when asked
          title: text(about.title, 200) || fallbackTitle || "",
          description: text(about.description, 500) || fallbackTitle,
        };
        if (theme) {
          site.theme = theme;
        }
        return options.request({
          method: "POST",
          url: "/system/api/v1/sites",
          headers: Object.assign(
            { "content-type": "application/json" },
            await options.userTokens(),
          ),
          body: new TextEncoder().encode(
            JSON.stringify({
              site,
              build: Object.assign(
                {
                  type: "haxcms",
                  structure: "import",
                  items: read.items,
                  files: read.files || {},
                  // the site's own code (custom theme), staged by the import
                  siteFiles: read.siteFiles || {},
                },
                isObject(read.config) ? { config: read.config } : {},
                lineage ? { lineage } : {},
              ),
            }),
          ).buffer,
        });
      };
      const theme = text(about.theme, 100);
      let created = await make(theme);
      if (created.status === 400 && theme) {
        // a theme HAXcms can't select: not in its registry, and not the
        // site's own custom build (which createSite keeps as the theme): the
        // default
        created = await make("");
      }
      const address = String((created.json && created.json.link) || "");
      const made = /\/_sites\/([^/]+)\/?$/.exec(address);
      if (created.status !== 200 || !made) {
        throw new Error(
          t("HAXcms could not make the site ({status})", {
            status: created.status,
          }),
        );
      }
      return { name: decodeURIComponent(made[1]), plugins: read.plugins };
    }

    allowButton.addEventListener("click", () => {
      if (state !== "asking") {
        return;
      }
      // the Kit plugins the person left checked (haxtheweb/issues#3521)
      kitPlugins = checkedIn(kitBox);
      kitAsked = Array.from(
        kitBox.querySelectorAll('input[name="kit-plugin"]'),
        (input) => input.value,
      );
      dialog.close();
      post("consent", { allowed: true });
      wait("waiting-payload");
    });
    function decline() {
      if (state !== "asking") {
        return;
      }
      post("consent", { allowed: false });
      finish({ ok: false, error: "declined" });
    }
    declineButton.addEventListener("click", decline);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      decline();
    });

    return {
      /**
       * Import a site zip the way Open in HAX does (HAXcms's own import and
       * create routes, so it is checked and sanitized like any import) and
       * resolve the new site's name. Used for copies pulled back from a
       * Waypoint (publish.js). title names it when its site.json has none.
       */
      importZip(blob, title) {
        if (!(blob instanceof Blob) || blob.size > MAX_BYTES) {
          return Promise.reject(
            new Error(t("That site is too large to open.")),
          );
        }
        if (!options.canSave()) {
          return Promise.reject(
            new Error(
              t(
                "HAX is open in another tab, which saves your sites. Close it and try again.",
              ),
            ),
          );
        }
        return importSite(blob, String(title || "").slice(0, 200)).then(
          async ({ name, plugins }) => {
            const wanted = await askSitePlugins(plugins, []);
            if (wanted.length > 0) {
              await enablePlugins(name, wanted);
            }
            return name;
          },
        );
      },
      /**
       * Reads ?handoff=1 once and takes it out of the address. With an
       * opener, says ready and waits for its offer. True when a handoff
       * was asked for.
       */
      take() {
        let url;
        try {
          url = new URL(globalThis.location.href);
        } catch (e) {
          return false;
        }
        if (!url.searchParams.has("handoff")) {
          return false;
        }
        url.searchParams.delete("handoff");
        globalThis.history.replaceState(globalThis.history.state, "", url.href);
        opener = globalThis.opener || null;
        if (!opener) {
          options.notify(
            t(
              "This link is for a site sent from another tab. Use the Open in HAX button where the site was made.",
            ),
          );
          return false;
        }
        globalThis.addEventListener("message", onMessage);
        wait("waiting-offer");
        post("ready", { versions: [VERSION] });
        return true;
      },
      /** HAXcms is running: a received site can be imported. */
      started() {
        markRunning();
      },
    };
  };
})();
