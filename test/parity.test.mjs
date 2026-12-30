// Parity: haxcms-nodejs in the browser Worker must behave exactly like
// haxcms-nodejs on Node. Builds dist/ first if needed, runs the shared
// scenario in headless Chrome and on Node, and compares the results.
//
// Chrome: PUPPETEER_EXECUTABLE_PATH, or /usr/bin/google-chrome.
// haxcms-nodejs: HAXCMS_NODEJS_SRC (e.g. a main checkout), or the installed
// package's dist/ (the same input scripts/build.mjs uses).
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
const src = process.env.HAXCMS_NODEJS_SRC
  ? path.resolve(process.env.HAXCMS_NODEJS_SRC)
  : path.join(
      path.dirname(require.resolve("@haxtheweb/haxcms-nodejs/package.json")),
      "dist",
    );
const { runScenario } = require("./scenario.cjs");

let server;
let browser;
let page;
const requested = [];

function send(type, args) {
  return page.evaluate(
    (type, args) => globalThis.haxcmsWorker(type, args),
    type,
    args || {},
  );
}

before(async () => {
  if (!fs.existsSync(path.join(dist, "haxcms-worker.js"))) {
    const built = spawnSync(process.execPath, ["scripts/build.mjs"], {
      cwd: root,
      stdio: "inherit",
    });
    assert.equal(built.status, 0, "build failed");
  }
  server = http
    .createServer((req, res) => {
      if (req.url === "/") {
        res.setHeader("content-type", "text/html");
        res.end("<!doctype html><title>haxcms-browser parity</title>");
        return;
      }
      const file = path.join(dist, path.basename(req.url));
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
    })
    .listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  browser = await puppeteer.launch({
    executablePath:
      process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
    // a busy CI runner can take a while to start Chrome
    timeout: 120000,
  });
  page = await browser.newPage();
  // every request the page and its Worker make, so a step can show it
  // reached nothing outside this test's own server
  page.on("request", (req) => requested.push(req.url()));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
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
});

after(async () => {
  if (browser) {
    await browser.close();
  }
  if (server) {
    server.close();
  }
});

test("boots haxcms-nodejs in a Worker and reports what is unavailable", async () => {
  const snapshot = await page.evaluate(async () =>
    (await fetch("/haxcms-snapshot.json")).json(),
  );
  const booted = await send("boot", { snapshot, root: "/haxcms" });
  assert.equal(booted.mode, "multisite");
  assert.ok(Array.isArray(booted.unavailable));
  // the runtime must say which server-only pieces it replaced
  for (const name of ["child_process", "git-interface"]) {
    assert.ok(booted.unavailable.includes(name), name + " should be listed");
  }
  // bundled with their browser builds now (haxtheweb/issues#3389)
  for (const name of [
    "epub-gen-memory",
    "html-to-docx",
    "mammoth",
    "text-readability",
    "unpdf",
  ]) {
    assert.ok(!booted.unavailable.includes(name), name + " should load");
  }
});

