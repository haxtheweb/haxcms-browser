// Open in HAX (haxtheweb/issues#3405): a generator on another website opens
// this site with ?handoff=1 and hands it a HAXcms site zip, tab to tab. A
// stand-in generator page is served from a second origin and uses the real
// open-in-hax.js from the site, so this drives the whole contract: ready,
// offer, the consent dialog, payload, import through HAXcms, result.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { startPagesServer } from "./helpers/pages-server.mjs";
import { zipStored } from "./helpers/site-zip.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let out;
let server;
let generatorServer;
let generatorUrl;
let browser;

const SITE_JSON = {
  title: "My 90s page",
  description: "Under construction",
  metadata: {
    site: { name: "my-90s-page" },
    // a theme only the site's own custom build has
    theme: {
      element: "custom-geocities-theme",
      path: "./custom/build/custom.es6.js",
    },
  },
  items: [
    {
      id: "item-home",
      title: "Welcome",
      slug: "welcome",
      location: "pages/home/index.html",
      parent: null,
      indent: 0,
      order: 0,
    },
  ],
};

function siteZip(more = {}) {
  return zipStored({
    ...more,
    "my-90s-page/site.json": JSON.stringify(SITE_JSON),
    "my-90s-page/pages/home/index.html":
      "<p>Welcome to my homepage</p><script>alert(1)</script>",
    "my-90s-page/custom/build/custom.es6.js":
      "export const geocities = 'under construction';",
    // an empty file, as generators and static builds make (.nojekyll): it
    // made haxcms-nodejs refuse the whole zip (haxtheweb/issues#3426)
    "my-90s-page/.nojekyll": "",
  });
}

// The generator's supplier definition (https://github.com/haxtheweb/kit-schema)
const KIT_SUPPLIER = {
  kitSupplier: 1,
  identity: {
    name: "Fixture generator",
    machineName: "fixture.example",
    owner: "Fixture Maker",
    // not https: never shown
    icon: "http://127.0.0.1/logo.svg",
  },
  capabilities: {
    buildsInBrowser: { available: true },
    customCode: { available: true },
    plugins: { available: true },
    choices: { available: true },
  },
  cost: "free",
  kits: [
    {
      id: "homepage",
      name: "1990s homepage",
      description: "A <b>homepage</b> from the old web.",
      kind: "hosted",
      url: "https://fixture.example/",
      includes: { theme: "custom", customCode: true, choices: true },
    },
    {
      // a Kit that asks for plugins (haxtheweb/issues#3521): two Make has,
      // one it has that no site can turn on, one it doesn't have, and one id
      // kit-schema doesn't allow
      id: "with-plugins",
      name: "Front matter course",
      kind: "hosted",
      url: "https://fixture.example/",
      includes: {
        plugins: [
          "network-bar",
          "glossary",
          "import-frontmatter",
          "not-shipped",
          "Bad Id",
        ],
      },
    },
  ],
};

