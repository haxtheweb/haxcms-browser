// The hosted demo, end to end: the static site (scripts/build-site.mjs) is
// served the way GitHub Pages serves a project site (under /haxcms-browser/)
// and driven in headless Chrome. Checks the pieces only the site adds on top
// of the Worker: the service worker relay, the session mount, sign-in, and
// the rules about what gets relayed.
//
// Needs `npm run build` (the test assembles the site itself, with the
// front-end build linked instead of copied).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import http from "node:http";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import puppeteer from "puppeteer-core";
import { startPagesServer } from "./helpers/pages-server.mjs";
import { redirectHosts, redirectSurge } from "./helpers/surge-stand-in.mjs";
import { startWaypoint } from "./helpers/waypoint-stand-in.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "smoke-site";

let out;
let server;
let browser;
let host;
let frame;
let mount;
const escaped = [];
const runtimeErrors = [];

before(async () => {
  if (!fs.existsSync(path.join(root, "dist", "haxcms-worker.js"))) {
    const built = spawnSync(process.execPath, ["scripts/build.mjs"], {
      cwd: root,
      stdio: "inherit",
    });
    assert.equal(built.status, 0, "build failed");
  }
  out = fs.mkdtempSync(path.join(os.tmpdir(), "haxcms-browser-site-"));
  const assembled = spawnSync(
    process.execPath,
    ["scripts/build-site.mjs", "--out", out, "--link"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(assembled.status, 0, assembled.stderr);
  server = await startPagesServer(out, "haxcms-browser");
  browser = await puppeteer.launch({
    executablePath:
      process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
    // a busy CI runner can take a while to start Chrome
    timeout: 120000,
    defaultViewport: { width: 1280, height: 800 },
  });
  host = await browser.newPage();
  // errors the runtime logs while answering a request, for failure messages
  host.on("console", (entry) => {
    if (
      entry.type() === "error" &&
      /error in API route|haxcms-browser/.test(entry.text())
    ) {
      runtimeErrors.push(entry.text().slice(0, 600));
    }
  });
  await host.goto(server.url, { waitUntil: "load" });
  await host.waitForFunction(
    () =>
      ["ready", "error"].includes(document.getElementById("dot").dataset.state),
    { timeout: 90000 },
  );
  frame = host.frames().find((f) => f.url().includes("/app/"));
  mount = frame ? new URL(frame.url()).pathname : null;
});

after(async () => {
  if (browser) {
    await browser.close();
  }
  if (server) {
    server.close();
  }
  if (out) {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test("the status light follows the DDD indicator contract", async () => {
  const light = await host.$eval("#dot", (dot) => {
    const badge = dot.querySelector(".ddd-indicator");
    return {
      state: dot.dataset.state,
      hidden: badge ? badge.getAttribute("aria-hidden") : null,
      shape: badge ? badge.dataset.shape : null,
      tone: badge ? badge.dataset.tone : null,
      color: getComputedStyle(dot).backgroundColor,
    };
  });
  assert.equal(light.state, "ready");
  if (light.shape) {
    // a build with DDDIndicator.js: the running state is the online dot,
    // decoration only (the words beside it say the state)
    assert.equal(light.shape, "dot");
    assert.equal(light.tone, "success");
    assert.equal(light.hidden, "true");
  } else {
    // an older build: the plain dot in the contract's dark success fill
    assert.equal(light.color, "rgb(153, 204, 0)");
  }
});

test("the host page starts HAXcms and shows the dashboard, signed in", async () => {
  assert.equal(
    await host.$eval("#status", (el) => el.textContent),
    "HAXcms is running in your browser",
  );
  // the loading panel over the stage goes once the dashboard has loaded
  assert.equal(
    await host.$eval("#loading", (el) => el.hidden),
    true,
    "the loading panel is hidden once HAXcms is running",
  );
  // the Worker bundle and snapshot are asked for at their build's version,
  // the address vercel.json lets browsers keep cached (haxtheweb/issues#3452)
  const runtime = await host.evaluate(() => ({
    version: document
      .querySelector('meta[name="haxcms-runtime"]')
      .getAttribute("content"),
    fetched: performance
      .getEntriesByType("resource")
      .map((entry) => new URL(entry.name))
      .filter((url) => /haxcms-(worker\.js|snapshot\.json)$/.test(url.pathname))
      .map((url) => url.pathname.split("/").pop() + url.search),
  }));
  assert.match(runtime.version, /^[0-9a-f]{16}$/);
  // the dashboard's front-end files are fetched at the front end's version,
  // which build-site.mjs wrote into sw.js (haxtheweb/issues#3452)
  const frontEnd = fs
    .readFileSync(path.join(out, "sw.js"), "utf8")
    .match(/const FRONTEND_VERSION = "([0-9a-f]{16})";/);
  assert.ok(frontEnd, "sw.js has the front end's version");
  const builds = server.addresses.filter((entry) =>
    entry.startsWith("GET /haxcms-browser/public/build/"),
  );
  const versioned = "?v=" + frontEnd[1];
  const firstVersioned = builds.findIndex((entry) => entry.endsWith(versioned));
  assert.ok(firstVersioned !== -1, "front-end files at the versioned address");
  assert.ok(
    builds.length - firstVersioned > 20,
    "the dashboard loaded its front-end files through the service worker",
  );
  // the host page's own first modules load before the service worker takes
  // over this page; from then on every one goes through it, versioned
  assert.deepEqual(
    builds.slice(firstVersioned).filter((entry) => !entry.endsWith(versioned)),
    [],
    "every front-end file after the service worker took over is versioned",
  );
  assert.deepEqual(runtime.fetched.sort(), [
    "haxcms-snapshot.json?v=" + runtime.version,
    "haxcms-worker.js?v=" + runtime.version,
  ]);
  assert.ok(mount, "the HAXcms frame is mounted");
  assert.match(mount, /^\/haxcms-browser\/app\/[0-9a-f]{16}\/$/);
  await frame.waitForFunction(() => document.title === "HAX: Home", {
    timeout: 30000,
  });
  // signed in as the local user: no login needed
  const settings = await frame.evaluate(() => ({
    jwt: !!(globalThis.appSettings && globalThis.appSettings.jwt),
    userToken: !!(globalThis.appSettings && globalThis.appSettings.userToken),
  }));
  assert.deepEqual(settings, { jwt: true, userToken: true });
});

test("the bar is the HAX network's mini bar, with this app's controls in it", async () => {
  const bar = await host.evaluate(() => {
    const element = document.querySelector("header.bar hax-network-bar");
    const app = document.querySelector('hax-network-bar > [slot="pre"]');
    return {
      defined: !!globalThis.customElements.get("hax-network-bar"),
      compact: element.hasAttribute("compact"),
      current: element.getAttribute("current"),
      shadow: !!element.shadowRoot,
      controls: ["status", "details-button", "publish-button"].every((id) =>
        app.contains(document.getElementById(id)),
      ),
    };
  });
  assert.deepEqual(bar, {
    defined: true,
    compact: true,
    current: "try",
    shadow: true,
    controls: true,
  });
  // where sites are saved: a short name and its icon, the sentence in Details
  assert.equal(
    await host.$eval("#storage-label", (el) => el.textContent),
    "This browser",
  );
  assert.equal(
    await host.$eval("#storage-icon", (el) => el.getAttribute("href")),
    "#i-where-browser",
  );
  assert.match(
    await host.$eval("#storage-text", (el) => el.textContent),
    /^Saved in this browser/,
  );
  // the note under the bar is only for warnings and notices
  assert.equal(
    await host.$eval("#note", (el) => getComputedStyle(el).display),
    "none",
  );
});

test("Details says what is unavailable and what only partly works here", async () => {
  await host.click("#details-button");
  const rows = await host.$$eval("#details-list dt", (terms) =>
    Object.fromEntries(
      terms.map((dt) => [
        dt.textContent.trim(),
        dt.nextElementSibling ? dt.nextElementSibling.textContent.trim() : "",
      ]),
    ),
  );
  await host.click("#details-button");
  // haxtheweb/issues#3389: document import and export are bundled now
  const unavailable = rows["Not available here"];
  assert.match(unavailable, /revisions/);
  assert.match(unavailable, /Save as PDF/);
  for (const bundled of ["Word", "EPUB", "PDF import", "readability"]) {
    assert.ok(!unavailable.includes(bundled), bundled + " is not listed");
  }
  assert.match(rows["Limited here"], /allow requests from other websites/);
});

test("the shipped plugin loads in the Worker and changes the tip pool", async () => {
  const { plugins, tips } = await frame.evaluate(async () => {
    const s = globalThis.appSettings;
    const get = async (url) => {
      const response = await fetch(url, {
        headers: {
          authorization: "Bearer " + s.jwt,
          "x-haxcms-user-token": s.userToken,
        },
      });
      return response.status === 200 ? (await response.json()).data : null;
    };
    return {
      plugins: await get("system/api/v1/plugins"),
      tips: await get("system/api/v1/notifications/tips"),
    };
  });
  // a haxcms-nodejs without the plugin platform has no registry to show
  if (!plugins) {
    return;
  }
  // the registry is the list of entries (the plugin engine's GET /system/api/v1/plugins)
  const items = Array.isArray(plugins) ? plugins : plugins.items;
  const entry = items.find((p) => p.id === "browser-notifications");
  assert.ok(entry, "browser-notifications is installed");
  assert.equal(entry.status, "active", entry.reason);
  assert.equal(entry.enabled, true);
  const ids = tips.items.map((t) => t.uuid);
  assert.ok(
    !ids.includes("4c7d2a9e-8b61-4f0a-9d3e-2f5b6c1a7e84"),
    "no Page history tip",
  );
  // the tips only reach the pool once the front-end build has What's New's
  // types (the release after app-hax's pipeline lands), and the folder tip
  // only where the host page can pick a folder
  const canPickFolder = await host.evaluate(
    () => typeof globalThis.showDirectoryPicker === "function",
  );
  if (tips.types.length && canPickFolder) {
    const folder = tips.items.find(
      (t) => t.uuid === "2ce035c0-be67-49e5-8718-eb581dcf031d",
    );
    assert.ok(folder, "the Save to a folder tip is in the pool");
    assert.equal(folder.visual.src, "/haxcms-browser/tips/save-to-folder.webp");
  }
});

test("a site can be created, opened and saved to, all inside the browser", async () => {
  // the dashboard's own create-site call, made from the dashboard page
  const created = await frame.evaluate(async (name) => {
    const s = globalThis.appSettings;
    const response = await fetch("system/api/v1/sites", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + s.jwt,
        "x-haxcms-user-token": s.userToken,
      },
      body: JSON.stringify({
        site: { name },
        build: { type: "own", structure: "course", items: null, files: null },
        theme: { name: "clean-one", variables: {} },
      }),
    });
    return response.status;
  }, SITE);
  assert.equal(created, 200);

  // "Go to Site" opens the site in its own tab: it gets the status bar too
  const sitePage = await browser.newPage();
  sitePage.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.origin === new URL(server.url).origin &&
      !url.pathname.startsWith("/haxcms-browser/")
    ) {
      escaped.push(url.pathname);
    }
  });
  await sitePage.goto(
    new URL(mount + "_sites/" + SITE + "/", server.url).href,
    {
      waitUntil: "load",
    },
  );
  assert.ok(
    await sitePage.$("header.bar"),
    "status bar on a page in its own tab",
  );
  const siteFrame = sitePage.frames().find((f) => f !== sitePage.mainFrame());
  assert.ok(siteFrame, "the site is shown inside the wrapper");
  await siteFrame.waitForFunction(
    () =>
      globalThis.appSettings &&
      globalThis.appSettings.jwt &&
      document.querySelector("haxcms-site-builder"),
    { timeout: 30000 },
  );
  const context = await siteFrame.evaluate(() => ({
    siteName: globalThis.appSettings.appStore.params.siteName,
    title: document.title,
  }));
  assert.equal(
    context.siteName,
    SITE,
    "HAXcms knows which site the page is in",
  );

  // save page content the way the editor does
  const saved = await siteFrame.evaluate(async (name) => {
    const s = globalThis.appSettings;
    const manifest = await (await fetch("site.json")).json();
    const item = manifest.items[0];
    const response = await fetch("../../x/api/v1/content/" + item.id, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + s.jwt,
        "x-haxcms-site-token": s.siteToken,
      },
      body: JSON.stringify({
        site: { name },
        // the editor sends the page as a <page-break> followed by its content
        body:
          '<page-break title="' +
          item.title +
          '" item-id="' +
          item.id +
          '"></page-break><p>Saved from the smoke test</p><script>alert("x")</script>',
      }),
    });
    const stored = await (
      await fetch(item.location, { cache: "no-store" })
    ).text();
    return {
      status: response.status,
      stored,
      answer: (await response.text()).slice(0, 300),
    };
  }, SITE);
  assert.equal(saved.status, 200, saved.answer);
  assert.match(saved.stored, /Saved from the smoke test/);
  // the content went through haxcms-nodejs's sanitizer on the way in
  assert.doesNotMatch(saved.stored, /<script/);

  // Uploading a file: the editor posts to an absolute address the backend
  // gives it ("Local files" in the app store). That address has to be this
  // page's own origin, under the mount, or the browser cannot reach it.
  const upload = await siteFrame.evaluate(async () => {
    const s = globalThis.appSettings;
    const query = new URLSearchParams(s.appStore.params).toString();
    const store = await (
      await fetch(s.appStore.url + "?" + query, { headers: s.appStore.headers })
    ).json();
    const apps = (store.data || store).apps || [];
    const local = apps.find(
      (app) => app.details && app.details.title === "Local files",
    );
    if (!local) {
      return {
        error: "no Local files app",
        titles: apps.map((a) => a.details && a.details.title),
      };
    }
    const connection = local.connection;
    const add = connection.operations.add;
    const address = connection.protocol + "://" + connection.url + add.endPoint;
    const form = new FormData();
    // a 1x1 transparent PNG
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      ),
      (c) => c.charCodeAt(0),
    );
    form.append(
      "file-upload",
      new Blob([png], { type: "image/png" }),
      "dot.png",
    );
    const headers = Object.assign(
      { authorization: "Bearer " + s.jwt },
      connection.headers,
    );
    const response = await fetch(address, {
      method: add.method || "POST",
      headers,
      body: form,
    });
    const text = await response.text();
    const listed = await (await fetch("files/dot.png")).arrayBuffer();
    return {
      address,
      origin: new URL(address).origin,
      status: response.status,
      text: text.slice(0, 300),
      storedBytes: listed.byteLength,
      sent: png.length,
    };
  });
  assert.equal(upload.error, undefined, JSON.stringify(upload));
  assert.equal(upload.origin, new URL(server.url).origin, upload.address);
  assert.ok(
    upload.address.includes(mount + "_sites/" + SITE + "/"),
    upload.address,
  );
  assert.equal(
    upload.status,
    200,
    upload.text + "\n" + runtimeErrors.join("\n"),
  );
  assert.equal(
    upload.storedBytes,
    upload.sent,
    "the uploaded file is served back whole",
  );
  // left open on purpose: the host page is reloaded later with this tab
  // still showing the site, as someone working in two tabs would
});

