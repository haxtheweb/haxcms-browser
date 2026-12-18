/**
 * Builds the Remix in Make browser extension (haxtheweb/issues#3551) from
 * extension/, for every browser it supports:
 *
 *   dist/extension/chromium/  Chrome, Edge, Opera, Brave, Vivaldi (one
 *                             package for the Chrome Web Store, Edge Add-ons
 *                             and Opera add-ons; Brave and Vivaldi install
 *                             from the Chrome Web Store)
 *   dist/extension/firefox/   Firefox on desktop and Android (AMO)
 *   dist/extension/safari/    Safari on macOS, iOS and iPadOS (the App Store,
 *                             through Safari Web Extension Packager)
 *   dist/extension/remix-in-make-<browser>-<version>.zip   what each store takes
 *   dist/extension/remix-in-make-source-<version>.zip      the sources and
 *                             this build, for reviewers who rebuild remix.js
 *                             (AMO and Opera ask for it: remix.js is joined)
 *
 *   node scripts/build-extension.mjs     (HAXCMS_NODEJS_SRC like the build)
 *
 * remix.js runs as the page, so it is wrapped in one function with the two
 * files it uses, taken unchanged from where they live so there is one copy
 * of each rule: haxcms-nodejs's hax-site-check.js (what the site zip import
 * accepts) and Make's own open-in-hax.js (the sending side of the Open in HAX
 * contract). Nothing is added to the page's globals, and the extension loads
 * no code from anywhere (store rules for Manifest V3).
 */
import console from "node:console";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "extension");
const out = path.join(root, "dist", "extension");
const SRC = process.env.HAXCMS_NODEJS_SRC
  ? path.resolve(process.env.HAXCMS_NODEJS_SRC)
  : path.join(
      path.dirname(require.resolve("@haxtheweb/haxcms-nodejs/package.json")),
      "dist",
    );

function fail(message) {
  throw new Error("build-extension: " + message);
}

const pkg = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
);
// store versions are one to four dot-separated numbers
const version = String(pkg.version).replace(/[^0-9.].*$/, "");

// hax-site-check.js, in its own scope: it sees a stand-in global object, so
// it adds nothing to the page
const siteCheckFile = path.join(SRC, "lib", "shared", "hax-site-check.js");
if (!fs.existsSync(siteCheckFile)) {
  fail("hax-site-check.js not found in haxcms-nodejs (" + siteCheckFile + ")");
}
const siteCheck = fs.readFileSync(siteCheckFile, "utf8");

// openInHax from open-in-hax.js, without the <open-in-hax> element (it would
// be defined in the page's registry) and without the module syntax
const openFile = path.join(root, "src", "site", "open-in-hax.js");
const openSource = fs.readFileSync(openFile, "utf8");
const elementAt = openSource.indexOf("export class OpenInHax");
if (
  elementAt === -1 ||
  openSource.split("export function openInHax(").length !== 2 ||
  openSource.split("import.meta.url").length !== 2
) {
  fail(
    "open-in-hax.js changed shape (export function openInHax, export class " +
      "OpenInHax, one import.meta.url); update scripts/build-extension.mjs",
  );
}
const openInHax = openSource
  .slice(0, elementAt)
  .replace("export function openInHax(", "function openInHax(")
  // every call names its target; this is only the fallback
  .replace("import.meta.url", JSON.stringify("https://browser.hax.cloud/"));
if (/^\s*(import|export)\s/m.test(openInHax)) {
  fail("open-in-hax.js has module syntax the extension can't carry");
}

const core = fs.readFileSync(path.join(source, "remix.js"), "utf8");
const remix = `/* Remix in Make (haxtheweb/issues#3551), built by scripts/build-extension.mjs
 * from extension/remix.js, haxcms-nodejs lib/shared/hax-site-check.js and
 * src/site/open-in-hax.js. Do not edit. */
(function () {
  "use strict";
  // once per page, however many times it is injected
  const once = Symbol.for("hax-remix-in-make");
  if (document[once]) {
    return;
  }
  Object.defineProperty(document, once, { value: true });
  const HAXSiteCheck = (function () {
    // eslint-disable-next-line no-unused-vars
    const module = undefined;
    const globalThis = {};
${siteCheck}
    return globalThis.HAXSiteCheck;
  })();
  const openInHax = (function () {
${openInHax}
    return openInHax;
  })();
${core}
})();
`;

