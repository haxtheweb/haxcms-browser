// Remix in Make (haxtheweb/issues#3551): the browser extension, loaded in
// Chrome, against published HAX sites on their own origin and the real Make
// (this site) on another. It drives what a person does: open a HAX site,
// press the extension's Remix in Make button on the page, allow it in Make,
// and get their own copy, with its pages, files, custom build, regions and
// lineage. Sites whose license allows no remix, and pages that aren't HAX,
// get no offer, and nothing is read from them but what decides that.
//
// The extension's "Find HAX sites as I browse" permission is optional and
// asked for in a browser prompt a test can't answer, so the copy loaded here
// has it granted at install (host_permissions); background.js then registers
// the same scripts it registers when the person grants it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { ORIGINAL, startHaxSites } from "./helpers/hax-site-fixture.mjs";
import { startPagesServer } from "./helpers/pages-server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const axeSource = fs.readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

let out;
let extensionDir;
let profile;
let server;
let sites;
let browser;
let extensionId;

before(async () => {
  if (!fs.existsSync(path.join(root, "dist", "haxcms-worker.js"))) {
    const built = spawnSync(process.execPath, ["scripts/build.mjs"], {
      cwd: root,
      stdio: "inherit",
    });
    assert.equal(built.status, 0, "build failed");
  }
  const extension = spawnSync(
    process.execPath,
    ["scripts/build-extension.mjs"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(extension.status, 0, extension.stderr);
  out = fs.mkdtempSync(path.join(os.tmpdir(), "haxcms-browser-extension-"));
  const assembled = spawnSync(
    process.execPath,
    ["scripts/build-site.mjs", "--out", path.join(out, "site"), "--link"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(assembled.status, 0, assembled.stderr);
  // the Chrome build, with access to all sites granted at install
  extensionDir = path.join(out, "extension");
  fs.cpSync(path.join(root, "dist", "extension", "chromium"), extensionDir, {
    recursive: true,
  });
  const manifestFile = path.join(extensionDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.host_permissions = manifest.optional_host_permissions;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  profile = path.join(out, "profile");
  server = await startPagesServer(path.join(out, "site"), "haxcms-browser");
  sites = await startHaxSites();
  assert.notEqual(new URL(sites.url).origin, new URL(server.url).origin);
  browser = await puppeteer.launch({
    executablePath:
      process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/google-chrome",
    userDataDir: profile,
    pipe: true,
    enableExtensions: [extensionDir],
    args: ["--no-sandbox"],
    timeout: 120000,
    defaultViewport: { width: 1280, height: 800 },
  });
  const worker = await browser.waitForTarget(
    (target) =>
      target.type() === "service_worker" &&
      target.url().startsWith("chrome-extension://"),
    { timeout: 30000 },
  );
  extensionId = new URL(worker.url()).host;
  // sites go to this Make, set where a person sets it: the popup
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.type("#make", server.url);
  await popup.click('#make-form button[type="submit"]');
  await popup.waitForFunction(() =>
    /Saved/.test(document.getElementById("make-status").textContent),
  );
  await popup.close();
  // the scripts are registered once install's sync is done
  await (
    await worker.worker()
  ).evaluate(async () => {
    for (let i = 0; i < 50; i++) {
      const found = await chrome.scripting.getRegisteredContentScripts();
      if (found.length === 1) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("scripts not registered");
  });
});

after(async () => {
  if (browser) {
    await browser.close();
  }
  if (server) {
    server.close();
  }
  if (sites) {
    sites.close();
  }
  if (out) {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

// a page of a fixture site, with what remix.js said about it recorded
async function openSite(address) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    globalThis.__inspected = [];
    document.addEventListener("hax-remix-in-make:inspected", (event) =>
      globalThis.__inspected.push(JSON.parse(event.detail)),
    );
  });
  await page.goto(address, { waitUntil: "load" });
  await page.waitForFunction(() => globalThis.__inspected.length > 0, {
    timeout: 30000,
  });
  return {
    page,
    inspected: await page.evaluate(() => globalThis.__inspected[0]),
  };
}

// the offer's closed shadow root, through the DevTools protocol (which sees
// closed roots, as a person's eyes do); null when there is no offer
async function offer(page) {
  const cdp = await page.createCDPSession();
  try {
    const { root: doc } = await cdp.send("DOM.getDocument", {
      depth: -1,
      pierce: true,
    });
    const find = (node) => {
      if (node.nodeName === "HAX-REMIX-IN-MAKE") {
        return node;
      }
      for (const child of node.children || []) {
        const hit = find(child);
        if (hit) {
          return hit;
        }
      }
      return null;
    };
    const host = find(doc);
    if (!host) {
      return null;
    }
    const shadow = host.shadowRoots && host.shadowRoots[0];
    assert.equal(shadow.shadowRootType, "closed");
    const { outerHTML } = await cdp.send("DOM.getOuterHTML", {
      nodeId: shadow.children.find((node) => node.nodeName === "DIV").nodeId,
    });
    const { nodeId: button } = await cdp.send("DOM.querySelector", {
      nodeId: shadow.nodeId,
      selector: "button.remix",
    });
    // a hidden button has no box
    const box = await cdp
      .send("DOM.getBoxModel", { nodeId: button })
      .catch(() => null);
    if (!box) {
      return { html: outerHTML, x: null, y: null };
    }
    const [x1, y1, , , x2, y2] = box.model.content;
    return { html: outerHTML, x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  } finally {
    await cdp.detach();
  }
}

async function waitForOffer(page, test) {
  for (let i = 0; i < 100; i++) {
    const found = await offer(page);
    if (found && (!test || test(found.html))) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("no offer");
}

// a file of a saved site, from the browser storage where Make keeps sites
async function siteFile(tab, name, file) {
  return tab.evaluate(
    async (siteName, relative) => {
      const want = "/" + siteName + "/" + relative;
      async function find(dir, at, depth) {
        for await (const [entry, handle] of dir.entries()) {
          const here = at + "/" + entry;
          if (handle.kind === "file" && here.endsWith(want)) {
            return new Uint8Array(await (await handle.getFile()).arrayBuffer());
          }
          if (handle.kind === "directory" && depth < 8) {
            const found = await find(handle, here, depth + 1);
            if (found !== null) {
              return found;
            }
          }
        }
        return null;
      }
      for (let i = 0; i < 40; i++) {
        const found = await find(await navigator.storage.getDirectory(), "", 0);
        if (found !== null) {
          return Array.from(found);
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return null;
    },
    name,
    file,
  );
}
const asText = (bytes) => Buffer.from(bytes || []).toString("utf8");

test("a remixable HAX site is offered, and Remix in Make gives the person their own copy", async () => {
  const before = sites.requests.length;
  const { page, inspected } = await openSite(sites.url + "course/week-1");
  try {
    assert.equal(inspected.hax, true);
    assert.equal(inspected.remixable, true);
    assert.equal(inspected.license, "by-sa");
    assert.deepEqual(inspected.terms, ["share-alike"]);
    assert.equal(inspected.base, sites.url + "course/");
    const shown = await waitForOffer(page);
    assert.match(shown.html, /You can remix this HAX site/);
    assert.match(shown.html, /Remixable course/);
    assert.match(shown.html, /CC BY-SA/);
    assert.match(shown.html, /same license/);
    // the button has its icon and its label
    assert.match(shown.html, /<svg[^>]*aria-hidden="true"/);
    assert.match(shown.html, /<span>Remix in Make<\/span>/);
    // a real click, so Make's tab may open
    const opened = browser.waitForTarget(
      (target) => target.opener() === page.target(),
      { timeout: 30000 },
    );
    await page.mouse.click(shown.x, shown.y);
    const tab = await (await opened).page();
    try {
      await tab.waitForFunction(
        () => document.getElementById("handoff").open === true,
        { timeout: 60000 },
      );
      const asked = await tab.evaluate(() => ({
        from: document.getElementById("handoff-from").textContent,
        site: document.getElementById("handoff-site").textContent,
        details: document.getElementById("handoff-details").textContent,
        lineage: document.getElementById("handoff-lineage").innerText,
      }));
      // the site's own origin offered it
      assert.equal(asked.from, new URL(sites.url).host);
      assert.equal(asked.site, "Remixable course");
      assert.match(asked.details, /It says it comes from Remix in Make/);
      assert.match(
        asked.lineage,
        /Made by Fixture Teacher, licensed CC-BY-SA-4\.0\./,
      );
      assert.match(asked.lineage, /ShareAlike/);
      // the license link reads on the credit's tile (axe leaves text in an
      // open dialog over the page as "incomplete", so measured here)
      const contrast = await tab.evaluate(() => {
        const rgb = (value) =>
          value
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map(Number);
        const lum = ([r, g, b]) => {
          const c = [r, g, b].map((v) => {
            const s = v / 255;
            return s <= 0.03928
              ? s / 12.92
              : Math.pow((s + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        };
        const link = document.querySelector("#handoff-lineage a");
        const tile = document.getElementById("handoff-lineage");
        const a = lum(rgb(getComputedStyle(link).color));
        const b = lum(rgb(getComputedStyle(tile).backgroundColor));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
      assert.ok(contrast >= 4.5, "license link contrast " + contrast);
      await tab.click("#handoff-allow");
      const done = await waitForOffer(page, (html) => /Sent\./.test(html));
      assert.match(done.html, /Your copy is open in Make/);
      const name = await tab.waitForFunction(
        () => {
          const app = document.getElementById("app");
          const at =
            app.contentWindow &&
            app.contentWindow.location.pathname.match(/\/_sites\/([^/]+)\//);
          return at ? decodeURIComponent(at[1]) : false;
        },
        { timeout: 60000 },
      );
      const siteName = await name.jsonValue();
      const siteJson = JSON.parse(
        asText(await siteFile(tab, siteName, "site.json")),
      );
      assert.equal(siteJson.title, "Remixable course");
      assert.deepEqual(
        siteJson.items.map((item) => item.title),
        ["Welcome", "Week 1"],
      );
      const welcome = siteJson.items.find((item) => item.title === "Welcome");
      const page1 = asText(await siteFile(tab, siteName, welcome.location));
      assert.match(page1, /Welcome to the course/);
      // sanitized like any import
      assert.doesNotMatch(page1, /<script/);
      const pixel = await siteFile(tab, siteName, "files/pixel.png");
      assert.ok(pixel && pixel.length > 50, "the page's file came along");
      assert.match(
        asText(await siteFile(tab, siteName, "custom/build/custom.es6.js")),
        /custom build/,
      );
      assert.match(
        asText(await siteFile(tab, siteName, "_config/regions/r-footer.html")),
        /Made with love/,
      );
      // its old page addresses lead to the same pages in the copy
      const week = siteJson.items.find((item) => item.title === "Week 1");
      const redirects = JSON.parse(
        asText(
          await siteFile(tab, siteName, "_config/settings/redirects.json"),
        ),
      );
      assert.deepEqual(redirects.redirects, [
        { from: "first-week", item: week.id, source: "import" },
      ]);
      // what it arrived with, then this site, credited to its own address
      const lineage = JSON.parse(
        asText(await siteFile(tab, siteName, "_config/lineage.json")),
      );
      assert.equal(lineage.entries.length, 2);
      assert.deepEqual(lineage.entries[0], ORIGINAL);
      assert.deepEqual(lineage.entries[1], {
        title: "Remixable course",
        source: sites.url + "course/",
        author: { name: "Fixture Teacher" },
        license: {
          id: "CC-BY-SA-4.0",
          url: "https://creativecommons.org/licenses/by-sa/4.0/",
        },
        modified: true,
        date: "2025-12-06",
      });
    } finally {
      await tab.close();
    }
    // only the site's own files, under its folder, were read
    const read = sites.requests.slice(before).filter((r) => !/favicon/.test(r));
    assert.ok(read.length > 0);
    for (const request of read) {
      assert.match(request, /^GET \/course\//, request);
    }
  } finally {
    await page.close();
  }
});

for (const [folder, reason] of [
  ["reserved", "all-rights-reserved"],
  ["nd", "no-derivatives"],
  ["unlicensed", "no-license"],
]) {
  test(`a HAX site whose license is ${reason} is not offered`, async () => {
    const before = sites.requests.length;
    const { page, inspected } = await openSite(sites.url + folder + "/");
    try {
      assert.equal(inspected.hax, true);
      assert.equal(inspected.remixable, false);
      assert.equal(inspected.reason, reason);
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(await offer(page), null);
      // nothing but the page and its site.json was read
      assert.deepEqual(
        sites.requests
          .slice(before)
          .filter((r) => !/\/$/.test(r) && !/favicon/.test(r)),
        ["GET /" + folder + "/site.json"],
      );
    } finally {
      await page.close();
    }
  });
}

test("a page that isn't HAX gets no offer, nothing of the extension runs as the page, and nothing more is read from it", async () => {
  const before = sites.requests.length;
  const page = await browser.newPage();
  try {
    await page.evaluateOnNewDocument(() => {
      globalThis.__heard = [];
      for (const type of ["ready", "inspected"]) {
        document.addEventListener("hax-remix-in-make:" + type, () =>
          globalThis.__heard.push(type),
        );
      }
    });
    await page.goto(sites.url + "plain/", { waitUntil: "load" });
    const worker = await (
      await browser.waitForTarget(
        (target) =>
          target.type() === "service_worker" &&
          target.url().startsWith(`chrome-extension://${extensionId}/`),
      )
    ).worker();
    // the button ran there and knows what the page is
    const status = await worker.evaluate(async (address) => {
      const [tab] = await chrome.tabs.query({ url: address });
      for (let i = 0; i < 50; i++) {
        const answer = await chrome.tabs
          .sendMessage(tab.id, { type: "status" })
          .catch(() => null);
        if (answer && !answer.pending) {
          return answer;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return null;
    }, sites.url + "plain/");
    assert.deepEqual(status, {
      hax: false,
      remixable: false,
      reason: "not-hax",
    });
    // remix.js was never put into the page
    assert.deepEqual(await page.evaluate(() => globalThis.__heard), []);
    assert.equal(
      await page.evaluate(() => !!document[Symbol.for("hax-remix-in-make")]),
      false,
    );
    assert.equal(await offer(page), null);
    assert.deepEqual(
      sites.requests.slice(before).filter((r) => !/favicon/.test(r)),
      ["GET /plain/"],
    );
  } finally {
    await page.close();
  }
});

test("hiding the offer on a site keeps it hidden there", async () => {
  const { page } = await openSite(sites.url + "course/");
  try {
    await waitForOffer(page);
    const cdp = await page.createCDPSession();
    const { root: doc } = await cdp.send("DOM.getDocument", {
      depth: -1,
      pierce: true,
    });
    const stack = [doc];
    let shadow = null;
    while (stack.length && !shadow) {
      const node = stack.pop();
      if (node.nodeName === "HAX-REMIX-IN-MAKE") {
        shadow = node.shadowRoots[0];
      }
      stack.push(...(node.children || []));
    }
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: shadow.nodeId,
      selector: "button.close",
    });
    const { model } = await cdp.send("DOM.getBoxModel", { nodeId });
    await cdp.detach();
    const [x1, y1, , , x2, y2] = model.content;
    await page.mouse.click((x1 + x2) / 2, (y1 + y2) / 2);
    await page.waitForFunction(
      () => !document.querySelector("hax-remix-in-make"),
    );
  } finally {
    await page.close();
  }
  const again = await openSite(sites.url + "course/");
  try {
    assert.equal(again.inspected.remixable, true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(await offer(again.page), null);
  } finally {
    await again.page.close();
  }
  // shown again from the popup
  const popup = await browser.newPage();
  try {
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.waitForSelector("#unhide:not([hidden])");
    await popup.click("#unhide");
    await popup.waitForSelector("#unhide[hidden]");
  } finally {
    await popup.close();
  }
});

test("the popup has no axe violations, in light and in dark", async () => {
  const popup = await browser.newPage();
  try {
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    for (const scheme of ["light", "dark"]) {
      await popup.emulateMediaFeatures([
        { name: "prefers-color-scheme", value: scheme },
      ]);
      await popup.evaluate(axeSource);
      const found = await popup.evaluate(async () => {
        const results = await globalThis.axe.run(document, {
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
          },
        });
        return results.violations.map(
          (v) =>
            v.id + ": " + v.nodes.map((n) => n.target.join(" ")).join(", "),
        );
      });
      assert.deepEqual(found, [], scheme);
    }
  } finally {
    await popup.close();
  }
});

test("without access to all sites, Check this page shows the answer on that tab, even when it can't be remixed", async () => {
  const worker = await (
    await browser.waitForTarget(
      (target) =>
        target.type() === "service_worker" &&
        target.url().startsWith(`chrome-extension://${extensionId}/`),
    )
  ).worker();
  // as when the person never turned on "Find HAX sites as I browse"
  await worker.evaluate(() =>
    chrome.scripting.unregisterContentScripts({
      ids: ["hax-remix-in-make-button"],
    }),
  );
  const page = await browser.newPage();
  try {
    await page.goto(sites.url + "reserved/", { waitUntil: "load" });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(await offer(page), null);
    // what the popup's Check this page does, for the tab it was opened on
    await worker.evaluate(async (address) => {
      const [tab] = await chrome.tabs.query({ url: address });
      await globalThis.checkTab(tab.id);
      // twice: each script still runs once on the page
      await globalThis.checkTab(tab.id);
    }, sites.url + "reserved/");
    const shown = await waitForOffer(page, (html) =>
      /can't be remixed/.test(html),
    );
    assert.match(shown.html, /reserves all rights/);
    assert.match(shown.html, /class="remix"[^>]*hidden/);
    // and it is not shown
    assert.equal(shown.x, null);
    assert.equal(
      await page.evaluate(
        () => document.querySelectorAll("hax-remix-in-make").length,
      ),
      1,
    );
  } finally {
    await page.close();
  }
});
