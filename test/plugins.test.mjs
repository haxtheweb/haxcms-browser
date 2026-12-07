// The plugins haxcms-browser ships (src/runtime/plugins.cjs,
// plugins/<id>/; haxtheweb/haxcms-plugins spec/15, haxtheweb/issues#3172):
// the browser-notifications plugin on its own, and through haxcms-nodejs's
// real plugin platform as the browser target.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shipped = require("../src/runtime/plugins.cjs");
const plugin = (
  await import("../plugins/browser-notifications/src/nodejs/index.js")
).default;
const pluginDir = path.join(root, "plugins/browser-notifications");
const data = (file) =>
  JSON.parse(fs.readFileSync(path.join(pluginDir, "data", file), "utf8"));

const PAGE_HISTORY = "4c7d2a9e-8b61-4f0a-9d3e-2f5b6c1a7e84";
const FOLDER_TIP = data("folder.json").tips[0].uuid;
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

/** the ctx haxcms-nodejs hands the hook, as far as this plugin uses it */
const ctx = (settings) => ({
  subject: content(),
  settings,
  package: {
    read: async (rel) => fs.readFileSync(path.join(pluginDir, rel), "utf8"),
  },
});

test("the host's folder comes from where HAXcms is mounted", () => {
  assert.equal(shipped.scopeOf("/app/abc/"), "/");
  assert.equal(shipped.scopeOf("/haxcms-browser/app/abc/"), "/haxcms-browser/");
  assert.equal(shipped.scopeOf("something else"), "/");
});

test("the plugin hides Page history and adds the folder tip only where a folder can be picked", async () => {
  const hook = plugin.hooks["announcements.after.read"];
  const without = await hook(ctx({ features: {}, tipsPath: "/tips/" }));
  assert.deepEqual(
    without.tips.map((t) => t.uuid),
    ["keep"],
  );
  assert.deepEqual(without.releases[0].items, []);
  const withFolder = await hook(
    ctx({ features: { folder: true }, tipsPath: "/haxcms-browser/tips/" }),
  );
  const tip = withFolder.tips.find((t) => t.uuid === FOLDER_TIP);
  assert.equal(tip.visual.src, "/haxcms-browser/tips/save-to-folder.webp");
  assert.equal(tip.visual.file, undefined);
  // a feature name that is not a plain id is never read
  await hook(ctx({ features: { "../plugin": true }, tipsPath: "/tips/" }));
});

test("every tip's picture ships with the host page and is served offline", () => {
  const sw = fs.readFileSync(path.join(root, "src/site/sw.js"), "utf8");
  for (const name of fs.readdirSync(path.join(pluginDir, "data"))) {
    if (name === "hide.json") {
      for (const h of data(name).hide) {
        assert.ok(h.uuid && h.why, "a hidden entry says why");
      }
      continue;
    }
    for (const t of data(name).tips) {
      assert.ok(t.visual && t.visual.file, `${t.slug} needs a picture`);
      assert.ok(
        fs.existsSync(path.join(root, "src/site/tips", t.visual.file)),
        `src/site/tips/${t.visual.file} is missing`,
      );
      assert.ok(
        sw.includes(`"tips/${t.visual.file}"`),
        `tips/${t.visual.file} is not in sw.js HOST_FILES`,
      );
    }
  }
});

test("a haxcms-nodejs without the plugin platform gets nothing", async () => {
  assert.deepEqual(
    await shipped.installShippedPlugins({ pluginSystem: {} }),
    [],
  );
});

// with the haxcms-nodejs this builds against, when it has the platform
const src = process.env.HAXCMS_NODEJS_SRC
  ? path.resolve(process.env.HAXCMS_NODEJS_SRC)
  : path.join(
      path.dirname(require.resolve("@haxtheweb/haxcms-nodejs/package.json")),
      "dist",
    );
const platformFile = path.join(src, "lib", "plugins", "pluginSystem.js");
const hasPlatform = fs.existsSync(platformFile);

test(
  "through haxcms-nodejs: locked on, checked, and only active in the browser",
  { skip: hasPlatform ? false : "this haxcms-nodejs has no plugin platform" },
  async (t) => {
    const pluginSystem = require(platformFile);
    const notifications = require(path.join(src, "lib", "notifications.js"));
    const haxcmsRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "browser-plugins-"),
    );
    const configDir = path.join(haxcmsRoot, "_config");
    // app-hax's build brings the types and the core tips
    const whatsNew = path.join(haxcmsRoot, "tips.json");
    fs.writeFileSync(
      whatsNew,
      JSON.stringify({ types: content().types, items: content().tips }),
    );
    const HAXCMS = {
      localBuildFile: (rel) => (rel.endsWith("/tips.json") ? whatsNew : null),
      configDirectory: configDir,
    };
    t.after(() => {
      delete process.env.HAXCMS_TARGET;
      pluginSystem.configure({ root: haxcmsRoot });
      pluginSystem.rescan();
      fs.rmSync(haxcmsRoot, { recursive: true, force: true });
    });
    pluginSystem.configure({ root: haxcmsRoot });
    const ids = await shipped.installShippedPlugins({
      pluginSystem,
      sourceDir: path.join(root, "plugins"),
      root: haxcmsRoot,
      basePath: "/haxcms-browser/app/s1/",
      features: { folder: true },
    });
    assert.deepEqual(ids, ["browser-notifications"]);
    // locked on by the deployment config, and told about this tab in its
    // record on the plugin entity, in the system config folder
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(
          path.join(configDir, "plugins", "plugins.yaml"),
          "utf8",
        ),
      ),
      { version: 1, locked: ["browser-notifications"] },
    );
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(
          path.join(configDir, "plugins", "browser-notifications.json"),
          "utf8",
        ),
      ).settings,
      { features: { folder: true }, tipsPath: "/haxcms-browser/tips/" },
    );
    // its folder went in without its code
    assert.ok(
      fs.existsSync(
        path.join(haxcmsRoot, "_plugins/browser-notifications/plugin.yaml"),
      ),
    );
    assert.ok(
      !fs.existsSync(
        path.join(haxcmsRoot, "_plugins/browser-notifications/src"),
      ),
    );

    // on a server it is inactive and changes nothing
    let [entry] = await pluginSystem.registry(null, { root: haxcmsRoot });
    assert.equal(entry.status, "inactive");
    // the engine says why in unmet: not made for the hosted server, it lists browser
    assert.match(
      (entry.unmet || []).map((u) => u.message).join(" "),
      /lists browser/,
    );
    let pool = await notifications.tipPool({ HAXCMS, now: new Date() });
    assert.ok(pool.items.some((t) => t.uuid === PAGE_HISTORY));

    // in the browser it is active
    process.env.HAXCMS_TARGET = "browser";
    pluginSystem.rescan();
    [entry] = await pluginSystem.registry(null, { root: haxcmsRoot });
    assert.equal(entry.status, "active", entry.reason);
    assert.deepEqual(entry.limited, []);
    pool = await notifications.tipPool({ HAXCMS, now: new Date() });
    const ids2 = pool.items.map((t) => t.uuid);
    assert.ok(!ids2.includes(PAGE_HISTORY), "Page history is hidden");
    const tip = pool.items.find((t) => t.uuid === FOLDER_TIP);
    assert.ok(tip, "the folder tip is in the pool");
    assert.equal(tip.visual.src, "/haxcms-browser/tips/save-to-folder.webp");
  },
);