// CRC-32 and a zip writer (deflated entries) for the store packages
const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = Buffer.from(name);
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const centralBytes = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBytes, end]);
}

// every file of the extension but the manifest template, remix.js, docs and
// the store listings
function sourceFiles(dir, prefix) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (relative === "store") {
      continue;
    }
    if (entry.isDirectory()) {
      files.push(...sourceFiles(path.join(dir, entry.name), relative + "/"));
    } else if (
      !["manifest.json", "remix.js", "README.md", "PRIVACY.md"].includes(
        relative,
      )
    ) {
      files.push([relative, fs.readFileSync(path.join(dir, entry.name))]);
    }
  }
  return files;
}

const template = JSON.parse(
  fs.readFileSync(path.join(source, "manifest.json"), "utf8"),
);
const MANIFESTS = {
  chromium: Object.assign({}, template, {
    version,
    background: { service_worker: "background.js" },
    // scripting.executeScript in world MAIN, registerContentScripts
    minimum_chrome_version: "111",
  }),
  firefox: Object.assign({}, template, {
    version,
    background: { scripts: ["background.js"] },
    browser_specific_settings: {
      gecko: {
        id: "remix-in-make@hax.cloud",
        // scripting.executeScript in world MAIN
        strict_min_version: "128.0",
        data_collection_permissions: { required: ["none"] },
      },
      gecko_android: { strict_min_version: "128.0" },
    },
  }),
  safari: Object.assign({}, template, {
    version,
    background: { service_worker: "background.js" },
    browser_specific_settings: {
      // scripting.registerContentScripts and executeScript in world MAIN
      safari: { strict_min_version: "16.4" },
    },
  }),
};

fs.rmSync(out, { recursive: true, force: true });
const shared = sourceFiles(source, "");
shared.push(["remix.js", Buffer.from(remix)]);
for (const [browser, manifest] of Object.entries(MANIFESTS)) {
  const files = shared.concat([
    ["manifest.json", Buffer.from(JSON.stringify(manifest, null, 2) + "\n")],
  ]);
  const folder = path.join(out, browser);
  for (const [name, data] of files) {
    const target = path.join(folder, ...name.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  const packageName = `remix-in-make-${browser}-${version}.zip`;
  fs.writeFileSync(
    path.join(out, packageName),
    zip(files.sort((a, b) => a[0].localeCompare(b[0]))),
  );
  console.log("built " + path.relative(root, folder) + " and " + packageName);
}

// what a store reviewer needs to rebuild remix.js and compare it
const sources = [];
for (const [name, data] of sourceFiles(source, "")) {
  sources.push(["extension/" + name, data]);
}
for (const name of ["manifest.json", "remix.js", "README.md", "PRIVACY.md"]) {
  sources.push(["extension/" + name, fs.readFileSync(path.join(source, name))]);
}
sources.push(
  [
    "scripts/build-extension.mjs",
    fs.readFileSync(fileURLToPath(import.meta.url)),
  ],
  ["src/site/open-in-hax.js", Buffer.from(openSource)],
  ["haxcms-nodejs/src/lib/shared/hax-site-check.js", Buffer.from(siteCheck)],
  ["package.json", fs.readFileSync(path.join(root, "package.json"))],
  [
    "BUILD.md",
    Buffer.from(
      [
        "# Building Remix in Make " + version,
        "",
        "Source: https://github.com/haxtheweb/haxcms-browser (extension/).",
        "remix.js in each package is extension/remix.js joined with",
        "src/site/open-in-hax.js and haxcms-nodejs's",
        "src/lib/shared/hax-site-check.js (included here as",
        "haxcms-nodejs/src/lib/shared/hax-site-check.js). Nothing is minified.",
        "",
        "With Node.js 18 or later, from this folder:",
        "",
        "    HAXCMS_NODEJS_SRC=haxcms-nodejs/src node scripts/build-extension.mjs",
        "",
        "The packages are written to dist/extension/.",
        "",
      ].join("\n"),
    ),
  ],
);
const sourceName = `remix-in-make-source-${version}.zip`;
fs.writeFileSync(
  path.join(out, sourceName),
  zip(sources.sort((a, b) => a[0].localeCompare(b[0]))),
);
console.log("built " + sourceName);