test("a page's old address opens the page after it was renamed", async () => {
  const siteUrl = new URL(mount + "_sites/" + SITE + "/", server.url).href;
  const tab = await browser.newPage();
  const siteFrame = async () => {
    const inner = tab.frames().find((f) => f !== tab.mainFrame());
    await inner.waitForFunction(
      () => globalThis.appSettings && globalThis.appSettings.jwt,
      { timeout: 30000 },
    );
    return inner;
  };
  try {
    await tab.goto(siteUrl, { waitUntil: "load" });
    // two published pages made and renamed, and then one of them unpublished
    const results = await (
      await siteFrame()
    ).evaluate(async () => {
      const s = globalThis.appSettings;
      const read = async () =>
        (await (await fetch("site.json", { cache: "no-store" })).json()).items;
      const save = async (items) =>
        (
          await fetch("x/api/v1/site/outline", {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + s.jwt,
              "x-haxcms-site-token": s.siteToken,
            },
            body: JSON.stringify({ items }),
          })
        ).status;
      const start = await read();
      const fresh = (title, order) => ({
        id: title,
        title,
        slug: "",
        parent: null,
        indent: 0,
        order,
        metadata: { published: true },
      });
      const first = await save([
        ...start,
        fresh("Before", 100),
        fresh("Draft before", 101),
      ]);
      const names = { Before: "After", "Draft before": "Draft after" };
      const second = await save(
        (await read()).map((item) => ({
          ...item,
          title: names[item.title] || item.title,
        })),
      );
      const third = await save(
        (await read()).map((item) =>
          item.title === "Draft after"
            ? { ...item, metadata: { ...item.metadata, published: false } }
            : item,
        ),
      );
      const kept = await fetch("x/api/v1/redirects", {
        headers: {
          authorization: "Bearer " + s.jwt,
          "x-haxcms-site-token": s.siteToken,
        },
      });
      const { redirects } = (await kept.json()).data;
      return [first, second, third, redirects.map((r) => r.from).sort()];
    });
    assert.deepEqual(results, [200, 200, 200, ["before", "draft-before"]]);
    // opened in the tab: the service worker passes the redirect on
    await tab.goto(siteUrl + "before?from=mail#part", { waitUntil: "load" });
    assert.equal(
      await (await siteFrame()).evaluate(() => globalThis.location.href),
      siteUrl + "after?from=mail#part",
    );
    // asked with fetch, as the site's router does for an address it misses
    const asked = await (
      await siteFrame()
    ).evaluate(async (address) => {
      const response = await fetch(address, {
        headers: { Accept: "text/html" },
      });
      return [response.status, response.redirected, response.url];
    }, siteUrl + "before");
    assert.deepEqual(asked, [200, true, siteUrl + "after"]);
  } finally {
    await tab.close();
  }
});

test("clicking a site on the dashboard opens it", async () => {
  // the dashboard's router handles the click: it only knows the site if it
  // was told the path HAXcms is mounted under
  const page = await browser.newPage();
  await page.goto(new URL(mount, server.url).href, { waitUntil: "load" });
  const dashboard = page.frames().find((f) => f !== page.mainFrame());
  assert.ok(dashboard, "the dashboard is shown inside the wrapper");
  await dashboard.waitForFunction(
    () => {
      const app = document.querySelector("app-hax");
      const sites =
        app && app.store && app.store.manifest && app.store.manifest.items;
      return sites && sites.length > 0 && app.store.routes.length > 0;
    },
    { timeout: 60000 },
  );
  const state = await dashboard.evaluate((site) => {
    const app = document.querySelector("app-hax");
    const item = app.store.manifest.items.find((i) =>
      i.slug.endsWith("/" + site + "/"),
    );
    const link = document.createElement("a");
    link.href = item.slug;
    link.textContent = site;
    document.body.appendChild(link);
    link.click();
    return { basePath: app.basePath, slug: item.slug };
  }, SITE);
  assert.equal(state.basePath, mount, "the dashboard knows its mount path");
  const opened = await page
    .waitForFunction(
      (site) => {
        const inner = document.querySelector("iframe");
        try {
          const doc = inner.contentDocument;
          return (
            doc.location.pathname.endsWith("/_sites/" + site + "/") &&
            !!doc.querySelector("haxcms-site-builder")
          );
        } catch (e) {
          return false;
        }
      },
      { timeout: 30000 },
      SITE,
    )
    .then(
      () => true,
      () => false,
    );
  const where = await page.evaluate(() => {
    const inner = document.querySelector("iframe");
    const app = inner.contentDocument.querySelector("app-hax");
    return (
      inner.contentDocument.location.pathname + " mode=" + (app && app.appMode)
    );
  });
  await page.close();
  assert.equal(opened, true, "after the click: " + where);
});

test("only pages inside a session can change it", async () => {
  // the host page is on this origin but not inside the mount
  const fromOutside = await host.evaluate(async (m) => {
    const response = await fetch(m + "system/api/v1/sites", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site: { name: "nope" } }),
    });
    return response.status;
  }, mount);
  assert.equal(fromOutside, 405);
});

test("a session that is not open says so instead of failing oddly", async () => {
  const page = await browser.newPage();
  await page.goto(new URL("/haxcms-browser/app/zzzzzzzz/", server.url).href, {
    waitUntil: "load",
  });
  const inner = page.frames().find((f) => f !== page.mainFrame());
  assert.ok(inner);
  await inner.waitForFunction(
    () => /not open/.test(document.body && document.body.innerText),
    { timeout: 15000 },
  );
  await page.close();
});

// ---- where sites are saved ---------------------------------------------

async function waitReady(page) {
  // waits poll on animation frames, which a background tab does not get
  await page.bringToFront();
  try {
    await page.waitForFunction(
      () =>
        ["ready", "error"].includes(
          document.getElementById("dot").dataset.state,
        ),
      { timeout: 60000 },
    );
    const frame = page.frames().find((f) => f.url().includes("/app/"));
    await frame.waitForFunction(
      () => globalThis.appSettings && globalThis.appSettings.jwt,
      { timeout: 30000 },
    );
    return frame;
  } catch (error) {
    // say what the page was showing, not just that the wait ran out
    const seen = await page
      .evaluate(() => ({
        status: document.getElementById("status").textContent,
        note: document.getElementById("note").textContent,
        message: document.getElementById("message").textContent.slice(0, 400),
        frame: document.getElementById("app").getAttribute("src"),
      }))
      .catch((e) => ({ unreadable: String(e) }));
    const frames = page.frames().map((f) => f.url());
    throw new Error(
      error.message +
        "\n" +
        JSON.stringify({ seen, frames }, null, 1) +
        "\n" +
        runtimeErrors.slice(-5).join("\n"),
    );
  }
}

// the site names the dashboard would list
function listSites(frame) {
  return frame.evaluate(async () => {
    const s = globalThis.appSettings;
    const response = await fetch("system/api/v1/sites", {
      headers: {
        authorization: "Bearer " + s.jwt,
        "x-haxcms-user-token": s.userToken,
      },
    });
    const body = await response.json();
    return body.data.items.map((item) => item.metadata.site.name).sort();
  });
}

// every file below a folder in the browser's private file system
function listFolder(page, name) {
  return page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    const out = [];
    const walk = async (dir, prefix) => {
      for await (const [entryName, entry] of dir.entries()) {
        const relative = prefix + entryName;
        if (entry.kind === "directory") {
          await walk(entry, relative + "/");
        } else {
          out.push(relative);
        }
      }
    };
    await walk(await root.getDirectoryHandle(name), "");
    return out.sort();
  }, name);
}

test("sites are saved in the browser and are still there after a reload", async () => {
  assert.match(
    await host.$eval("#note", (el) => el.textContent),
    /^Saved in this browser/,
  );
  // the site made earlier went to the browser's storage, as a HAXsite folder
  const stored = await listFolder(host, "haxcms-sites");
  assert.ok(
    stored.includes(SITE + "/site.json"),
    stored.slice(0, 5).join(", "),
  );
  assert.ok(stored.some((file) => file.startsWith(SITE + "/pages/")));
  // the links haxcms-nodejs puts in a site to its shared front-end build
  // only make sense inside the runtime, and are not written out
  assert.deepEqual(
    stored.filter((file) => /^[^/]+\/(build|dist|node_modules)\//.test(file)),
    [],
  );

  await host.reload({ waitUntil: "load" });
  frame = await waitReady(host);
  mount = new URL(frame.url()).pathname;
  assert.deepEqual(await listSites(frame), [SITE]);
  // and the page saved earlier came back with it
  const page = await frame.evaluate(async (site) => {
    const manifest = await (
      await fetch("_sites/" + site + "/site.json")
    ).json();
    return (
      await fetch("_sites/" + site + "/" + manifest.items[0].location)
    ).text();
  }, SITE);
  assert.match(page, /Saved from the smoke test/);
});

// haxtheweb/issues#3447: HAXcms's own config (settings, plugin records,
// per-site private data) is kept in this deploy's private store, never in the
// folder the sites are kept in, and comes back after a reload
test("the private config is kept apart from the sites and survives a reload", async () => {
  const save = await frame.evaluate(async () => {
    const s = globalThis.appSettings;
    const response = await fetch("system/api/v1/configuration/media", {
      method: "PATCH",
      headers: {
        authorization: "Bearer " + s.jwt,
        "x-haxcms-user-token": s.userToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ jpegQuality: 55 }),
    });
    return response.status;
  });
  assert.equal(save, 200);
  const privateFiles = await listFolder(host, ".haxcms-private-config");
  assert.ok(privateFiles.includes(".isHAXcmsConfig"), privateFiles.join(", "));
  assert.ok(
    privateFiles.includes("settings/media.json"),
    privateFiles.join(", "),
  );
  // transient folders are not kept
  assert.deepEqual(
    privateFiles.filter((file) => /^(tmp|cache)\//.test(file)),
    [],
  );
  // and nothing of it is in the sites store
  const sitesFiles = await listFolder(host, "haxcms-sites");
  assert.deepEqual(
    sitesFiles.filter((file) =>
      /(^|\/)(media\.json|\.isHAXcmsConfig)$/.test(file),
    ),
    [],
  );

  await host.reload({ waitUntil: "load" });
  frame = await waitReady(host);
  mount = new URL(frame.url()).pathname;
  const quality = await frame.evaluate(async () => {
    const s = globalThis.appSettings;
    const response = await fetch("system/api/v1/configuration/media", {
      headers: {
        authorization: "Bearer " + s.jwt,
        "x-haxcms-user-token": s.userToken,
      },
    });
    const body = await response.json();
    return body.data.jpegQuality;
  });
  assert.equal(quality, 55);
});

test("browser storage works where a directory handle cannot be sent to a Worker (WebKit)", async () => {
  // WebKit (Safari, every iOS browser) has no folder picker and refuses to
  // send a FileSystemHandle to a Worker. Its own storage and locks, so this
  // is a first tab there: a private context made to behave the same way.
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await page.evaluateOnNewDocument(() => {
      delete globalThis.showDirectoryPicker;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (data, transfer) {
        const values = [data].concat(
          data && typeof data === "object" ? Object.values(data) : [],
          data && data.storage && typeof data.storage === "object"
            ? Object.values(data.storage)
            : [],
        );
        if (values.some((value) => value instanceof FileSystemHandle)) {
          throw new DOMException(
            "The object can not be cloned.",
            "DataCloneError",
          );
        }
        return post.call(this, data, transfer);
      };
    });
    await page.goto(server.url, { waitUntil: "load" });
    await waitReady(page);
    assert.equal(
      await page.$eval("#status", (el) => el.textContent),
      "HAXcms is running in your browser",
    );
    // and it is saving to the browser's storage, not only to memory
    assert.match(
      await page.$eval("#note", (el) => el.textContent),
      /^Saved in this browser/,
    );
  } finally {
    await context.close();
  }
});

test("a second tab does not save over the first", async () => {
  const second = await browser.newPage();
  await second.goto(server.url, { waitUntil: "load" });
  await waitReady(second);
  assert.match(
    await second.$eval("#note", (el) => el.textContent),
    /^Not being saved: HAXcms is already open in another tab/,
  );
  await second.close();
});

// ?skeleton=&name= (haxtheweb/issues#3374): the landing page's picker and
// agents link people straight to making a site from a starter
async function openCreateLink(query) {
  const page = await browser.newPage();
  await page.goto(server.url + query, { waitUntil: "load" });
  await waitReady(page);
  const inner = page.frames().find((f) => f.url().includes("/app/"));
  return { page, inner };
}

// the dashboard's create dialog, through the shadow roots it sits in
function createDialogState(inner) {
  return inner.evaluate(() => {
    const find = (root) => {
      const hit = root.querySelector("app-hax-site-creation-modal");
      if (hit) {
        return hit;
      }
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) {
          const found = find(el.shadowRoot);
          if (found) {
            return found;
          }
        }
      }
      return null;
    };
    const modal = find(document);
    return modal
      ? { open: !!modal.open, name: modal.siteName || "" }
      : { open: false, name: "" };
  });
}

test("a ?skeleton=&name= link opens the create step with that starter and name", async () => {
  const { page, inner } = await openCreateLink(
    "?skeleton=portfolio&name=My%20work",
  );
  try {
    // read once and taken out of the address, so a reload starts fresh
    const address = new URL(page.url());
    assert.equal(address.searchParams.get("skeleton"), null);
    assert.equal(address.searchParams.get("name"), null);
    // handed to the dashboard as its own deep link
    const opened = new URL(inner.url());
    assert.equal(opened.searchParams.get("use-case"), "portfolio");
    assert.equal(opened.searchParams.get("name"), "My work");
    await inner.waitForFunction(() => document.title === "HAX: Home", {
      timeout: 30000,
    });
    // the dialog opens with the name filled in, and nothing is created
    const deadline = Date.now() + 30000;
    let state = await createDialogState(inner);
    while (!state.open && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      state = await createDialogState(inner);
    }
    assert.deepEqual(state, { open: true, name: "My work" });
  } finally {
    await page.close();
  }
});

