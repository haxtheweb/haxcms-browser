// The optional plugins this build ships (CORE and LISTED_ONLY in
// src/runtime/plugins.cjs), in the built Worker in Chrome: each is listed,
// each that can run here turns on, one that can't is refused with the reason,
// and what a site has on travels with the site. What a haxcms-nodejs does not
// carry yet is left out, so this runs against any version.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const { CORE, LISTED_ONLY } = require("../src/runtime/plugins.cjs");
const SITE = "plugged";
const API = "/_sites/" + SITE + "/x/api/v1/plugins";

let host;
let browser;
let page;
let carried;
let errors;
// what the page and the Worker asked the web server for
const asked = [];

before(async () => {
  if (!fs.existsSync(path.join(dist, "haxcms-worker.js"))) {
    const built = spawnSync(process.execPath, ["scripts/build.mjs"], {
      cwd: root,
      stdio: "inherit",
    });
    assert.equal(built.status, 0, "build failed");
  }
  host = http.createServer((req, res) => {
    if (req.url === "/") {
      res.setHeader("content-type", "text/html");
      res.end("<!doctype html><title>haxcms-browser plugins</title>");
      return;
    }
    const { pathname } = new URL(req.url, "http://localhost");
    asked.push(pathname);
    const file = path.join(
      dist,
      /^\/plugin-text\/locales\/[\w.]+$/.test(pathname)
        ? pathname
        : path.basename(pathname),
    );
    if (!fs.existsSync(file)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader(
      "content-type",
      file.endsWith(".js") ? "text/javascript" : "application/json",
    );
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => host.listen(0, "127.0.0.1", resolve));
  browser = await puppeteer.launch({
    executablePath:
      process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
    timeout: 120000,
  });
  page = await browser.newPage();
  errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") {
      errors.push(m.text());
    }
  });
  await page.goto(`http://127.0.0.1:${host.address().port}/`);
  await page.evaluate(() => {
    const worker = new Worker("/haxcms-worker.js");
    const pending = new Map();
    let next = 0;
    worker.onmessage = (e) => {
      const { id, ok, result, error } = e.data;
      const p = pending.get(id);
      pending.delete(id);
      if (ok) {
        p.resolve(result);
      } else {
        p.reject(new Error(error));
      }
    };
    globalThis.haxcmsWorker = (type, args) =>
      new Promise((resolve, reject) => {
        const id = ++next;
        pending.set(id, { resolve, reject });
        worker.postMessage(Object.assign({ id, type }, args));
      });
  });
  const snapshot = await page.evaluate(async () =>
    (await fetch("/haxcms-snapshot.json")).json(),
  );
  await send("boot", { snapshot, root: "/haxcms" });
  const made = await request("POST", "/system/api/v1/sites", {
    site: { name: SITE },
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  carried = new Set(
    (await registry("/system/api/v1/plugins")).map((e) => e.id),
  );
});

after(async () => {
  if (browser) {
    await browser.close();
  }
  if (host) {
    host.close();
  }
});

function send(type, args) {
  return page.evaluate(
    (type, args) => globalThis.haxcmsWorker(type, args),
    type,
    args || {},
  );
}

async function request(method, url, json) {
  const headers = {
    "x-haxcms-user-token": "local",
    "x-haxcms-site-token": "local",
  };
  let body = null;
  if (json) {
    headers["content-type"] = "application/json";
    body = Buffer.from(JSON.stringify(json)).toString("base64");
  }
  const res = await send("request", { method, url, headers, body });
  const text = Buffer.from(res.body, "base64").toString("utf8");
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // not every answer is JSON
  }
  return { status: res.status, body: parsed, text };
}

async function registry(url) {
  const res = await request("GET", url);
  assert.equal(res.status, 200, res.text);
  return res.body.data;
}

// the spec copy of the haxcms-nodejs this build is made from
const NODEJS = process.env.HAXCMS_NODEJS_SRC
  ? path.resolve(root, process.env.HAXCMS_NODEJS_SRC)
  : path.join(root, "node_modules", "@haxtheweb", "haxcms-nodejs", "src");

test("every optional plugin haxcms-nodejs carries is one this build ships or lists", () => {
  const dir = path.join(NODEJS, "lib", "plugins", "spec", "optional-plugins");
  const all = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((id) => fs.existsSync(path.join(dir, id, "plugin.yaml")))
    : [];
  assert.deepEqual(
    all.filter((id) => ![...CORE, ...LISTED_ONLY].includes(id)),
    [],
    "add each to CORE (and core-modules.cjs) or LISTED_ONLY in src/runtime/plugins.cjs",
  );
});

const here = (ids) => ids.filter((id) => carried.has(id));

