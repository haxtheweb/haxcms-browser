/**
 * Make's own words in the reader's language.
 *
 * English is written where it is used: t("Launch again") in code, and
 * data-i18n on an element in a page. The English is the key, so nothing has
 * to be looked up to read the code, and a string with no translation yet is
 * shown as it is written. i18n/locales/make.<language>.json holds the rest;
 * i18n/locales/make.en.json is made from the code (scripts/i18n.mjs) and is
 * the list translators work from.
 *
 *   t("Saving to {place}.", { place })       a sentence with values in it
 *   nodes("Made by {name}.", { name: link })  the same, for append(): a value
 *                                             can be an element
 *   <p data-i18n>Text</p>                     its text; {1}, {2} stand for
 *                                             the elements inside it
 *   <input data-i18n-attr="placeholder">      attributes, space separated
 *
 * Rules this file keeps:
 * - A sentence is one string. Never build one from pieces: other languages
 *   put the words in another order.
 * - A page never waits long for its words (ready), and never fails for lack
 *   of them.
 * - A translation is only ever set as text or as an attribute, never parsed
 *   as HTML.
 */
(function (root) {
  "use strict";

  // what i18n/locales has, so a missing file is never asked for
  const LANGUAGES =
    "af am ar az be bg bn bs ca co cs cy da de el eo es et eu fa fi fo fr fy ga gl gn gu ha haw he hi hr hu hy id ig is it ja jv ka kk km kn ko ku ky lb lo lt lv mi mk ml mn mr ms mt my nb ne nl no ny om pa pl pnb ps pt qu ro ru sd si sk sl sn so sq sr sv sw ta te tg th tk tl tr tt uk ur uz vi wuu xh yi yo zh zu".split(
      " ",
    );
  const RIGHT_TO_LEFT = "ar fa he pnb ps sd ur yi".split(" ");
  // other names browsers use for them
  const ALIASES = {
    iw: "he",
    in: "id",
    jw: "jv",
    nn: "nb",
    fil: "tl",
    ji: "yi",
  };
  const WAIT_MS = 3000;

  let words = null;

  // the first language this browser asks for that there is, or "en"
  function pick(tags) {
    for (const tag of tags || []) {
      const base = String(tag).toLowerCase().split(/[-_]/)[0];
      const code = Object.hasOwn(ALIASES, base) ? ALIASES[base] : base;
      if (code === "en" || LANGUAGES.includes(code)) {
        return code;
      }
    }
    return "en";
  }

  // the languages to try: the one picked in HAX's My Settings (kept in this
  // browser by webcomponents' user-preferences.js), which the workbench in
  // the frame follows too, else the browser's
  function wanted() {
    try {
      const kept = JSON.parse(
        root.localStorage.getItem("user-scaffold-ltMemory"),
      );
      const picked = kept.profile.preferences["hax.language"];
      if (picked && typeof picked === "string") {
        return [picked];
      }
    } catch (e) {
      // nothing picked, or storage is blocked
    }
    return navigator.languages || [navigator.language];
  }

  function lookup(english) {
    return words && Object.hasOwn(words, english) && words[english]
      ? words[english]
      : english;
  }

  function t(english, values) {
    const text = lookup(english);
    return values
      ? text.replace(/\{(\w+)\}/g, (whole, name) =>
          Object.hasOwn(values, name) ? String(values[name]) : whole,
        )
      : text;
  }

  function nodes(english, values) {
    return lookup(english)
      .split(/(\{\w+\})/)
      .filter(Boolean)
      .map((part) => {
        const name = /^\{(\w+)\}$/.exec(part);
        return name && Object.hasOwn(values, name[1]) ? values[name[1]] : part;
      });
  }

  // an element's text as a key: spaces as they are shown, and a number for
  // each element inside it
  function keyOf(element) {
    let count = 0;
    let key = "";
    for (const node of element.childNodes) {
      if (node.nodeType === 3) {
        key += node.data;
      } else if (node.nodeType === 1) {
        count++;
        key += "{" + count + "}";
      }
    }
    return key.replace(/\s+/g, " ").trim();
  }

  function translate(element) {
    const key = keyOf(element);
    const text = lookup(key);
    if (text === key) {
      return;
    }
    const inside = {};
    Array.from(element.children).forEach((child, i) => {
      inside[i + 1] = child;
    });
    const before = /^\s/.test(element.textContent) ? " " : "";
    const after = /\s$/.test(element.textContent) ? " " : "";
    element.replaceChildren(before, ...nodes(key, inside), after);
  }

  function apply(where) {
    if (!words) {
      return;
    }
    for (const element of where.querySelectorAll("[data-i18n]")) {
      translate(element);
    }
    for (const element of where.querySelectorAll("[data-i18n-attr]")) {
      for (const name of element.getAttribute("data-i18n-attr").split(" ")) {
        element.setAttribute(name, t(element.getAttribute(name)));
      }
    }
  }

  async function load(language, from) {
    const response = await fetch(
      new URL("./i18n/locales/make." + language + ".json", from),
      { signal: AbortSignal.timeout(WAIT_MS), referrerPolicy: "no-referrer" },
    );
    const found = response.ok ? await response.json() : null;
    if (!found || typeof found !== "object") {
      return;
    }
    words = found;
    document.documentElement.lang = language;
    document.documentElement.dir = RIGHT_TO_LEFT.includes(language)
      ? "rtl"
      : "ltr";
    apply(document);
  }

  const api = { LANGUAGES, pick, t, nodes, keyOf, ready: Promise.resolve() };

  /* global module */
  if (typeof module === "object" && module.exports) {
    module.exports = api;
    return;
  }
  root.HaxcmsI18n = api;
  const language = pick(wanted());
  if (language !== "en") {
    api.ready = load(language, document.currentScript.src).catch((error) =>
      console.warn("[haxcms-browser] translations", error),
    );
  }
})(globalThis);
