/**
 * The store pictures for Remix in Make (haxtheweb/issues#3551), taken from
 * the real thing: the extension as built, a published HAX site made from
 * haxcms-nodejs's own site boilerplate and front end (a short open course,
 * CC BY-SA), and this repository's Make. Writes extension/store/images/:
 *
 *   web-*.png        1280x800, Chrome Web Store, Edge Add-ons, Opera, AMO
 *   promo-small.png  440x280 small promo tile
 *   promo-marquee.png 1400x560 marquee promo tile
 *   mac-*.jpg        2880x1800, App Store (Mac)
 *   iphone-*.jpg     1320x2868, App Store (iPhone 6.9")
 *   ipad-*.jpg       2064x2752, App Store (iPad 13")
 *
 *   npm run build && npm run build:extension
 *   HAXCMS_NODEJS_SRC=... node scripts/extension-store-assets.mjs
 *
 * Needs Chrome (PUPPETEER_EXECUTABLE_PATH, default /usr/bin/google-chrome).
 * Apple's pictures have no transparency (JPEG), as App Store Connect asks.
 */
/* global document, chrome, KeyboardEvent -- in pages the browser runs */
import console from "node:console";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { startPagesServer } from "../test/helpers/pages-server.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = process.env.HAXCMS_NODEJS_SRC
  ? path.resolve(process.env.HAXCMS_NODEJS_SRC)
  : path.join(
      path.dirname(require.resolve("@haxtheweb/haxcms-nodejs/package.json")),
      "dist",
    );
const images = path.join(root, "extension", "store", "images");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "remix-store-"));
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const source = path.join(from, name);
    const target = path.join(to, name);
    if (fs.statSync(source).isDirectory()) {
      copyDir(source, target);
    } else {
      fs.copyFileSync(source, target);
    }
  }
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const COURSE_HOST = "opencourse.example";

// --- the published course: the HAXcms site boilerplate and front end
const COURSE = [
  [
    "welcome",
    "Welcome",
    "<h2>Welcome to Intro to the Web</h2><p>This open course walks through how the web works, from a single HTML file to a site that anyone can remix. Every page is licensed CC BY-SA, so you can copy it, change it and share it, as long as you credit where it came from and share alike.</p><h3>What you will make</h3><ul><li>A personal homepage, written by hand</li><li>A small site with three linked pages</li><li>Your own remix of this course</li></ul><p>Start with <strong>Week 1</strong> in the menu, or read the course at your own pace.</p>",
  ],
  [
    "week-1",
    "Week 1: How a page loads",
    "<h2>How a page loads</h2><p>When you type an address, your browser asks a server for a file. That file is HTML: text with tags that say what each part is. The browser reads it from top to bottom and asks for anything else it needs, like pictures and styles.</p><h3>Try it</h3><ol><li>Open any page and view its source.</li><li>Find the first heading tag.</li><li>Change its words in your own copy and reload.</li></ol>",
  ],
  [
    "week-2",
    "Week 2: Links and structure",
    "<h2>Links and structure</h2><p>Links are what make the web a web. A link points from one page to another with an address, and headings give a page an outline that people and screen readers can follow.</p>",
  ],
  [
    "week-3",
    "Week 3: Remix this course",
    "<h2>Remix this course</h2><p>Open licenses let teachers start from each other's work instead of a blank page. Make your own copy of this course, cut what you don't need and add what your students do.</p>",
  ],
];

function makeCourse(folder) {
  copyDir(path.join(SRC, "boilerplate", "site"), folder);
  fs.symlinkSync(path.join(SRC, "public", "build"), path.join(folder, "build"));
  fs.copyFileSync(
    path.join(SRC, "public", "wc-registry.json"),
    path.join(folder, "wc-registry.json"),
  );
  const items = COURSE.map(([slug, title, html], order) => {
    fs.mkdirSync(path.join(folder, "pages", slug), { recursive: true });
    fs.writeFileSync(path.join(folder, "pages", slug, "index.html"), html);
    return {
      id: "item-" + slug,
      indent: 0,
      location: "pages/" + slug + "/index.html",
      slug,
      order,
      parent: null,
      title,
      description: "",
      metadata: { created: 1765000000, updated: 1765000000 },
    };
  });
  fs.writeFileSync(
    path.join(folder, "site.json"),
    JSON.stringify({
      id: "intro-to-the-web",
      title: "Intro to the Web",
      author: "",
      description: "An open course on how the web works",
      license: "by-sa",
      metadata: {
        author: { name: "Open Course Team" },
        site: {
          name: "intro-to-the-web",
          created: 1765000000,
          updated: 1765000000,
        },
        theme: {
          element: "learn-two-theme",
          path: "@haxtheweb/learn-two-theme/learn-two-theme.js",
          name: "Learn two",
          variables: { hexCode: "#001e44", icon: "icons:school" },
        },
        node: { fields: {} },
      },
      items,
    }),
  );
  // the boilerplate's placeholders, as a published copy fills them in
  const index = path.join(folder, "index.html");
  fs.writeFileSync(
    index,
    fs
      .readFileSync(index, "utf8")
      .replace(
        '<meta charset="utf-8">',
        '<meta charset="utf-8">\n  <meta name="haxcms-base-path" content="./">',
      )
      .replace(/\{\{\s*title\s*\}\}/g, "Intro to the Web")
      .replace(/\{\{\s*hexCode\s*\}\}/g, "#001e44")
      .replace(
        /\{\{\s*metaDescription\s*\}\}/g,
        "An open course on how the web works",
      )
      .replace(/\{%[\s\S]*?%\}/g, "")
      .replace(/\{\{[^}]*\}\}/g, ""),
  );
}