test("every plugin this haxcms-nodejs carries is listed, off, with how it fits a browser", async () => {
  const system = await registry("/system/api/v1/plugins");
  for (const id of here([...CORE, ...LISTED_ONLY])) {
    const entry = system.find((e) => e.id === id);
    assert.equal(entry.enabled, false, id + " starts off");
    assert.notEqual(entry.status, "refused", id + ": " + entry.reason);
  }
  for (const id of here(CORE)) {
    const entry = system.find((e) => e.id === id);
    assert.notEqual(entry.targets.browser, "no", id + " can run here");
  }
});

test("plugins say what they are in the language asked for, fetched once and only then", async (t) => {
  const packs = () => asked.filter((p) => p.startsWith("/plugin-text/"));
  const words = path.join(dist, "plugin-text", "locales", "plugins.fr.json");
  if (!fs.existsSync(words) || !carried.has("comments")) {
    t.skip("this haxcms-nodejs carries no plugin text in other languages yet");
    return;
  }
  const { files } = JSON.parse(fs.readFileSync(words, "utf8"));
  const french = files["optional-plugins/comments/registries/locales/fr.json"];
  const titleIn = async (lang, url = "/system/api/v1/plugins") =>
    (await registry(url + lang)).find((e) => e.id === "comments").title;
  assert.equal(await titleIn(""), "Comments");
  assert.equal(await titleIn("?lang=en-US"), "Comments");
  assert.equal(await titleIn("?lang=tlh"), "Comments");
  assert.deepEqual(packs(), [], "English needs nothing");
  assert.equal(await titleIn("?lang=fr-CA"), french["plugin.title"]);
  assert.equal(await titleIn("?lang=fr", API), french["plugin.title"]);
  assert.deepEqual(packs(), ["/plugin-text/locales/plugins.fr.json"]);
  // a block's words in a language nothing asked for yet
  const block = await request(
    "GET",
    `${API}/comments/assets/locales/comments-thread.de.json`,
  );
  // served once the plugin is on (haxcms-plugins spec/07)
  assert.ok([200, 404].includes(block.status), String(block.status));
  assert.equal(packs().length, 2);
});

test("each one turns on for a site, or for the system, in the Worker", async () => {
  const system = await registry("/system/api/v1/plugins");
  const waiting = here(CORE);
  // what a plugin needs first
  const needs = (id) =>
    (system.find((e) => e.id === id).dependencies || []).length;
  waiting.sort((a, b) => needs(a) - needs(b));
  for (const id of waiting) {
    const { enableScopes } = system.find((e) => e.id === id);
    const forSite = !enableScopes || enableScopes.includes("site");
    const base = forSite ? API : "/system/api/v1/plugins";
    const on = await request("POST", `${base}/${id}/enable`, {});
    assert.equal(on.status, 200, id + ": " + on.text);
    const { status, unmet } = on.body.data;
    // on, or waiting only for a setting a person fills in
    assert.ok(
      status === "active" ||
        (status === "inactive" &&
          unmet.length > 0 &&
          unmet.every((u) => u.key.startsWith("settings."))),
      id + " is " + status + ": " + JSON.stringify(unmet),
    );
  }
});

test("one that can't run in a browser is refused with the reason and stays off", async (t) => {
  const system = await registry("/system/api/v1/plugins");
  const listed = here(LISTED_ONLY);
  if (!listed.length || !Array.isArray(system[0].unfit)) {
    t.skip("this haxcms-nodejs carries none of them, or not the rule yet");
    return;
  }
  for (const id of listed) {
    const entry = system.find((e) => e.id === id);
    assert.equal(entry.targets.browser, "no", id);
    assert.ok(entry.unfit.length > 0 && entry.unfit[0].message, id);
    const base = entry.enableScopes.includes("site")
      ? API
      : "/system/api/v1/plugins";
    const res = await request("POST", `${base}/${id}/enable`, {});
    if (id === "custom-code") {
      // HAXcms asks for the fresh sign-in check first, which nobody can give
      // here; its unfit entry above says why it can't run
      assert.equal(res.status, 403, id);
      assert.match(res.text, /REAUTH_REQUIRED/, id);
    } else {
      assert.equal(res.status, 409, id);
      assert.match(res.text, /cannot run here/, id);
    }
    const after = (await registry("/system/api/v1/plugins")).find(
      (e) => e.id === id,
    );
    assert.equal(after.enabled, false, id);
  }
});

