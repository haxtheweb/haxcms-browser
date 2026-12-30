// Remix in Make (haxtheweb/issues#3551) in every engine the extension
// ships for: the part of the extension that runs as the page (remix.js,
// as built) in Firefox and WebKit as Playwright builds them, and in
// Chromium. test/extension.test.mjs drives the whole extension in Chrome
// against the real Make; here a stand-in Make on another origin keeps to
// the Open in HAX contract and records what it is sent, so this checks
// what differs between engines: reading the site same-origin, packing it,
// opening Make inside the click, and the offer, lineage and zip that arrive.
//
//   npx playwright-core install webkit firefox   (once)
//   npm run test:engines
//
// HAXCMS_TEST_ENGINES picks the engines, as in engines.test.mjs.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { chromium, firefox, webkit } from "playwright-core";
import { ORIGINAL, startHaxSites } from "../helpers/hax-site-fixture.mjs";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const ENGINES = { chromium, firefox, webkit };
const wanted = (process.env.HAXCMS_TEST_ENGINES || "webkit,firefox")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);

// Make, as far as the contract goes: says it is ready, takes the offer, says
// yes, takes the payload and answers ok; everything it got is kept on the
// page for the test to read
const STAND_IN = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Make stand-in</title></head><body><script>
const msg = (type, fields) =>
  Object.assign({ protocol: "hax-handoff", version: 1, type }, fields);
