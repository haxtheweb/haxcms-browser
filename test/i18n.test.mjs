// Make's own words (src/site/i18n.js): the English list matches the code, and
// every language has every string with its values in it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { strings, translations } from "../scripts/i18n.mjs";

const require = createRequire(import.meta.url);
const i18n = require("../src/site/i18n.js");
const english = strings();
const languages = translations();

const values = (text) => (text.match(/\{\w+\}/g) || []).sort().join(" ");

test("the English list is up to date (npm run i18n)", () => {
  assert.deepEqual(Object.keys(languages.en), english);
  for (const text of english) {
    assert.equal(languages.en[text], text);
  }
});

test("there is a file for every language the page offers, and no other", () => {
  assert.deepEqual(
    Object.keys(languages)
      .filter((language) => language !== "en")
      .sort(),
    [...i18n.LANGUAGES].sort(),
  );
});

test("every language has every string, with its values", () => {
  for (const [language, words] of Object.entries(languages)) {
    assert.deepEqual(
      english.filter((text) => !words[text]),
      [],
      language + " lacks strings",
    );
    assert.deepEqual(
      Object.keys(words).filter((text) => !english.includes(text)),
      [],
      language + " has strings the code does not",
    );
    for (const text of english) {
      assert.equal(values(words[text]), values(text), language + ": " + text);
    }
  }
});

test("the browser's languages are matched in order", () => {
  assert.equal(i18n.pick(["fr-CA", "en"]), "fr");
  assert.equal(i18n.pick(["en-US", "fr"]), "en");
  assert.equal(i18n.pick(["xx", "zh-Hant-TW"]), "zh");
  assert.equal(i18n.pick(["iw"]), "he");
  assert.equal(i18n.pick(["constructor"]), "en");
  assert.equal(i18n.pick(undefined), "en");
});

test("a string with no translation is shown in English, with its values", () => {
  assert.equal(
    i18n.t("Not a string {x} of {y}", { x: 1 }),
    "Not a string 1 of {y}",
  );
  assert.deepEqual(i18n.nodes("By {who}.", { who: 7 }), ["By ", 7, "."]);
});

test("the service worker serves the translations", () => {
  const sw = fs.readFileSync(
    new URL("../src/site/sw.js", import.meta.url),
    "utf8",
  );
  assert.match(sw, /"i18n\.js"/);
  assert.match(sw, /i18n\\\/locales/);
});