test("HTTP API: browser and Node give the same results", async () => {
  const browserResult = await runScenario({
    async request(method, url, options) {
      const opts = options || {};
      const headers = Object.assign({}, opts.headers || {});
      let body = null;
      if (opts.raw) {
        headers["content-type"] = opts.raw.contentType;
        body = Buffer.from(opts.raw.body).toString("base64");
      } else if (opts.json) {
        headers["content-type"] = "application/json";
        body = Buffer.from(JSON.stringify(opts.json)).toString("base64");
      }
      const res = await send("request", { method, url, headers, body });
      return {
        status: res.status,
        headers: res.headers,
        text: Buffer.from(res.body, "base64").toString("utf8"),
      };
    },
  });
  const hash = await send("hashPassword", { password: "parity-check" });
  const node = spawnSync(
    process.execPath,
    [
      path.join(root, "test/node-runner.cjs"),
      src,
      Buffer.from(hash).toString("base64") + ":parity-check",
    ],
    { encoding: "utf8", timeout: 120000 },
  );
  const line = (node.stdout || "")
    .split("\n")
    .find((l) => l.startsWith("RESULT "));
  assert.ok(line, "node runner failed:\n" + node.stdout + node.stderr);
  const nodeResult = JSON.parse(line.slice("RESULT ".length));

  assert.deepEqual(browserResult.steps, nodeResult.steps);
  assert.deepEqual(browserResult.outline, nodeResult.outline);
  assert.deepEqual(browserResult.llmsHeadings, nodeResult.llmsHeadings);
  assert.deepEqual(browserResult.documents, nodeResult.documents);
  assert.deepEqual(browserResult.importers, nodeResult.importers);
  assert.deepEqual(browserResult.redirects, nodeResult.redirects);
  // the scenario has to have worked, not just failed the same way twice
  const status = (name) =>
    browserResult.steps.find((s) => s.step === name).status;
  assert.equal(status("create site"), 200);
  assert.equal(status("seed A, B"), 200);
  assert.ok(status("outline without a site token (refused)") >= 400);
  // failed saves must not write, in either runtime
  for (const step of browserResult.steps.filter(
    (s) => s.status >= 400 && "siteJsonUnchanged" in s,
  )) {
    assert.equal(step.siteJsonUnchanged, true, step.step);
  }
  // the new site's starter page (the default-starter skeleton's "Home",
  // haxcms-nodejs#290) stays; outline saves don't delete it. Each sibling
  // group is numbered 0..n-1 in reading order (order, then place in
  // site.json), so the payload's B 0 / A 1 come after Home 0
  // (haxtheweb/issues#3542 D12, both backends)
  assert.deepEqual(browserResult.outline, [
    "A < (root) #2",
    "B < (root) #1",
    "C < A #0",
    "Home < (root) #0",
  ]);
  // Word / PDF import, Word / EPUB export and readability run in the browser
  // (haxtheweb/issues#3389): real output, not a stub that failed both times
  for (const name of [
    "save page content",
    "html-to-docx",
    "docx-to-html",
    "pdf-to-html",
    "readability report",
    "site export docx",
    "site export epub",
  ]) {
    assert.equal(status(name), 200, name);
  }
  // the importer plugins run in the browser (haxtheweb/issues#3364): listed
  // only once enabled, a zip imported, the site made from it
  for (const name of [
    "enable import-frontmatter",
    "enable import-source",
    "enable importer-hugo",
    "import a Hugo zip",
    "create the imported site",
    "an imported file is served",
  ]) {
    assert.equal(status(name), 200, name);
  }
  const imp = browserResult.importers;
  // a zip import fetches nothing: the browser asked only this test's server
  const origin = `http://127.0.0.1:${server.address().port}/`;
  assert.deepEqual(
    requested.filter((url) => !url.startsWith(origin)),
    [],
    "nothing outside the test server was requested",
  );
  assert.deepEqual(imp.importersBefore, [], "no importer is on at first");
  assert.deepEqual(imp.importersAfter, ["importer-hugo"]);
  // old page addresses (haxtheweb/issues#3580)
  const step = (name) => browserResult.steps.find((s) => s.step === name);
  assert.equal(step("an address nothing had").location, null);
  const moved = step("the renamed page's old address");
  assert.equal(moved.status, 301);
  assert.match(moved.location, /moved-page\?x=1$/);
  assert.equal(moved.cache, "no-cache");
  assert.equal(status("add a redirect by hand"), 200);
  assert.equal(
    step("the address set by hand").location,
    "https://example.org/elsewhere",
  );
  assert.equal(step("the address the page left again").status, 301);
  assert.deepEqual(browserResult.redirects, [
    { from: "b", source: "auto", item: "Moved page" },
    {
      from: "elsewhere",
      url: "https://example.org/elsewhere",
      source: "manual",
    },
  ]);
  assert.equal(imp.importer, "importer-hugo");
  assert.equal(imp.filename, "field-notes", "named after the upload");
  assert.equal(imp.siteTitle, "Field Notes");
  assert.equal(imp.titles[0], "Welcome");
  assert.ok(imp.siteTitles.includes("Second Walk"));
  // the fixture's images are placeholder bytes: core refuses them
  assert.deepEqual(imp.refusedFiles, ["logo.png", "ridge.jpg"]);
  const docs = browserResult.documents;
  assert.equal(docs.docxIsZip, true, "html-to-docx gives a .docx");
  assert.equal(docs.docxRoundTrip, true, "docx-to-html reads it back");
  assert.equal(docs.pdfText, true, "pdf-to-html finds the PDF's text");
  assert.equal(docs.docxExportIsZip, true, "site export docx");
  assert.equal(docs.epubExportIsZip, true, "site export epub");
  assert.ok(docs.readability, "overview report has readability");
  // real counts, not the zeros a failing metric answers (both runtimes
  // answered 0 everywhere while haxcms-nodejs called text-readability's
  // methods detached). The saved paragraph alone has 21 words, 3 sentences,
  // 52 syllables and 7 difficult words; the site's other pages add more.
  assert.ok(docs.readability.lexiconCount >= 21, "readability counts words");
  assert.ok(
    docs.readability.sentenceCount >= 3,
    "readability counts sentences",
  );
  assert.ok(
    docs.readability.syllableCount >= 52,
    "readability counts syllables",
  );
  assert.ok(
    docs.readability.difficultWords >= 7,
    "readability finds hard words",
  );

  // a password hash made in the browser verifies on a Node server
  assert.equal(nodeResult.verifiesBrowserHash, true);
});