// Make's own "install as an app" notice set aside, as a person would
async function quiet(tab) {
  await tab.evaluate(() => {
    const toast = document.getElementById("toast");
    if (toast && !toast.hidden) {
      document.getElementById("toast-dismiss").click();
    }
  });
  await pause(300);
}

// a picture of the given HTML, at a size and scale
async function renderHtml(browser, html, width, height, scale, file) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: scale });
  await page.setContent(html, { waitUntil: "load" });
  await save(page, file);
  await page.close();
}

async function save(page, file) {
  const jpeg = file.endsWith(".jpg");
  await page.screenshot({
    path: path.join(images, file),
    type: jpeg ? "jpeg" : "png",
    quality: jpeg ? 90 : undefined,
  });
  console.log("wrote " + file);
}

const dataUrl = (file, type) =>
  "data:" + type + ";base64," + fs.readFileSync(file).toString("base64");

const ICON = dataUrl(
  path.join(root, "extension", "icons", "icon-128.png"),
  "image/png",
);
// DDD's own Roboto, from the same front end the course uses
const FONT = "'Roboto', sans-serif";
function fontFace() {
  const file = path.join(
    SRC,
    "public",
    "build",
    "es6",
    "node_modules",
    "@haxtheweb",
    "d-d-d",
    "lib",
    "fonts",
    "roboto",
    "roboto-latin-wght-normal.woff2",
  );
  return fs.existsSync(file)
    ? `<style>@font-face{font-family:'Roboto';font-weight:100 900;src:url(${dataUrl(file, "font/woff2")}) format('woff2')}</style>`
    : "";
}

function promo(width, height, big) {
  return `<!doctype html><html><head>${fontFace()}</head><body style="margin:0">
<div style="box-sizing:border-box;width:${width}px;height:${height}px;display:flex;align-items:center;gap:${big ? 48 : 20}px;padding:0 ${big ? 96 : 32}px;background:#001e44;color:#fff;font-family:${FONT}">
  <img src="${ICON}" alt="" width="${big ? 200 : 96}" height="${big ? 200 : 96}" style="background:#fff;border-radius:${big ? 40 : 20}px;padding:${big ? 12 : 6}px">
  <div>
    <div style="font-size:${big ? 72 : 34}px;font-weight:700;line-height:1.1">Remix in Make</div>
    <div style="font-size:${big ? 32 : 17}px;line-height:1.35;margin-top:${big ? 16 : 8}px;color:#e4e5e7">Your own copy of any open HAX site, with credit to where it came from.</div>
  </div>
</div></body></html>`;
}

// the popup beside the page it was opened on
function popupOver(pageFile, popupFile, width, height) {
  return `<!doctype html><html><body style="margin:0">
<div style="position:relative;width:${width}px;height:${height}px;overflow:hidden">
  <img src="${dataUrl(pageFile, "image/png")}" alt="" style="width:${width}px;height:${height}px;filter:brightness(0.55)">
  <img src="${dataUrl(popupFile, "image/png")}" alt="" style="position:absolute;top:24px;right:24px;width:340px;border-radius:8px;box-shadow:0 8px 32px rgba(0,0,0,.45)">
</div></body></html>`;
}