test("every starter the landing page's picker links to is accepted", async () => {
  // hax-use-case-picker in haxtheweb/webcomponents builds these links
  for (const skeleton of [
    "online-course",
    "portfolio",
    "art-portfolio",
    "club-website",
    "docs",
    "blog",
    "resume-journey",
  ]) {
    const { page, inner } = await openCreateLink(
      "?skeleton=" + skeleton + "&name=Test",
    );
    try {
      assert.equal(
        new URL(inner.url()).searchParams.get("use-case"),
        skeleton,
        skeleton + " is a starter HAXcms lists",
      );
    } finally {
      await page.close();
    }
  }
});

test("an unknown or malformed ?skeleton= opens the normal start screen", async () => {
  for (const query of [
    "?skeleton=not-a-starter&name=x",
    "?skeleton=..%2Fportfolio&name=x",
    "?skeleton=Portfolio",
    "?name=only%20a%20name",
  ]) {
    const { page, inner } = await openCreateLink(query);
    try {
      const address = new URL(page.url());
      assert.equal(address.search, "", query);
      assert.equal(new URL(inner.url()).search, "", query);
    } finally {
      await page.close();
    }
  }
});

// ?remix=<address>: every published HAX site's remix_site tool and form
// links here; the dashboard's From a URL import opens with it filled in
test("a ?remix= link hands the dashboard its From a URL import", async () => {
  const { page, inner } = await openCreateLink(
    "?remix=" +
      encodeURIComponent("https://lab.hax.cloud/course/?x=1#top") +
      "&name=ignored",
  );
  try {
    // read once and taken out of the address, so a reload starts fresh
    const address = new URL(page.url());
    assert.equal(address.search, "");
    // the dashboard reads import-url / import-type once and takes them out
    // of its own address too, then opens its From a URL dialog filled in
    await inner.waitForFunction(
      () => !!document.querySelector("app-hax-import-url-dialog"),
      { timeout: 30000 },
    );
    const dialog = await inner.evaluate(() => {
      const el = document.querySelector("app-hax-import-url-dialog");
      return { url: el.url, importType: el.importType };
    });
    // query and fragment dropped: the site's own address only
    assert.equal(dialog.url, "https://lab.hax.cloud/course/");
    assert.equal(dialog.importType, "haxcms");
    const opened = new URL(inner.url());
    assert.equal(opened.searchParams.get("import-url"), null);
    // a remix is not a starter: no create step is asked for
    assert.equal(opened.searchParams.get("use-case"), null);
  } finally {
    await page.close();
  }
});

test("a malformed ?remix= opens the normal start screen", async () => {
  for (const query of [
    "?remix=javascript%3Aalert(1)",
    "?remix=ftp%3A%2F%2Fexample.com%2F",
    "?remix=https%3A%2F%2Fuser%3Apass%40example.com%2F",
    "?remix=not%20a%20url",
    "?remix=",
  ]) {
    const { page, inner } = await openCreateLink(query);
    try {
      assert.equal(new URL(page.url()).search, "", query);
      assert.equal(new URL(inner.url()).search, "", query);
    } finally {
      await page.close();
    }
  }
});

// The folder picker is a native dialog, so the tests hand the page a folder
// the same way the picker would: a directory handle. These come from the
// browser's private file system, which is the same kind of object.
async function pickFolder(page, name, files) {
  // someone clicking a button in a tab has that tab in front
  await page.bringToFront();
  await page.evaluate(
    async (name, files) => {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle(name, { create: true });
      for (const [file, text] of Object.entries(files || {})) {
        const parts = file.split("/");
        let dir = folder;
        for (const part of parts.slice(0, -1)) {
          dir = await dir.getDirectoryHandle(part, { create: true });
        }
        const writable = await (
          await dir.getFileHandle(parts[parts.length - 1], { create: true })
        ).createWritable();
        await writable.write(text);
        await writable.close();
      }
      globalThis.showDirectoryPicker = async () => folder;
    },
    name,
    files,
  );
  await openDetails(page);
  await page.click("#folder-button");
}

// the ways to change where sites are saved are in Details, under the bar
async function openDetails(page) {
  if (
    (await page.$eval("#details-button", (el) =>
      el.getAttribute("aria-expanded"),
    )) !== "true"
  ) {
    await page.click("#details-button");
  }
}

test("a folder that is not for HAX sites is refused, and says why", async () => {
  await pickFolder(host, "documents", { "taxes.txt": "private" });
  await host.waitForFunction(
    () =>
      /has other things in it/.test(
        document.getElementById("note").textContent,
      ),
    { timeout: 10000 },
  );
  await pickFolder(host, "one-site", { "site.json": "{}" });
  await host.waitForFunction(
    () =>
      /is a single HAX site/.test(document.getElementById("note").textContent),
    { timeout: 10000 },
  );
  // still saving where it was
  assert.deepEqual(await listSites(frame), [SITE]);
});

test("Save to a folder: sites are written there, and later saves follow", async () => {
  await pickFolder(host, "my-hax-sites");
  await host.waitForFunction(
    () =>
      /^Saving to the folder "my-hax-sites"/.test(
        document.getElementById("note").textContent,
      ),
    { timeout: 30000 },
  );
  let files = await listFolder(host, "my-hax-sites");
  assert.ok(files.includes(SITE + "/site.json"), files.slice(0, 5).join(", "));

  // a new site made after the switch lands in the folder
  const created = await frame.evaluate(async () => {
    const s = globalThis.appSettings;
    const response = await fetch("system/api/v1/sites", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + s.jwt,
        "x-haxcms-user-token": s.userToken,
      },
      body: JSON.stringify({
        site: { name: "second-site" },
        build: { type: "own", structure: "course", items: null, files: null },
        theme: { name: "clean-one", variables: {} },
      }),
    });
    return response.status;
  });
  assert.equal(created, 200);
  files = await listFolder(host, "my-hax-sites");
  assert.ok(files.includes("second-site/site.json"));

  // coming back later: the folder is remembered and HAXcms starts from it
  await host.reload({ waitUntil: "load" });
  frame = await waitReady(host);
  mount = new URL(frame.url()).pathname;
  assert.match(
    await host.$eval("#note", (el) => el.textContent),
    /^Saving to the folder "my-hax-sites"/,
  );
  // and the bar names the folder, with the folder icon
  assert.deepEqual(
    await host.evaluate(() => [
      document.getElementById("storage-label").textContent,
      document.getElementById("storage-icon").getAttribute("href"),
    ]),
    ["my-hax-sites", "#i-where-folder"],
  );
  assert.deepEqual(await listSites(frame), ["second-site", SITE].sort());
});

test("a save that cannot reach the folder is reported as failed", async () => {
  // the folder disappears (moved, deleted, drive unplugged)
  await host.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("my-hax-sites", { recursive: true });
  });
  const saved = await frame.evaluate(async (site) => {
    const s = globalThis.appSettings;
    const manifest = await (
      await fetch("_sites/" + site + "/site.json")
    ).json();
    const item = manifest.items[0];
    const response = await fetch(
      "_sites/" + site + "/x/api/v1/content/" + item.id,
      {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + s.jwt,
          "x-haxcms-site-token": s.siteToken,
        },
        body: JSON.stringify({
          site: { name: site },
          body:
            '<page-break title="' +
            item.title +
            '" item-id="' +
            item.id +
            '"></page-break><p>This must not be reported as saved</p>',
        }),
      },
    );
    return { status: response.status, body: await response.text() };
  }, SITE);
  assert.equal(saved.status, 500, saved.body);
  assert.equal(
    JSON.parse(saved.body).data.code,
    "BROWSER_STORAGE_WRITE_FAILED",
  );
  // and the bar says so
  assert.equal(
    await host.$eval("#status", (el) => el.textContent),
    "Not saved: your last change did not reach storage",
  );
  assert.equal(await host.$eval("#dot", (el) => el.dataset.state), "error");
});

test("Stop using the folder goes back to the browser's storage", async () => {
  await openDetails(host);
  await host.click("#browser-button");
  await host.waitForFunction(
    () =>
      /^Saved in this browser/.test(
        document.getElementById("note").textContent,
      ),
    { timeout: 60000 },
  );
  frame = await waitReady(host);
  mount = new URL(frame.url()).pathname;
  // the browser's own copy only has what was made before the folder
  assert.deepEqual(await listSites(frame), [SITE]);
});

test("a folder that already has sites gets this browser's sites beside them", async () => {
  // the folder already has a site with the same name as the one here; its
  // own copy carries a file this browser's copy does not have
  await host.evaluate(async (site) => {
    const root = await navigator.storage.getDirectory();
    const from = await (
      await root.getDirectoryHandle("haxcms-sites")
    ).getDirectoryHandle(site);
    const to = await (
      await root.getDirectoryHandle("shared-sites", { create: true })
    ).getDirectoryHandle(site, { create: true });
    const copy = async (src, dest) => {
      for await (const [name, entry] of src.entries()) {
        if (entry.kind === "directory") {
          await copy(
            entry,
            await dest.getDirectoryHandle(name, { create: true }),
          );
        } else {
          const writable = await (
            await dest.getFileHandle(name, { create: true })
          ).createWritable();
          await writable.write(await entry.getFile());
          await writable.close();
        }
      }
    };
    await copy(from, to);
  }, SITE);
  const before = await listFolder(host, "haxcms-sites");
  await pickFolder(host, "shared-sites", {
    [SITE + "/folder-marker.txt"]: "the folder's own copy",
  });
  await host.waitForFunction(
    () =>
      /^Your sites are in the folder now/.test(
        document.getElementById("note").textContent,
      ),
    { timeout: 60000 },
  );
  const copy = SITE + "-1";
  assert.match(
    await host.$eval("#note", (el) => el.textContent),
    new RegExp('saved as "' + copy + '"'),
  );
  // HAXcms names the copy the way it names any duplicate, and it is a
  // whole site under that name
  const files = await listFolder(host, "shared-sites");
  assert.ok(files.includes(copy + "/site.json"), files.slice(0, 8).join(", "));
  assert.ok(files.some((file) => file.startsWith(copy + "/pages/")));
  const name = await host.evaluate(async (copy) => {
    const root = await navigator.storage.getDirectory();
    const file = await (
      await (
        await root.getDirectoryHandle("shared-sites")
      ).getDirectoryHandle(copy)
    ).getFileHandle("site.json");
    return JSON.parse(await (await file.getFile()).text()).metadata.site.name;
  }, copy);
  assert.equal(name, copy);
  // the folder's own site is left as it was
  assert.ok(files.includes(SITE + "/folder-marker.txt"));
  // and this browser's storage is not changed by the move
  assert.deepEqual(await listFolder(host, "haxcms-sites"), before);
  assert.equal(
    await host.$eval("#storage-label", (el) => el.textContent),
    "shared-sites",
  );
  frame = await waitReady(host);
  mount = new URL(frame.url()).pathname;
  assert.deepEqual(await listSites(frame), [SITE, copy].sort());
  // a change after the move is saved to the folder
  const created = await frame.evaluate(async () => {
    const s = globalThis.appSettings;
    const response = await fetch("system/api/v1/sites", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + s.jwt,
        "x-haxcms-user-token": s.userToken,
      },
      body: JSON.stringify({
        site: { name: "after-move" },
        build: { type: "own", structure: "course", items: null, files: null },
        theme: { name: "clean-one", variables: {} },
      }),
    });
    return response.status;
  });
  assert.equal(created, 200);
  assert.ok(
    (await listFolder(host, "shared-sites")).includes("after-move/site.json"),
  );
  // back to this browser's storage for the tests that follow
  await openDetails(host);
  await host.click("#browser-button");
  await host.waitForFunction(
    () =>
      /^Saved in this browser/.test(
        document.getElementById("note").textContent,
      ),
    { timeout: 60000 },
  );
  frame = await waitReady(host);
  mount = new URL(frame.url()).pathname;
  assert.deepEqual(await listSites(frame), [SITE]);
});

test("HAXcms comes back signed in every time it is restarted", async () => {
  // changing where sites are saved restarts HAXcms; the dashboard must not
  // meet the user with its login form afterwards (the second and later
  // starts are the fast ones, with every file already cached)
  for (let round = 0; round < 4; round++) {
    await host.evaluate(() => {
      document.getElementById("browser-button").click();
    });
    await host.waitForFunction(
      () => document.getElementById("dot").dataset.state !== "ready",
      { timeout: 10000 },
    );
    frame = await waitReady(host);
    mount = new URL(frame.url()).pathname;
    const signedIn = await frame
      .waitForFunction(
        () => {
          const app = document.querySelector("app-hax");
          return !!(app && app.store && app.store.isLoggedIn && app.store.jwt);
        },
        { timeout: 15000 },
      )
      .then(
        () => true,
        () => false,
      );
    assert.equal(signedIn, true, "signed in after restart " + (round + 1));
  }
  assert.deepEqual(await listSites(frame), [SITE]);
});

test("a site can be saved as a template (skeleton) and its skeleton downloaded", async () => {
  const result = await frame.evaluate(async (site) => {
    const s = globalThis.appSettings;
    const headers = {
      "content-type": "application/json",
      authorization: "Bearer " + s.jwt,
      "x-haxcms-user-token": s.userToken,
    };
    // answer, or say that nothing came back
    const call = async (path, method) => {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 30000);
      try {
        const response = await fetch(path, {
          method,
          headers,
          body:
            method === "GET"
              ? undefined
              : JSON.stringify({ site: { name: site } }),
          signal: stop.signal,
        });
        return {
          status: response.status,
          text: (await response.text()).slice(0, 300),
        };
      } catch (error) {
        return { status: 0, text: "no answer: " + String(error) };
      } finally {
        clearTimeout(timer);
      }
    };
    return {
      saved: await call(
        "system/api/v1/sites/" + site + "/save-as-template",
        "POST",
      ),
      skeleton: await call(
        "system/api/v1/sites/" + site + "/download-skeleton",
        "POST",
      ),
      listed: await call("system/api/v1/skeletons", "GET"),
    };
  }, SITE);
  const detail =
    JSON.stringify(result, null, 1) + "\n" + runtimeErrors.slice(-3).join("\n");
  assert.equal(result.saved.status, 200, detail);
  assert.equal(result.skeleton.status, 200, detail);
  assert.equal(result.listed.status, 200, detail);
  // the dashboard's template list now offers it
  assert.match(result.listed.text, new RegExp(SITE), detail);
});

