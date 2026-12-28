/**
 * Make's own words, collected from src/site/ into
 * src/site/i18n/locales/make.en.json: the list translations are made from
 * (src/site/i18n.js says how strings are written).
 *
 *   npm run i18n     write the English list, then say what each language lacks
 *
 * test/i18n.test.mjs fails when the list is out of date.
 */
import console from "node:console";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const site = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/site",
);
const api = path.resolve(site, "../../api");
const locales = path.join(site, "i18n/locales");
const STRING = String.raw`("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')`;
const VOID = /^(input|img|br|hr|link|meta|use|path)$/;

// a JavaScript string literal's value: \n, \t, \uXXXX, or the character
// after the backslash
function valueOf(literal) {
  const inside = literal.slice(1, -1);
  let value = "";
  for (let i = 0; i < inside.length; i++) {
    if (inside[i] !== "\\") {
      value += inside[i];
      continue;
    }
    const next = inside[++i];
    if (next === "u") {
      value += String.fromCharCode(parseInt(inside.slice(i + 1, i + 5), 16));
      i += 4;
    } else {
      value += { n: "\n", t: "\t" }[next] || next;
    }
  }
  return value;
}

// text without the parts that start and end with these
function without(text, start, end) {
  let kept = "";
  let at = 0;
  for (;;) {
    const from = text.indexOf(start, at);
    if (from === -1) {
      return kept + text.slice(at);
    }
    kept += text.slice(at, from);
    const to = text.indexOf(end, from + start.length);
    if (to === -1) {
      return kept;
    }
    at = to + end.length;
  }
}

function decode(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

// t("…") and nodes("…") in code
function fromCode(source) {
  return [
    ...source.matchAll(
      new RegExp(String.raw`\b(?:t|nodes)\(\s*` + STRING, "g"),
    ),
  ].map((found) => valueOf(found[1]));
}

// data-i18n and data-i18n-attr in a page
function fromPage(source) {
  const found = [];
  const html = without(source, "<!--", "-->");
  const open = [];
  for (const piece of html.match(/<[^>]+>|[^<]+/g) || []) {
    const top = open[open.length - 1];
    if (piece[0] !== "<") {
      if (top) {
        top.text += piece;
      }
      continue;
    }
    const close = /^<\/([\w-]+)/.exec(piece);
    if (close) {
      // an element left open (<p>, <li>) ends with its parent
      while (open.length && open.pop().tag !== close[1]);
      continue;
    }
    const tag = /^<([\w-]+)/.exec(piece);
    if (!tag) {
      continue;
    }
    if (top) {
      top.inside++;
      top.text += "{" + top.inside + "}";
    }
    const attributes = /\sdata-i18n-attr="([^"]*)"/.exec(piece);
    for (const name of attributes ? attributes[1].split(" ") : []) {
      const value = new RegExp("\\s" + name + '="([^"]*)"').exec(piece);
      found.push({ text: value[1] });
    }
    const element = { tag: tag[1], text: "", inside: 0 };
    if (/\sdata-i18n(?=[\s>])/.test(piece)) {
      found.push(element);
    }
    if (!VOID.test(tag[1]) && !piece.endsWith("/>")) {
      open.push(element);
    }
  }
  return found
    .map((item) => decode(item.text).replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Every string Make shows, in English, sorted. */
export function strings() {
  const all = new Set();
  const add = (list) => list.forEach((text) => all.add(text));
  for (const name of fs.readdirSync(site)) {
    const source = /\.(js|html)$/.test(name)
      ? fs.readFileSync(path.join(site, name), "utf8")
      : "";
    if (name === "i18n.js") {
      continue;
    }
    if (name.endsWith(".html")) {
      add(fromPage(without(source, "<script>", "</script>")));
    }
    add(fromCode(source));
    if (name === "sw.js") {
      // the pages the service worker writes: page(status, title, message),
      // and markup in joined strings
      for (const [, title, message] of source.matchAll(
        new RegExp(
          String.raw`\bpage\(\s*\d+,\s*` +
            STRING +
            String.raw`,\s*(?:` +
            STRING +
            ")?",
          "g",
        ),
      )) {
        add([title, message].filter(Boolean).map(valueOf));
      }
      const markup = [
        ...source
          .replace(/\n\s*\/\/[^\n]*/g, "")
          .matchAll(/const html =\n([\s\S]*?);\n/g),
      ].map(([, joined]) =>
        [...joined.matchAll(new RegExp(STRING, "g"))]
          .map(([literal]) => valueOf(literal))
          .join(""),
      );
      markup.forEach((html) => add(fromPage(html)));
    }
    if (name === "waypoint-callback.html") {
      // text put into its one data-i18n paragraph
      add(
        [
          ...source.matchAll(
            new RegExp(String.raw`text\.textContent =\s*` + STRING, "g"),
          ),
        ].map((found) => valueOf(found[1])),
      );
    }
  }
  // what the broker answers with, shown in the page by auth.js and
  // publish-waypoint.js: { error: "…" } and refuse(res, status, "…")
  for (const name of fs.readdirSync(api, { recursive: true })) {
    if (!name.endsWith(".js")) {
      continue;
    }
    const source = fs.readFileSync(path.join(api, name), "utf8");
    for (const pattern of [
      String.raw`\b(?:error|e|description): *` + STRING,
      String.raw`\brefuse\(\s*\w+,\s*\d+,\s*` + STRING,
    ]) {
      add(
        [...source.matchAll(new RegExp(pattern, "g"))]
          .map((found) => valueOf(found[1]))
          // the start of a joined message is not one
          .filter((text) => / [\w.]/.test(text) && !text.endsWith("(")),
      );
    }
  }
  // what the places Make lists say about themselves
  const places = JSON.parse(
    fs.readFileSync(path.join(site, "waypoints.json"), "utf8"),
  );
  for (const { definition } of places.waypoints) {
    if (definition && definition.identity) {
      add([definition.identity.description]);
    }
  }
  return [...all].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** { fr: { "English": "French", … }, … } */
export function translations() {
  const found = {};
  for (const name of fs.readdirSync(locales).sort()) {
    const language = /^make\.([a-z]+)\.json$/.exec(name);
    if (language) {
      found[language[1]] = JSON.parse(
        fs.readFileSync(path.join(locales, name), "utf8"),
      );
    }
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const english = strings();
  fs.mkdirSync(locales, { recursive: true });
  fs.writeFileSync(
    path.join(locales, "make.en.json"),
    JSON.stringify(
      Object.fromEntries(english.map((text) => [text, text])),
      null,
      2,
    ) + "\n",
  );
  console.log(english.length + " strings");
  for (const [language, words] of Object.entries(translations())) {
    const missing = english.filter((text) => !words[text]);
    const unused = Object.keys(words).filter((text) => !english.includes(text));
    if (missing.length || unused.length) {
      console.log(
        language +
          ": " +
          missing.length +
          " missing, " +
          unused.length +
          " unused",
      );
    }
  }
}
