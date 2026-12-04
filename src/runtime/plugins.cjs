/**
 * The plugins haxcms-browser ships (haxtheweb/haxcms-plugins spec/15,
 * haxtheweb/issues#3172). The browser runs only plugins that ship inside its
 * build, and this list is where they are named and reviewed, like the stub
 * list in scripts/build.mjs.
 *
 * Each one is a plugin folder under plugins/<id>/ that follows the plugin
 * spec. At boot (installShippedPlugins):
 * - its folder, without its code, is copied into the system contrib tier
 *   (<HAXCMS_ROOT>/_plugins/<id>/), where haxcms-nodejs's loader finds it
 *   and checks its manifest like any other plugin's;
 * - the deployment config (_config/plugins/plugins.yaml) locks it on;
 * - its settings (_config/plugins/config/<id>.json) are written from what
 *   this tab can do;
 * - its entry, bundled with the Worker, is handed to haxcms-nodejs
 *   (pluginSystem.provideModule), because a Worker cannot import a file.
 *
 * haxcms-nodejs does the rest (targets, hooks, the registry), exactly as on
 * a server. A haxcms-nodejs without the plugin platform gets nothing here.
 */
const fs = require("fs");
const path = require("path");

const SHIPPED = {
  "browser-notifications": require("../../plugins/browser-notifications/src/nodejs/index.js"),
};

/** what each shipped plugin is told at boot, from what the tab can do */
const SETTINGS = {
  "browser-notifications": ({ scope, features }) => ({
    features: { folder: Boolean(features && features.folder) },
    tipsPath: scope + "tips/",
  }),
};

/** the host page's folder, from the mount HAXcms runs at (<scope>app/<session>/) */
function scopeOf(basePath) {
  const m = /^((?:\/[^/]+)*\/)app\/[^/]+\/$/.exec(String(basePath || ""));
  return m ? m[1] : "/";
}

/** a plugin folder, without its code or tests (the entry is bundled) */
function copyPluginFolder(from, to) {
  for (const name of fs.readdirSync(from)) {
    if (name === "src" || name === "tests" || name === "node_modules") {
      continue;
    }
    const source = path.join(from, name);
    const target = path.join(to, name);
    if (fs.statSync(source).isDirectory()) {
      fs.mkdirSync(target, { recursive: true });
      copyPluginFolder(source, target);
    } else {
      fs.mkdirSync(to, { recursive: true });
      fs.writeFileSync(target, fs.readFileSync(source));
    }
  }
}

/**
 * Put the shipped plugins in place and hand their code to haxcms-nodejs.
 * @param {object} opts
 * @param {object|null} opts.pluginSystem haxcms-nodejs lib/plugins/pluginSystem.js, or {} when it has none
 * @param {string} opts.sourceDir where the plugin folders are (the snapshot in the Worker, plugins/ in tests)
 * @param {string} opts.root the HAXcms root
 * @param {string} opts.configDir HAXcms's _config folder
 * @param {string} opts.basePath where the page mounts HAXcms
 * @param {object} [opts.features] what this tab can do ({ folder })
 * @returns {string[]} the ids handed over; [] when haxcms-nodejs has no plugin platform
 */
function installShippedPlugins(opts) {
  const ps = opts.pluginSystem;
  if (!ps || typeof ps.provideModule !== "function") {
    return [];
  }
  const ids = Object.keys(SHIPPED);
  const scope = scopeOf(opts.basePath);
  for (const id of ids) {
    copyPluginFolder(
      path.join(opts.sourceDir, id),
      path.join(opts.root, "_plugins", id),
    );
    const configFile = path.join(
      opts.configDir,
      "plugins",
      "config",
      `${id}.json`,
    );
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(
      configFile,
      JSON.stringify(SETTINGS[id]({ scope, features: opts.features || {} })),
    );
    ps.provideModule(id, SHIPPED[id]);
  }
  // the browser's deployment config: its own plugins are on and stay on
  // (JSON is YAML, so this is a valid plugins.yaml)
  // where haxcms-nodejs's plugin engine reads it (<root>/_config/plugins/plugins.yaml); an older loader
  // without registryFile read it under HAXcms's config folder
  const registry =
    typeof ps.registryFile === "function"
      ? ps.registryFile(opts.root)
      : path.join(opts.configDir, "plugins", "plugins.yaml");
  fs.mkdirSync(path.dirname(registry), { recursive: true });
  fs.writeFileSync(
    registry,
    JSON.stringify({ version: 1, enabled: [], locked: ids }),
  );
  if (typeof ps.rescan === "function") {
    ps.rescan();
  }
  return ids;
}

module.exports = { installShippedPlugins, scopeOf, SHIPPED };