test("HAXcms's own Download site gives a zip of the site", async () => {
  const result = await frame.evaluate(async (site) => {
    const s = globalThis.appSettings;
    const headers = {
      "content-type": "application/json",
      authorization: "Bearer " + s.jwt,
      "x-haxcms-user-token": s.userToken,
    };
    const response = await fetch("system/api/v1/sites/" + site + "/download", {
      method: "POST",
      headers,
      body: JSON.stringify({ site: { name: site } }),
    });
    const text = await response.text();
    if (response.status !== 200) {
      return { status: response.status, text: text.slice(0, 300) };
    }
    const link = JSON.parse(text).data.link;
    const zip = new Uint8Array(await (await fetch(link)).arrayBuffer());
    return {
      status: response.status,
      name: JSON.parse(text).data.name,
      // a zip file starts with "PK"
      signature: String.fromCharCode(zip[0], zip[1]),
      bytes: zip.length,
    };
  }, SITE);
  assert.equal(
    result.status,
    200,
    result.text + "\n" + runtimeErrors.join("\n"),
  );
  assert.equal(result.name, SITE + ".zip");
  assert.equal(result.signature, "PK");
  assert.ok(result.bytes > 1000, "zip has content: " + result.bytes);
});

test("Download site's link saves the zip when clicked, as the dashboard does", async () => {
  // Chrome sends an <a download> to the network without asking the service
  // worker, so the host page saves session downloads itself
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "haxcms-download-"));
  const cdp = await browser.target().createCDPSession();
  await cdp.send("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: folder,
    eventsEnabled: true,
  });
  const finished = new Promise((resolve) => {
    cdp.on("Browser.downloadProgress", (event) => {
      if (event.state !== "inProgress") {
        resolve(event.state);
      }
    });
  });
  try {
    await frame.evaluate(async (site) => {
      const s = globalThis.appSettings;
      const response = await fetch(
        "system/api/v1/sites/" + site + "/download",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + s.jwt,
            "x-haxcms-user-token": s.userToken,
          },
          body: JSON.stringify({ site: { name: site } }),
        },
      );
      const data = (await response.json()).data;
      // what app-hax-site-details does with the answer
      const link = document.createElement("a");
      link.href = data.link;
      link.setAttribute("download", data.name);
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }, SITE);
    assert.equal(await finished, "completed");
    const zip = fs.readFileSync(path.join(folder, SITE + ".zip"));
    assert.equal(zip.subarray(0, 2).toString("latin1"), "PK");
    assert.ok(zip.length > 1000, "zip has content: " + zip.length);
  } finally {
    await cdp.send("Browser.setDownloadBehavior", { behavior: "default" });
    await cdp.detach();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// ---- publishing (haxtheweb/issues#3341) --------------------------------

test("without a publish broker, Launch offers a host you connect by address, which needs none", async () => {
  await host.bringToFront();
  await host.click("#publish-button");
  await host.waitForFunction(
    () =>
      document.getElementById("publish").open &&
      document.querySelectorAll("#publish-cards .wp-card").length > 0,
    { timeout: 10000 },
  );
  const shown = await host.evaluate(() => ({
    none: !document.getElementById("publish-none").hidden,
    fields: !document.getElementById("publish-fields").hidden,
    submit: !document.getElementById("publish-submit").hidden,
    cards: Array.from(
      document.querySelectorAll("#publish-cards .wp-card"),
      (card) => card.dataset.id,
    ),
    names: Array.from(
      document.querySelectorAll("#publish-cards .wp-name"),
      (name) => name.textContent,
    ),
    button: document.getElementById("publish-submit").textContent,
    waypoint: !document.getElementById("publish-waypoint").hidden,
  }));
  // Surge needs this deployment's bridge and the hosts people sign in to its
  // sign-in service; a host by address answers the page directly
  assert.deepEqual(shown, {
    none: false,
    fields: true,
    submit: true,
    cards: ["waypoint"],
    // people see what it is, never the developer's word for it
    names: ["A host you connect by address"],
    button: "Launch",
    waypoint: true,
  });
  await host.click("#publish-cancel");
  assert.equal(
    await host.evaluate(() => document.getElementById("publish").open),
    false,
  );
});

test("Surge, through this deployment's bridge: a card, connected in its own window, then launched", async () => {
  const require = createRequire(import.meta.url);
  const secretBefore = process.env.HAX_OAUTH_STATE_SECRET;
  process.env.HAX_OAUTH_STATE_SECRET = "a".repeat(40);
  // a stand-in for the Surge API: a token for an email and password, then
  // the upload
  const received = [];
  const surge = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      received.push({
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        body: Buffer.concat(chunks),
      });
      if (req.url === "/token") {
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({ email: "me@example.org", token: "token0123456789" }),
        );
        return;
      }
      res.setHeader("content-type", "application/x-ndjson");
      res.end('{"type":"progress"}\n{"type":"info"}\n');
    });
  });
  await new Promise((resolve) => surge.listen(0, "127.0.0.1", resolve));
  const restoreFetch = redirectSurge(
    "http://127.0.0.1:" + surge.address().port,
  );
  require("../api/_lib/limit.js").resetLimits();
  const bridge = require("../api/waypoints/surge.js");
  server.setApi((req, res) => {
    if (
      new URL(req.url, "http://x").pathname.startsWith("/api/waypoints/surge")
    ) {
      Promise.resolve(bridge(req, res)).catch((e) => {
        res.statusCode = 500;
        res.end(String(e));
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  // the approval window is the bridge's own page: sign in to Surge, Allow
  let approval = null;
  const respond = async (target) => {
    if (target.type() !== "page") {
      return;
    }
    const page = await target.page();
    if (!page) {
      return;
    }
    for (let i = 0; i < 240; i++) {
      let where = "";
      try {
        where = page.url();
      } catch (e) {
        return;
      }
      if (where.includes("/api/waypoints/surge/connect/authorize")) {
        await page.waitForSelector("#email", { timeout: 15000 });
        approval = await page.evaluate(() => ({
          title: document.title,
          heading: document.querySelector("h1").textContent,
          labels: Array.from(document.querySelectorAll("label"), (l) =>
            l.textContent.trim(),
          ),
        }));
        await page.type("#email", "me@example.org");
        await page.type("#password", "a password");
        await page.click('button[value="allow"]');
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  };
  browser.on("targetcreated", respond);
  const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), "haxcms-publish-"));
  try {
    await host.bringToFront();
    await host.click("#publish-button");
    await host.waitForFunction(
      (site) =>
        document.getElementById("publish").open &&
        document.querySelector('#publish-cards .wp-card[data-id="surge"]') &&
        Array.from(document.querySelectorAll("#publish-site option")).some(
          (option) => option.value === site,
        ),
      { timeout: 15000 },
      SITE,
    );
    await host.select("#publish-site", SITE);
    await host.click('#publish-cards .wp-card[data-id="surge"]');
    // the card: its name, who runs it and through whom, what it can do, its
    // cost and who certifies it; not connected yet, so Launch waits
    const card = await host.evaluate(() => {
      const el = document.querySelector(
        '#publish-cards .wp-card[data-id="surge"]',
      );
      return {
        connected: el.dataset.connected,
        text: el.innerText,
        launch: document.getElementById("publish-submit").disabled,
        connect: !document.getElementById("publish-connect").hidden,
        about: document.getElementById("publish-about").innerText,
      };
    });
    assert.equal(card.connected, "false");
    assert.match(card.text, /Surge/);
    assert.match(card.text, /By Surge, through HAXTheWeb/);
    assert.match(card.text, /Sign in/);
    assert.match(card.text, /Launch/);
    assert.match(card.text, /Free, with paid plans/);
    assert.match(card.text, /Certified by hax\.cloud/);
    assert.equal(card.launch, true);
    assert.equal(card.connect, true);
    assert.match(card.about, /You can take it down yourself/);
    assert.match(card.about, /up to 4\.0 MB/);
    assert.doesNotMatch(card.text + card.about, DEVELOPER_WORDS);

    // the site was never launched: its old addresses are listed and nothing
    // is picked; launched as it is, they go along (haxtheweb/issues#3580)
    assert.deepEqual(await oldAddresses(), {
      shown: ["/before", "/draft-before"],
      clear: false,
    });

    await host.click("#publish-connect");
    const connected = await waypointStatus();
    assert.equal(connected.state, "ready", connected.text);
    assert.match(connected.text, /Connected to Surge/);
    assert.equal(approval.heading, "Connect Surge to HAX");
    assert.deepEqual(approval.labels, ["Email", "Password"]);
    assert.equal(
      await host.$eval(
        '#publish-cards .wp-card[data-id="surge"]',
        (el) => el.dataset.connected,
      ),
      "true",
    );
    await host.$eval("#publish-waypoint-name", (el) => {
      el.value = "smoke-test";
    });
    await host.click("#publish-submit");
    const result = await waypointStatus();
    assert.equal(result.state, "ready", result.text);
    assert.equal(result.link, "https://smoke-test.surge.sh/");
    // the Surge token and the pass stay in the bridge's seal and this tab's
    // memory: never in storage
    assert.match(result.stored, /smoke-test/);
    assert.doesNotMatch(result.stored, /token0123456789/);

    assert.equal(received.length, 2);
    assert.equal(received[0].url, "/token");
    assert.equal(
      received[0].authorization,
      "Basic " + Buffer.from("me@example.org:a password").toString("base64"),
    );
    assert.equal(received[1].method, "PUT");
    assert.equal(received[1].url, "/smoke-test.surge.sh");
    assert.equal(
      received[1].authorization,
      "Basic " + Buffer.from("token:token0123456789").toString("base64"),
    );
    // what Surge got is the site, as the HAX CLI publishes it
    const archive = path.join(unpacked, "site.tar.gz");
    fs.writeFileSync(archive, received[1].body);
    const extracted = spawnSync("tar", ["-xzf", archive, "-C", unpacked], {
      encoding: "utf8",
    });
    assert.equal(extracted.status, 0, extracted.stderr);
    assert.ok(fs.existsSync(path.join(unpacked, "site.json")));
    // index.html is the ghpages.html shell rendered with the home page's
    // metadata and text, and each page has its own (haxtheweb/issues#3352)
    const indexHtml = fs.readFileSync(
      path.join(unpacked, "index.html"),
      "utf8",
    );
    const manifest = JSON.parse(
      fs.readFileSync(path.join(unpacked, "site.json"), "utf8"),
    );
    assert.ok(indexHtml.includes("<haxcms-site-builder"));
    assert.ok(indexHtml.includes("<main>"));
    assert.ok(indexHtml.includes("application/ld+json"));
    const homeTitle = /<title>([^<]*)<\/title>/.exec(indexHtml);
    assert.ok(
      homeTitle && homeTitle[1].includes(manifest.title),
      "the site's title, not the shell's",
    );
    // a page gets its own folder only when it is published: unpublished
    // content stays out of what a static host serves
    for (const item of manifest.items) {
      const published = !(item.metadata && item.metadata.published === false);
      assert.equal(
        fs.existsSync(path.join(unpacked, item.slug, "index.html")),
        published,
        item.slug,
      );
    }
    assert.equal(fs.existsSync(path.join(unpacked, "build")), false);
    // a renamed page's old address sends visitors on (haxtheweb/issues#3580);
    // the published list says nothing of a page that is not published
    for (const file of ["before/index.html", "before.html"]) {
      assert.match(
        fs.readFileSync(path.join(unpacked, file), "utf8"),
        /<h1><a href="[^"]*after">After<\/a><\/h1>/,
        file,
      );
    }
    assert.match(
      fs.readFileSync(path.join(unpacked, "_redirects"), "utf8"),
      /^\/before \/after 301!$/m,
    );
    assert.equal(fs.existsSync(path.join(unpacked, "draft-before")), false);
    const published = JSON.parse(
      fs.readFileSync(
        path.join(unpacked, "_config/settings/redirects.json"),
        "utf8",
      ),
    ).redirects.map((entry) => entry.from);
    assert.deepEqual(published, ["before"]);
    // llms-full.txt, exactly as the in-browser HAXcms answers it
    const served = await frame.evaluate(
      async (base, site) => {
        const response = await fetch(
          base + "_sites/" + site + "/llms-full.txt",
        );
        return { status: response.status, text: await response.text() };
      },
      mount,
      SITE,
    );
    assert.equal(served.status, 200);
    assert.equal(
      fs.readFileSync(path.join(unpacked, "llms-full.txt"), "utf8"),
      served.text,
    );
    // Disconnect forgets the pass: the card goes dark again
    await host.click("#publish-disconnect");
    assert.equal(
      await host.$eval(
        '#publish-cards .wp-card[data-id="surge"]',
        (el) => el.dataset.connected,
      ),
      "false",
    );
    await leaveWaypoint();
  } finally {
    browser.off("targetcreated", respond);
    server.setApi(null);
    restoreFetch();
    surge.close();
    fs.rmSync(unpacked, { recursive: true, force: true });
    if (secretBefore === undefined) {
      delete process.env.HAX_OAUTH_STATE_SECRET;
    } else {
      process.env.HAX_OAUTH_STATE_SECRET = secretBefore;
    }
  }
});

// ---- signing in (haxtheweb/issues#3341) ------------------------------------

// --- A host that follows the Waypoint spec --------------------------------
// "Waypoint" is the developer's word; people are shown the host's own name.

// what the Launch dialog says of the site's old page addresses: null when it
// doesn't, else the lines shown and whether clearing them is picked
async function oldAddresses(expected = true) {
  if (expected) {
    await host.waitForFunction(
      () => !document.getElementById("publish-old").hidden,
      { timeout: 15000 },
    );
  } else {
    // long enough for the list to have been read
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return host.evaluate(() => {
    const part = document.getElementById("publish-old");
    return part.hidden
      ? null
      : {
          shown: Array.from(part.querySelectorAll("li"), (li) =>
            li.textContent.trim(),
          ),
          clear: document.getElementById("publish-old-clear").checked,
        };
  });
}

// the site's redirects, as its settings screen lists them
function siteRedirects() {
  return frame.evaluate(
    async (base, site) => {
      const s = globalThis.appSettings;
      const grant = await (
        await fetch(
          base + "system/api/v1/session/connection-test?siteName=" + site,
          { headers: { authorization: "Bearer " + s.jwt } },
        )
      ).json();
      const response = await fetch(
        base + "_sites/" + site + "/x/api/v1/redirects",
        {
          headers: {
            authorization: "Bearer " + grant.jwt,
            "x-haxcms-site-token": grant.siteToken,
          },
        },
      );
      return (await response.json()).data.redirects.map((r) => r.from).sort();
    },
    mount,
    SITE,
  );
}

async function chooseWaypoint(address, name) {
  await host.bringToFront();
  await host.click("#publish-button");
  await host.waitForFunction(
    (site) =>
      document.getElementById("publish").open &&
      Array.from(document.querySelectorAll("#publish-site option")).some(
        (option) => option.value === site,
      ) &&
      document.querySelector('#publish-cards .wp-card[data-id="waypoint"]'),
    { timeout: 15000 },
    SITE,
  );
  await host.select("#publish-site", SITE);
  await host.click('#publish-cards .wp-card[data-id="waypoint"]');
  await host.$eval(
    "#publish-waypoint-address",
    (el, value) => {
      el.value = value;
    },
    address,
  );
  if (name) {
    await setWaypointName(name);
  }
}

function setWaypointName(name) {
  return host.$eval(
    "#publish-waypoint-name",
    (el, value) => {
      el.value = value;
    },
    name,
  );
}

// Connect, then (when that worked) Launch; the last status either way
async function connectAndLaunch() {
  await host.click("#publish-connect");
  const connected = await waypointStatus();
  if (connected.state !== "ready") {
    return connected;
  }
  await host.click("#publish-submit");
  return waypointStatus();
}

async function waypointStatus(timeout = 60000) {
  // a click starts a new status; wait for the one that ends it
  await host.waitForFunction(
    () =>
      ["ready", "error"].includes(
        document.getElementById("publish-status").dataset.state,
      ) &&
      !document.getElementById("publish-submit").textContent.includes("…") &&
      !document.getElementById("publish-preview").textContent.includes("…"),
    // by time, not animation frames: a new tab (Preview's) can hide this page
    { timeout, polling: 250 },
  );
  return host.evaluate(() => ({
    state: document.getElementById("publish-status").dataset.state,
    text: document.getElementById("publish-status").textContent,
    link: (document.querySelector("#publish-status a") || {}).href,
    // everything a person can read in the dialog
    shown: document.getElementById("publish").innerText,
    stored: JSON.stringify(Object.assign({}, globalThis.localStorage)),
  }));
}

// back to how the dialog opens, for the tests that follow
async function leaveWaypoint() {
  await host.evaluate(() => {
    // the host last used is remembered per site, and so is its name; forget
    // both so later tests open on the host they expect
    globalThis.localStorage.removeItem("haxcms-browser:publish-hosts");
    globalThis.localStorage.removeItem("haxcms-browser:publish-waypoint");
  });
  await host.click("#publish-cancel");
}

const DEVELOPER_WORDS = /Waypoint|\bbeam|\bbroadcast/i;

test("Launch to a host by address: what is typed is checked before any window opens", async () => {
  await chooseWaypoint("", "");
  assert.deepEqual(
    await host.evaluate(() => ({
      waypoint: !document.getElementById("publish-waypoint").hidden,
      address: !document.getElementById("publish-waypoint-address-part").hidden,
      account: !document.getElementById("publish-account-host").hidden,
      button: document.getElementById("publish-submit").textContent,
      // nothing to launch to until it is connected
      launch: document.getElementById("publish-submit").disabled,
      connect: !document.getElementById("publish-connect").hidden,
      own: !document.getElementById("publish-own").hidden,
    })),
    {
      waypoint: true,
      address: true,
      account: false,
      button: "Launch",
      launch: true,
      connect: true,
      own: true,
    },
  );
  const about = await host.$eval("#publish-about", (el) => el.innerText);
  // a host nobody vouches for says so
  assert.match(about, /isn't on a list this HAX trusts/);
  // the developer's words are never shown
  assert.doesNotMatch(
    await host.$eval("#publish", (el) => el.innerText),
    DEVELOPER_WORDS,
  );
  const pagesBefore = (await browser.pages()).length;
  for (const address of ["", "http://sites.example.edu", "ftp://x.example"]) {
    await host.$eval(
      "#publish-waypoint-address",
      (el, value) => {
        el.value = value;
      },
      address,
    );
    await host.click("#publish-connect");
    const result = await waypointStatus();
    assert.equal(result.state, "error");
    assert.match(result.text, /host's web address/);
  }
  assert.equal((await browser.pages()).length, pagesBefore);
  await leaveWaypoint();
});

test("Launch to a host by address: allowed in its own window, the name is set aside and the site goes live", async () => {
  const origin = new URL(server.url).origin;
  const waypoint = await startWaypoint(origin);
  const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), "haxcms-waypoint-"));
  const pagesBefore = (await browser.pages()).length;
  try {
    await chooseWaypoint(waypoint.url, "my-course");
    await host.click("#publish-connect");
    const connected = await waypointStatus();
    assert.equal(connected.state, "ready", connected.text);
    assert.match(connected.text, /Connected to Sample Campus Sites\./);
    // the card now says who it is, and is lit
    const card = await host.$eval(
      '#publish-cards .wp-card[data-id="waypoint"]',
      (el) => ({ connected: el.dataset.connected, text: el.innerText }),
    );
    assert.equal(card.connected, "true");
    assert.match(card.text, /Sample Campus Sites/);
    assert.match(card.text, /By Sample Campus/);
    assert.match(card.text, /Not certified/);
    // a name the host can't use is stopped here, before anything is sent
    for (const refused of ["Not A Name", "ab", "ends-with-"]) {
      await setWaypointName(refused);
      await host.click("#publish-submit");
      const result = await waypointStatus();
      assert.equal(result.state, "error");
      assert.match(result.text, /site name/);
    }
    assert.equal(waypoint.state.uploads.length, 0);
    await setWaypointName("my-course");
    await host.click("#publish-submit");
    const result = await waypointStatus();
    assert.equal(result.state, "ready", result.text);
    assert.equal(result.link, waypoint.url + "/sites/my-course/");
    assert.match(result.text, /Launched\. Your site is live at /);
    assert.doesNotMatch(result.shown, DEVELOPER_WORDS);
    // after a launch: Visit site goes to the live site, and Launch again is
    // what launches (haxtheweb/issues#3538)
    const afterLaunch = () =>
      host.evaluate(() => {
        const visit = document.getElementById("publish-visit");
        const launch = document.getElementById("publish-submit");
        return {
          visit: !visit.hidden,
          href: visit.href,
          newTab: visit.target === "_blank" && visit.rel === "noopener",
          focused: document.activeElement === visit,
          launch: launch.textContent.trim(),
          primary: launch.classList.contains("primary"),
        };
      });
    assert.deepEqual(await afterLaunch(), {
      visit: true,
      href: waypoint.url + "/sites/my-course/",
      newTab: true,
      focused: true,
      launch: "Launch again",
      primary: false,
    });
    // a new name is a new launch
    await host.focus("#publish-waypoint-name");
    await host.keyboard.type("-two");
    const renamed = await afterLaunch();
    assert.equal(renamed.visit, false);
    assert.equal(renamed.launch, "Launch");
    assert.equal(renamed.primary, true);
    await setWaypointName("my-course");
    await host.$eval("#publish-waypoint-name", (el) =>
      el.dispatchEvent(new Event("input")),
    );
    assert.equal((await afterLaunch()).launch, "Launch again");

    // the approval window: this origin's own page, from the web server (never
    // relayed to HAXcms), and gone again
    assert.ok(
      server.requests.includes("GET /haxcms-browser/waypoint-callback.html"),
    );
    assert.equal((await browser.pages()).length, pagesBefore);
    // the host's page could not reach the page that opened the window
    assert.deepEqual(waypoint.state.openers, ["none"]);

    // asked once what this account can do, when launching
    assert.equal(waypoint.state.checks, 1);
    // the name was not taken there, so it was set aside, once
    assert.deepEqual(waypoint.state.created, ["my-course"]);
    // one upload: the packed site, to the spec's broadcast endpoint
    assert.ok(
      waypoint.state.requests.some(
        (request) =>
          request.method === "POST" &&
          request.path === "/api/v1/sites/my-course/broadcast",
      ),
    );
    // the approval was asked for the way the spec says
    assert.deepEqual(waypoint.state.responseTypes, ["code"]);
    assert.equal(waypoint.state.uploads.length, 1);
    const upload = waypoint.state.uploads[0];
    assert.equal(upload.name, "my-course");
    assert.equal(upload.type, "application/gzip");
    assert.match(upload.key, /^[A-Za-z0-9_-]{16,100}$/);
    assert.ok(waypoint.state.polls >= 2);
    const archive = path.join(unpacked, "site.tar.gz");
    fs.writeFileSync(archive, upload.body);
    const extracted = spawnSync("tar", ["-xzf", archive, "-C", unpacked], {
      encoding: "utf8",
    });
    assert.equal(extracted.status, 0, extracted.stderr);
    assert.ok(fs.existsSync(path.join(unpacked, "site.json")));
    assert.ok(fs.existsSync(path.join(unpacked, "pages")));

    // every call was this page talking to the host directly
    assert.ok(
      waypoint.state.requests
        .filter(
          (request) =>
            request.path.startsWith("/api/v1/") ||
            request.path === "/connect/token",
        )
        .every((request) => request.origin === origin),
    );

    // the address, the host's name and the site name are remembered; the
    // code and the pass never are
    assert.match(result.stored, /my-course/);
    assert.ok(result.stored.includes(waypoint.url));
    assert.match(result.stored, /Sample Campus Sites/);
    assert.doesNotMatch(result.stored, /wpc_/);
    for (const pass of waypoint.state.passes) {
      assert.equal(result.stored.includes(pass), false);
    }
    // next time the card names the host, and this tab is still connected
    await host.click("#publish-cancel");
    await host.click("#publish-button");
    await host.waitForFunction(
      () => {
        const card = document.querySelector(
          '#publish-cards .wp-card[data-id="waypoint"]',
        );
        return (
          document.getElementById("publish").open &&
          card &&
          card.innerText.includes("Sample Campus Sites") &&
          card.dataset.connected === "true"
        );
      },
      { timeout: 15000 },
    );
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    waypoint.close();
    fs.rmSync(unpacked, { recursive: true, force: true });
  }
});

test("Launch to a host by address: a name the person already has is launched to again, not set aside twice", async () => {
  const origin = new URL(server.url).origin;
  const waypoint = await startWaypoint(origin, { sites: ["my-course"] });
  try {
    await chooseWaypoint(waypoint.url, "my-course");
    const result = await connectAndLaunch();
    assert.equal(result.state, "ready", result.text);
    assert.deepEqual(waypoint.state.created, []);
    assert.equal(waypoint.state.uploads.length, 1);
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    waypoint.close();
  }
});

test("Launch to a host by address: nothing is sent when it is declined, down, closed, full, too big, or the build fails", async () => {
  const origin = new URL(server.url).origin;
  const cases = [
    [{}, (w) => (w.state.decline = true), /declined at Sample Campus Sites/, 0],
    // its health address says it is down: stop before anyone signs in
    [{ down: true }, null, /Sample Campus Sites is not answering right now/, 0],
    [
      { closed: true },
      null,
      /Sample Campus Sites does not take sites sent from other websites/,
      0,
    ],
    [
      { sites: ["one", "two"] },
      null,
      /already has 2 sites, which is the limit/,
      0,
    ],
    // over what anyone gets: stopped before anything is sent
    [{ maxBytes: 100 }, null, /over the .* Sample Campus Sites accepts\./, 0],
    // over what this account gets, which the host says after sign-in
    [
      { accountBytes: 100 },
      null,
      /over the .* Sample Campus Sites accepts for your account/,
      0,
    ],
    [
      { failBuild: 'Page home links to "gone", which is not in the site' },
      null,
      /links to "gone"/,
      1,
    ],
  ];
  for (const [options, before, pattern, uploads] of cases) {
    const waypoint = await startWaypoint(origin, options);
    try {
      if (before) {
        before(waypoint);
      }
      await chooseWaypoint(waypoint.url, "my-course");
      const result = await connectAndLaunch();
      assert.equal(result.state, "error", result.text);
      assert.match(result.text, pattern);
      assert.doesNotMatch(result.text, DEVELOPER_WORDS);
      assert.equal(waypoint.state.uploads.length, uploads);
      await host.evaluate(() => {
        const button = document.getElementById("publish-disconnect");
        if (!button.hidden) {
          button.click();
        }
      });
      await leaveWaypoint();
    } finally {
      waypoint.close();
    }
  }
});

// Preview (haxtheweb/waypoint-schema#7): a host that offers it gets a
// Preview button before Launch once connected

function previewShown() {
  return host.evaluate(() => {
    const preview = document.getElementById("publish-preview");
    const launch = document.getElementById("publish-submit");
    return {
      shown: !preview.hidden,
      before: !!(
        preview.compareDocumentPosition(launch) &
        Node.DOCUMENT_POSITION_FOLLOWING
      ),
      text: preview.textContent.trim(),
    };
  });
}

// click Preview and wait for how it ends; resolves the status and the tab
// it opened, if one is still open
async function clickPreview() {
  await host.evaluate(() => {
    document.getElementById("publish-status").dataset.state = "";
  });
  const opened = new Promise((resolve) => {
    const seen = (target) => {
      if (target.type() === "page") {
        browser.off("targetcreated", seen);
        resolve(target);
      }
    };
    browser.on("targetcreated", seen);
    setTimeout(() => {
      browser.off("targetcreated", seen);
      resolve(null);
    }, 60000);
  });
  await host.click("#publish-preview");
  const result = await waypointStatus();
  return { result, opened };
}

test("Preview: shown only for a host that declares it and lists where, never for others", async () => {
  const origin = new URL(server.url).origin;
  for (const preview of [undefined, "declared", "listed"]) {
    const waypoint = await startWaypoint(origin, { preview });
    try {
      await chooseWaypoint(waypoint.url, "my-course");
      assert.equal((await previewShown()).shown, false, String(preview));
      await host.click("#publish-connect");
      const connected = await waypointStatus();
      assert.equal(connected.state, "ready", connected.text);
      assert.equal((await previewShown()).shown, false, String(preview));
      await host.click("#publish-disconnect");
      await leaveWaypoint();
    } finally {
      waypoint.close();
    }
  }
});

test("Preview: the site goes to the host's preview address and the preview opens in a new tab; nothing goes live", async () => {
  const origin = new URL(server.url).origin;
  const waypoint = await startWaypoint(origin, { preview: true });
  const pagesBefore = (await browser.pages()).length;
  try {
    await chooseWaypoint(waypoint.url, "my-course");
    // not before connecting
    assert.equal((await previewShown()).shown, false);
    await host.click("#publish-connect");
    const connected = await waypointStatus();
    assert.equal(connected.state, "ready", connected.text);
    assert.deepEqual(await previewShown(), {
      shown: true,
      before: true,
      text: "Preview",
    });
    const { result, opened } = await clickPreview();
    assert.equal(result.state, "ready", result.text);
    assert.match(result.text, /^Preview ready at /);
    assert.match(result.text, /It works until /);
    assert.match(
      result.text,
      /The host keeps a preview separate from the live site\./,
    );
    assert.doesNotMatch(result.shown, DEVELOPER_WORDS);
    assert.equal(
      result.link,
      waypoint.url + "/previews/my-course/?k=4f9a1c7e2b",
    );
    // sent to the preview address only: nothing was launched
    assert.equal(waypoint.state.previews.length, 1);
    assert.equal(waypoint.state.previews[0].name, "my-course");
    assert.equal(waypoint.state.previews[0].type, "application/gzip");
    assert.equal(waypoint.state.uploads.length, 0);
    assert.ok(
      !waypoint.state.requests.some((request) =>
        request.path.endsWith("/broadcast"),
      ),
    );
    // the new tab is at the preview, and cannot reach this page
    const target = await opened;
    assert.ok(target, "a tab opened");
    const tab = await target.page();
    await tab.waitForFunction(
      (where) => location.href === where,
      { timeout: 15000 },
      waypoint.url + "/previews/my-course/?k=4f9a1c7e2b",
    );
    assert.equal(await tab.evaluate(() => window.opener), null);
    assert.equal(waypoint.state.previewVisits.length, 1);
    await tab.close();
    await host.bringToFront();
    // Launch still goes straight to live
    await host.evaluate(() => {
      document.getElementById("publish-status").dataset.state = "";
    });
    await host.click("#publish-submit");
    const launched = await waypointStatus();
    assert.equal(launched.state, "ready", launched.text);
    assert.match(launched.text, /Launched\. Your site is live at /);
    assert.equal(waypoint.state.uploads.length, 1);
    assert.equal(waypoint.state.previews.length, 1);
    assert.equal((await browser.pages()).length, pagesBefore);
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    waypoint.close();
  }
});

test("Preview: a job that isn't a preview, or says it went live, is an error", async () => {
  const origin = new URL(server.url).origin;
  for (const [options, pattern] of [
    [{ previewKind: "broadcast" }, /gave an answer this page cannot use/],
    [{ previewKind: "build" }, /gave an answer this page cannot use/],
    [{ previewLive: true }, /launched the site instead of previewing it/],
  ]) {
    const waypoint = await startWaypoint(
      origin,
      Object.assign({ preview: true }, options),
    );
    const pagesBefore = (await browser.pages()).length;
    try {
      await chooseWaypoint(waypoint.url, "my-course");
      await host.click("#publish-connect");
      const connected = await waypointStatus();
      assert.equal(connected.state, "ready", connected.text);
      const { result } = await clickPreview();
      assert.equal(result.state, "error", result.text);
      assert.match(result.text, pattern);
      assert.equal(waypoint.state.previewVisits.length, 0);
      for (let i = 0; i < 40; i++) {
        if ((await browser.pages()).length === pagesBefore) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      assert.equal((await browser.pages()).length, pagesBefore);
      await host.bringToFront();
      await host.click("#publish-disconnect");
      await leaveWaypoint();
    } finally {
      waypoint.close();
    }
  }
});

test("Preview: Enter in the name field launches nothing; a closed waiting tab still gets the link, and a past expiry says so", async () => {
  const origin = new URL(server.url).origin;
  const waypoint = await startWaypoint(origin, {
    preview: true,
    previewExpires: "2020-01-01T00:00:00Z",
  });
  try {
    await chooseWaypoint(waypoint.url, "my-course");
    await host.click("#publish-connect");
    const connected = await waypointStatus();
    assert.equal(connected.state, "ready", connected.text);
    assert.equal((await previewShown()).shown, true);
    // Enter in the name field picks neither Preview nor Launch
    await host.focus("#publish-waypoint-name");
    await host.keyboard.press("Enter");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(waypoint.state.uploads.length, 0);
    assert.equal(waypoint.state.previews.length, 0);
    assert.equal(
      await host.evaluate(() => document.getElementById("publish").open),
      true,
    );
    // the person closes the waiting tab straight away
    const closeIt = async (target) => {
      if (target.type() !== "page") {
        return;
      }
      browser.off("targetcreated", closeIt);
      const page = await target.page();
      if (page) {
        await page.close();
      }
    };
    browser.on("targetcreated", closeIt);
    const { result } = await clickPreview();
    browser.off("targetcreated", closeIt);
    assert.equal(result.state, "ready", result.text);
    assert.match(result.text, /^Preview ready at /);
    assert.match(result.text, /It has already expired\./);
    assert.doesNotMatch(result.text, /works until/);
    assert.equal(
      result.link,
      waypoint.url + "/previews/my-course/?k=4f9a1c7e2b",
    );
    assert.equal(waypoint.state.previews.length, 1);
    assert.equal(waypoint.state.uploads.length, 0);
    await host.bringToFront();
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    waypoint.close();
  }
});

test("Preview: an address on another host, or not https, is not opened", async () => {
  const origin = new URL(server.url).origin;
  for (const address of ["https://evil.example/p/", "http://example.org/p/"]) {
    const waypoint = await startWaypoint(origin, {
      preview: true,
      previewUrl: () => address,
      previewExpires: null,
    });
    const pagesBefore = (await browser.pages()).length;
    try {
      await chooseWaypoint(waypoint.url, "my-course");
      await host.click("#publish-connect");
      const connected = await waypointStatus();
      assert.equal(connected.state, "ready", connected.text);
      const { result } = await clickPreview();
      assert.equal(result.state, "error", result.text);
      assert.match(result.text, /address this page does not open/);
      assert.equal(result.link, undefined);
      assert.equal(waypoint.state.previews.length, 1);
      // the tab opened for it is closed again, never sent there
      for (let i = 0; i < 40; i++) {
        if ((await browser.pages()).length === pagesBefore) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const urls = (await browser.pages()).map((page) => page.url());
      assert.equal(urls.length, pagesBefore, urls.join(" "));
      assert.ok(!urls.some((where) => where.startsWith(address)));
      await host.bringToFront();
      await host.click("#publish-disconnect");
      await leaveWaypoint();
    } finally {
      waypoint.close();
    }
  }
});

// Keeping copies (capabilities.beam with endpoints.beams and beam): Save a
// copy stores the site without making it live, and a kept copy can be
// opened here as a new site, through the same import as Open in HAX

function storeShown() {
  return host.evaluate(() => {
    const store = document.getElementById("publish-store");
    const launch = document.getElementById("publish-submit");
    return {
      shown: !store.hidden,
      copies: !document.getElementById("publish-copies").hidden,
      before: !!(
        store.compareDocumentPosition(launch) & Node.DOCUMENT_POSITION_FOLLOWING
      ),
      text: store.textContent.trim(),
    };
  });
}

// wait for a busy dialog to settle and give its status
async function settled() {
  await host.waitForFunction(
    () =>
      ["ready", "error"].includes(
        document.getElementById("publish-status").dataset.state,
      ) && !document.getElementById("publish-store").disabled,
    { timeout: 60000, polling: 250 },
  );
  return host.evaluate(() => ({
    state: document.getElementById("publish-status").dataset.state,
    text: document.getElementById("publish-status").textContent,
    shown: document.getElementById("publish").innerText,
    copies: Array.from(
      document.querySelectorAll("#publish-copies-list li"),
    ).map((li) => li.textContent),
  }));
}

test("Save a copy: offered only where the place keeps copies, once connected", async () => {
  const origin = new URL(server.url).origin;
  const plain = await startWaypoint(origin);
  try {
    await chooseWaypoint(plain.url, "my-course");
    await host.click("#publish-connect");
    assert.equal((await waypointStatus()).state, "ready");
    const plainShown = await storeShown();
    assert.equal(plainShown.shown, false);
    assert.equal(plainShown.copies, false);
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    plain.close();
  }
  const keeps = await startWaypoint(origin, { store: true });
  try {
    await chooseWaypoint(keeps.url, "my-course");
    assert.equal((await storeShown()).shown, false, "not before connecting");
    await host.click("#publish-connect");
    assert.equal((await waypointStatus()).state, "ready");
    assert.deepEqual(await storeShown(), {
      shown: true,
      copies: true,
      before: true,
      text: "Save a copy",
    });
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    keeps.close();
  }
});

test("Save a copy keeps the site there without launching it, and the copy opens here as a new site", async () => {
  const origin = new URL(server.url).origin;
  const waypoint = await startWaypoint(origin, { store: true });
  const frameBefore = await host.evaluate(
    () => document.querySelector("iframe").contentWindow.location.href,
  );
  try {
    await chooseWaypoint(waypoint.url, "my-course");
    await host.click("#publish-connect");
    assert.equal((await waypointStatus()).state, "ready");
    await host.evaluate(() => {
      document.getElementById("publish-status").dataset.state = "";
    });
    await host.click("#publish-store");
    const saved = await settled();
    assert.equal(saved.state, "ready", saved.text);
    assert.match(saved.text, /^Saved a copy at Sample Campus Sites\./);
    assert.match(saved.text, /Nothing went live/);
    assert.doesNotMatch(saved.shown, DEVELOPER_WORDS);
    // kept, never launched
    assert.equal(waypoint.state.beams.length, 1);
    assert.equal(waypoint.state.beams[0].type, "application/gzip");
    assert.ok(waypoint.state.beams[0].key);
    assert.equal(waypoint.state.uploads.length, 0);
    // the list shows it, with a button that names it for screen readers
    assert.equal(saved.copies.length, 1);
    const label = await host.$eval("#publish-copies-list button", (button) =>
      button.getAttribute("aria-label"),
    );
    assert.match(label, /^Open the copy from /);
    // open it: a new site, made through HAXcms's import, in the editor
    await host.evaluate(() => {
      document.getElementById("publish-status").dataset.state = "";
    });
    await host.click("#publish-copies-list button");
    await host.waitForFunction(
      (before) => {
        const inner = document.querySelector("iframe");
        try {
          const doc = inner.contentDocument;
          return (
            doc.location.href !== before &&
            /\/_sites\/[^/]+\/$/.test(doc.location.pathname) &&
            !!doc.querySelector("haxcms-site-builder")
          );
        } catch (e) {
          return false;
        }
      },
      { timeout: 60000 },
      frameBefore,
    );
    const opened = await host.evaluate(() => ({
      path: document.querySelector("iframe").contentDocument.location.pathname,
      dialogOpen: document.getElementById("publish").open,
      status: document.getElementById("publish-status").textContent,
    }));
    assert.equal(opened.dialogOpen, false);
    assert.match(opened.status, /^Opened the copy from .* as /);
    // what the host keeps is unchanged, and nothing was launched
    assert.equal(waypoint.state.beams.length, 1);
    assert.equal(waypoint.state.uploads.length, 0);
    // the new site has the original's pages
    const pages = await host.evaluate(async (where) => {
      const base = where.replace(/[^/]+\/$/, "");
      const name = where.match(/_sites\/([^/]+)\/$/)[1];
      const read = async (site) =>
        (await (await fetch(base + site + "/site.json")).json()).items
          .map((item) => item.title)
          .sort();
      return { copy: await read(name), name };
    }, opened.path);
    assert.ok(pages.copy.length > 0, "the copy has pages");
    assert.notEqual(pages.name, SITE, "a new site, not the original");
  } finally {
    waypoint.close();
    // back to the site the other tests use
    await host.evaluate((href) => {
      document.querySelector("iframe").contentWindow.location.assign(href);
    }, frameBefore);
    await host.waitForFunction(
      (href) => {
        try {
          const doc = document.querySelector("iframe").contentDocument;
          return doc.location.href === href && doc.readyState === "complete";
        } catch (e) {
          return false;
        }
      },
      { timeout: 30000 },
      frameBefore,
    );
    await host.evaluate(() => {
      globalThis.localStorage.removeItem("haxcms-browser:publish-hosts");
      globalThis.localStorage.removeItem("haxcms-browser:publish-waypoint");
    });
  }
});

// haxtheweb/issues#3563
test("Launch says what happens to the site's plugins there, and a copy opened back asks about them", async () => {
  const origin = new URL(server.url).origin;
  // a site's own plugin routes, signed in, from the app's frame
  const plugins = (site, change) =>
    host.evaluate(
      async (mount, site, change) => {
        const inner = document.querySelector("iframe").contentWindow;
        const s = await (
          await inner.fetch(
            mount + "system/api/v1/session/connection-test?siteName=" + site,
          )
        ).json();
        const headers = {
          authorization: "Bearer " + s.jwt,
          "x-haxcms-site-token": s.siteToken,
          "content-type": "application/json",
        };
        const base = mount + "_sites/" + site + "/x/api/v1/plugins";
        for (const id of change ? ["glossary", "network-bar"] : []) {
          await inner.fetch(base + "/" + id + "/" + change, {
            method: "POST",
            headers,
            body: "{}",
          });
        }
        return (await (await inner.fetch(base, { headers })).json()).data
          .filter((entry) => entry.scope === "site")
          .map((entry) => entry.id)
          .sort();
      },
      mount,
      site,
      change,
    );
  const said = async () => {
    await host.waitForFunction(
      () => !document.getElementById("publish-plugins").hidden,
      { timeout: 15000 },
    );
    return host.$eval("#publish-plugins", (el) =>
      el.innerText.replace(/\s+/g, " "),
    );
  };
  assert.deepEqual(await plugins(SITE, "enable"), ["glossary", "network-bar"]);
  const frameBefore = await host.evaluate(
    () => document.querySelector("iframe").contentWindow.location.href,
  );
  // a place that runs plugins: nothing is promised about which
  const live = await startWaypoint(origin, { live: true });
  try {
    await chooseWaypoint(live.url, "my-course");
    assert.match(await said(), /Once you connect, this says/);
    await host.click("#publish-connect");
    assert.equal((await waypointStatus()).state, "ready");
    const text = await said();
    assert.match(text, /can run plugins\. After launching, check there/);
    assert.match(text, /Glossary/);
    assert.doesNotMatch(text, /static|finished copy/i);
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    live.close();
  }
  const waypoint = await startWaypoint(origin, { store: true });
  try {
    await chooseWaypoint(waypoint.url, "my-course");
    await host.click("#publish-connect");
    assert.equal((await waypointStatus()).state, "ready");
    const text = await said();
    assert.match(text, /finished copy of the site, with no server behind it/);
    // what the plugin itself says a static copy does instead
    assert.match(text, /Glossary: Published pages carry each definition/);
    // one that works the same there isn't named
    assert.doesNotMatch(text, /network bar/i);
    assert.doesNotMatch(text, DEVELOPER_WORDS);
    if (process.env.HAX_SHOTS) {
      await host.$eval("#publish-plugins", (el) => el.scrollIntoView());
      await host.screenshot({ path: process.env.HAX_SHOTS + "/launch.png" });
    }
    await host.evaluate(() => {
      document.getElementById("publish-status").dataset.state = "";
    });
    await host.click("#publish-store");
    assert.equal((await settled()).state, "ready");
    await host.click("#publish-copies-list button");
    await host.waitForFunction(
      () => document.getElementById("site-plugins").open,
      { timeout: 60000 },
    );
    assert.deepEqual(
      await host.$$eval('#site-plugins input[name="kit-plugin"]', (all) =>
        all.map((input) => [input.value, input.checked]),
      ),
      [
        ["glossary", true],
        ["network-bar", true],
      ],
    );
    await host.click("#site-plugins-on");
    const opened = await (
      await host.waitForFunction(
        (before) => {
          const at = document.querySelector("iframe").contentWindow.location;
          const site = /_sites\/([^/]+)\/$/.exec(at.pathname);
          return at.href !== before && site ? site[1] : false;
        },
        { timeout: 60000 },
        frameBefore,
      )
    ).jsonValue();
    assert.notEqual(opened, SITE);
    assert.deepEqual(await plugins(opened, ""), ["glossary", "network-bar"]);
  } finally {
    waypoint.close();
    await host.evaluate((href) => {
      document.querySelector("iframe").contentWindow.location.assign(href);
    }, frameBefore);
    await host.waitForFunction(
      (href) => {
        const doc = document.querySelector("iframe").contentDocument;
        return doc.location.href === href && doc.readyState === "complete";
      },
      { timeout: 30000 },
      frameBefore,
    );
    await plugins(SITE, "disable");
    await host.evaluate(() => {
      globalThis.localStorage.removeItem("haxcms-browser:publish-hosts");
      globalThis.localStorage.removeItem("haxcms-browser:publish-waypoint");
    });
  }
});

test("Before a first launch the old page addresses can be cleared: only when picked, only then, and never by a copy or a launch that stops", async () => {
  const origin = new URL(server.url).origin;
  const waypoint = await startWaypoint(origin, { store: true });
  const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), "haxcms-first-"));
  const all = ["before", "by-hand", "draft-before"];
  const automatic = ["/before", "/draft-before"];
  const press = async (id) => {
    await host.evaluate(() => {
      document.getElementById("publish-status").dataset.state = "";
    });
    await host.click(id);
    return waypointStatus();
  };
  const reopen = async () => {
    await host.click("#publish-cancel");
    await chooseWaypoint(waypoint.url, "my-course");
  };
  try {
    // one set by hand: never listed here, never cleared
    const added = await frame.evaluate(
      async (base, site) => {
        const s = globalThis.appSettings;
        const grant = await (
          await fetch(
            base + "system/api/v1/session/connection-test?siteName=" + site,
            { headers: { authorization: "Bearer " + s.jwt } },
          )
        ).json();
        const response = await fetch(
          base + "_sites/" + site + "/x/api/v1/redirects",
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + grant.jwt,
              "x-haxcms-site-token": grant.siteToken,
            },
            body: JSON.stringify({
              from: "by-hand",
              url: "https://example.org/",
            }),
          },
        );
        return response.status;
      },
      mount,
      SITE,
    );
    assert.equal(added, 200);
    await chooseWaypoint(waypoint.url, "my-course");
    assert.deepEqual(await oldAddresses(), { shown: automatic, clear: false });
    assert.equal((await press("#publish-connect")).state, "ready");

    // picked, but only a copy is saved: nothing is cleared, and the site
    // still counts as never launched
    await host.click("#publish-old-clear");
    assert.equal((await press("#publish-store")).state, "ready");
    assert.deepEqual(await siteRedirects(), all);
    await reopen();
    assert.deepEqual(await oldAddresses(), { shown: automatic, clear: false });

    // picked, and the host stops answering before the site is packed
    await host.click("#publish-old-clear");
    waypoint.state.down = true;
    assert.equal((await press("#publish-submit")).state, "error");
    waypoint.state.down = false;
    assert.deepEqual(await siteRedirects(), all);

    // HAXcms can't clear them: nothing is launched
    await host.evaluate(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message && message.method === "DELETE") {
          message = { ...message, url: "/_sites/none/x/api/v1/redirects" };
        }
        return post.call(this, message, ...rest);
      };
      globalThis.restorePost = () => {
        Worker.prototype.postMessage = post;
      };
    });
    const refused = await press("#publish-submit");
    await host.evaluate(() => globalThis.restorePost());
    assert.equal(refused.state, "error");
    assert.match(refused.text, /could not be cleared, so nothing was launched/);
    assert.equal(waypoint.state.uploads.length, 0);
    assert.deepEqual(await siteRedirects(), all);
    assert.deepEqual(await oldAddresses(), { shown: automatic, clear: true });

    // and cleared: gone from the site and from what went live
    const launched = await press("#publish-submit");
    assert.equal(launched.state, "ready", launched.text);
    assert.equal(await oldAddresses(false), null);
    assert.deepEqual(await siteRedirects(), ["by-hand"]);
    const archive = path.join(unpacked, "site.tar.gz");
    fs.writeFileSync(archive, waypoint.state.uploads[0].body);
    spawnSync("tar", ["-xzf", archive, "-C", unpacked]);
    assert.ok(fs.existsSync(path.join(unpacked, "after", "index.html")));
    assert.ok(fs.existsSync(path.join(unpacked, "by-hand", "index.html")));
    assert.equal(fs.existsSync(path.join(unpacked, "before")), false);
    assert.doesNotMatch(
      fs.readFileSync(path.join(unpacked, "_redirects"), "utf8"),
      /before/,
    );

    // a page that moves from now on isn't asked about: the site was launched
    const moved = await frame.evaluate(
      async (base, site) => {
        const s = globalThis.appSettings;
        const grant = await (
          await fetch(
            base + "system/api/v1/session/connection-test?siteName=" + site,
            { headers: { authorization: "Bearer " + s.jwt } },
          )
        ).json();
        const at = base + "_sites/" + site + "/";
        const { items } = await (
          await fetch(at + "site.json", { cache: "no-store" })
        ).json();
        const response = await fetch(at + "x/api/v1/site/outline", {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + grant.jwt,
            "x-haxcms-site-token": grant.siteToken,
          },
          body: JSON.stringify({
            items: items.map((item) =>
              item.title === "After" ? { ...item, title: "Later" } : item,
            ),
          }),
        });
        return response.status;
      },
      mount,
      SITE,
    );
    assert.equal(moved, 200);
    assert.deepEqual(await siteRedirects(), ["after", "by-hand"]);
    await reopen();
    assert.equal(await oldAddresses(false), null);
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    waypoint.close();
    fs.rmSync(unpacked, { recursive: true, force: true });
  }
});

