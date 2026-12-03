// The browser's notifications plugin (src/runtime/notifications.cjs,
// haxtheweb/issues#3172): it hides what the browser doesn't have and adds
// tips for what only the browser has, through haxcms-nodejs's alter hook.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import os from "node:os";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const plugin = require("../src/runtime/notifications.cjs");
const hide = require("../src/runtime/notifications/hide.json");
const folder = require("../src/runtime/notifications/folder.json");

const PAGE_HISTORY = "4c7d2a9e-8b61-4f0a-9d3e-2f5b6c1a7e84";
const FOLDER_TIP = folder.tips[0].uuid;
const FEATURE = "1d0d9f37-8a0d-4b35-98c5-5a2612df1370";

const content = () => ({
  types: [{ uuid: FEATURE, label: "Feature" }],
  releases: [
    {
      uuid: "r",
      items: [{ uuid: PAGE_HISTORY, type: FEATURE, label: "History" }],
    },
  ],
  tips: [
    { uuid: "keep", type: FEATURE, label: "Kept" },
    {
      uuid: PAGE_HISTORY,
      type: FEATURE,
      label: "Every page keeps its history",
    },
  ],
});

test("the host's folder comes from where HAXcms is mounted", () => {
  assert.equal(plugin.scopeOf("/app/abc/"), "/");
  assert.equal(plugin.scopeOf("/haxcms-browser/app/abc/"), "/haxcms-browser/");
  assert.equal(plugin.scopeOf("/a/b/app/abc/"), "/a/b/");
  assert.equal(plugin.scopeOf("something else"), "/");
  assert.equal(plugin.scopeOf(undefined), "/");
});

test("hides the Page history tip: there is no git here", () => {
  const out = plugin.browserAlter({})(content());
  assert.deepEqual(
    out.tips.map((t) => t.uuid),
    ["keep"],
  );
  assert.deepEqual(out.releases[0].items, []);
  assert.deepEqual(out.types, content().types);
});

test("the folder tip shows only where a folder can be picked", () => {
  const without = plugin.browserAlter({ features: {} })(content());
  assert.ok(!without.tips.some((t) => t.uuid === FOLDER_TIP));
  const withFolder = plugin.browserAlter({
    basePath: "/haxcms-browser/app/s1/",
    features: { folder: true },
  })(content());
  const tip = withFolder.tips.find((t) => t.uuid === FOLDER_TIP);
  assert.ok(tip);
  // its picture is the host page's, under the host's folder
  assert.equal(tip.visual.src, "/haxcms-browser/tips/save-to-folder.webp");
  assert.equal(tip.visual.file, undefined);
  assert.ok(tip.visual.alt);
});

test("every tip's picture ships with the host page and is served offline", () => {
  const sw = fs.readFileSync(path.join(root, "src/site/sw.js"), "utf8");
  for (const file of Object.values(plugin.FEATURE_TIPS)) {
    for (const tip of file.tips) {
      assert.ok(tip.visual && tip.visual.file, `${tip.slug} needs a picture`);
      assert.ok(
        fs.existsSync(path.join(root, "src/site/tips", tip.visual.file)),
        `src/site/tips/${tip.visual.file} is missing`,
      );
      assert.ok(
        sw.includes(`"tips/${tip.visual.file}"`),
        `tips/${tip.visual.file} is not in sw.js HOST_FILES`,
      );
    }
  }
  for (const h of hide.hide) {
    assert.ok(h.uuid && h.why, "a hidden entry says why");
  }
});

test("does nothing on a haxcms-nodejs without the alter hook", () => {
  assert.equal(plugin.registerBrowserNotifications({}, {}), false);
  assert.equal(plugin.registerBrowserNotifications(null, {}), false);
});

// with the haxcms-nodejs this builds against, when it has the hook
const src = process.env.HAXCMS_NODEJS_SRC
  ? path.resolve(process.env.HAXCMS_NODEJS_SRC)
  : path.join(
      path.dirname(require.resolve("@haxtheweb/haxcms-nodejs/package.json")),
      "dist",
    );
const notificationsFile = path.join(src, "lib", "notifications.js");
const notifications = fs.existsSync(notificationsFile)
  ? require(notificationsFile)
  : null;

test(
  "haxcms-nodejs serves the browser's tips through its alter hook",
  {
    skip:
      !notifications || !notifications.registerNotificationAlter
        ? "this haxcms-nodejs has no notification alters"
        : false,
  },
  async () => {
    // app-hax's build brings the types every entry names
    const build = fs.mkdtempSync(path.join(os.tmpdir(), "notifications-"));
    const whatsNew = path.join(build, "whats-new.json");
    fs.writeFileSync(
      whatsNew,
      JSON.stringify({ types: content().types, releases: [] }),
    );
    const HAXCMS = {
      localBuildFile: (rel) =>
        rel.endsWith("/whats-new.json") ? whatsNew : null,
      configDirectory: null,
    };
    try {
      assert.equal(
        plugin.registerBrowserNotifications(notifications, {
          basePath: "/app/s1/",
          features: { folder: true },
        }),
        true,
      );
      const pool = await notifications.tipPool({ HAXCMS, now: new Date() });
      const ids = pool.items.map((t) => t.uuid);
      assert.ok(!ids.includes(PAGE_HISTORY), "Page history is hidden");
      const tip = pool.items.find((t) => t.uuid === FOLDER_TIP);
      assert.ok(tip, "the folder tip is in the pool");
      assert.equal(tip.visual.src, "/tips/save-to-folder.webp");
    } finally {
      notifications.unregisterNotificationAlter("browser");
      fs.rmSync(build, { recursive: true, force: true });
    }
  },
);
