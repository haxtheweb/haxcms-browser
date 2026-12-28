/**
 * Bundle haxcms-nodejs to run in a browser Worker (haxtheweb/issues#3331).
 *
 *   node scripts/build.mjs
 *       builds against the installed @haxtheweb/haxcms-nodejs (its dist/)
 *   HAXCMS_NODEJS_SRC=/path/to/haxcms-nodejs/src node scripts/build.mjs
 *       builds against another checkout, e.g. haxcms-nodejs main in CI
 *
 * Output (dist/):
 *   haxcms-worker.js     the Worker: haxcms-nodejs + browser shims
 *   haxcms-snapshot.json the static files haxcms-nodejs reads from disk at
 *                        runtime (boilerplate, coreConfig, lib data files),
 *                        loaded into the in-memory volume on boot
 *   plugin-text/locales/plugins.<language>.json
 *                        what the plugins say in one other language, fetched
 *                        when it is needed (src/runtime/plugin-text.cjs)
 *   meta.json            esbuild metafile, for size reports
 *
 * Nothing in haxcms-nodejs is copied or edited: Node built-ins are swapped
 * for browser versions at bundle time, and packages that can only run on a
 * server are replaced with a stub that throws when used. The stub list is
 * reported by the Worker on boot so the UI can say what is unavailable.
 */
import * as esbuild from "esbuild";
import console from "node:console";
import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = process.env.HAXCMS_NODEJS_SRC
  ? path.resolve(process.env.HAXCMS_NODEJS_SRC)
  : path.join(
      path.dirname(require.resolve("@haxtheweb/haxcms-nodejs/package.json")),
      "dist",
    );
const SHIMS = path.join(root, "src/runtime/shims");
// @jspm/core's exports map sends the "node" condition to its Node builds, so
// find the package folder and point at nodelibs/browser/ directly.
function packageRoot(resolved) {
  let dir = path.dirname(resolved);
  while (!fs.existsSync(path.join(dir, "package.json"))) {
    dir = path.dirname(dir);
  }
  return dir;
}
const JSPM = path.join(
  packageRoot(require.resolve("@jspm/core/nodelibs/path")),
  "nodelibs/browser/",
);

// Node built-ins: browser implementations from @jspm/core (Apache-2.0), or
// local shims where the worker needs different behavior.
const builtins = {
  fs: path.join(SHIMS, "fs.cjs"),
  "graceful-fs": path.join(SHIMS, "fs.cjs"),
  "fs/promises": path.join(SHIMS, "fs-promises.cjs"),
  os: path.join(SHIMS, "os.cjs"),
  process: path.join(SHIMS, "process.cjs"),
  async_hooks: path.join(SHIMS, "async_hooks.cjs"),
  crypto: path.join(SHIMS, "crypto.cjs"),
  http: path.join(SHIMS, "http.cjs"),
  // outbound requests through the browser's fetch (haxtheweb/issues#3389)
  https: path.join(SHIMS, "https.cjs"),
  dns: path.join(SHIMS, "dns.cjs"),
  // not a Node built-in, but replaced the same way: the browser's own image
  // decoder and canvas stand in for the native library
  sharp: path.join(SHIMS, "sharp.cjs"),
  tty: path.join(SHIMS, "tty.cjs"),
  net: path.join(SHIMS, "net.cjs"),
  path: JSPM + "path.js",
  events: JSPM + "events.js",
  stream: JSPM + "stream.js",
  util: JSPM + "util.js",
  buffer: JSPM + "buffer.js",
  url: JSPM + "url.js",
  querystring: JSPM + "querystring.js",
  string_decoder: JSPM + "string_decoder.js",
  assert: JSPM + "assert.js",
  constants: JSPM + "constants.js",
  zlib: JSPM + "zlib.js",
  timers: JSPM + "timers.js",
};
// Node built-ins with no browser equivalent.
const unavailableBuiltins = new Set([
  "child_process",
  "cluster",
  "dgram",
  "http2",
  "inspector",
  "module",
  "perf_hooks",
  "readline",
  "tls",
  "v8",
  "vm",
  "worker_threads",
]);
// Packages that need a server, a native binary or a real DOM. Stubbed until
// the runtime has a browser replacement (see README "What is not available").
const unavailablePackages = [
  "chokidar",
  "git-interface",
  "open",
  "puppeteer-core",
  "ws",
];

