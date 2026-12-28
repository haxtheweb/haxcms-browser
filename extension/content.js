/**
 * Remix in Make: the button on the page (haxtheweb/issues#3551).
 *
 * Runs in the extension's isolated world. Only when the page says it is HAX
 * (the HAXcms generator tag, or haxcms-site-builder) does it ask the
 * background to put remix.js into the page's own world, so nothing of the
 * extension runs as any other page. It then asks remix.js what the site is,
 * and when its license allows a remix, it shows a small offer in a closed
 * shadow root that the page's own scripts and styles cannot reach. The click
 * is passed to remix.js inside the same event, so Make can be opened without
 * being blocked.
 *
 * Rules this file keeps:
 * - Everything shown is set as text; nothing from the page becomes markup.
 * - The offer can be hidden per site (by origin), remembered in
 *   storage.local; a check the person asks for from the toolbar shows the
 *   answer anyway, including why a site can't be remixed.
 * - Messages to and from remix.js are JSON strings, never objects, so
 *   nothing crosses worlds by reference.
 */
(function () {
  "use strict";

  if (globalThis.__haxRemixInMakeButton) {
    return;
  }
  globalThis.__haxRemixInMakeButton = true;

  const api = globalThis.browser || globalThis.chrome;
  const EVENT = "hax-remix-in-make";
  const t = (key, subs) => api.i18n.getMessage(key, subs) || key;

  let result = null;
  let wantShown = false;
  let ui = null;

  function send(type, value) {
    document.dispatchEvent(
      new CustomEvent(EVENT + ":" + type, {
        detail: JSON.stringify(value || {}),
      }),
    );
  }

  function on(type, handler) {
    document.addEventListener(EVENT + ":" + type, (event) => {
      let value = {};
      try {
        value = JSON.parse(String(event.detail || "{}"));
      } catch (e) {
        value = {};
      }
      handler(value && typeof value === "object" ? value : {});
    });
  }

  // remix.js answers once it is here; it says "ready" when it arrives
  // after this, and keeps its answer, so asking twice costs nothing
  function ask() {
    send("inspect");
  }

  async function settings() {
    try {
      const stored = await api.storage.local.get(["make", "hidden"]);
      return {
        make: typeof stored.make === "string" ? stored.make : "",
        hidden: Array.isArray(stored.hidden) ? stored.hidden : [],
      };
    } catch (e) {
      return { make: "", hidden: [] };
    }
  }

  function licenseText(value) {
    const name = t(
      "license_" + String(value.license).replace(/[^a-z0-9]/g, "_"),
    );
    return name.indexOf("license_") === 0 ? String(value.licenseId) : name;
  }

  // a reason a site isn't offered, in words
  function reasonText(reason) {
    return t(
      "reason_" +
        String(reason)
          .replace(/[^a-z-]/g, "")
          .replace(/-/g, "_"),
    );
  }

  function errorText(error) {
    const key =
      "error_" +
      String(error)
        .replace(/[^a-z-]/g, "")
        .replace(/-/g, "_");
    const message = t(key);
    return message === key ? t("error_import_failed") : message;
  }

  // icons drawn as nodes (no markup strings)
  const SVG = "http://www.w3.org/2000/svg";
  const ICON_PATH =
    "M12 4V1L8 5l4 4V6a6 6 0 0 1 6 6 6 6 0 0 1-.7 2.8l1.5 1.5A8 8 0 0 0 20 12a8 8 0 0 0-8-8zm0 14a6 6 0 0 1-6-6 6 6 0 0 1 .7-2.8L5.2 7.7A8 8 0 0 0 4 12a8 8 0 0 0 8 8v3l4-4-4-4z";
  const CLOSE_PATH =
    "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z";
  function icon(d, size) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  }

  // DDD values (Nittany navy, beaver blue, white), set here because the
  // page's styles never reach a closed shadow root
  const STYLE = `
    :host { all: initial; }
    [hidden] { display: none !important; }
    .card {
      position: fixed; inset-inline-end: 16px; bottom: 16px; z-index: 2147483647;
      box-sizing: border-box; max-width: min(360px, calc(100vw - 32px));
      padding: 12px 12px 12px 16px; border-radius: 8px;
      background: #ffffff; color: #262626; border: 2px solid #001e44;
      box-shadow: 0 4px 16px rgba(0, 30, 68, 0.3);
      font: 16px/1.4 "Roboto", system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    .head { display: flex; align-items: flex-start; gap: 8px; }
    .title { margin: 0; font-size: 16px; font-weight: 700; color: #001e44; flex: 1; }
    .meta { margin: 4px 0 8px; font-size: 14px; color: #444444; }
    .status { margin: 8px 0 0; font-size: 14px; color: #262626; }
    .status:empty { display: none; }
    button {
      font: inherit; cursor: pointer; border-radius: 4px;
      display: inline-flex; align-items: center; gap: 8px;
    }
    button:focus-visible { outline: 3px solid #3e98d3; outline-offset: 2px; }
    .remix {
      padding: 8px 16px; border: 2px solid #001e44;
      background: #001e44; color: #ffffff; font-weight: 700;
    }
    .remix:hover { background: #1e407c; border-color: #1e407c; }
    .remix[disabled] { cursor: wait; background: #444444; border-color: #444444; }
    .close {
      padding: 4px; border: 2px solid transparent; background: transparent;
      color: #001e44; flex: none;
    }
    .close:hover { border-color: #001e44; }
    @media (prefers-color-scheme: dark) {
      .card { background: #001e44; color: #ffffff; border-color: #ffffff; }
      .title, .close { color: #ffffff; }
      .meta, .status { color: #e4e5e7; }
      .close:hover { border-color: #ffffff; }
      .remix { background: #ffffff; color: #001e44; border-color: #ffffff; }
      .remix:hover { background: #e4e5e7; border-color: #e4e5e7; }
      .remix[disabled] { background: #e4e5e7; color: #262626; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .card { transition: opacity 0.2s; }
    }
  `;

  function build() {
    const host = document.createElement("hax-remix-in-make");
    host.style.setProperty("all", "initial", "important");
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const card = document.createElement("div");
    card.className = "card";
    // the reader's language, whatever the page is in
    card.lang = api.i18n.getUILanguage() || "en";
    card.dir = api.i18n.getMessage("@@bidi_dir") || "ltr";
    card.setAttribute("role", "region");
    card.setAttribute("aria-label", t("name"));
    const head = document.createElement("div");
    head.className = "head";
    const title = document.createElement("p");
    title.className = "title";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "close";
    close.append(icon(CLOSE_PATH, 18));
    close.setAttribute("aria-label", t("hideOnSite"));
    close.title = t("hideOnSite");
    head.append(title, close);
    const meta = document.createElement("p");
    meta.className = "meta";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "remix";
    button.append(icon(ICON_PATH, 20));
    const label = document.createElement("span");
    label.textContent = t("remixButton");
    button.append(label);
    const status = document.createElement("p");
    status.className = "status";
    status.setAttribute("role", "status");
    card.append(head, meta, button, status);
    root.append(style, card);
    close.addEventListener("click", hide);
    button.addEventListener("click", () => remix(button, status));
    return { host, title, meta, button, status };
  }

  async function hide() {
    if (ui) {
      ui.host.remove();
      ui = null;
    }
    const { hidden } = await settings();
    if (hidden.indexOf(globalThis.location.origin) === -1) {
      hidden.push(globalThis.location.origin);
      try {
        await api.storage.local.set({ hidden: hidden.slice(-500) });
      } catch (e) {
        // hidden for this visit only
      }
    }
  }

  // the click goes to remix.js inside this event, so Make's tab may open
  function remix(button, status) {
    if (button.disabled) {
      return;
    }
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    status.textContent = t("statusPacking");
    send("remix", { make: makeAddress });
  }

  let makeAddress = "";

  function show() {
    if (!result || !result.hax) {
      return;
    }
    if (!ui) {
      ui = build();
      (document.body || document.documentElement).append(ui.host);
    }
    ui.title.textContent = result.remixable
      ? t("offerTitle")
      : t("notRemixableTitle");
    if (result.remixable) {
      const terms = (result.terms || [])
        .map((term) => t("term_" + String(term).replace(/-/g, "_")))
        .join(" ");
      ui.meta.textContent =
        t("offerMeta", [String(result.title || ""), licenseText(result)]) +
        (terms ? " " + terms : "");
      ui.button.hidden = false;
    } else {
      ui.meta.textContent = reasonText(result.reason);
      ui.button.hidden = true;
    }
  }

  // the same markers remix.js looks for
  function isHaxPage() {
    const generator = document.querySelector('meta[name="generator" i]');
    if (generator && /^\s*haxcms\b/i.test(generator.getAttribute("content"))) {
      return true;
    }
    return !!document.querySelector("haxcms-site-builder");
  }

  function report(value) {
    // the toolbar badge; without it nothing else changes
    Promise.resolve()
      .then(() =>
        api.runtime.sendMessage({
          type: "status",
          hax: !!value.hax,
          remixable: !!value.remixable,
        }),
      )
      .catch(() => {});
  }

  on("ready", ask);
  on("inspected", async (value) => {
    result = value;
    report(value);
    const { make, hidden } = await settings();
    makeAddress = make;
    if (
      wantShown ||
      (value.remixable && hidden.indexOf(globalThis.location.origin) === -1)
    ) {
      show();
    }
  });
  on("progress", (value) => {
    if (ui && value.total > 0) {
      ui.status.textContent = t("statusProgress", [
        String(value.done),
        String(value.total),
      ]);
    }
  });
  on("result", (value) => {
    if (!ui) {
      return;
    }
    ui.button.disabled = false;
    ui.button.removeAttribute("aria-busy");
    ui.status.textContent = value.ok ? t("statusDone") : errorText(value.error);
  });

  // the toolbar: what this page is, and "show it" when the person checks
  api.runtime.onMessage.addListener((message, _sender, reply) => {
    if (!message || typeof message !== "object") {
      return undefined;
    }
    if (message.type === "check") {
      wantShown = true;
      if (result) {
        show();
      }
      ask();
      reply({ ok: true });
    } else if (message.type === "status") {
      reply(result || { pending: true });
    }
    return undefined;
  });

  if (isHaxPage()) {
    // remix.js into this page's own world (background.js); when it is already
    // there, it answers this
    ask();
    Promise.resolve()
      .then(() => api.runtime.sendMessage({ type: "inject" }))
      .catch(() => {});
  } else {
    result = { hax: false, remixable: false, reason: "not-hax" };
    report(result);
  }
})();
