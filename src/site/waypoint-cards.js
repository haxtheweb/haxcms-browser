/**
 * The cards in the Publish dialog: every place a site can go, as a card
 * people pick from (haxtheweb/issues#3422).
 *
 * Each card shows what the place's Waypoint definition says
 * (https://github.com/haxtheweb/waypoint-schema): its name and logo, who runs
 * it, a row of what it can do (each an icon with a label), its cost level and
 * who certifies it. A place this tab is connected to is lit and ready to
 * launch to; any other can still be picked, to read about it and connect.
 * "Waypoint" is the developer's word: nothing here shows it.
 *
 * Also renders the About panel for the picked card.
 *
 * Rules this file keeps:
 * - Everything shown is set as text (textContent) or an attribute; nothing
 *   from a definition is ever parsed as HTML.
 * - Images and links come only from https addresses (summary() in
 *   publish-waypoint.js already dropped anything else).
 * - The cards are real radio buttons in a fieldset, so keyboard and screen
 *   readers work as with any radio group.
 */
(function (root) {
  "use strict";

  const { t } =
    typeof require === "function" ? require("./i18n.js") : root.HaxcmsI18n;

  const SVG = "http://www.w3.org/2000/svg";
  // simple 24px outline icons, drawn here so nothing is loaded
  const ICONS = {
    signin: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3",
    store: "M21 8v13H3V8M1 3h22v5H1zM10 12h4",
    history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3",
    launch:
      "M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.2 2.2 0 0 0-2.9-.1zM12 15l-3-3a22 22 0 0 1 2-4A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22.4 22.4 0 0 1-4 2zM9 12H4s.6-3 2-4c1.6-1.1 5 0 5 0M12 15v5s3-.6 4-2c1.1-1.6 0-5 0-5",
    lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
    code: "M16 18l6-6-6-6M8 6l-6 6 6 6",
    check: "M20 6L9 17l-5-5",
    shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4",
    alert:
      "M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
    plug: "M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 0 1-12 0V8z",
    browser: "M3 4h18v16H3zM3 9h18M7 6.5h.01M10 6.5h.01",
    question:
      "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
  };

  // asked for each time, because translations arrive after this file runs
  const COST = {
    free: () => t("Free"),
    "free-with-upgrades": () => t("Free, with paid plans"),
    paid: () => t("Paid"),
  };
  const TAKE_DOWN = {
    "self-serve": () => t("You can take it down yourself."),
    "by-request": () => t("Someone else takes it down on request."),
    permanent: () =>
      t("It can't be taken down: copies stay wherever others keep them."),
  };
  const ADDRESS = {
    generated: () => t("an address it gives you"),
    "requested-name": () => t("a name you pick, if it's free"),
    "namespaced-name": () => t("a name you pick, under your account"),
    "issued-subdomain": () => t("a subdomain made for you"),
    "own-domain": () => t("your own domain"),
  };

  function icon(name) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "wp-icon");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", ICONS[name] || ICONS.plug);
    svg.append(path);
    return svg;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  // icon + label: every capability is named in words, not only drawn
  function chip(iconName, label, className) {
    const node = el("span", "wp-chip" + (className ? " " + className : ""));
    node.append(icon(iconName), el("span", "", label));
    return node;
  }

  // what a place can do, as chips
  function capabilityChips(info) {
    const can = info.can || {};
    const chips = [];
    if (can.authenticate) {
      chips.push(chip("signin", t("Sign in")));
    }
    if (can.beam) {
      chips.push(
        chip(
          can.beamVersioned ? "history" : "store",
          can.beamVersioned
            ? t("Keeps copies with history")
            : t("Keeps a copy"),
        ),
      );
    }
    if (can.broadcast) {
      chips.push(chip("launch", t("Launch")));
    }
    if (can.privateBroadcast) {
      chips.push(chip("lock", t("Private launch")));
    }
    if (can.liveRuntime) {
      chips.push(chip("code", t("Runs live code")));
    }
    return chips;
  }

  function logo(info) {
    if (info.icon) {
      const img = el("img", "wp-logo");
      img.src = info.icon;
      img.alt = "";
      img.width = 40;
      img.height = 40;
      img.referrerPolicy = "no-referrer";
      return img;
    }
    // the first letter, when there is no logo
    return el(
      "span",
      "wp-logo wp-letter",
      (info.name || "?").trim().charAt(0).toUpperCase(),
    );
  }

  function trust(item) {
    return item.certified
      ? chip(
          "shield",
          t("Certified by {list}", { list: item.certified }),
          "wp-trust",
        )
      : chip("alert", t("Not certified"), "wp-trust wp-untrusted");
  }

  /**
   * Draw the cards into `list` (an element inside a fieldset).
   * items: [{ id, info, connected, certified, note }]; selected: an id;
   * onPick(id) runs when the person picks a card.
   */
  function render(list, items, selected, onPick) {
    list.textContent = "";
    for (const item of items) {
      const info = item.info || {};
      const card = el("label", "wp-card");
      card.dataset.id = item.id;
      card.dataset.connected = item.connected ? "true" : "false";
      const radio = el("input");
      radio.type = "radio";
      radio.name = "publish-to";
      radio.value = item.id;
      radio.className = "wp-radio";
      radio.checked = item.id === selected;
      radio.addEventListener("change", () => {
        if (radio.checked) {
          onPick(item.id);
        }
      });
      const head = el("span", "wp-head");
      const titles = el("span", "wp-titles");
      titles.append(el("span", "wp-name", info.name || item.id));
      const by =
        info.owner && info.bridge
          ? t("By {owner}, through {bridge}", {
              owner: info.owner,
              bridge: info.bridge,
            })
          : info.owner
            ? t("By {owner}", { owner: info.owner })
            : info.bridge
              ? t("Through {bridge}", { bridge: info.bridge })
              : "";
      if (by) {
        titles.append(el("span", "wp-owner", by));
      }
      head.append(logo(info), titles);
      const state = item.connected
        ? chip("check", t("Connected"), "wp-state wp-connected")
        : el("span", "wp-state", item.note || t("Not connected"));
      const chips = el("span", "wp-chips");
      for (const one of capabilityChips(info)) {
        chips.append(one);
      }
      const meta = el("span", "wp-meta");
      if (COST[info.cost]) {
        meta.append(el("span", "wp-cost", COST[info.cost]()));
      }
      meta.append(trust(item));
      card.append(radio, head, state, chips, meta);
      list.append(card);
    }
  }

  function link(href, text) {
    const a = el("a", "", text);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  /** The About panel for one card: plain facts from its definition. */
  function about(panel, item) {
    const info = item.info || {};
    panel.textContent = "";
    panel.append(
      el(
        "h3",
        "wp-about-title",
        t("About {place}", { place: info.name || "" }),
      ),
    );
    if (info.description) {
      // the ones Make lists itself are in its translations
      panel.append(el("p", "", t(info.description)));
    }
    const facts = el("dl", "wp-facts");
    const fact = (term, value) => {
      if (value) {
        facts.append(el("dt", "", term), el("dd", "", value));
      }
    };
    fact(t("Run by"), info.owner);
    if (info.bridge) {
      fact(
        t("Through"),
        t("Your site goes through {bridge} on its way to {it}.", {
          bridge: info.bridge,
          it: info.owner || info.name,
        }),
      );
    }
    if (info.addresses && info.addresses.length) {
      fact(
        t("Your address"),
        info.addresses
          .filter((mode) => ADDRESS[mode])
          .map((mode) => ADDRESS[mode]())
          .reduce(
            (first, second) =>
              first ? t("{first}, or {second}", { first, second }) : second,
            "",
          )
          .replace(/^./, (c) => c.toUpperCase()) + ".",
      );
    }
    fact(
      t("Taking it down"),
      TAKE_DOWN[info.takeDown] ? TAKE_DOWN[info.takeDown]() : "",
    );
    fact(
      t("Data is kept in"),
      info.dataLocation && info.dataLocation.length
        ? info.dataLocation
            .map((place) =>
              place === "unknown"
                ? t("a place it doesn't say")
                : place === "device"
                  ? t("this computer")
                  : place,
            )
            .join(", ")
        : "",
    );
    fact(
      t("Visitors"),
      info.tracks
        ? t("It tracks visitors to sites launched there.")
        : t("It doesn't say it tracks visitors."),
    );
    fact(t("Cost"), COST[info.cost] ? COST[info.cost]() : "");
    fact(
      t("Certified"),
      item.certified
        ? t("Yes, by {list}.", { list: item.certified })
        : t(
            "No. It isn't on a list this HAX trusts; only connect if you know who runs it.",
          ),
    );
    panel.append(facts);
    const links = el("p", "wp-links");
    if (info.plans) {
      links.append(link(info.plans, t("Plans")), " ");
    }
    if (info.terms) {
      links.append(link(info.terms, t("Terms")), " ");
    }
    if (info.privacy) {
      links.append(link(info.privacy, t("Privacy")));
    }
    if (links.childNodes.length) {
      panel.append(links);
    }
  }

  const api = { render, about, capabilityChips, chip, icon };

  /* global module, require */
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.HaxcmsWaypointCards = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