// worker.cjs holds this string; the build puts the list of stubbed modules
// in its place (a JSON array, as a string literal)
const STUBBED_PLACEHOLDER = '"@@HAXCMS_BROWSER_STUBBED@@"';

function isUnavailablePackage(id) {
  return unavailablePackages.some((p) => id === p || id.startsWith(p + "/"));
}

const STUB_SOURCE = (name) => `const name = ${JSON.stringify(name)};
const used = () => { throw new Error(name + " is not available in the browser runtime"); };
if (!globalThis.__haxcmsUnavailable) { globalThis.__haxcmsUnavailable = new Set(); }
globalThis.__haxcmsUnavailable.add(name);
// Loading the module works (property reads, "class X extends stub"); calling
// or constructing anything from it throws.
const stub = new Proxy(function () {}, {
  get: (t, key) => {
    if (key === "__esModule") { return false; }
    if (key === "then") { return undefined; }
    if (key === Symbol.toPrimitive) { return () => name; }
    return stub;
  },
  apply: used,
  construct: used,
});
module.exports = stub;
`;

const haxcmsBrowserPlugin = {
  name: "haxcms-browser",
  setup(build) {
    // Modules newer than some haxcms-nodejs versions this builds against;
    // without one the bundle gets an empty module and what needs it does
    // without, as before:
    // - staticPages.js (haxtheweb/issues#3352): Publish packs the
    //   ghpages.html shell
    // - plugins/pluginSystem.js (haxtheweb/issues#3172): the plugin
    //   platform; without it the shipped plugins are not handed over
    // - plugins/staticPlugins.js (haxtheweb/issues#3513): what a static copy
    //   does with a plugin's blocks, said in the Launch dialog
    // - plugins/pluginLocales.js (haxtheweb/issues#3522): what plugins say in
    //   other languages; without it they are in English
    // - plugins/spec/{optional,core}-plugins/<id>/src/nodejs/index.js
    //   (haxtheweb/issues#3364): the core plugins this build ships (CORE in
    //   src/runtime/plugins.cjs), in whichever of the spec's two folders this
    //   haxcms-nodejs carries them; one it does not carry is skipped at boot
    const OPTIONAL = new Set([
      "plugins/pluginLocales.js",
      "staticPages.js",
      "plugins/pluginSystem.js",
      "plugins/staticPlugins.js",
    ]);
    const CORE_ENTRY =
      /^plugins\/spec\/(optional|core)-plugins\/[a-z0-9-]+\/src\/nodejs\/index\.js$/;
    build.onResolve(
      {
        filter:
          /^haxcms-nodejs\/lib\/(([A-Za-z]+\/)?[A-Za-z]+|plugins\/spec\/(optional|core)-plugins\/[a-z0-9-]+\/src\/nodejs\/index)\.js$/,
      },
      (args) => {
        const file = args.path.slice("haxcms-nodejs/lib/".length);
        if (
          (OPTIONAL.has(file) || CORE_ENTRY.test(file)) &&
          !fs.existsSync(path.join(SRC, "lib", file))
        ) {
          return { path: file, namespace: "optional-missing" };
        }
        // shims reach a haxcms-nodejs module (the one the bundle already has)
        // with "haxcms-nodejs/lib/<file>.js"
        return { path: path.join(SRC, "lib", file) };
      },
    );
    build.onLoad({ filter: /.*/, namespace: "optional-missing" }, () => ({
      loader: "js",
      contents: "module.exports = {};",
    }));
    // One stream implementation for everything. Several packages bring
    // their own old copy of Node's streams (readable-stream 2 and 3); mixed
    // with the Worker's "stream" they break when one pipes into the other
    // (archiver's folder globbing does). Point them all at "stream".
    build.onResolve(
      {
        filter:
          /^readable-stream(\/(readable|writable|duplex|transform|passthrough))?$/,
      },
      (args) => ({
        path: args.path,
        namespace: "one-stream",
      }),
    );
    build.onLoad({ filter: /.*/, namespace: "one-stream" }, (args) => {
      const part = args.path.split("/")[1];
      const names = {
        readable: "Readable",
        writable: "Writable",
        duplex: "Duplex",
        transform: "Transform",
        passthrough: "PassThrough",
      };
      return {
        loader: "js",
        resolveDir: SHIMS,
        contents: part
          ? `module.exports = require("stream").${names[part]};`
          : `module.exports = require("stream");`,
      };
    });
    // shims reach a @jspm/core module directly with "jspm:<name>"
    build.onResolve({ filter: /^jspm:/ }, (args) => ({
      path: JSPM + args.path.slice(5) + ".js",
      namespace: "jspm",
    }));
    build.onResolve({ filter: /.*/ }, (args) => {
      const id = args.path.replace(/^node:/, "");
      if (builtins[id]) {
        const target = builtins[id];
        // @jspm/core modules are ESM with a default export, but CommonJS
        // callers expect the default itself (util.inherits(X, require("stream"))).
        if (target.startsWith(JSPM) && args.namespace !== "jspm") {
          return { path: target, namespace: "jspm" };
        }
        return { path: target };
      }
      if (
        unavailableBuiltins.has(id.split("/")[0]) ||
        isUnavailablePackage(id)
      ) {
        return { path: id, namespace: "unavailable" };
      }
      return null;
    });
    build.onResolve({ filter: /.*/, namespace: "jspm" }, (args) => ({
      path: args.path,
    }));
    build.onLoad({ filter: /.*/, namespace: "jspm" }, (args) => ({
      loader: "js",
      resolveDir: path.dirname(args.path),
      contents: `const m = require(${JSON.stringify(args.path)});
const d = m.default || m;
if (d !== m) {
  for (const k of Object.keys(m)) {
    if (k !== "default" && !(k in d)) { try { d[k] = m[k]; } catch (e) { /* read-only */ } }
  }
}
module.exports = d;`,
    }));
    build.onLoad({ filter: /.*/, namespace: "unavailable" }, (args) => ({
      loader: "js",
      contents: STUB_SOURCE(args.path),
    }));
    // Every haxcms-nodejs file gets a stable __dirname/__filename inside the
    // volume (/app/...), which is where the snapshot puts its data files.
    const srcPrefix = SRC + path.sep;
    build.onLoad({ filter: /\.c?js$/ }, (args) => {
      if (!args.path.startsWith(srcPrefix)) {
        return null;
      }
      const rel =
        "/app/" + path.relative(SRC, args.path).split(path.sep).join("/");
      return {
        loader: "js",
        contents:
          `var __filename = ${JSON.stringify(rel)}, __dirname = ${JSON.stringify(path.posix.dirname(rel))};\n` +
          // a #! line is only valid as the very first line
          fs.readFileSync(args.path, "utf8").replace(/^#![^\n]*/, ""),
      };
    });
  },
};

// The data files haxcms-nodejs reads at runtime, keyed by volume path.
// a plugin's words in one language: its own text, and its blocks'
const PLUGIN_WORDS =
  /^\/(?:registries|frontend\/dist)\/locales\/(?:[^/]+\.)?([A-Za-z-]+)\.json$/;
const { INDEX: PLUGIN_TEXT_INDEX } = require(
  path.join(root, "src/runtime/plugin-text.cjs"),
);

/**
 * @param {Map} languages filled with what the plugins say in each other
 *   language: code -> { path in the plugin spec: words }
 */
function snapshot(languages) {
  const out = {};
  const add = (abs) => {
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(abs)) {
        add(path.join(abs, name));
      }
      return;
    }
    const rel = path.relative(SRC, abs).split(path.sep).join("/");
    out["/app/" + rel] = fs.readFileSync(abs).toString("base64");
  };
  add(path.join(SRC, "boilerplate"));
  add(path.join(SRC, "coreConfig"));
  // the release version HAXCMS.getHAXCMSVersion() reads (System Settings,
  // Status); without it the browser reports "unknown"
  if (fs.existsSync(path.join(SRC, ".version"))) {
    add(path.join(SRC, ".version"));
  }
  // the OpenAPI specs the API serves and validates against
  if (fs.existsSync(path.join(SRC, "openapi"))) {
    add(path.join(SRC, "openapi"));
  }
  // the dashboard page and its small assets. The front-end build itself
  // (public/build, the wc-registry files) is far too big for the volume; a
  // host page serves it as static files instead (see scripts/build-site.mjs).
  for (const name of ["index.html", "manifest.json", "assets"]) {
    const file = path.join(SRC, "public", name);
    if (fs.existsSync(file)) {
      add(file);
    }
  }
  // What's New and the tip pool, which the notifications endpoint reads
  // from the front-end build (haxtheweb/issues#3172); small, unlike the rest
  const whatsNew = path.join(
    SRC,
    "public/build/es6/node_modules/@haxtheweb/app-hax/lib/whats-new",
  );
  for (const name of ["whats-new.json", "tips.json"]) {
    if (fs.existsSync(path.join(whatsNew, name))) {
      add(path.join(whatsNew, name));
    }
  }
  // the plugins this build ships (src/runtime/plugins.cjs), without their
  // code, which is bundled: the Worker copies them into the system contrib
  // tier at boot
  const shipped = path.join(root, "plugins");
  const addPlugin = (abs) => {
    const rel = path.relative(shipped, abs).split(path.sep);
    if (["src", "tests", "node_modules"].includes(rel[1])) {
      return;
    }
    if (fs.statSync(abs).isDirectory()) {
      for (const name of fs.readdirSync(abs)) {
        addPlugin(path.join(abs, name));
      }
      return;
    }
    out["/haxcms-browser/plugins/" + rel.join("/")] = fs
      .readFileSync(abs)
      .toString("base64");
  };
  for (const id of fs.existsSync(shipped) ? fs.readdirSync(shipped) : []) {
    addPlugin(path.join(shipped, id));
  }
  // the core plugins this build ships (CORE in src/runtime/plugins.cjs,
  // haxtheweb/issues#3364), without their code, where haxcms-nodejs's loader
  // finds its core plugins: beside the spec's package.json, which says the
  // spec is there. Only these: a plugin whose code is not bundled must not be
  // listed, except the ones no browser can run (LISTED_ONLY), which
  // haxcms-nodejs never turns on here.
  const spec = path.join(SRC, "lib", "plugins", "spec");
  const { CORE, LISTED_ONLY } = require(
    path.join(root, "src/runtime/plugins.cjs"),
  );
  const addCore = (abs, top) => {
    const rel = path.relative(top, abs).split(path.sep);
    if (["src", "tests", "node_modules"].includes(rel[0])) {
      return;
    }
    // other languages are fetched when they are needed
    const words = PLUGIN_WORDS.exec("/" + rel.join("/"));
    if (words) {
      if (words[1] !== "en") {
        if (!languages.has(words[1])) {
          languages.set(words[1], {});
        }
        languages.get(words[1])[
          path.relative(spec, abs).split(path.sep).join("/")
        ] = JSON.parse(fs.readFileSync(abs, "utf8"));
      }
      return;
    }
    if (fs.statSync(abs).isDirectory()) {
      for (const name of fs.readdirSync(abs)) {
        addCore(path.join(abs, name), top);
      }
      return;
    }
    add(abs);
  };
  if (fs.existsSync(path.join(spec, "package.json"))) {
    // haxcms-plugins keeps them in optional-plugins/ (off until enabled);
    // older spec copies had them in core-plugins/
    const folderOf = (id) =>
      ["optional-plugins", "core-plugins"].find((dir) =>
        fs.existsSync(path.join(spec, dir, id, "plugin.yaml")),
      );
    const cores = [...CORE, ...LISTED_ONLY].filter((id) => folderOf(id));
    if (cores.length) {
      add(path.join(spec, "package.json"));
      for (const id of cores) {
        const top = path.join(spec, folderOf(id), id);
        addCore(top, top);
      }
    }
  }
  // which languages there are, each with a version for its address
  if (languages.size) {
    const versions = {};
    for (const [code, files] of [...languages].sort()) {
      versions[code] = crypto
        .createHash("sha256")
        .update(JSON.stringify(files))
        .digest("hex")
        .slice(0, 16);
    }
    out[PLUGIN_TEXT_INDEX] = Buffer.from(
      JSON.stringify({
        root: "/app/" + path.relative(SRC, spec).split(path.sep).join("/"),
        languages: versions,
      }),
    ).toString("base64");
  }
  // lib's data files: JSON and YAML, and markup it reads in whole
  // (viewTransitions.html, haxcms-nodejs#414)
  for (const name of fs.readdirSync(path.join(SRC, "lib"))) {
    if (/\.(json|ya?ml|html)$/.test(name)) {
      add(path.join(SRC, "lib", name));
    }
  }
  return out;
}