// The generator page: an <open-in-hax> button, and a raw sender that keeps
// to the protocol but lies about the size, to check the receiver's limits.
function generatorPage(siteUrl) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Fixture generator</title></head>
<body>
<open-in-hax site-title="My 90s page" generator="Fixture generator"></open-in-hax>
<script type="module">
  import { openInHax } from ${JSON.stringify(siteUrl + "open-in-hax.js")};
  // the import rules, from the same site (haxtheweb/issues#3426)
  import ${JSON.stringify(siteUrl + "hax-site-check.js")};
  globalThis.results = [];
  globalThis.openInHax = openInHax;
  document.addEventListener("open-in-hax-result", (e) => results.push(e.detail));
  // a site the test sets (base64), held back until release() when asked
  let release;
  globalThis.hold = () => new Promise((resolve) => (release = resolve));
  globalThis.release = () => release();
  // what the Kit test sends: this origin's own supplier definition, or
  // (borrowed) one on another origin, which HAX must ignore
  globalThis.kitHandoff = (base64, borrowed, kitId) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return openInHax({
      title: "My 90s page",
      generator: "Fixture generator",
      getSite: async () => new Blob([bytes], { type: "application/zip" }),
      kit: {
        supplier: borrowed
          ? ${JSON.stringify(siteUrl)} + "kit-suppliers.json"
          : location.origin + "/.well-known/kit-supplier.json",
        id: kitId || "homepage",
      },
    }).then((r) => results.push(r));
  };
  // a remix offer: the lineage the test gives, its last entry's source on
  // this origin unless borrowed
  globalThis.lineageHandoff = (base64, lineage, borrowed) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const entries = JSON.parse(JSON.stringify(lineage));
    entries[entries.length - 1].source = borrowed
      ? "https://elsewhere.example/site/"
      : location.origin + "/my-remix/";
    return openInHax({
      title: "My 90s page",
      generator: "Fixture generator",
      getSite: async () => new Blob([bytes], { type: "application/zip" }),
      lineage: entries,
    }).then((r) => results.push(r));
  };
  globalThis.useSite = (base64, held) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    document.querySelector("open-in-hax").getSite = async () => {
      if (held) {
        await held;
      }
      return new Blob([bytes], { type: "application/zip" });
    };
  };
  // the protocol by hand: offer says offerSize, payload sends size bytes
  globalThis.rawHandoff = (offerSize, size) => {
    const target = new URL(${JSON.stringify(siteUrl + "?handoff=1")});
    const tab = open(target.href, "_blank");
    const msg = (type, fields) =>
      Object.assign({ protocol: "hax-handoff", version: 1, type }, fields);
    addEventListener("message", (event) => {
      if (event.source !== tab || event.origin !== target.origin) return;
      const data = event.data;
      if (data.type === "ready") {
        tab.postMessage(
          msg("offer", { generator: { name: "Raw" }, title: "Raw site", format: "haxcms-zip", size: offerSize }),
          target.origin,
        );
      } else if (data.type === "consent" && data.allowed) {
        tab.postMessage(msg("payload", { data: new Blob([new Uint8Array(size)]) }), target.origin);
      } else if (data.type === "result") {
        results.push({ ok: data.ok, name: data.name, error: data.error });
      }
    });
  };
