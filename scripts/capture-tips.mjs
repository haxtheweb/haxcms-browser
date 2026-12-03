/**
 * Take the pictures for the browser's own tips (the browser-notifications
 * plugin's data/<feature>.json, haxtheweb/issues#3172) from the assembled site, the way app-hax's
 * What's New pipeline takes its own: each tip's visual.capture recipe runs
 * in the hosted demo and the picture is saved to src/site/tips/<file>
 * (webp, 1280 by 800).
 *
 *   npm run build:site -- --link
 *   node scripts/capture-tips.mjs [file ...]   (default: every tip)
 *
 * Steps: { frameClick: "<button name>" } in the HAXcms frame, { click:
 * "<selector>" } and { waitFor: "<selector>" } in the host page, and
 * { pause: ms } for an animation to settle. Chromium only (folders need
 * it): HAXCMS_TEST_CHROMIUM or /usr/bin/google-chrome.
 */
import console from "node:console";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startPagesServer } from "../test/helpers/pages-server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(root, "site");
const out = path.join(root, "src/site/tips");
const data = path.join(root, "plugins/browser-notifications/data");

const only = process.argv.slice(2);
const tips = fs
  .readdirSync(data)
  .filter((name) => name.endsWith(".json") && name !== "hide.json")
  .flatMap(
    (name) =>
      JSON.parse(fs.readFileSync(path.join(data, name), "utf8")).tips || [],
  )
  .filter((t) => t.visual && t.visual.file && t.visual.capture)
  .filter((t) => !only.length || only.includes(t.visual.file));
if (!fs.existsSync(path.join(site, "index.html"))) {
  throw new Error("site/ not found; run npm run build:site first");
}
fs.mkdirSync(out, { recursive: true });

const server = await startPagesServer(site, "haxcms-browser");
const browser = await chromium.launch({
  executablePath: process.env.HAXCMS_TEST_CHROMIUM || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
try {
  for (const tip of tips) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      colorScheme: "light",
    });
    await page.goto(server.url, { waitUntil: "load" });
    for (const step of tip.visual.capture.steps || []) {
      if (step.frameClick) {
        await page
          .frameLocator("iframe")
          .first()
          .getByRole("button", { name: step.frameClick })
          .click({ timeout: 120000 });
      } else if (step.click) {
        await page.click(step.click);
      } else if (step.waitFor) {
        await page.waitForSelector(step.waitFor, { state: "visible" });
      } else if (step.pause) {
        await page.waitForTimeout(Number(step.pause));
      }
    }
    const png = await page.screenshot({ type: "png" });
    // the browser's own encoder makes the webp, so nothing native is needed
    const webp = await page.evaluate(async (base64) => {
      const image = new globalThis.Image();
      image.src = "data:image/png;base64," + base64;
      await image.decode();
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/webp", 0.8),
      );
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = "";
      for (const byte of bytes) {
        text += String.fromCharCode(byte);
      }
      return globalThis.btoa(text);
    }, png.toString("base64"));
    fs.writeFileSync(
      path.join(out, tip.visual.file),
      Buffer.from(webp, "base64"),
    );
    console.log("captured src/site/tips/" + tip.visual.file);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