async function main() {
  if (!fs.existsSync(path.join(SRC, "lib", "HAXCMS.js"))) {
    throw new Error("haxcms-nodejs source not found at " + SRC);
  }
  const dist = path.join(root, "dist");
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  const languages = new Map();
  fs.writeFileSync(
    path.join(dist, "haxcms-snapshot.json"),
    JSON.stringify(snapshot(languages)),
  );
  const words = path.join(dist, "plugin-text", "locales");
  fs.mkdirSync(words, { recursive: true });
  for (const [code, files] of languages) {
    fs.writeFileSync(
      path.join(words, "plugins." + code + ".json"),
      JSON.stringify({ files }),
    );
  }
  const result = await esbuild.build({
    entryPoints: [path.join(root, "src/runtime/worker.cjs")],
    outfile: path.join(dist, "haxcms-worker.js"),
    bundle: true,
    format: "iife",
    // "neutral" + main fields: use each package's Node entry, not its
    // "browser" build (those assume a window, which a Worker does not have).
    platform: "neutral",
    mainFields: ["main", "module"],
    conditions: ["node", "require", "default"],
    target: "es2022",
    minify: process.env.HAXCMS_BROWSER_MINIFY !== "0",
    metafile: true,
    logLevel: "warning",
    // import.meta is empty in an iife bundle, and esbuild warns at every use
    // even where it never runs in the Worker. Today's uses in haxcms-nodejs:
    // spec/harness/memory-backend.mjs `here()` (only for spawning the PHP
    // bridge; child_process is stubbed here) and spec/scripts/manifest-schema.mjs
    // `compileOwn` (only for the hax-plugin-validate CLI, not bundled).
    // Code that needs a path in the Worker imports its data instead.
    logOverride: { "empty-import-meta": "silent" },
    alias: {
      "haxcms-nodejs": SRC,
      // depd (deprecation notices, used by Express and its parts) reads call
      // sites through V8's stack API on Node and fails to load in Firefox
      // and WebKit. Its own browser build has the same exports and prints
      // nothing, and needs no window.
      depd: "depd/lib/browser/index.js",
    },
    // NODE_ENV stays unset, like `hax serve`: haxcms-nodejs treats
    // production as a server deployment (and refuses local mode there).
    define: {
      global: "globalThis",
    },
    inject: [path.join(SHIMS, "globals.mjs")],
    plugins: [haxcmsBrowserPlugin],
  });
  fs.writeFileSync(
    path.join(dist, "meta.json"),
    JSON.stringify(result.metafile),
  );
  // Every module the bundle replaced with a stub, so the Worker can say what
  // is unavailable at boot rather than once something first loads it
  // (haxcms-nodejs loads some, like puppeteer-core, only when used).
  const stubbed = Object.keys(result.metafile.inputs)
    .filter((input) => input.startsWith("unavailable:"))
    .map((input) => input.slice("unavailable:".length))
    .sort();
  const workerFile = path.join(dist, "haxcms-worker.js");
  const worker = fs.readFileSync(workerFile, "utf8");
  if (worker.split(STUBBED_PLACEHOLDER).length !== 2) {
    throw new Error("the stub list placeholder must appear once in the Worker");
  }
  fs.writeFileSync(
    workerFile,
    worker.replace(STUBBED_PLACEHOLDER, () =>
      JSON.stringify(JSON.stringify(stubbed)),
    ),
  );
  const kb = (file) =>
    (fs.statSync(path.join(dist, file)).size / 1024).toFixed(0) + " KB";
  console.log(
    `haxcms-worker.js ${kb("haxcms-worker.js")}, haxcms-snapshot.json ${kb("haxcms-snapshot.json")} (from ${SRC})`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
