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
 * - the deployment config (plugins/plugins.yaml in HAXcms's system config
 *   folder) locks it on;
 * - its settings are written from what this tab can do, into its record on
 *   the plugin entity (haxcms-nodejs pluginRecords: plugins/<id>.json in the
 *   system config folder, which this runtime keeps in the private store);
 * - its entry, bundled with the Worker, is handed to haxcms-nodejs
 *   (pluginSystem.provideModule), because a Worker cannot import a file.
 *
 * haxcms-nodejs does the rest (targets, hooks, the registry), exactly as on
 * a server. A haxcms-nodejs without the plugin platform gets nothing here.
 *
 * Optional plugins from the plugin spec haxcms-nodejs carries (CORE below,
 * haxtheweb/issues#3364) ship too, but are not locked on: the build snapshot
 * puts their folders, without their code, where haxcms-nodejs's loader finds
 * them (lib/plugins/spec/optional-plugins, or core-plugins in older spec
 * copies), so they are listed on the Plugins screen as available and a person enables them; their entries are
 * bundled with the Worker and handed over here (opts.coreModules), because a
 * Worker cannot import a file. A plugin this haxcms-nodejs does not have is
 * skipped, so one added to the spec turns up here with the release that
 * brings it.
 */
const fs = require("fs");
const path = require("path");

const SHIPPED = {
  "browser-notifications": require("../../plugins/browser-notifications/src/nodejs/index.js"),
};

/**
 * Optional plugins of the plugin spec this build ships, off until enabled.
 * The build snapshot (scripts/build.mjs) puts their folders, without their
 * code, where haxcms-nodejs finds them; their code is in core-modules.cjs.
 * haxcms-nodejs works out from each manifest how it fits a browser (spec/14)
 * and the Plugins screen says what is limited, so being here means "worth
 * turning on in a tab", not "does everything here".
 */
const CORE = [
  // site importers (import.platform) and the helpers they depend on
  "import-frontmatter",
  "import-source",
  "importer-astro",
  "importer-cartridge",
  "importer-elmsln",
  "importer-grav",
  "importer-hugo",
  "importer-jekyll",
  "importer-moodle",
  "importer-notion-export",
  "importer-wordpress",
  // what a site shows or writes into its files: all of it works here
  "compare-sites",
  "events",
  "feeds",
  "google-analytics",
  "network-bar",
  "remix-button",
  "site-announcement",
  "views",
  // media sources that only add embeds, with no key
  "ccmixter",
  "dailymotion",
  "nasa",
  "sketchfab",
  // limited: they collect from visitors, and nobody else can reach a tab. A
  // site is set up with them here and collects once it is on a HAXcms server
  "comments",
  "forms",
  "glossary",
  "page-feedback",
  "quick-poll",
  "quiz",
  "spam-guard",
  // limited: they call an outside service, which has to allow a browser
  "feed-remix",
  "flickr",
  "giphy",
  "pokeapi",
  "unsplash",
  "vimeo",
  "webhooks",
  "youtube",
  // limited: its cleanup job never runs, but every write keeps it capped
  "log",
  // limited: nothing here has a clock, so its times are applied when a page is
  // opened; a site is set up with it here and keeps time on a HAXcms server
  "publish-scheduler",
  // limited: they score the site's public address, through a service that has
  // to allow a browser, so they help once the site is live somewhere
  "ora",
  "pagespeed",
];

/**
 * Optional plugins that cannot run in a browser tab. Only their folders ship,
 * so the Plugins screen and a Kit can say why (their registry entry's unfit)
 * instead of not knowing them; their code is never bundled, and haxcms-nodejs
 * refuses to turn them on (spec/14).
 */
const LISTED_ONLY = [
  // needs a fresh sign-in check, and there is no sign-in here (spec/05)
  "custom-code",
  "maintenance-mode",
  "mcp",
  "oauth",
  "rsync-deploy",
  "scorm",
];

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
 * @param {string} opts.basePath where the page mounts HAXcms
 * @param {object} [opts.features] what this tab can do ({ folder })
 * @param {object} [opts.coreModules] bundled entries of the CORE plugins, by id
 * @returns {Promise<string[]>} the shipped ids locked on; [] when haxcms-nodejs has no plugin platform
 */
async function installShippedPlugins(opts) {
  const ps = opts.pluginSystem;
  if (
    !ps ||
    typeof ps.provideModule !== "function" ||
    typeof ps.deploymentFile !== "function" ||
    !ps.records ||
    typeof ps.configDirOf !== "function"
  ) {
    return [];
  }
  const ids = Object.keys(SHIPPED);
  const scope = scopeOf(opts.basePath);
  // HAXcms's system config folder, as haxcms-nodejs's plugin system finds it
  const configDir = ps.configDirOf();
  for (const id of ids) {
    copyPluginFolder(
      path.join(opts.sourceDir, id),
      path.join(opts.root, "_plugins", id),
    );
    ps.provideModule(id, SHIPPED[id]);
  }
  // core plugins: their folders come with haxcms-nodejs's spec in the
  // snapshot; only their code is handed over, and they stay off until enabled
  for (const id of CORE) {
    const mod = opts.coreModules ? opts.coreModules[id] : null;
    if (mod && (mod.default || mod.contracts)) {
      ps.provideModule(id, mod);
    }
  }
  // the browser's deployment config: its own plugins are on and stay on
  // (JSON is YAML, so this is a valid plugins.yaml)
  const deployment = ps.deploymentFile();
  fs.mkdirSync(path.dirname(deployment), { recursive: true });
  fs.writeFileSync(deployment, JSON.stringify({ version: 1, locked: ids }));
  // what each one is told about this tab, in its record on the plugin entity
  for (const id of ids) {
    await ps.records.saveSettings(
      configDir,
      null,
      id,
      SETTINGS[id]({ scope, features: opts.features || {} }),
    );
  }
  if (typeof ps.rescan === "function") {
    ps.rescan();
  }
  return ids;
}

module.exports = {
  installShippedPlugins,
  scopeOf,
  SHIPPED,
  CORE,
  LISTED_ONLY,
};