test("A kept copy that isn't safe to unpack is refused, and nothing is made", async () => {
  const origin = new URL(server.url).origin;
  // a tar with a path out of the site, gzipped: what a broken or hostile
  // host might hand back
  const header = Buffer.alloc(512);
  header.write("../escape.html", 0);
  header.write("0000644\0", 100);
  header.write("0000000\0", 108);
  header.write("0000000\0", 116);
  header.write("00000000000\0", 124);
  header.write("00000000000\0", 136);
  header.fill(32, 148, 156);
  header.write("0", 156);
  header.write("ustar\0" + "00", 257);
  let sum = 0;
  for (const b of header) sum += b;
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  const unsafe = zlib.gzipSync(Buffer.concat([header, Buffer.alloc(1024)]));
  const waypoint = await startWaypoint(origin, {
    store: true,
    copyBody: () => unsafe,
  });
  const frameBefore = await host.evaluate(
    () => document.querySelector("iframe").contentWindow.location.href,
  );
  try {
    await chooseWaypoint(waypoint.url, "my-course");
    await host.click("#publish-connect");
    assert.equal((await waypointStatus()).state, "ready");
    await host.click("#publish-store");
    assert.equal((await settled()).state, "ready");
    await host.evaluate(() => {
      document.getElementById("publish-status").dataset.state = "";
    });
    await host.click("#publish-copies-list button");
    const refused = await settled();
    assert.equal(refused.state, "error", refused.text);
    assert.match(refused.text, /won't write/);
    assert.equal(
      await host.evaluate(
        () => document.querySelector("iframe").contentWindow.location.href,
      ),
      frameBefore,
    );
    await host.click("#publish-disconnect");
    await leaveWaypoint();
  } finally {
    waypoint.close();
  }
});

// Against a host running on this computer (scripts/local.sh up in the
// waypoint repo): set WAYPOINT_URL, for example http://waypoint.localhost:8080.
// It must list this page's origin (http://127.0.0.1) and offer its
// development sign-in.
test(
  "Launch to a real host on this computer: sign in, allow, and the site is served",
  { skip: process.env.WAYPOINT_URL ? false : "set WAYPOINT_URL to run" },
  async () => {
    const address = process.env.WAYPOINT_URL;
    const name = "e2e-" + Date.now().toString(36);
    const email = "e2e-" + Date.now().toString(36) + "@example.org";
    // the approval window is the real host: sign in, then press Allow
    const respond = async (target) => {
      if (target.type() !== "page") {
        return;
      }
      const page = await target.page();
      if (!page) {
        return;
      }
      for (let i = 0; i < 480; i++) {
        let where = "";
        try {
          where = page.url();
        } catch (e) {
          return;
        }
        if (where.startsWith(address + "/auth/login")) {
          await page.waitForSelector("#email", { timeout: 15000 });
          await page.type("#email", email);
          await Promise.all([
            page.waitForNavigation({ timeout: 15000 }),
            page.click('button[type="submit"]'),
          ]);
        } else if (where.startsWith(address + "/connect/authorize")) {
          await page.waitForSelector('button[value="allow"]', {
            timeout: 15000,
          });
          await page.click('button[value="allow"]');
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    };
    browser.on("targetcreated", respond);
    try {
      await chooseWaypoint(address, name);
      await host.click("#publish-connect");
      const connected = await waypointStatus(150000);
      assert.equal(connected.state, "ready", connected.text);
      await host.click("#publish-submit");
      // a real build takes a while; say where it stopped if it never ends
      const until = Date.now() + 150000;
      for (;;) {
        const now = await host.evaluate(() => ({
          state: document.getElementById("publish-status").dataset.state,
          text: document.getElementById("publish-status").textContent,
        }));
        if (now.state === "ready" || now.state === "error") {
          break;
        }
        if (Date.now() > until) {
          const open = (await browser.pages()).map((page) => page.url());
          throw new Error(
            "still launching: " + now.text + " | windows: " + open.join(" , "),
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const result = await waypointStatus();
      assert.equal(result.state, "ready", result.text);
      assert.match(result.text, /Launched\. Your site is live at /);
      assert.doesNotMatch(result.shown, DEVELOPER_WORDS);
      const live = new URL(result.link);
      assert.ok(live.hostname.startsWith(name + "."), result.link);
      // the host really serves it: the site's outline and its home page
      const outline = await fetch(new URL("site.json", live));
      assert.equal(outline.status, 200);
      const items = (await outline.json()).items;
      assert.ok(Array.isArray(items) && items.length > 0);
      const home = await fetch(live);
      assert.equal(home.status, 200);
      assert.match(await home.text(), /<haxcms-site-builder/);
      assert.doesNotMatch(result.stored, /wpc_/);
      await leaveWaypoint();
    } finally {
      browser.off("targetcreated", respond);
    }
  },
);

test("Sign in runs the provider in a popup and fills in new sites' author", async () => {
  // the real broker routes, with GitHub's sign-in page and token endpoint
  // stood in for: the sign-in page sends the person straight back
  const require = createRequire(import.meta.url);
  const oauthEnv = {
    HAX_OAUTH_GITHUB_CLIENT_ID: "test-client",
    HAX_OAUTH_GITHUB_CLIENT_SECRET: "test-secret",
    HAX_OAUTH_STATE_SECRET: "e2e-state-secret-0123456789abcdefghijklmnop",
  };
  Object.assign(process.env, oauthEnv);
  const routes = {
    "/api/oauth/providers": require("../api/oauth/providers.js"),
    "/api/oauth/start": require("../api/oauth/start.js"),
    "/api/oauth/callback": require("../api/oauth/callback.js"),
    "/api/oauth/done": require("../api/oauth/done.js"),
  };
  const origin = new URL(server.url).origin;
  const restoreFetch = redirectHosts({
    "https://github.com": origin + "/api/test-github",
  });
  const tokenRequests = [];
  server.setApi((req, res) => {
    const url = new URL(req.url, origin);
    if (url.pathname === "/api/oauth/start") {
      // send the popup to the stand-in instead of github.com
      const setHeader = res.setHeader.bind(res);
      res.setHeader = (name, value) =>
        setHeader(
          name,
          String(name).toLowerCase() === "location"
            ? String(value).replace(
                "https://github.com/login/oauth/authorize",
                origin + "/api/test-authorize",
              )
            : value,
        );
    }
    if (Object.prototype.hasOwnProperty.call(routes, url.pathname)) {
      Promise.resolve(routes[url.pathname](req, res)).catch((e) => {
        res.statusCode = 500;
        res.end(String(e));
      });
      return;
    }
    if (url.pathname === "/api/test-authorize") {
      // the provider: send the person straight back with a code
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.searchParams.set("code", "test-code");
      back.searchParams.set("state", url.searchParams.get("state"));
      res.statusCode = 302;
      res.setHeader("location", back.href);
      res.end();
      return;
    }
    if (url.pathname === "/api/test-github/login/oauth/access_token") {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        tokenRequests.push(
          new URLSearchParams(Buffer.concat(chunks).toString()),
        );
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ access_token: "gho_test", expires_in: 3600 }));
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  try {
    await host.bringToFront();
    // the provider's API, answered in the page
    await host.evaluate(() => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = (input, init) => {
        if (String(input) === "https://api.github.com/user") {
          return Promise.resolve(
            Response.json({
              login: "ada",
              name: "Ada Lovelace",
              email: "ada@example.com",
              avatar_url: "https://avatars.example/ada.png",
            }),
          );
        }
        return realFetch(input, init);
      };
    });
    // Sign in shows once HAXcms is running and a provider is set up
    await host.evaluate(() => {
      // the bar decided before this test's broker existed: ask again
      document.getElementById("signin-button").hidden = false;
    });
    await host.click("#signin-button");
    await host.waitForFunction(
      () =>
        document.getElementById("signin").open &&
        document.querySelector("#signin-providers button"),
      { timeout: 15000 },
    );
    assert.equal(
      await host.$eval("#signin-providers button", (el) => el.textContent),
      "Continue with GitHub",
    );
    await host.click("#signin-providers button");
    await host.waitForFunction(
      () =>
        ["ready", "error"].includes(
          document.getElementById("signin-status").dataset.state,
        ),
      { timeout: 30000 },
    );
    const status = await host.$eval("#signin-status", (el) => ({
      state: el.dataset.state,
      text: el.textContent,
    }));
    assert.equal(status.state, "ready", status.text);
    assert.match(
      await host.$eval("#signin-current-text", (el) => el.textContent),
      /Ada Lovelace \(ada@example\.com\) with GitHub/,
    );
    assert.equal(
      await host.$eval("#signin-button", (el) => el.textContent.trim()),
      "Ada Lovelace",
    );
    // the broker finished it with the client secret, the PKCE verifier and
    // its own callback address
    assert.equal(tokenRequests.length, 1);
    assert.equal(tokenRequests[0].get("code"), "test-code");
    assert.equal(tokenRequests[0].get("client_secret"), "test-secret");
    assert.match(tokenRequests[0].get("code_verifier"), /^[\w-]{43,128}$/);
    assert.equal(
      tokenRequests[0].get("redirect_uri"),
      origin + "/api/oauth/callback",
    );
    // the token stays in this tab: sessionStorage, never localStorage
    const kept = await host.evaluate(() => ({
      session: JSON.stringify(Object.assign({}, globalThis.sessionStorage)),
      local: JSON.stringify(Object.assign({}, globalThis.localStorage)),
    }));
    assert.match(kept.session, /gho_test/);
    assert.doesNotMatch(kept.local, /gho_test/);
    await host.click("#signin-close");

    // a site made now has the signed-in person as its author
    const created = await frame.evaluate(async (base) => {
      const s = globalThis.appSettings;
      const response = await fetch(base + "system/api/v1/sites", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + s.jwt,
          "x-haxcms-user-token": s.userToken,
        },
        body: JSON.stringify({
          site: { name: "authored-site" },
          build: { type: "own", structure: "course", items: null, files: null },
          theme: { name: "clean-one", variables: {} },
        }),
      });
      const manifest = await (
        await fetch(base + "_sites/authored-site/site.json", {
          cache: "no-store",
        })
      ).json();
      return { status: response.status, author: manifest.metadata.author };
    }, mount);
    assert.equal(created.status, 200);
    assert.deepEqual(created.author, {
      name: "Ada Lovelace",
      email: "ada@example.com",
      image: "https://avatars.example/ada.png",
    });

    // and an About page with their name and picture, but no first post:
    // this is a course, not a blog
    const pagesOf = (name) =>
      frame.evaluate(
        async (base, site) => {
          const manifest = await (
            await fetch(base + "_sites/" + site + "/site.json", {
              cache: "no-store",
            })
          ).json();
          const pages = [];
          for (const item of manifest.items) {
            const html = await (
              await fetch(base + "_sites/" + site + "/" + item.location, {
                cache: "no-store",
              })
            ).text();
            pages.push({ title: item.title, parent: item.parent, html });
          }
          return pages;
        },
        mount,
        name,
      );
    let pages = await pagesOf("authored-site");
    const about = pages.filter((page) => page.title === "About");
    assert.equal(about.length, 1);
    assert.equal(about[0].parent, null);
    assert.match(
      about[0].html,
      /<img src="https:\/\/avatars\.example\/ada\.png" alt="Ada Lovelace"/,
    );
    assert.match(about[0].html, /This site is by Ada Lovelace\./);
    assert.equal(
      pages.filter((page) => /^Hello from/.test(page.title)).length,
      0,
    );

    // a blog also gets a first post: the blog skeleton, or a blog theme
    // (the dashboard names either as the skeleton)
    for (const [name, skeleton] of [
      ["authored-blog", "blog"],
      ["authored-simple-blog", "simple-blog"],
    ]) {
      const made = await frame.evaluate(
        async (base, site, machineName) => {
          const s = globalThis.appSettings;
          const response = await fetch(base + "system/api/v1/sites", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + s.jwt,
              "x-haxcms-user-token": s.userToken,
            },
            body: JSON.stringify({
              site: { name: site },
              build: {
                type: "skeleton",
                structure: "from-skeleton",
                skeletonMachineName: machineName,
                items: null,
                files: null,
              },
            }),
          });
          return response.status;
        },
        mount,
        name,
        skeleton,
      );
      assert.equal(made, 200, skeleton);
      pages = await pagesOf(name);
      assert.equal(
        pages.filter((page) => page.title === "About").length,
        1,
        skeleton,
      );
      const post = pages.filter(
        (page) => page.title === "Hello from Ada Lovelace",
      );
      assert.equal(post.length, 1, skeleton);
      assert.match(post[0].html, /This is the first post on this site\./);
    }

    // a site that already has an About page keeps it as it is
    const second = await frame.evaluate(async (base) => {
      const s = globalThis.appSettings;
      const response = await fetch(base + "system/api/v1/sites", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + s.jwt,
          "x-haxcms-user-token": s.userToken,
        },
        body: JSON.stringify({
          site: { name: "has-about" },
          build: {
            type: "own",
            structure: "import",
            items: [
              {
                id: "item-about",
                title: "About me",
                slug: "about-me",
                order: 0,
                parent: null,
                indent: 0,
                location: "pages/about-me/index.html",
                contents: "<p>My own words</p>",
              },
            ],
            files: null,
          },
          theme: { name: "clean-one", variables: {} },
        }),
      });
      return response.status;
    }, mount);
    assert.equal(second, 200);
    pages = await pagesOf("has-about");
    assert.deepEqual(
      pages.filter((page) => /^about/i.test(page.title)).map((p) => p.title),
      ["About me"],
    );
  } finally {
    server.setApi(null);
    restoreFetch();
    for (const name of Object.keys(oauthEnv)) {
      delete process.env[name];
    }
  }
});