test("comments and polls work for the person at the keyboard, and say what is limited", async (t) => {
  if (!carried.has("comments")) {
    t.skip("this haxcms-nodejs does not carry comments yet");
    return;
  }
  const entry = (await registry(API)).find((e) => e.id === "comments");
  assert.equal(entry.status, "active");
  assert.deepEqual(
    entry.limited.map((l) => l.key),
    ["backend.visitors"],
  );
  const manifest = JSON.parse(
    (await request("GET", `/_sites/${SITE}/site.json`)).text,
  );
  const url = `${API}/comments/pages/${manifest.items[0].id}/comments`;
  const wrote = await request("POST", url, { body: "First, from a tab" });
  assert.ok([200, 201].includes(wrote.status), wrote.text);
  const list = await request("GET", url);
  assert.equal(list.status, 200, list.text);
  assert.match(list.text, /First, from a tab/);
});

test("a schedule is imported, looked over, added and written to the calendar file", async (t) => {
  if (!carried.has("events")) {
    t.skip("this haxcms-nodejs does not carry events yet");
    return;
  }
  const year = new Date().getUTCFullYear() + 1;
  const sent = await request("POST", `${API}/events/screen/import`, {
    file: {
      name: "team.csv",
      text: `Event,Date,Time,Location\nPractice,1/15/${year},6-7:30 PM,Town Rink\nHOLD,2/6/${year},,\n`,
    },
  });
  assert.equal(sent.status, 200, sent.text);
  const review = await request("GET", `${API}/events/screen`);
  assert.match(review.text, /Review the import/);
  assert.match(review.text, /A placeholder; added as tentative/);
  const added = await request("POST", `${API}/events/screen/import/accept`, {
    filters: {},
  });
  assert.equal(added.status, 200, added.text);
  const feed = await request("GET", `/_sites/${SITE}/events.ics`);
  assert.equal(feed.status, 200, "the feed is served in the tab");
  assert.match(feed.text, /SUMMARY:Practice/);
  assert.match(feed.text, new RegExp(`DTSTART:${year}0115T180000Z`));
  // the block on a page brings its code along when the site is launched
  const placed = await request("POST", `/_sites/${SITE}/x/api/v1/items`, {
    node: {
      title: "Schedule",
      contents: "<event-schedule></event-schedule>",
    },
  });
  assert.equal(placed.status, 200, placed.text);
  // and Launch sends it, so people can subscribe where the site ends up
  const paths = await page.evaluate(
    async (name) =>
      (await globalThis.haxcmsWorker("siteFiles", { name })).files.map(
        (f) => f.path,
      ),
    SITE,
  );
  for (const file of [
    "events.ics",
    "events.json",
    "files/haxcms-managed/plugins/events/event-schedule.js",
  ]) {
    assert.ok(paths.includes(file), file + " goes with the site");
  }
  // the block's code comes with the plugin
  const block = await request("GET", `${API}/events/assets/event-schedule.js`);
  assert.equal(block.status, 200, "the block's code is served");
});

// haxtheweb/issues#3595: build, save and embed a view in Make
test("a view is previewed, saved, put on a page and launched with the site", async (t) => {
  if (!carried.has("views")) {
    t.skip("this haxcms-nodejs does not carry views yet");
    return;
  }
  const views = `${API}/views/views`;
  const what = { title: "Everything", source: "pages", display: "list" };
  const preview = await request("POST", `${API}/views/preview`, what);
  assert.equal(preview.status, 200, preview.text);
  assert.ok(preview.body.total > 0, "a new site has a page to list");

  const saved = await request("POST", views, what);
  assert.equal(saved.status, 200, saved.text);
  const { uuid } = saved.body.view;
  const placed = await request("POST", `/_sites/${SITE}/x/api/v1/items`, {
    node: {
      title: "All of it",
      contents: `<site-view view="${uuid}"></site-view>`,
    },
  });
  assert.equal(placed.status, 200, placed.text);

  // what the page draws in the tab, the new page included
  const live = await request("GET", `${views}/${uuid}/results`);
  assert.equal(live.status, 200, live.text);
  assert.match(live.text, /All of it/);
  assert.equal(live.body.total, preview.body.total + 1);

  // and what it draws once launched, where there is no server to ask
  const kept = await page.evaluate(
    async (name, file) => {
      const { files } = await globalThis.haxcmsWorker("siteFiles", { name });
      const found = files.find((f) => f.path === file);
      return found ? new Response(found.body).json() : null;
    },
    SITE,
    `views-${uuid}.json`,
  );
  assert.ok(kept, "the view's file goes with the site");
  assert.equal(kept.total, live.body.total);
  assert.deepEqual(
    kept.records.map((r) => r.title),
    live.body.records.map((r) => r.title),
  );

  // the person at the keyboard can edit the site, so a private view is theirs
  const quiet = await request("POST", views, {
    title: "Files",
    source: "all-files",
  });
  assert.equal(quiet.status, 200, quiet.text);
  assert.equal(quiet.body.view.private, true);
  const own = await request("GET", `${views}/${quiet.body.view.uuid}/results`);
  assert.equal(own.status, 200, own.text);
  const gone = await request("DELETE", `${views}/${quiet.body.view.uuid}`);
  assert.equal(gone.status, 200, gone.text);
});