async function main() {
  const built = path.join(root, "dist", "extension", "chromium");
  if (!fs.existsSync(path.join(built, "remix.js"))) {
    throw new Error("run npm run build:extension first");
  }
  fs.mkdirSync(images, { recursive: true });
  // Make, assembled and served as the tests serve it
  const makeDir = path.join(work, "make");
  const assembled = spawnSync(
    process.execPath,
    ["scripts/build-site.mjs", "--out", makeDir, "--link"],
    { cwd: root, encoding: "utf8" },
  );
  if (assembled.status !== 0) {
    throw new Error(assembled.stderr);
  }
  const make = await startPagesServer(makeDir, "haxcms-browser");
  const courseDir = path.join(work, "course");
  makeCourse(courseDir);
  const course = await startPagesServer(courseDir, "intro-to-the-web");
  // shown at an address like a real course's, not 127.0.0.1:<port>
  const coursePort = new URL(course.url).port;
  const courseUrl = "http://" + COURSE_HOST + "/intro-to-the-web/";
  // the extension, with access to all sites granted (as the person grants it)
  const extension = path.join(work, "extension");
  copyDir(built, extension);
  const manifestFile = path.join(extension, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.host_permissions = manifest.optional_host_permissions;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const browser = await puppeteer.launch({
    executablePath:
      process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/google-chrome",
    userDataDir: path.join(work, "profile"),
    pipe: true,
    enableExtensions: [extension],
    args: [
      "--no-sandbox",
      "--hide-scrollbars",
      `--host-resolver-rules=MAP ${COURSE_HOST}:80 127.0.0.1:${coursePort}`,
    ],
    timeout: 120000,
  });
  try {
    const worker = await browser.waitForTarget(
      (target) =>
        target.type() === "service_worker" &&
        target.url().startsWith("chrome-extension://"),
    );
    const id = new URL(worker.url()).host;
    const settings = await browser.newPage();
    await settings.goto(`chrome-extension://${id}/popup.html`);
    await settings.type("#make", make.url);
    await settings.click('#make-form button[type="submit"]');
    await settings.waitForFunction(() =>
      /Saved/.test(document.getElementById("make-status").textContent),
    );
    await settings.close();
    await pause(1000);

    // the course with the offer, at a size and scale, light or dark
    async function coursePage(width, height, scale, scheme) {
      const page = await browser.newPage();
      await page.setViewport({ width, height, deviceScaleFactor: scale });
      await page.emulateMediaFeatures([
        { name: "prefers-color-scheme", value: scheme || "light" },
      ]);
      await page.goto(courseUrl, { waitUntil: "networkidle0" });
      await page.waitForFunction(
        () => !!document.querySelector("hax-remix-in-make"),
        { timeout: 30000 },
      );
      await pause(1500);
      return page;
    }

    // and on through Make's prompt to the person's own copy
    async function journey(width, height, scale, prefix, ext) {
      const page = await coursePage(width, height, scale);
      await save(page, `${prefix}-1-offer.${ext}`);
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
        selector: "button.remix",
      });
      const { model } = await cdp.send("DOM.getBoxModel", { nodeId });
      await cdp.detach();
      const [x1, y1, , , x2, y2] = model.content;
      const opened = browser.waitForTarget(
        (target) => target.opener() === page.target(),
      );
      await page.mouse.click((x1 + x2) / 2, (y1 + y2) / 2);
      const tab = await (await opened).page();
      await tab.setViewport({ width, height, deviceScaleFactor: scale });
      await tab.waitForFunction(
        () => document.getElementById("handoff").open === true,
        { timeout: 120000 },
      );
      await pause(500);
      await quiet(tab);
      await save(tab, `${prefix}-2-make-asks.${ext}`);
      await tab.click("#handoff-allow");
      await tab.waitForFunction(
        () => {
          const app = document.getElementById("app");
          return (
            app.contentWindow &&
            app.contentWindow.location.pathname.includes("/_sites/")
          );
        },
        { timeout: 120000 },
      );
      await pause(6000);
      // the editor's first-run search menu closed, as after a first look
      const frame = tab.frames().find((f) => f.url().includes("/_sites/"));
      if (frame) {
        await frame.evaluate(() =>
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          ),
        );
      }
      await tab.keyboard.press("Escape");
      await quiet(tab);
      await pause(1000);
      await save(tab, `${prefix}-3-your-copy.${ext}`);
      await tab.close();
      await page.close();
    }

    // Chrome Web Store, Edge Add-ons, Opera, AMO: 1280x800
    await journey(1280, 800, 1, "web", "png");
    const dark = await coursePage(1280, 800, 1, "dark");
    await save(dark, "web-4-dark.png");
    await dark.close();
    const plain = await coursePage(1280, 800, 1);
    const pageShot = path.join(work, "page.png");
    await plain.screenshot({ path: pageShot });
    await plain.close();
    const popup = await browser.newPage();
    await popup.setViewport({ width: 340, height: 480, deviceScaleFactor: 1 });
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await pause(500);
    // opened in a tab of its own here, so it is shown as it reads when
    // opened on the course: its answer for that page, and the default Make
    await popup.evaluate(() => {
      document.getElementById("page-status").textContent =
        chrome.i18n.getMessage("popupRemixable", ["Intro to the Web"]);
      document.getElementById("check").hidden = true;
      document.getElementById("make").value = "";
    });
    const popupShot = path.join(work, "popup.png");
    await popup.screenshot({ path: popupShot });
    await popup.close();
    await renderHtml(
      browser,
      popupOver(pageShot, popupShot, 1280, 800),
      1280,
      800,
      1,
      "web-5-settings.png",
    );
    await renderHtml(
      browser,
      promo(440, 280, false),
      440,
      280,
      1,
      "promo-small.png",
    );
    await renderHtml(
      browser,
      promo(1400, 560, true),
      1400,
      560,
      1,
      "promo-marquee.png",
    );
    // App Store: Mac 2880x1800, iPhone 6.9" 1320x2868, iPad 13" 2064x2752
    await journey(1280, 800, 2.25, "mac", "jpg");
    await journey(440, 956, 3, "iphone", "jpg");
    await journey(1032, 1376, 2, "ipad", "jpg");
  } finally {
    await browser.close();
    make.close();
    course.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

await main();
