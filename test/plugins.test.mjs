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

    // on a server it is inactive and changes nothing. Found by id: the
    // registry lists haxcms-nodejs's core plugins too (haxtheweb/issues#3364)
    const entryOf = async () =>
      (await pluginSystem.registry(null, { root: haxcmsRoot })).find(
        (e) => e.id === "browser-notifications",
      );
    let entry = await entryOf();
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
    entry = await entryOf();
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

// haxtheweb/issues#3364: the core importer plugins ship too, off until a
// person enables them; their code is handed over as the Worker does
test(
  "through haxcms-nodejs: the core importers are handed over and off until enabled",
  { skip: hasPlatform ? false : "this haxcms-nodejs has no plugin platform" },
  async (t) => {
    const pluginSystem = require(platformFile);
    const spec = path.join(src, "lib", "plugins", "spec");
    const coreModules = {};
    for (const id of shipped.CORE) {
      // optional-plugins/ today, core-plugins/ in older spec copies
      const entry = ["optional-plugins", "core-plugins"]
        .map((dir) => path.join(spec, dir, id, "src", "nodejs", "index.js"))
        .find((file) => fs.existsSync(file));
      if (entry) {
        coreModules[id] = await import(entry);
      }
    }
    if (!coreModules["importer-hugo"]) {
      t.skip("this haxcms-nodejs carries no importer plugins");
      return;
    }
    const haxcmsRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "browser-importers-"),
    );
    t.after(() => {
      delete process.env.HAXCMS_TARGET;
      pluginSystem.configure({ root: haxcmsRoot });
      pluginSystem.rescan();
      fs.rmSync(haxcmsRoot, { recursive: true, force: true });
    });
    process.env.HAXCMS_TARGET = "browser";
    pluginSystem.configure({ root: haxcmsRoot });
    const ids = await shipped.installShippedPlugins({
      pluginSystem,
      sourceDir: path.join(root, "plugins"),
      root: haxcmsRoot,
      basePath: "/haxcms-browser/app/s1/",
      coreModules,
    });
    // only the browser's own plugins are locked on
    assert.deepEqual(ids, ["browser-notifications"]);
    const registry = await pluginSystem.registry(null, { root: haxcmsRoot });
    // what this haxcms-nodejs carries of them (newer ones come with a release)
    const carried = shipped.CORE.filter((id) =>
      ["optional-plugins", "core-plugins"].some((dir) =>
        fs.existsSync(path.join(spec, dir, id, "plugin.yaml")),
      ),
    );
    for (const id of carried) {
      const entry = registry.find((e) => e.id === id);
      assert.ok(entry, id + " is listed");
      assert.equal(entry.enabled, false, id + " is off until enabled");
      assert.equal(entry.locked, false, id + " is not locked");
    }
    // enabled, dependencies first, it runs with the code handed over
    for (const id of ["import-frontmatter", "import-source", "importer-hugo"]) {
      const on = await pluginSystem.enable(null, id, { root: haxcmsRoot });
      assert.equal(on.status, 200, id + ": " + JSON.stringify(on.body));
    }
    const h = await pluginSystem.systemHost({ root: haxcmsRoot, user: null });
    assert.deepEqual(
      h.contractImplementers("import.platform").map((row) => row.id),
      ["importer-hugo"],
    );
  },
);

// each plugin with code of its own has it bundled, and nothing else has
test("the bundled code matches the list of plugins", () => {
  const source = fs.readFileSync(
    path.join(root, "src/runtime/core-modules.cjs"),
    "utf8",
  );
  const bundled = [...source.matchAll(/^ {2}"?([a-z0-9-]+)"?:/gm)].map(
    (m) => m[1],
  );
  const spec = path.join(src, "lib", "plugins", "spec");
  for (const id of bundled) {
    assert.ok(shipped.CORE.includes(id), id + " is not in CORE");
  }
  for (const id of shipped.LISTED_ONLY) {
    assert.ok(!shipped.CORE.includes(id), id + " is in both lists");
  }
  for (const id of shipped.CORE) {
    const code = path.join(spec, "optional-plugins", id, "src", "nodejs");
    if (fs.existsSync(code)) {
      assert.ok(bundled.includes(id), id + " has code that is not bundled");
    }
  }
});