globalThis.got = { offers: [], origins: [], zip: null };
addEventListener("message", async (event) => {
  if (event.source !== opener) return;
  const data = event.data;
  if (data.type === "offer") {
    got.offers.push(JSON.parse(JSON.stringify(data)));
    got.origins.push(event.origin);
    opener.postMessage(msg("consent", { allowed: true }), event.origin);
  } else if (data.type === "payload") {
    const blob = data.data instanceof Blob ? data.data : new Blob([data.data]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (const b of bytes) text += String.fromCharCode(b);
    got.zip = btoa(text);
    opener.postMessage(msg("result", { ok: true, name: "stand-in" }), event.origin);
  }
});
opener.postMessage(msg("ready", { versions: [1] }), "*");
</script></body></html>`;

// the build each engine's browsers install
const BUILDS = { chromium: "chromium", firefox: "firefox", webkit: "safari" };
const remixSource = {};
let sites;
let make;
let makeUrl;

before(async () => {
  const built = spawnSync(process.execPath, ["scripts/build-extension.mjs"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(built.status, 0, built.stderr);
  for (const [engine, build] of Object.entries(BUILDS)) {
    remixSource[engine] = fs.readFileSync(
      path.join(root, "dist", "extension", build, "remix.js"),
      "utf8",
    );
  }
  sites = await startHaxSites();
  make = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(STAND_IN);
  });
  await new Promise((resolve) => make.listen(0, "127.0.0.1", resolve));
  makeUrl = "http://127.0.0.1:" + make.address().port + "/";
});

after(() => {
  if (sites) {
    sites.close();
  }
  if (make) {
    make.close();
  }
});

// the entries of a zip of stored (or deflated) entries, with CRCs checked
function unzip(buffer) {
  const files = {};
  let at = 0;
  while (buffer.readUInt32LE(at) === 0x04034b50) {
    const method = buffer.readUInt16LE(at + 8);
    const crc = buffer.readUInt32LE(at + 14);
    const size = buffer.readUInt32LE(at + 18);
    const nameLength = buffer.readUInt16LE(at + 26);
    const extra = buffer.readUInt16LE(at + 28);
    const name = buffer.toString("utf8", at + 30, at + 30 + nameLength);
    const start = at + 30 + nameLength + extra;
    let data = buffer.subarray(start, start + size);
    if (method === 8) {
      data = zlib.inflateRawSync(data);
    }
    assert.equal(zlib.crc32(data), crc, "crc of " + name);
    files[name] = data;
    at = start + size;
  }
  return files;
}

for (const name of wanted) {
  test(
    name +
      ": a remixable HAX site is packed and offered to Make from its own origin",
    { timeout: 300000 },
    async () => {
      const engine = ENGINES[name];
      assert.ok(engine, "unknown engine " + name);
      const options = { headless: true, timeout: 120000 };
      if (name === "chromium") {
        options.executablePath =
          process.env.HAXCMS_TEST_CHROMIUM || "/usr/bin/google-chrome";
        options.args = ["--no-sandbox"];
      }
      const profile = fs.mkdtempSync(
        path.join(os.tmpdir(), "haxcms-browser-remix-" + name + "-"),
      );
      const context = await engine.launchPersistentContext(profile, options);
      try {
        const page = context.pages()[0] || (await context.newPage());
        await page.goto(sites.url + "course/week-1", { waitUntil: "load" });
        // as the extension does: the script in the page's world, asked what
        // the page is, then a click that sends it (a real click, so the new
        // tab is allowed)
        await page.evaluate(() => {
          globalThis.heard = [];
          for (const type of ["inspected", "progress", "result"]) {
            document.addEventListener("hax-remix-in-make:" + type, (event) =>
              globalThis.heard.push([type, JSON.parse(event.detail)]),
            );
          }
        });
        await page.addScriptTag({ content: remixSource[name] });
        // a second copy does nothing (each script runs once per page)
        await page.addScriptTag({ content: remixSource[name] });
        await page.evaluate(() =>
          document.dispatchEvent(
            new CustomEvent("hax-remix-in-make:inspect", { detail: "{}" }),
          ),
        );
        await page.waitForFunction(() =>
          globalThis.heard.some(([type]) => type === "inspected"),
        );
        const inspected = await page.evaluate(
          () => globalThis.heard.find(([type]) => type === "inspected")[1],
        );
        assert.equal(inspected.remixable, true, JSON.stringify(inspected));
        assert.equal(inspected.base, sites.url + "course/");
        await page.evaluate((make) => {
          const button = document.createElement("button");
          button.id = "send";
          button.textContent = "Remix in Make";
          button.addEventListener("click", () =>
            document.dispatchEvent(
              new CustomEvent("hax-remix-in-make:remix", {
                detail: JSON.stringify({ make }),
              }),
            ),
          );
          document.body.append(button);
        }, makeUrl);
        const [tab] = await Promise.all([
          context.waitForEvent("page"),
          page.click("#send"),
        ]);
        await page.waitForFunction(
          () => globalThis.heard.some(([type]) => type === "result"),
          null,
          { timeout: 120000 },
        );
        const result = await page.evaluate(
          () => globalThis.heard.find(([type]) => type === "result")[1],
        );
        assert.deepEqual(result, { ok: true, name: "stand-in" });
        const got = await tab.evaluate(() => globalThis.got);
        assert.equal(new URL(tab.url()).origin, new URL(makeUrl).origin);
        assert.match(tab.url(), /[?&]handoff=1/);
        // one offer, from the site's own origin
        assert.equal(got.offers.length, 1);
        assert.deepEqual(got.origins, [new URL(sites.url).origin]);
        const offer = got.offers[0];
        assert.equal(offer.format, "haxcms-zip");
        assert.equal(offer.title, "Remixable course");
        assert.equal(offer.generator.name, "Remix in Make");
        assert.equal(offer.lineage.length, 2);
        assert.deepEqual(offer.lineage[0], ORIGINAL);
        assert.equal(offer.lineage[1].source, sites.url + "course/");
        assert.equal(offer.lineage[1].license.id, "CC-BY-SA-4.0");
        assert.equal(offer.lineage[1].modified, true);
        const zipBytes = Buffer.from(got.zip, "base64");
        assert.equal(offer.size, zipBytes.length);
        const files = unzip(zipBytes);
        assert.deepEqual(Object.keys(files).sort(), [
          "_config/entities/regions.json",
          "_config/lineage.json",
          "_config/regions/r-footer.html",
          "_config/settings/redirects.json",
          "custom/build/custom.es6.js",
          "files/pixel.png",
          "pages/week-1/index.html",
          "pages/welcome/index.html",
          "site.json",
        ]);
        assert.equal(
          JSON.parse(files["site.json"].toString("utf8")).license,
          "by-sa",
        );
        assert.match(
          files["pages/welcome/index.html"].toString("utf8"),
          /Welcome to the course/,
        );
        // only the site's own files, under its folder
        for (const request of sites.requests.filter(
          (r) => !/favicon/.test(r),
        )) {
          assert.match(request, /^GET \/course\//, request);
        }
      } finally {
        await context.close();
        fs.rmSync(profile, { recursive: true, force: true });
      }
    },
  );
}