test("the code editor finds its files (it loads them from inside a frame)", async () => {
  const page = await browser.newPage();
  const missing = [];
  page.on("response", (response) => {
    if (response.status() >= 400) {
      missing.push(response.status() + " " + response.url());
    }
  });
  page.on("requestfailed", (request) => {
    missing.push("failed " + request.url());
  });
  await page.goto(new URL(mount + "_sites/" + SITE + "/", server.url).href, {
    waitUntil: "load",
  });
  const siteFrame = page.frames().find((f) => f !== page.mainFrame());
  await siteFrame.waitForFunction(
    () => document.querySelector("haxcms-site-builder"),
    { timeout: 30000 },
  );
  const editor = await siteFrame.evaluate(async () => {
    await import(
      new URL(
        "build/es6/node_modules/@haxtheweb/code-editor/code-editor.js",
        document.baseURI,
      ).href
    );
    const element = document.createElement("code-editor");
    document.body.appendChild(element);
    const started = Date.now();
    // monaco is there once its frame has built an editor
    while (Date.now() - started < 30000) {
      const inner =
        element.shadowRoot &&
        element.shadowRoot.querySelector("monaco-element");
      const iframe =
        inner && inner.shadowRoot && inner.shadowRoot.querySelector("iframe");
      if (iframe && iframe.contentWindow && iframe.contentWindow.monaco) {
        return { ready: true, libPath: element.libPath };
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return { ready: false, libPath: element.libPath, base: document.baseURI };
  });
  // what went wrong while the page was open; closing it cancels requests
  // monaco is still making in the background (its language workers), and a
  // cancelled request is not a missing file
  const seen = missing.slice();
  await page.close();
  const detail = JSON.stringify(editor) + "\n" + seen.join("\n");
  assert.equal(editor.ready, true, detail);
  assert.deepEqual(
    seen.filter((entry) => /monaco/.test(entry)),
    [],
  );
});

// what the goggles' packBundle (webcomponents haxcms-goggles-report.js) makes
function packReplay(bundle) {
  return (
    "z." +
    zlib
      .deflateRawSync(Buffer.from(JSON.stringify(bundle)))
      .toString("base64url")
  );
}

test("a goggles replay link opens a scratch site, never the person's sites", async () => {
  const packed = packReplay({
    v: 1,
    scope: "page",
    tag: "replay-target",
    path: [{ tag: "replay-target", n: 0 }],
    mark: [1],
    html: '<p>before</p><div id="replayed"><strong>the reported block</strong></div><img src="data:image/svg+xml,%3Csvg%3E%3C/svg%3E" data-goggles-placeholder="png" alt="">',
    swapped: ["png"],
    theme: "clean-one",
    unexpected: "dropped",
  });
  const page = await browser.newPage();
  await page.goto(server.url + "#replay=" + packed, { waitUntil: "load" });
  await page.waitForFunction(
    () =>
      ["ready", "error"].includes(document.getElementById("dot").dataset.state),
    { timeout: 90000 },
  );
  // read once: the bundle is taken out of the address
  assert.equal(new URL(page.url()).hash, "");
  // nothing saved, whatever the person used last time
  assert.match(
    await page.$eval("#storage-text", (el) => el.textContent),
    /Not being saved: this is a goggles replay/,
  );
  let replayFrame = null;
  for (let i = 0; i < 120 && !replayFrame; i++) {
    replayFrame = page
      .frames()
      .find((f) => /\/_sites\/goggles-replay\//.test(f.url()));
    if (!replayFrame) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  assert.ok(replayFrame, "the replayed page opens in the frame");
  const opened = new URL(replayFrame.url());
  assert.equal(opened.searchParams.get("goggles"), "code");
  assert.equal(opened.searchParams.get("goggles-at"), "1");
  // the content went in through HAXcms (sanitized like any page) and shows
  await replayFrame.waitForFunction(
    () => {
      const strong = Array.from(document.querySelectorAll("strong")).find(
        (el) => el.textContent === "the reported block",
      );
      return !!strong;
    },
    { timeout: 30000 },
  );
  // the scratch HAXcms has only the replay: the person's sites are not there
  const sites = await replayFrame.evaluate(async () => {
    const session = await fetch("../../system/api/v1/session/connection-test");
    const granted = await session.json();
    const response = await fetch("../../system/api/v1/sites", {
      headers: {
        authorization: "Bearer " + granted.jwt,
        "x-haxcms-user-token": granted.userToken,
      },
    });
    return response.status + " " + JSON.stringify(await response.json());
  });
  assert.match(sites, /^200 /);
  assert.match(sites, /goggles-replay/);
  assert.ok(
    !sites.includes('"' + SITE + '"'),
    "the person's site is not loaded",
  );
  await page.close();
});

test("a damaged replay link says so and opens the dashboard", async () => {
  const page = await browser.newPage();
  await page.goto(server.url + "#replay=x.<script>", { waitUntil: "load" });
  await page.waitForFunction(
    () =>
      ["ready", "error"].includes(document.getElementById("dot").dataset.state),
    { timeout: 90000 },
  );
  await page.waitForFunction(
    () => /replay could not be opened/.test(document.body.textContent),
    { timeout: 30000 },
  );
  assert.equal(new URL(page.url()).hash, "");
  await page.close();
});

test("a remembered folder whose permission never answers does not stop start-up", async () => {
  // Chrome can leave queryPermission() on a remembered folder pending for
  // good; start-up has to carry on without that folder and offer it again
  const folderStore = (put) =>
    host.evaluate(async (put) => {
      const handle = put
        ? await (
            await navigator.storage.getDirectory()
          ).getDirectoryHandle("remembered-folder", { create: true })
        : null;
      await new Promise((resolve, reject) => {
        const open = indexedDB.open("haxcms-browser", 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const transaction = open.result.transaction("handles", "readwrite");
          const store = transaction.objectStore("handles");
          if (handle) {
            store.put(handle, "folder");
          } else {
            store.delete("folder");
          }
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      });
    }, put);
  await folderStore(true);
  const page = await browser.newPage();
  try {
    await page.evaluateOnNewDocument(() => {
      globalThis.FileSystemHandle.prototype.queryPermission = () =>
        new Promise(() => {});
    });
    await page.goto(server.url, { waitUntil: "load" });
    await page.waitForFunction(
      () =>
        ["ready", "error"].includes(
          document.getElementById("dot").dataset.state,
        ),
      { timeout: 90000 },
    );
    const state = await page.evaluate(() => ({
      dot: document.getElementById("dot").dataset.state,
      reopen: document.getElementById("reopen-button").hidden
        ? ""
        : document.getElementById("reopen-button").textContent,
      frame: !document.getElementById("app").hidden,
    }));
    assert.deepEqual(state, {
      dot: "ready",
      reopen: 'Reopen folder "remembered-folder"',
      frame: true,
    });
  } finally {
    await page.close();
    await folderStore(false);
  }
});

test("nothing HAXcms asks for reaches the web server", () => {
  // every HAXcms page and API request is answered in the browser; the static
  // server only ever sees the host page's files and the front-end build
  const relayed = server.requests.filter((r) =>
    /\/haxcms-browser\/app\//.test(r),
  );
  assert.deepEqual(relayed, []);
  assert.deepEqual(escaped, []);
});