</script>
</body></html>`;
}

before(async () => {
  if (!fs.existsSync(path.join(root, "dist", "haxcms-worker.js"))) {
    const built = spawnSync(process.execPath, ["scripts/build.mjs"], {
      cwd: root,
      stdio: "inherit",
    });
    assert.equal(built.status, 0, "build failed");
  }
  out = fs.mkdtempSync(path.join(os.tmpdir(), "haxcms-browser-handoff-"));
  const assembled = spawnSync(
    process.execPath,
    ["scripts/build-site.mjs", "--out", out, "--link"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(assembled.status, 0, assembled.stderr);
  server = await startPagesServer(out, "haxcms-browser");
  // the generator: another origin (another port)
  const page = generatorPage(server.url);
  generatorServer = http.createServer((req, res) => {
    if (req.url === "/.well-known/kit-supplier.json") {
      res.setHeader("content-type", "application/json");
      res.setHeader("access-control-allow-origin", "*");
      res.end(JSON.stringify(KIT_SUPPLIER));
      return;
    }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(page);
  });
  await new Promise((resolve) =>
    generatorServer.listen(0, "127.0.0.1", resolve),
  );
  generatorUrl = "http://127.0.0.1:" + generatorServer.address().port + "/";
  assert.notEqual(new URL(generatorUrl).origin, new URL(server.url).origin);
  browser = await puppeteer.launch({
    executablePath:
      process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
    timeout: 120000,
    defaultViewport: { width: 1280, height: 800 },
  });
});

after(async () => {
  if (browser) {
    await browser.close();
  }
  if (server) {
    server.close();
  }
  if (generatorServer) {
    generatorServer.close();
  }
  if (out) {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

// open the generator, start a handoff with start(page), and resolve the tab
// it opened
async function startHandoff(start) {
  const generator = await browser.newPage();
  await generator.goto(generatorUrl, { waitUntil: "load" });
  await generator.waitForFunction(() => !!globalThis.useSite);
  const opened = browser.waitForTarget(
    (target) => target.opener() === generator.target(),
    { timeout: 30000 },
  );
  await start(generator);
  const tab = await (await opened).page();
  return { generator, tab };
}

async function result(generator) {
  // the generator is a background tab, where animation frames do not run,
  // so this polls on a timer
  await generator.waitForFunction(() => globalThis.results.length > 0, {
    timeout: 120000,
    polling: 200,
  });
  return generator.evaluate(() => globalThis.results[0]);
}

function consentShown(tab) {
  return tab.waitForFunction(
    () => document.getElementById("handoff").open === true,
    { timeout: 30000 },
  );
}

test("a site sent from another website opens in HAX once the person allows it", async () => {
  const zip = siteZip().toString("base64");
  const { generator, tab } = await startHandoff(async (page) => {
    await page.evaluate((b64) => globalThis.useSite(b64), zip);
    await page.click("open-in-hax");
  });
  try {
    await consentShown(tab);
    const asked = await tab.evaluate(() => ({
      from: document.getElementById("handoff-from").textContent,
      site: document.getElementById("handoff-site").textContent,
      details: document.getElementById("handoff-details").textContent,
      // ?handoff is taken out of the address once read
      search: globalThis.location.search,
    }));
    // the browser's origin, not the sender's claim, names the sender
    assert.equal(asked.from, new URL(generatorUrl).host);
    assert.equal(asked.site, "My 90s page");
    assert.match(asked.details, /It says it comes from Fixture generator/);
    assert.equal(asked.search, "");
    await tab.click("#handoff-allow");
    const done = await result(generator);
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.ok(done.name);
    // the site opens in the editor's frame
    await tab.waitForFunction(
      (name) => {
        const app = document.getElementById("app");
        return (
          app.contentWindow &&
          app.contentWindow.location.pathname.indexOf(
            "/_sites/" + encodeURIComponent(name) + "/",
          ) !== -1
        );
      },
      { timeout: 60000 },
      done.name,
    );
    const saved = await tab.evaluate(async (name) => {
      const app = document.getElementById("app").contentWindow;
      const base = new URL(
        "_sites/" + encodeURIComponent(name) + "/",
        app.location.href.split("/_sites/")[0] + "/",
      );
      const site = await (await app.fetch(new URL("site.json", base))).json();
      const page = await (
        await app.fetch(new URL(site.items[0].location, base))
      ).text();
      const custom = await (
        await app.fetch(new URL("custom/build/custom.es6.js", base))
      ).text();
      return {
        title: site.items[0].title,
        page,
        custom,
        theme: site.metadata.theme,
        siteTitle: site.title,
      };
    }, done.name);
    assert.equal(saved.title, "Welcome");
    assert.match(saved.page, /Welcome to my homepage/);
    // sanitized like any import
    assert.doesNotMatch(saved.page, /<script/);
    // the site's own code came with it (on in the browser)
    assert.match(saved.custom, /under construction/);
    // and its theme is the one selected, not the default
    assert.equal(saved.theme.element, "custom-geocities-theme");
    assert.equal(saved.theme.path, "./custom/build/custom.es6.js");
    // the site keeps its title, not its folder name
    assert.equal(saved.siteTitle, "My 90s page");
  } finally {
    await tab.close();
    await generator.close();
  }
});

test("only the opener can offer, and declining sends nothing and opens the start screen", async () => {
  const zip = siteZip().toString("base64");
  const { generator, tab } = await startHandoff(async (page) => {
    await page.evaluate(
      (b64) => globalThis.useSite(b64, globalThis.hold()),
      zip,
    );
    await page.click("open-in-hax");
  });
  try {
    await tab.waitForFunction(() => document.readyState === "complete");
    // an offer from a window that did not open this tab is ignored
    await tab.evaluate(() =>
      globalThis.postMessage(
        {
          protocol: "hax-handoff",
          version: 1,
          type: "offer",
          title: "Not from the opener",
          format: "haxcms-zip",
          size: 10,
        },
        "*",
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(
      await tab.evaluate(() => document.getElementById("handoff").open),
      false,
    );
    await generator.evaluate(() => globalThis.release());
    await consentShown(tab);
    await tab.click("#handoff-decline");
    assert.deepEqual(await result(generator), {
      ok: false,
      error: "declined",
    });
    assert.equal(
      await tab.evaluate(() => document.getElementById("handoff").open),
      false,
    );
  } finally {
    await tab.close();
    await generator.close();
  }
});

test("a generator checks a site with the importer's rules from this site", async () => {
  const generator = await browser.newPage();
  try {
    await generator.goto(generatorUrl, { waitUntil: "load" });
    await generator.waitForFunction(() => !!globalThis.HAXSiteCheck);
    const checked = await generator.evaluate((siteJson) => {
      const check = globalThis.HAXSiteCheck;
      const good = check.checkHaxSite({
        siteJson: JSON.stringify(siteJson),
        files: [
          "my-90s-page/site.json",
          "my-90s-page/pages/home/index.html",
          "my-90s-page/.nojekyll",
        ],
        zipBytes: 2000,
      });
      const bad = check.checkHaxSite({
        siteJson: Object.assign({}, siteJson, {
          title: 7,
          items: [{ id: "bad id", location: "../x.html" }],
        }),
      });
      return {
        good: good.ok,
        goodProblems: good.problems.length,
        bad: bad.ok,
        badCodes: bad.problems.map((p) => p.code),
        version: good.version,
      };
    }, SITE_JSON);
    assert.equal(checked.good, true);
    assert.equal(checked.goodProblems, 0);
    assert.equal(checked.bad, false);
    assert.deepEqual(checked.badCodes, [
      "SITE_TITLE",
      "ITEM_ID",
      "ITEM_LOCATION",
    ]);
    assert.ok(checked.version);
  } finally {
    await generator.close();
  }
});

test("a payload bigger than its offer is refused", async () => {
  const { generator, tab } = await startHandoff((page) =>
    page.evaluate(() => globalThis.rawHandoff(10, 5000)),
  );
  try {
    await consentShown(tab);
    await tab.click("#handoff-allow");
    const done = await result(generator);
    assert.equal(done.ok, false);
    assert.equal(done.error, "too-large");
  } finally {
    await tab.close();
    await generator.close();
  }
});

test("something that is not a site zip is refused after it arrives", async () => {
  const notZip = Buffer.from("hello, not a zip").toString("base64");
  const { generator, tab } = await startHandoff(async (page) => {
    await page.evaluate((b64) => globalThis.useSite(b64), notZip);
    await page.click("open-in-hax");
  });
  try {
    await consentShown(tab);
    await tab.click("#handoff-allow");
    const done = await result(generator);
    assert.equal(done.ok, false);
    assert.equal(done.error, "not-a-zip");
  } finally {
    await tab.close();
    await generator.close();
  }
});

test("a site from a Kit shows its supplier, what the Kit does and whether it is certified", async () => {
  const zip = siteZip().toString("base64");
  // certify the fixture's origin for this run (the list is served from the
  // built site; a linked file is replaced, never written through)
  const listFile = path.join(out, "kit-suppliers.json");
  fs.rmSync(listFile, { force: true });
  fs.writeFileSync(
    listFile,
    JSON.stringify({
      certifiedBy: "hax.cloud",
      suppliers: [
        {
          machineName: "fixture.example",
          origin: new URL(generatorUrl).origin,
        },
      ],
    }),
  );
  for (const [borrowed, expected] of [
    [false, "certified"],
    [true, "ignored"],
  ]) {
    const { generator, tab } = await startHandoff(async (page) => {
      await page.evaluate(
        (b64, b) => {
          globalThis.pending = globalThis.kitHandoff(b64, b);
        },
        zip,
        borrowed,
      );
    });
    try {
      await consentShown(tab);
      const kit = await tab.evaluate(() => {
        const box = document.getElementById("handoff-kit");
        return {
          hidden: box.hidden,
          text: box.innerText,
          html: box.innerHTML,
          images: box.querySelectorAll("img").length,
        };
      });
      if (expected === "ignored") {
        // a supplier on another origin can't lend its name
        assert.equal(kit.hidden, true);
      } else {
        assert.equal(kit.hidden, false);
        assert.match(kit.text, /1990s homepage Kit/);
        assert.match(kit.text, /From Fixture generator, made by Fixture Maker/);
        assert.match(kit.text, /Built in your browser/);
        assert.match(kit.text, /Asked you questions/);
        assert.match(kit.text, /Carries its own code/);
        assert.match(kit.text, /Certified by hax\.cloud/);
        assert.match(kit.text, /comes with its own code/);
        // shown as text, never as markup, and no logo that isn't https
        assert.match(kit.text, /A <b>homepage<\/b> from the old web\./);
        assert.equal(kit.images, 0);
      }
      await tab.click("#handoff-decline");
      const done = await result(generator);
      assert.equal(done.error, "declined");
    } finally {
      await tab.close();
      await generator.close();
    }
  }
});

// haxtheweb/issues#3521: a Kit's plugins are offered checked, the checked
// ones are turned on for the new site, and one that can't be says why first
test("a Kit's plugins are offered checked, turned on when Make has them, and held with the reason when it can't", async () => {
  const zip = siteZip().toString("base64");
  const { generator, tab } = await startHandoff(async (page) => {
    await page.evaluate((b64) => {
      globalThis.pending = globalThis.kitHandoff(b64, false, "with-plugins");
    }, zip);
  });
  try {
    await consentShown(tab);
    // once HAXcms runs it says what each one is and which can't turn on
    await tab.waitForFunction(
      () =>
        /checked ones/.test(
          document.querySelector('#handoff-kit .kit-plugins [role="status"]')
            .textContent,
        ),
      { timeout: 60000 },
    );
    const offered = await tab.evaluate(() => {
      const box = document.getElementById("handoff-kit");
      return {
        text: box.innerText,
        boxes: Array.from(box.querySelectorAll('input[name="kit-plugin"]')).map(
          (input) => ({
            id: input.value,
            checked: input.checked,
            held: input.disabled,
            about: input.getAttribute("aria-describedby")
              ? document.getElementById(input.getAttribute("aria-describedby"))
                  .textContent
              : "",
          }),
        ),
        labelled: Array.from(
          box.querySelectorAll('input[name="kit-plugin"]'),
        ).every((input) => !!input.closest("label")),
      };
    });
    assert.match(offered.text, /Turns on plugins/);
    assert.match(offered.text, /Turn on these plugins for the site/);
    assert.match(offered.text, /Network bar/i, "named by its title");
    // only ids kit-schema allows, checked unless it can't turn on here
    assert.deepEqual(
      offered.boxes.map((b) => [b.id, b.checked, b.held]),
      [
        ["network-bar", true, false],
        ["glossary", true, false],
        ["import-frontmatter", false, true],
        ["not-shipped", false, true],
      ],
    );
    assert.match(offered.boxes[2].about, /isn't turned on site by site/);
    assert.match(offered.boxes[3].about, /Make doesn't have it/);
    assert.equal(offered.labelled, true);
    // the dialog with its checkboxes passes axe (WCAG 2.0 to 2.2 A and AA,
    // target size included), light and dark, desktop and phone width
    const axeSource = fs.readFileSync(
      createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
      "utf8",
    );
    await tab.addScriptTag({ content: axeSource });
    for (const scheme of ["light", "dark"]) {
      for (const width of [1280, 390]) {
        await tab.emulateMediaFeatures([
          { name: "prefers-color-scheme", value: scheme },
        ]);
        await tab.setViewport({ width, height: 900 });
        const found = await tab.evaluate(async () => {
          const results = await globalThis.axe.run(
            document.getElementById("handoff"),
            {
              runOnly: {
                type: "tag",
                values: [
                  "wcag2a",
                  "wcag2aa",
                  "wcag21a",
                  "wcag21aa",
                  "wcag22aa",
                ],
              },
            },
          );
          return results.violations.map((v) => v.id + ": " + v.help);
        });
        assert.deepEqual(found, [], scheme + " at " + width + "px");
        // nothing in the dialog runs sideways off a phone
        const sideways = await tab.evaluate(() => {
          const dialog = document.getElementById("handoff");
          return dialog.scrollWidth > dialog.clientWidth + 1;
        });
        assert.equal(sideways, false, scheme + " at " + width + "px");
      }
    }
    await tab.emulateMediaFeatures([]);
    await tab.click("#handoff-allow");
    const done = await result(generator);
    assert.equal(done.ok, true, JSON.stringify(done));
    // the checked ones are on in the new site, and nothing is left to report
    const enabled = await tab.evaluate(async () => {
      for (let i = 0; i < 120; i++) {
        const frame = document.querySelector("iframe");
        const at = frame && frame.contentWindow.location.pathname;
        const site = /_sites\/[^/]+/.exec(at || "");
        if (site) {
          return { note: document.getElementById("note").textContent };
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return null;
    });
    assert.ok(enabled, "the new site opened");
    assert.doesNotMatch(enabled.note, /are not on/);
  } finally {
    await tab.close();
    await generator.close();
  }
});

// haxtheweb/issues#3563: a site carries the plugins it had on. Opening it
// turns none on by itself; the person is asked once it is made
const HAD_ON = {
  "my-90s-page/_config/plugins/enabled.json": JSON.stringify({
    schemaVersion: 1,
    enabled: ["glossary", "network-bar", "not-shipped"],
  }),
};

/** which plugins the site open in the tab has on for itself */
function siteHasOn(tab) {
  return tab.evaluate(async () => {
    const inner = document.getElementById("app").contentWindow;
    const s = inner.appSettings;
    const answer = await inner.fetch("x/api/v1/plugins", {
      headers: {
        authorization: "Bearer " + s.jwt,
        "x-haxcms-site-token": s.siteToken,
      },
    });
    return (await answer.json()).data
      .filter((entry) => entry.scope === "site")
      .map((entry) => entry.id)
      .sort();
  });
}

function siteOpen(tab) {
  return tab.waitForFunction(
    () => {
      const inner = document.getElementById("app").contentWindow;
      return (
        /_sites\/[^/]+\/$/.test(inner.location.pathname) &&
        !!(inner.appSettings && inner.appSettings.siteToken)
      );
    },
    { timeout: 60000 },
  );
}

for (const keep of [true, false]) {
  test(`a site that had plugins on: asked once it is made, and ${keep ? "only the ones kept are on" : "Escape turns none on"}`, async () => {
    const zip = siteZip(HAD_ON).toString("base64");
    const { generator, tab } = await startHandoff(async (page) => {
      await page.evaluate((b64) => globalThis.useSite(b64), zip);
      await page.click("open-in-hax");
    });
    try {
      await consentShown(tab);
      await tab.click("#handoff-allow");
      // the sender hears the site was made; it doesn't wait for the answer
      assert.equal((await result(generator)).ok, true);
      await tab.waitForFunction(
        () => document.getElementById("site-plugins").open,
        { timeout: 60000 },
      );
      const asked = await tab.evaluate(() =>
        Array.from(
          document.querySelectorAll('#site-plugins input[name="kit-plugin"]'),
          (input) => [input.value, input.checked, input.disabled],
        ),
      );
      assert.deepEqual(asked, [
        ["glossary", true, false],
        ["network-bar", true, false],
        ["not-shipped", false, true],
      ]);
      if (keep) {
        const axeSource = fs.readFileSync(
          createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
          "utf8",
        );
        await tab.addScriptTag({ content: axeSource });
        for (const scheme of ["light", "dark"]) {
          for (const width of [1280, 390]) {
            await tab.emulateMediaFeatures([
              { name: "prefers-color-scheme", value: scheme },
            ]);
            await tab.setViewport({ width, height: 900 });
            const found = await tab.evaluate(async () => {
              const dialog = document.getElementById("site-plugins");
              const results = await globalThis.axe.run(dialog, {
                runOnly: {
                  type: "tag",
                  values: [
                    "wcag2a",
                    "wcag2aa",
                    "wcag21a",
                    "wcag21aa",
                    "wcag22aa",
                  ],
                },
              });
              return {
                problems: results.violations.map((v) => v.id + ": " + v.help),
                sideways: dialog.scrollWidth > dialog.clientWidth + 1,
              };
            });
            assert.deepEqual(
              found,
              { problems: [], sideways: false },
              scheme + " at " + width + "px",
            );
          }
        }
        await tab.emulateMediaFeatures([]);
        if (process.env.HAX_SHOTS) {
          await tab.screenshot({ path: process.env.HAX_SHOTS + "/ask.png" });
        }
        await tab.click('#site-plugins input[value="network-bar"]');
        await tab.click("#site-plugins-on");
      } else {
        await tab.keyboard.press("Escape");
      }
      await siteOpen(tab);
      assert.deepEqual(await siteHasOn(tab), keep ? ["glossary"] : []);
    } finally {
      await tab.close();
      await generator.close();
    }
  });
}

test("a Kit whose supplier doesn't say its Kits can ask for plugins offers none", async () => {
  const zip = siteZip().toString("base64");
  const saved = KIT_SUPPLIER.capabilities.plugins;
  KIT_SUPPLIER.capabilities.plugins = { available: false };
  const { generator, tab } = await startHandoff(async (page) => {
    await page.evaluate((b64) => {
      globalThis.pending = globalThis.kitHandoff(b64, false, "with-plugins");
    }, zip);
  });
  try {
    await consentShown(tab);
    const count = await tab.evaluate(
      () =>
        document
          .getElementById("handoff-kit")
          .querySelectorAll('input[name="kit-plugin"]').length,
    );
    assert.equal(count, 0);
    await tab.click("#handoff-decline");
    assert.equal((await result(generator)).error, "declined");
  } finally {
    KIT_SUPPLIER.capabilities.plugins = saved;
    await tab.close();
    await generator.close();
  }
});

// Lineage (haxtheweb/issues#2743, kit-schema SPEC.md "Lineage")
const ORIGINAL = {
  title: "Intro to the Web",
  source: "https://course.example.edu/intro-to-the-web/",
  author: { name: "Example University", url: "https://example.edu/" },
  license: {
    id: "CC-BY-SA-4.0",
    url: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
  modified: false,
  date: "2026-09-01",
};
const REMIX = {
  title: "My 90s page",
  source: "(set by the sender)",
  author: { name: "A <b>Teacher</b>" },
  license: {
    id: "CC-BY-SA-4.0",
    url: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
  modified: true,
  date: "2026-12-01",
};

// the site zip with what its _config kept: a footer region and the lineage
// it arrived with
function remixZip() {
  return zipStored({
    "my-90s-page/site.json": JSON.stringify(SITE_JSON),
    "my-90s-page/pages/home/index.html": "<p>Welcome to my homepage</p>",
    "my-90s-page/_config/entities/regions.json": JSON.stringify({
      items: [
        {
          id: "r-footer",
          title: "r-footer",
          order: 0,
          location: "regions/r-footer.html",
          metadata: {
            region: "footerPrimary",
            visibility: "everywhere",
            page: null,
          },
        },
      ],
    }),
    "my-90s-page/_config/regions/r-footer.html": "<p>Made with love</p>",
    "my-90s-page/_config/lineage.json": JSON.stringify({
      entries: [ORIGINAL],
    }),
  });
}

// a file of a saved site, read from where this tab keeps its sites (the
// browser's private file system, written after every request), since a
// site's _config is never served over the web
async function siteFile(tab, name, file) {
  return tab.evaluate(
    async (siteName, relative) => {
      const want = "/" + siteName + "/" + relative;
      async function find(dir, at, depth) {
        for await (const [entry, handle] of dir.entries()) {
          const here = at + "/" + entry;
          if (handle.kind === "file" && here.endsWith(want)) {
            return (await handle.getFile()).text();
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
      // saved after the request that made the site; give it a moment
      for (let i = 0; i < 40; i++) {
        const found = await find(await navigator.storage.getDirectory(), "", 0);
        if (found !== null) {
          return found;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return null;
    },
    name,
    file,
  );
}

test("a remix shows who made it and its ShareAlike license, and keeps its lineage and site config", async () => {
  const zip = remixZip().toString("base64");
  const { generator, tab } = await startHandoff(async (page) => {
    await page.evaluate(
      (b64, lineage) => {
        globalThis.pending = globalThis.lineageHandoff(b64, lineage, false);
      },
      zip,
      [ORIGINAL, REMIX],
    );
  });
  try {
    await consentShown(tab);
    const shown = await tab.evaluate(() => {
      const box = document.getElementById("handoff-lineage");
      const link = box.querySelector("a");
      return {
        hidden: box.hidden,
        text: box.innerText,
        bold: box.querySelectorAll("b").length,
        href: link && link.getAttribute("href"),
        rel: link && link.rel,
      };
    });
    assert.equal(shown.hidden, false);
    // the last entry's author and license, as text
    assert.match(
      shown.text,
      /Made by A <b>Teacher<\/b>, licensed CC-BY-SA-4\.0\./,
    );
    assert.equal(shown.bold, 0);
    assert.equal(shown.href, "https://creativecommons.org/licenses/by-sa/4.0/");
    assert.match(shown.rel, /license/);
    assert.match(shown.text, /ShareAlike/);
    await tab.click("#handoff-allow");
    const done = await result(generator);
    assert.equal(done.ok, true, JSON.stringify(done));
    await tab.waitForFunction(
      () => {
        const app = document.getElementById("app");
        return (
          app.contentWindow &&
          app.contentWindow.location.pathname.indexOf("/_sites/") !== -1
        );
      },
      { timeout: 60000 },
    );
    // the offer's lineage extends the zip's, so it is the one kept
    const lineage = JSON.parse(
      await siteFile(tab, done.name, "_config/lineage.json"),
    );
    assert.equal(lineage.entries.length, 2);
    assert.deepEqual(lineage.entries[0], ORIGINAL);
    assert.equal(lineage.entries[1].author.name, "A <b>Teacher</b>");
    assert.equal(
      new URL(lineage.entries[1].source).origin,
      new URL(generatorUrl).origin,
    );
    // the zip's region came along
    const footer = await siteFile(
      tab,
      done.name,
      "_config/regions/r-footer.html",
    );
    assert.match(String(footer), /Made with love/);
  } finally {
    await tab.close();
    await generator.close();
  }
});

test("a remix whose license allows no derivatives is refused before anyone is asked", async () => {
  const zip = remixZip().toString("base64");
  const nd = Object.assign({}, REMIX, {
    license: {
      id: "CC-BY-ND-4.0",
      url: "https://creativecommons.org/licenses/by-nd/4.0/",
    },
  });
  const { generator, tab } = await startHandoff(async (page) => {
    await page.evaluate(
      (b64, lineage) => {
        globalThis.pending = globalThis.lineageHandoff(b64, lineage, false);
      },
      zip,
      [ORIGINAL, nd],
    );
  });
  try {
    const done = await result(generator);
    assert.equal(done.ok, false);
    assert.equal(done.error, "license-forbids-remix");
    assert.equal(
      await tab.evaluate(() => document.getElementById("handoff").open),
      false,
    );
  } finally {
    await tab.close();
    await generator.close();
  }
});

test("a lineage whose last entry is on another origin is ignored", async () => {
  const zip = remixZip().toString("base64");
  const { generator, tab } = await startHandoff(async (page) => {
    await page.evaluate(
      (b64, lineage) => {
        globalThis.pending = globalThis.lineageHandoff(b64, lineage, true);
      },
      zip,
      [ORIGINAL, REMIX],
    );
  });
  try {
    await consentShown(tab);
    assert.equal(
      await tab.evaluate(
        () => document.getElementById("handoff-lineage").hidden,
      ),
      true,
    );
    await tab.click("#handoff-decline");
    assert.equal((await result(generator)).error, "declined");
  } finally {
    await tab.close();
    await generator.close();
  }
});