test("a site goes out with its plugins' words, and Launch names them in the reader's language", async (t) => {
  const words = path.join(dist, "plugin-text", "locales", "plugins.es.json");
  if (!fs.existsSync(words) || !carried.has("comments")) {
    t.skip("this haxcms-nodejs carries no plugin text in other languages yet");
    return;
  }
  const { files } = JSON.parse(fs.readFileSync(words, "utf8"));
  const spanish = files["optional-plugins/comments/registries/locales/es.json"];
  const { needsServer } = await send("sitePlugins", { name: SITE, lang: "es" });
  const comments = needsServer.find((p) => p.id === "comments");
  assert.equal(comments.title, spanish["plugin.title"]);
  assert.equal(comments.instead, spanish["plugin.staticFallback"]);
  const paths = await page.evaluate(
    async (name) =>
      (await globalThis.haxcmsWorker("siteFiles", { name })).files.map(
        (f) => f.path,
      ),
    SITE,
  );
  const locales = "files/haxcms-managed/plugins/events/locales/event-schedule.";
  assert.ok(paths.includes(locales + "es.json"));
  assert.ok(
    !paths.some((p) => p.includes(".haxProperties.") && /locales/.test(p)),
  );
});

test("what a site has on goes with the site", async (t) => {
  // the ones a visitor sees something of (haxcms-plugins spec/03, a site's
  // own plugin list): a media source only helps in the editor
  const seen = here([
    "comments",
    "events",
    "feed-remix",
    "feeds",
    "glossary",
    "google-analytics",
    "network-bar",
    "page-feedback",
    "quick-poll",
    "remix-button",
    "site-announcement",
    "spam-guard",
    "views",
  ]);
  if (!seen.length) {
    t.skip("this haxcms-nodejs carries none of them");
    return;
  }
  // _config is never web-served; this is the package Launch sends
  const enabled = await page.evaluate(async (name) => {
    const { files } = await globalThis.haxcmsWorker("siteFiles", { name });
    const file = files.find((f) => f.path === "_config/plugins/enabled.json");
    return file ? new Response(file.body).json() : files.map((f) => f.path);
  }, SITE);
  assert.deepEqual(enabled.enabled, seen, JSON.stringify(enabled));
});

test("no plugin logged an error", () => {
  assert.deepEqual(
    errors.filter((e) => /plugin/i.test(e)),
    [],
  );
});

/** An importer turned on, then given a file from its own fixtures: what the site would be made of. */
async function importFixture(id, file, platform) {
  const on = await request("POST", `/system/api/v1/plugins/${id}/enable`, {});
  assert.equal(on.status, 200, on.text);
  const bytes = fs.readFileSync(
    path.join(
      NODEJS,
      `lib/plugins/spec/optional-plugins/${id}/tests/fixtures/${file}`,
    ),
  );
  const mark = "----import";
  const res = await send("request", {
    method: "POST",
    url: `/system/api/v1/site/import/${platform}`,
    headers: {
      "x-haxcms-user-token": "local",
      "content-type": `multipart/form-data; boundary=${mark}`,
    },
    body: Buffer.concat([
      Buffer.from(
        `--${mark}\r\ncontent-disposition: form-data; name="upload"; filename="${file}"\r\ncontent-type: application/octet-stream\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${mark}--\r\n`),
    ]).toString("base64"),
  });
  const text = Buffer.from(res.body, "base64").toString("utf8");
  assert.equal(res.status, 200, text);
  return JSON.parse(text).data;
}

test("a gzipped course backup imports here, where gzip is not Node's own", async (t) => {
  if (!carried.has("importer-moodle")) {
    t.skip("this haxcms-nodejs carries no Moodle importer");
    return;
  }
  const made = await importFixture(
    "importer-moodle",
    "water-and-rock.mbz",
    "moodle",
  );
  assert.equal(made.items[0].title, "Water & Rock");
  assert.equal(made.items.length, 21);
  // copied out of the backup, not left as names
  assert.equal(Object.keys(made.files).length, 7, JSON.stringify(made.files));
});

test("a Notion export, a zip of zips, imports here, where there is no disk for the inner ones", async (t) => {
  if (!carried.has("importer-notion-export")) {
    t.skip("this haxcms-nodejs carries no Notion export importer");
    return;
  }
  const made = await importFixture(
    "importer-notion-export",
    "garden.zip",
    "notion-export",
  );
  assert.equal(made.items[0].title, "Garden handbook");
  assert.equal(made.items.length, 6);
  assert.equal(Object.keys(made.files).length, 4, JSON.stringify(made.files));
});
