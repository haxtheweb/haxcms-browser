/**
 * haxcms-nodejs in a browser Worker (haxtheweb/issues#3331).
 *
 * The page talks to the Worker with messages: { id, type, ...args } in,
 * { id, ok, result } or { id, ok: false, error } out. Messages are handled
 * one at a time, in order.
 *
 *   boot        { snapshot, root, basePath, origin, storage, features }
 *                                   load the data snapshot into the volume and
 *                                   start haxcms-nodejs (the full Express app,
 *                                   embedded) with root as its HAXcms root.
 *                                   basePath is where the page mounts HAXcms
 *                                   (e.g. "/haxcms-browser/app/"), used for
 *                                   the links HAXcms generates. storage is
 *                                   { handle }: a FileSystemDirectoryHandle
 *                                   the sites folder is loaded from and
 *                                   saved to (see storage.cjs), or
 *                                   { browser: name }: the folder of that
 *                                   name in the browser's own storage,
 *                                   opened here (WebKit cannot send a
 *                                   handle to a Worker), or
 *                                   { remote: { provider, webdav } }: cloud
 *                                   storage (remote.cjs), signed in with
 *                                   tokens the page sends on request (see
 *                                   "token-request" below); without either
 *                                   sites only live in memory.
 *                                   features is what this tab can do
 *                                   ({ folder: true } where a folder can be
 *                                   picked), for its shipped plugins
 *                                   (plugins.cjs); resolves with
 *                                   plugins: the ids handed over
 *   request     { method, url, headers, body, binary }
 *                                   send one HTTP request through the app;
 *                                   resolves { status, statusText, headers,
 *                                   body }. Bodies are base64 strings, or
 *                                   ArrayBuffers (in: when given one, out:
 *                                   when binary is true)
 *   useStorage  { handle | remote } start saving the sites folder to this
 *                                   (empty) folder or cloud storage;
 *                                   everything in memory is written to it
 *   beginMerge  { handle }          start moving the sites here into a
 *                                   folder that already holds sites
 *                                   (haxtheweb/issues#3458): stops saving
 *                                   to the current storage, which keeps
 *                                   what it has, and keeps the folder's
 *                                   site names taken here, so a site
 *                                   cloned now (HAXcms's own clone route)
 *                                   gets a name free in both places;
 *                                   resolves { clashes: [names] }, the
 *                                   sites both sides have
 *   finishMerge { cancel, clones }  with cancel: drops the clones made,
 *                                   frees the names and goes back to the
 *                                   storage from before. Otherwise drops
 *                                   this side's copies of the clashing
 *                                   sites, loads the folder beside the
 *                                   rest and writes what the folder does
 *                                   not have into it; the folder's own
 *                                   sites are never rewritten. Resolves
 *                                   { loaded, written }
 *   refreshStorage {}               pick up files changed in the folder by
 *                                   another program
 *   signIn      {}                  sign in as the local user through the real
 *                                   login route, with the runtime
 *                                   credentials made for this boot;
 *                                   resolves the login response (the host
 *                                   keeps its Set-Cookie for the session)
 *   readFile    { path }            read a file from the volume (base64)
 *   hashPassword { password }       HAXCMS.hashPassword (portability check)
 *   listSites   {}                  the sites that can be published:
 *                                   [{ name, title, domain }] (publish.cjs)
 *   inspectRemote { remote }        how many entries cloud storage's HAXcms
 *                                   folder holds: { entries }
 *   siteFiles   { name }            the same files packSite packs, one by
 *                                   one, for hosts that take files:
 *                                   { files: [{ path, body }] } (bodies
 *                                   are ArrayBuffers, transferred)
 *   packSite    { name }            one site packed for a static host, the
 *                                   same files the HAX CLI publishes:
 *                                   resolves { files, bytes, body } with
 *                                   body a gzipped tarball (ArrayBuffer),
 *                                   llms-full.txt included as HAXcms
 *                                   serves it. Reads only; the site is
 *                                   not changed
 *
 * Everything runs through the real haxcms-nodejs code. app.js is loaded with
 * HAXCMS_EMBEDDED=1 (no HTTP server, no listening, no timers; requests are
 * dispatched to the Express app here) and in local mode
 * (HAXCMS_DISABLE_JWT_CHECKS, the same single-user mode as `hax serve`): the
 * Worker only receives messages from the page that created it, on the user's
 * own machine, so there is no remote caller to authenticate.
 *
 * Saving. With storage, every request that can change something (anything
 * but GET, HEAD, OPTIONS) is followed by writing the changed files to the
 * handle before its response is returned. If that write fails, the response
 * becomes a 500 in HAXcms's error shape with the code
 * BROWSER_STORAGE_WRITE_FAILED: a save never reports success unless it
 * reached the folder. The unsaved files are retried on the next write.
 *
 * Requests carry the address of the page HAXcms is shown on (boot's
 * `origin`, e.g. https://haxtheweb.github.io): the Host header, and whether
 * the connection counts as https, come from it, and Origin / Referer are
 * passed through as the browser sent them. haxcms-nodejs builds some
 * absolute URLs from the request's host (the file upload endpoint, for one),
 * so they have to be addresses the page can actually reach. Without an
 * origin (tests that talk to the Worker directly) it is http://localhost.
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const { DirectoryStorage } = require("./storage.cjs");
const publish = require("./publish.cjs");
const { installShippedPlugins } = require("./plugins.cjs");
const CORE_MODULES = require("./core-modules.cjs");
const { createRemoteRoot } = require("./remote.cjs");
const { createPluginText } = require("./plugin-text.cjs");
const { getLanguage } = require("haxcms-nodejs/lib/languageRegistry.js");

// how haxcms-nodejs reads a plugin's words. One from before it did has no such
// file (scripts/build.mjs gives an empty one), and Launch names plugins in
// English
const pluginLocales = require("haxcms-nodejs/lib/plugins/pluginLocales.js");

const pluginText = createPluginText({
  fs,
  path,
  getLanguage,
  // beside the Worker's own script
  fetchJson: async (address) => {
    const response = await globalThis.fetch(
      new URL(address, globalThis.location.href).href,
    );
    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }
    return response.json();
  },
});

const DEFAULT_ORIGIN = "http://localhost";

const state = {
  HAXCMS: null,
  app: null,
  storage: null,
  origin: new URL(DEFAULT_ORIGIN),
  // the local user's sign-in for this boot (see boot)
  credentials: null,
  // a move into a folder that already holds sites (beginMerge)
  merge: null,
  // the shipped plugins handed to haxcms-nodejs at boot (plugins.cjs)
  plugins: [],
};

const READ_ONLY_METHODS = ["GET", "HEAD", "OPTIONS"];
// the only changes taken while sites move into a folder (beginMerge): the
// local user's sign-in and the clones the move itself makes
const MERGE_WRITES =
  /^\/system\/api\/v1\/(session\/login|sites\/[^/]+\/clone)$/;

// What the bundle replaced with stubs (scripts/build.mjs writes the list in
// place of this string), plus any stub that has loaded since: the features
// people can't use here, known at boot.
const BUNDLE_STUBBED = "@@HAXCMS_BROWSER_STUBBED@@";

function unavailableModules() {
  let stubbed = [];
  try {
    stubbed = JSON.parse(BUNDLE_STUBBED);
  } catch {
    // not built by scripts/build.mjs
  }
  const loaded = Array.from(globalThis.__haxcmsUnavailable || []);
  return Array.from(new Set(stubbed.concat(loaded))).sort();
}

// The private config cascade for this deploy (haxtheweb/issues#3447 step 3):
// HAXcms's own _config (settings, plugin records, per-site private data under
// siteData/<uuid>, user skeletons and files) lives in this origin's private
// file system, never in the folder or cloud storage the sites are kept in,
// so it is never published, shared or committed with them. haxcms-nodejs
// makes its config at <homedir>/.haxcmsconfig in this runtime (os shim:
// homedir is /home); a site store name can never start with "." (see
// BROWSER_STORE_NAME), so the private store can't be picked for sites.
const PRIVATE_CONFIG_STORE = ".haxcms-private-config";
const PRIVATE_CONFIG_ROOT = "/home/.haxcmsconfig";
// transient folders of the config, never kept
const PRIVATE_CONFIG_SKIP = ["tmp", "cache"];

async function privateConfigHandle() {
  const storageManager = globalThis.navigator && globalThis.navigator.storage;
  if (!storageManager || typeof storageManager.getDirectory !== "function") {
    return null;
  }
  const root = await storageManager.getDirectory();
  return root.getDirectoryHandle(PRIVATE_CONFIG_STORE, { create: true });
}

// handle -> volume before haxcms-nodejs boots, so it finds its saved config
// instead of making a new one. A copy without the config marker (a save cut
// short before the first flush finished) is dropped: haxcms-nodejs then makes
// a fresh config, as on a first visit.
async function loadPrivateConfig() {
  let handle = null;
  try {
    handle = await privateConfigHandle();
  } catch {
    return null;
  }
  if (!handle) {
    return null;
  }
  const storage = new DirectoryStorage({
    fs,
    path,
    handle,
    root: PRIVATE_CONFIG_ROOT,
    skipTop: PRIVATE_CONFIG_SKIP,
  });
  const loaded = await storage.load();
  if (
    loaded.files > 0 &&
    !fs.existsSync(path.join(PRIVATE_CONFIG_ROOT, ".isHAXcmsConfig"))
  ) {
    fs.rmSync(PRIVATE_CONFIG_ROOT, { recursive: true, force: true });
    return new DirectoryStorage({
      fs,
      path,
      handle,
      root: PRIVATE_CONFIG_ROOT,
      skipTop: PRIVATE_CONFIG_SKIP,
    });
  }
  if (loaded.files === 0) {
    // nothing saved yet: let haxcms-nodejs make the folder itself
    fs.rmSync(PRIVATE_CONFIG_ROOT, { recursive: true, force: true });
  }
  return storage;
}

function sitesFolder() {
  const HAXCMS = requireBooted();
  return path.join(HAXCMS.HAXCMS_ROOT, HAXCMS.sitesDirectory);
}

function storageFor(handle) {
  return new DirectoryStorage({ fs, path, handle, root: sitesFolder() });
}

// Cloud storage signs in with the page's tokens. The Worker asks the page
// for a current one (and for a renewed one when the service says it has run
// out); the answer comes back as a "token-reply" message, outside the
// one-message-at-a-time queue, so a save waiting for a token can't block it.
let nextTokenRequest = 0;
// request id -> the function that settles it (an object with no prototype,
// so only ids set here are found)
const tokenWaiters = Object.create(null);
function requestToken(provider, force) {
  return new Promise((resolve) => {
    const requestId = ++nextTokenRequest;
    const timer = setTimeout(() => {
      delete tokenWaiters[requestId];
      resolve(null);
    }, 60 * 1000);
    tokenWaiters[requestId] = (token) => {
      clearTimeout(timer);
      resolve(typeof token === "string" && token ? token : null);
    };
    globalThis.postMessage({
      type: "token-request",
      requestId,
      provider,
      force: !!force,
    });
  });
}

// The browser's own storage (the origin private file system), opened here by
// name. The name is one folder directly inside that storage, never a path.
const BROWSER_STORE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
async function browserStoreHandle(name) {
  if (typeof name !== "string" || !BROWSER_STORE_NAME.test(name)) {
    throw new Error("that is not a name for browser storage");
  }
  const storageManager = globalThis.navigator && globalThis.navigator.storage;
  if (!storageManager || typeof storageManager.getDirectory !== "function") {
    throw new Error("this browser has no storage a Worker can use");
  }
  const root = await storageManager.getDirectory();
  return root.getDirectoryHandle(name, { create: true });
}

// the directory handle for a storage choice: a folder handle the page
// passed, the browser's own storage opened here by name (a handle cannot be
// sent to a Worker in every browser), or cloud storage built here
async function handleFor(choice) {
  if (choice && choice.handle) {
    return choice.handle;
  }
  if (choice && choice.browser) {
    return browserStoreHandle(choice.browser);
  }
  if (choice && choice.remote) {
    const remote = choice.remote;
    return createRemoteRoot({
      provider: remote.provider,
      webdav: remote.webdav,
      getToken: (force) => requestToken(remote.provider, force),
    });
  }
  return null;
}

function requireBooted() {
  if (!state.HAXCMS) {
    throw new Error("boot must be called first");
  }
  return state.HAXCMS;
}

// llms-full.txt as haxcms-nodejs answers it, so a static host has it too;
// anything but a 200 (a private site answers 404) adds nothing
async function llmsFullExtra(HAXCMS, name) {
  const extras = [];
  const llms = await handlers.request({
    method: "GET",
    url: "/" + HAXCMS.sitesDirectory + "/" + name + "/llms-full.txt",
    headers: { accept: "text/markdown" },
    binary: true,
  });
  if (llms && llms.status === 200 && llms.body) {
    extras.push({ path: "llms-full.txt", bytes: new Uint8Array(llms.body) });
  }
  return extras;
}

// The pages a static host serves, rendered by haxcms-nodejs with each
// page's metadata and text (haxtheweb/issues#3352); the address is the
// one the site was published to before (its CNAME), if any. A
// haxcms-nodejs without the renderer, or a failure, adds nothing: the
// publish then ships the ghpages.html shell as before.
// The plugins a site has on that a visitor would miss or see changed on a
// static copy, for the Launch dialog (haxtheweb/issues#3563): what each one
// that says so does there instead (its manifest's staticFallback), and the
// pages with a block that needs the live site. { needsServer: [{ id, title,
// instead, pages }] }. One that works the same anywhere, or only helps the
// author, is not named.
async function pluginsNeedingAServer(HAXCMS, name, lang) {
  const pluginSystem = require("haxcms-nodejs/lib/plugins/pluginSystem.js");
  const {
    staticPluginReport,
  } = require("haxcms-nodejs/lib/plugins/staticPlugins.js");
  if (typeof pluginSystem.host !== "function" || !staticPluginReport) {
    return { needsServer: [] };
  }
  const site = await readSite(HAXCMS, name);
  const running = await pluginSystem.host(site, { user: null });
  const { liveOnly } = await staticPluginReport(site);
  const out = [];
  for (const p of (running && running.plugins) || []) {
    if (p.status !== "active" && p.status !== "inactive") {
      continue;
    }
    const manifest = inLanguage(p, lang);
    const blocks = liveOnly.find((entry) => entry.id === p.id);
    if (manifest.staticFallback || blocks) {
      out.push({
        id: p.id,
        title: manifest.title || p.id,
        instead: manifest.staticFallback || "",
        pages: blocks ? blocks.pages.length : 0,
      });
    }
  }
  return { needsServer: out };
}

// a plugin's manifest with its words in a language, where it has them
function inLanguage(plugin, lang) {
  const manifest = plugin.manifest || {};
  return pluginLocales && pluginLocales.localize
    ? pluginLocales.localize(
        manifest,
        "plugin",
        pluginLocales.wordsOf(plugin.dir, lang),
      )
    : manifest;
}

// the site's own language goes out with it: a static copy carries its
// plugins' words, and only what has been fetched is here to carry
async function siteLanguage(HAXCMS, name) {
  try {
    const { metadata } = (await readSite(HAXCMS, name)).manifest;
    await pluginText.load(metadata.site.settings.lang);
  } catch {
    // a site that says no language is in English
  }
}

// HAXCMSSite.load reads the site as it is (HAXCMS.loadSite can upgrade an old
// site's files, and publishing never changes a site)
async function readSite(HAXCMS, name) {
  const { HAXCMSSite } = require("haxcms-nodejs/lib/HAXCMS.js");
  const site = new HAXCMSSite();
  await site.load(
    HAXCMS.HAXCMS_ROOT + HAXCMS.sitesDirectory,
    HAXCMS.basePath + HAXCMS.sitesDirectory + "/",
    name,
  );
  return site;
}

async function renderedPages(HAXCMS, name) {
  const staticPages = require("haxcms-nodejs/lib/staticPages.js");
  if (!staticPages || typeof staticPages.renderStaticPages !== "function") {
    return [];
  }
  try {
    const site = await readSite(HAXCMS, name);
    let domain = "";
    const cname = path.join(sitesFolder(), name, "CNAME");
    if (fs.existsSync(cname)) {
      const value = String(fs.readFileSync(cname, "utf8")).trim();
      if (/^[a-z0-9.-]+$/i.test(value)) {
        domain = "https://" + value + "/";
      }
    }
    const pages = await staticPages.renderStaticPages(site, { domain });
    const encoder = new TextEncoder();
    return pages.map((page) => ({
      path: page.path,
      bytes: encoder.encode(page.html),
    }));
  } catch {
    return [];
  }
}

const handlers = {
  async boot({ snapshot, root, basePath, origin, storage, features }) {
    if (state.HAXCMS) {
      throw new Error("already booted");
    }
    if (origin) {
      state.origin = new URL(origin);
    }
    const start = performance.now();
    const volume = fs.__volume;
    for (const [file, base64] of Object.entries(snapshot || {})) {
      volume.mkdirSync(path.dirname(file), { recursive: true });
      volume.writeFileSync(file, Buffer.from(base64, "base64"));
    }
    const haxcmsRoot = root || "/haxcms";
    // homedir (/home) is where haxcms-nodejs creates its default config
    for (const dir of [haxcmsRoot, "/home", "/tmp"]) {
      volume.mkdirSync(dir, { recursive: true });
    }
    // the private config comes back before haxcms-nodejs looks for it
    // only when the person keeps their sites somewhere: a visit that keeps
    // nothing keeps no config either
    const privateConfig = storage ? await loadPrivateConfig() : null;
    process.env.HAXCMS_ROOT = haxcmsRoot + "/";
    process.env.HAXCMS_EMBEDDED = "1";
    // where this backend runs, for the plugin platform (spec/14)
    process.env.HAXCMS_TARGET = "browser";
    process.env.HAXCMS_DISABLE_JWT_CHECKS = "true";
    // a site zip (Open in HAX, haxtheweb/issues#3405) can carry the site's own
    // code; servers leave this off, here HAXcms serves only this tab's person
    process.env.HAXCMS_SITE_ZIP_IMPORT = "true";
    process.chdir(haxcmsRoot);
    // One person, in their own tab: there is no password for them to know.
    // HAXcms takes the local user from runtime credentials made fresh for
    // this boot and never stored or shown, so no password is hashed at boot
    // or checked against a hash at sign-in (haxtheweb/issues#3452). Only this
    // Worker holds them, and only the page that made it can message it.
    const secret = new Uint8Array(32);
    globalThis.crypto.getRandomValues(secret);
    state.credentials = {
      username: "admin",
      password: Array.from(secret, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join(""),
    };
    globalThis.HAXCMS_RUNTIME_CREDENTIALS = state.credentials;
    const appModule = require("haxcms-nodejs/app.js");
    if (!appModule.embeddedRuntime) {
      throw new Error(
        "this haxcms-nodejs does not support HAXCMS_EMBEDDED; build against a version that does",
      );
    }
    await appModule.appReady;
    const { HAXCMS } = require("haxcms-nodejs/lib/HAXCMS.js");
    if (basePath) {
      HAXCMS.basePath = String(basePath);
    }
    state.app = appModule.app;
    state.HAXCMS = HAXCMS;
    // the plugins this build ships (src/runtime/plugins.cjs), locked on and
    // told what this tab can do; haxcms-nodejs's loader does the rest
    state.plugins = await installShippedPlugins({
      pluginSystem: require("haxcms-nodejs/lib/plugins/pluginSystem.js"),
      sourceDir: "/haxcms-browser/plugins",
      root: HAXCMS.HAXCMS_ROOT,
      basePath: HAXCMS.basePath,
      features: features || {},
      coreModules: CORE_MODULES,
    });
    // kept only when haxcms-nodejs used the folder it was loaded into; then
    // saved right away, so a first visit's config survives a reload
    state.privateConfig = null;
    if (privateConfig && HAXCMS.configDirectory === PRIVATE_CONFIG_ROOT) {
      try {
        await privateConfig.flush();
        state.privateConfig = privateConfig;
      } catch (e) {
        console.error(
          "[haxcms-browser] private config not saved: " +
            String((e && e.message) || e),
        );
      }
    }
    let loaded = null;
    const handle = await handleFor(storage);
    if (handle) {
      state.storage = storageFor(handle);
      loaded = await state.storage.load();
    }
    return {
      loaded,
      mode: HAXCMS.runtimeServerMode || "multisite",
      bootMs: Math.round(performance.now() - start),
      privateConfig: !!state.privateConfig,
      unavailable: unavailableModules(),
      plugins: state.plugins,
    };
  },
  async request({ method, url, headers, body, binary }) {
    requireBooted();
    const target = String(url || "/");
    if (target.charAt(0) !== "/") {
      throw new Error("request url must be a path, e.g. /system/api/v1/sites");
    }
    const out = {};
    const incoming = headers || {};
    for (const name of Object.keys(incoming)) {
      out[name.toLowerCase()] = String(incoming[name]);
    }
    out.host = state.origin.host;
    await pluginText.loadFor(target);
    let payload = null;
    if (typeof body === "string") {
      payload = Buffer.from(body, "base64");
    } else if (body) {
      payload = Buffer.from(body);
    }
    if (payload && out["content-length"] === undefined) {
      out["content-length"] = String(payload.length);
    }
    if (
      state.merge &&
      READ_ONLY_METHODS.indexOf(String(method || "GET").toUpperCase()) === -1 &&
      !MERGE_WRITES.test(target.split("?")[0])
    ) {
      // sites are being moved into a folder: there is no storage to save to
      // until that ends, so a change is refused rather than kept only in
      // memory
      const refused = Buffer.from(
        JSON.stringify({
          status: 503,
          data: {
            message:
              "Your sites are being moved into a folder. Try again in a moment.",
            code: "BROWSER_STORAGE_BUSY",
          },
        }),
      );
      return {
        saveFailed: null,
        status: 503,
        statusText: "Service Unavailable",
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: binary
          ? refused.buffer.slice(
              refused.byteOffset,
              refused.byteOffset + refused.byteLength,
            )
          : refused.toString("base64"),
      };
    }
    const response = await http.dispatch(state.app, {
      method,
      url: target,
      headers: out,
      body: payload,
      encrypted: state.origin.protocol === "https:",
    });
    let bytes = response.body;
    let saveFailed = null;
    const verb = String(method || "GET").toUpperCase();
    if (
      (state.storage || state.privateConfig) &&
      READ_ONLY_METHODS.indexOf(verb) === -1
    ) {
      try {
        if (state.storage) {
          await state.storage.flush();
        }
        if (state.privateConfig) {
          await state.privateConfig.flush();
        }
      } catch (e) {
        // the change exists in memory but not in the folder: do not let the
        // caller believe it was saved
        saveFailed = String((e && e.message) || e);
        console.error("[haxcms-browser] " + saveFailed);
        response.status = 500;
        response.statusText = "Internal Server Error";
        response.headers = {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        };
        bytes = Buffer.from(
          JSON.stringify({
            status: 500,
            data: {
              message:
                "Your changes could not be saved to storage. " + saveFailed,
              code: "BROWSER_STORAGE_WRITE_FAILED",
            },
          }),
        );
      }
    }
    return {
      saveFailed,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      body: binary
        ? bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          )
        : bytes.toString("base64"),
    };
  },
  async useStorage(choice) {
    requireBooted();
    const handle = await handleFor(choice);
    if (!handle) {
      throw new Error("no storage to use");
    }
    const storage = storageFor(handle);
    // nothing is known to be on the new handle, so this writes everything
    const result = await storage.flush();
    state.storage = storage;
    return result;
  },
  async beginMerge(choice) {
    requireBooted();
    if (state.merge) {
      throw new Error("already moving sites into a folder");
    }
    const handle = await handleFor(choice);
    if (!handle) {
      throw new Error("no folder to move the sites into");
    }
    const root = sitesFolder();
    fs.mkdirSync(root, { recursive: true });
    const ours = new Set(
      fs
        .readdirSync(root)
        .filter((name) => fs.lstatSync(path.join(root, name)).isDirectory()),
    );
    const clashes = [];
    const placeholders = [];
    for await (const [name, entry] of handle.entries()) {
      if (entry.kind !== "directory" || name.charAt(0) === ".") {
        continue;
      }
      if (ours.has(name)) {
        clashes.push(name);
      } else {
        // an empty folder of the same name keeps it taken while sites are
        // cloned (HAXCMS.getUniqueName looks at the volume)
        fs.mkdirSync(path.join(root, name));
        placeholders.push(name);
      }
    }
    // nothing is written to the storage from before while this runs: it
    // keeps the sites exactly as they were
    state.merge = { previous: state.storage, handle, placeholders, clashes };
    state.storage = null;
    return { clashes: clashes.slice() };
  },
  async finishMerge({ cancel, clones }) {
    requireBooted();
    const merge = state.merge;
    if (!merge) {
      throw new Error("no move into a folder is under way");
    }
    state.merge = null;
    const root = sitesFolder();
    const remove = (name) => {
      // only a single folder name under the sites folder
      if (
        typeof name === "string" &&
        name !== "" &&
        name.indexOf("/") === -1 &&
        name !== "." &&
        name !== ".."
      ) {
        fs.rmSync(path.join(root, name), { recursive: true, force: true });
      }
    };
    for (const name of merge.placeholders) {
      remove(name);
    }
    if (cancel) {
      for (const name of Array.isArray(clones) ? clones : []) {
        if (merge.clashes.indexOf(name) === -1) {
          remove(name);
        }
      }
      state.storage = merge.previous;
      return { cancelled: true };
    }
    // the folder's copy of a clashing name is the one kept under that name;
    // this side's copy was cloned under a new name before this
    for (const name of merge.clashes) {
      remove(name);
    }
    const storage = storageFor(merge.handle);
    const loaded = await storage.load();
    // what came from the folder is known to be there, so this writes only
    // the sites the folder did not have
    const written = await storage.flush();
    state.storage = storage;
    return { loaded, written };
  },
  async refreshStorage() {
    requireBooted();
    if (!state.storage) {
      return { updated: 0, removed: 0 };
    }
    return state.storage.refresh();
  },
  async signIn() {
    requireBooted();
    // the runtime credentials boot gave HAXcms
    const credentials = {
      username: state.credentials.username,
      password: state.credentials.password,
    };
    return handlers.request({
      method: "POST",
      url: "/system/api/v1/session/login",
      headers: {
        "content-type": "application/json",
        origin: state.origin.origin,
      },
      body: Buffer.from(JSON.stringify(credentials)).toString("base64"),
    });
  },
  readFile({ path: file }) {
    requireBooted();
    return fs.readFileSync(file).toString("base64");
  },
  hashPassword({ password }) {
    return requireBooted().hashPassword(password);
  },
  listSites() {
    requireBooted();
    return publish.listSites(fs, path, sitesFolder());
  },
  async inspectRemote({ remote }) {
    requireBooted();
    const handle = await handleFor({ remote });
    let entries = 0;
    for await (const entry of handle.entries()) {
      if (entry) {
        entries++;
      }
    }
    return { entries };
  },
  async sitePlugins({ name, lang }) {
    const HAXCMS = requireBooted();
    if (!publish.validSiteName(name)) {
      throw new Error("not a site name: " + String(name));
    }
    await pluginText.load(lang);
    return pluginsNeedingAServer(HAXCMS, name, lang);
  },
  async siteFiles({ name }) {
    const HAXCMS = requireBooted();
    if (!publish.validSiteName(name)) {
      throw new Error("not a site name: " + String(name));
    }
    const siteDir = path.join(sitesFolder(), name);
    if (!fs.existsSync(siteDir) || !fs.lstatSync(siteDir).isDirectory()) {
      throw new Error("no site named " + name);
    }
    await siteLanguage(HAXCMS, name);
    const extras = await llmsFullExtra(HAXCMS, name);
    const pages = await renderedPages(HAXCMS, name);
    const files = publish.publishFiles(fs, path, siteDir, extras, pages);
    return {
      files: files.map((file) => {
        const bytes =
          file.bytes instanceof Uint8Array
            ? file.bytes
            : new Uint8Array(file.bytes);
        return {
          path: file.path,
          body: bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ),
        };
      }),
    };
  },
  async packSite({ name }) {
    const HAXCMS = requireBooted();
    if (!publish.validSiteName(name)) {
      throw new Error("not a site name: " + String(name));
    }
    const siteDir = path.join(sitesFolder(), name);
    if (!fs.existsSync(siteDir) || !fs.lstatSync(siteDir).isDirectory()) {
      throw new Error("no site named " + name);
    }
    await siteLanguage(HAXCMS, name);
    const extras = await llmsFullExtra(HAXCMS, name);
    const pages = await renderedPages(HAXCMS, name);
    return publish.packSite(fs, path, siteDir, extras, pages);
  },
};

// message type -> handler; only these names can be called
// Each message type is named here: nothing a message says picks a function.
function handle(message) {
  switch (message.type) {
    case "boot":
      return handlers.boot(message);
    case "request":
      return handlers.request(message);
    case "useStorage":
      return handlers.useStorage(message);
    case "beginMerge":
      return handlers.beginMerge(message);
    case "finishMerge":
      return handlers.finishMerge(message);
    case "refreshStorage":
      return handlers.refreshStorage(message);
    case "signIn":
      return handlers.signIn(message);
    case "readFile":
      return handlers.readFile(message);
    case "hashPassword":
      return handlers.hashPassword(message);
    case "listSites":
      return handlers.listSites(message);
    case "packSite":
      return handlers.packSite(message);
    case "sitePlugins":
      return handlers.sitePlugins(message);
    case "siteFiles":
      return handlers.siteFiles(message);
    case "inspectRemote":
      return handlers.inspectRemote(message);
    default:
      throw new Error("unknown message type " + String(message.type));
  }
}

// One message at a time. A message that never settles would hold up every
// later one, so two things end it early: an error nothing caught while it
// was running (in Node that would have ended the process), and a time limit.
const MESSAGE_TIMEOUT_MS = 10 * 60 * 1000;
let failCurrent = null;

globalThis.addEventListener("error", (event) => {
  if (failCurrent) {
    failCurrent(event.error || new Error(event.message));
    event.preventDefault();
  }
});
globalThis.addEventListener("unhandledrejection", (event) => {
  if (failCurrent) {
    failCurrent(event.reason);
    event.preventDefault();
  }
});

function run(message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(message.type + " took too long and was stopped")),
      MESSAGE_TIMEOUT_MS,
    );
    failCurrent = reject;
    Promise.resolve()
      .then(() => handle(message))
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  }).finally(() => {
    failCurrent = null;
  });
}

let queue = Promise.resolve();
globalThis.onmessage = (event) => {
  const message = event.data || {};
  if (message.type === "token-reply") {
    // answered at once, outside the queue (see requestToken); only an id
    // this Worker handed out finds a waiting request
    const requestId = Number(message.requestId);
    if (
      Number.isInteger(requestId) &&
      Object.prototype.hasOwnProperty.call(tokenWaiters, requestId)
    ) {
      const waiting = tokenWaiters[requestId];
      delete tokenWaiters[requestId];
      if (typeof waiting === "function") {
        waiting(message.token);
      }
    }
    return;
  }
  queue = queue.then(async () => {
    try {
      const result = await run(message);
      const transfer =
        result && result.body instanceof ArrayBuffer ? [result.body] : [];
      if (result && Array.isArray(result.files)) {
        for (const file of result.files) {
          if (file && file.body instanceof ArrayBuffer) {
            transfer.push(file.body);
          }
        }
      }
      globalThis.postMessage({ id: message.id, ok: true, result }, transfer);
    } catch (e) {
      console.error("[haxcms-browser] " + String((e && e.stack) || e));
      globalThis.postMessage({
        id: message.id,
        ok: false,
        error: String((e && e.stack) || e),
      });
    }
  });
};
