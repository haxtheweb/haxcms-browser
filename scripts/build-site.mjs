/**
 * Assemble the static site that hosts HAXcms in the browser (the GitHub
 * Pages demo). Run `npm run build` first.
 *
 *   node scripts/build-site.mjs [--out site] [--link]
 *
 * Output:
 *   index.html, shell.js, shell.css   the host page (src/site)
 *   hax-site-check.js                 haxcms-nodejs's site zip import rules,
 *                                     for generators (lib/shared)
 *   sw.js                             the service worker that relays requests
 *   haxcms-worker.js                  the Worker bundle (dist)
 *   haxcms-snapshot.json              its data snapshot (dist)
 *   public/                           haxcms-nodejs's front-end build, served
 *                                     as plain static files
 *   version.json                      which commits this was built from
 *   manifest.webmanifest, reset.html  the installable app, and the page that
 *                                     removes its offline copy (src/site)
 *   offline-manifest.json,            what an offline copy is made of
 *   offline-locales/                  (scripts/offline-manifest.mjs)
 *   .nojekyll
 *
 * The front end comes from the same haxcms-nodejs the Worker was built from
 * (HAXCMS_NODEJS_SRC, or the installed package), so the editor and the
 * backend always match. --link symlinks public/ instead of copying its
 * ~44,000 files, for local use.
 */
import console from "node:console";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { writeOfflineManifest } from "./offline-manifest.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const out = path.resolve(root, outIndex !== -1 ? args[outIndex + 1] : "site");
const link = args.includes("--link");
const SRC = process.env.HAXCMS_NODEJS_SRC
  ? path.resolve(process.env.HAXCMS_NODEJS_SRC)
  : path.join(
      path.dirname(require.resolve("@haxtheweb/haxcms-nodejs/package.json")),
      "dist",
    );

function git(dir, args) {
  try {
    return execFileSync("git", ["-C", dir].concat(args), {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function commit(dir) {
  return git(dir, ["rev-parse", "--short", "HEAD"]);
}

// haxcms-nodejs: its commit when built from a checkout, its package version
// when built from the installed package (which sits inside this repo's tree)
function haxcmsNodejsVersion() {
  const top = git(SRC, ["rev-parse", "--show-toplevel"]);
  if (top && path.resolve(top) !== root) {
    return commit(SRC);
  }
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(SRC, "..", "package.json"), "utf8"),
    );
    return pkg.version + " (npm)";
  } catch {
    return "";
  }
}

// recursive copy (fs.cpSync needs a newer Node than this package supports)
function copyDir(from, to, skip) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const source = path.join(from, name);
    if (skip && skip(source)) {
      continue;
    }
    const target = path.join(to, name);
    if (fs.statSync(source).isDirectory()) {
      copyDir(source, target, skip);
    } else {
      fs.copyFileSync(source, target);
    }
  }
}

// The address the site is published at, for the canonical link, social
// cards, sitemap.xml and robots.txt's Sitemap line (haxtheweb/issues#3352):
// HAX_SITE_URL, else the production domain Vercel gives every build. A
// copy built without either (GitHub Pages, a fork) gets none of those, since
// a guessed address would point search engines at the wrong site.
function siteUrl() {
  let value = process.env.HAX_SITE_URL || "";
  if (!value && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    value = "https://" + process.env.VERCEL_PROJECT_PRODUCTION_URL;
  }
  if (!value) {
    return "";
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("HAX_SITE_URL is not an address: " + value);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("HAX_SITE_URL must be an http(s) address: " + value);
  }
  return (
    url.origin +
    (url.pathname.endsWith("/") ? url.pathname : url.pathname + "/")
  );
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// robots.txt always; with an address also sitemap.xml, the canonical link,
// og:url, og:image and the JSON-LD url in index.html
function writeDiscoveryFiles(outDir, address) {
  const robots = ["User-agent: *", "Allow: /", "Disallow: /oauth/"];
  if (address === "") {
    fs.writeFileSync(path.join(outDir, "robots.txt"), robots.join("\n") + "\n");
    return;
  }
  robots.push("", "Sitemap: " + address + "sitemap.xml");
  fs.writeFileSync(path.join(outDir, "robots.txt"), robots.join("\n") + "\n");
  fs.writeFileSync(
    path.join(outDir, "sitemap.xml"),
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      "  <url><loc>" +
      escapeAttribute(address) +
      "</loc><lastmod>" +
      new Date().toISOString().slice(0, 10) +
      "</lastmod></url>\n</urlset>\n",
  );
  const indexPath = path.join(outDir, "index.html");
  let html = fs.readFileSync(indexPath, "utf8");
  const safe = escapeAttribute(address);
  const tags =
    '    <link rel="canonical" href="' +
    safe +
    '" />\n' +
    '    <meta property="og:url" content="' +
    safe +
    '" />\n' +
    '    <meta property="og:image" content="' +
    safe +
    'icon-512.png" />\n';
  html = html.replace(
    '    <meta property="og:type"',
    tags + '    <meta property="og:type"',
  );
  html = html.replace(
    /(<script type="application\/ld\+json" data-site-jsonld>\s*\{)/,
    (match) =>
      match +
      '\n        "url": ' +
      JSON.stringify(address).replace(/</g, "\\u003c") +
      ",",
  );
  fs.writeFileSync(indexPath, html);
}

const dist = path.join(root, "dist");
for (const file of ["haxcms-worker.js", "haxcms-snapshot.json"]) {
  if (!fs.existsSync(path.join(dist, file))) {
    throw new Error(`dist/${file} not found; run npm run build first`);
  }
}
const publicDir = path.join(SRC, "public");
if (!fs.existsSync(path.join(publicDir, "build"))) {
  throw new Error("haxcms-nodejs front-end build not found at " + publicDir);
}
// only ever clear a folder this script made
if (fs.existsSync(out) && !fs.existsSync(path.join(out, "haxcms-worker.js"))) {
  if (fs.readdirSync(out).length > 0) {
    throw new Error(out + " exists and is not a haxcms-browser site folder");
  }
}
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

copyDir(path.join(root, "src/site"), out);
// hax-site-check.js: the site zip import rules from the same haxcms-nodejs
// the Worker runs, for generators to check a site before Open in HAX
// (haxtheweb/issues#3426). Served unchanged, so the importer and generators
// cannot disagree. A haxcms-nodejs without it (before that release) builds
// without it.
const siteCheck = path.join(SRC, "lib", "shared", "hax-site-check.js");
if (fs.existsSync(siteCheck)) {
  fs.copyFileSync(siteCheck, path.join(out, "hax-site-check.js"));
} else {
  console.warn(
    "hax-site-check.js not found in haxcms-nodejs (" +
      siteCheck +
      "); the site is built without it",
  );
}
writeDiscoveryFiles(out, siteUrl());
for (const file of ["haxcms-worker.js", "haxcms-snapshot.json"]) {
  fs.copyFileSync(path.join(dist, file), path.join(out, file));
}
// what plugins say in other languages; the snapshot names each one's version
copyDir(path.join(dist, "plugin-text"), path.join(out, "plugin-text"));
// The Worker bundle and its snapshot are the biggest files the page loads,
// and they only change together. index.html names this pair's version, the
// page asks for ?v=<version>, and a host that sends caching headers
// (vercel.json) keeps that address cached for good: a repeat visit loads
// both from the browser's cache without asking the server. A new build is a
// new address. Without the tag the page asks for them as before
// (haxtheweb/issues#3452).
{
  const pair = crypto.createHash("sha256");
  for (const file of ["haxcms-worker.js", "haxcms-snapshot.json"]) {
    pair.update(fs.readFileSync(path.join(out, file)));
  }
  const indexPath = path.join(out, "index.html");
  const html = fs.readFileSync(indexPath, "utf8");
  const marker = '    <meta name="theme-color"';
  if (html.indexOf(marker) === -1) {
    throw new Error("index.html has no theme-color meta to put the version by");
  }
  fs.writeFileSync(
    indexPath,
    html.replace(
      marker,
      '    <meta name="haxcms-runtime" content="' +
        pair.digest("hex").slice(0, 16) +
        '" />\n' +
        marker,
    ),
  );
}
if (link) {
  fs.symlinkSync(publicDir, path.join(out, "public"), "dir");
} else {
  copyDir(
    publicDir,
    path.join(out, "public"),
    // the dashboard page itself is served by the Worker, not as a static file
    (source) => source === path.join(publicDir, "index.html"),
  );
}
// The front end's version (FRONTEND_VERSION in sw.js): a digest of every
// file under public/, by path and content. It changes when a release changes
// any front-end file, and only then, so the cached ?v= addresses the service
// worker asks for stay good across builds that leave the front end alone
// (haxtheweb/issues#3452).
{
  const digest = crypto.createHash("sha256");
  const visit = (dir, prefix) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const relative = prefix + name;
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        visit(full, relative + "/");
      } else if (stat.isFile()) {
        digest.update(relative + "\0" + stat.size + "\0");
        digest.update(fs.readFileSync(full));
      }
    }
  };
  visit(path.join(out, "public"), "");
  const swPath = path.join(out, "sw.js");
  const sw = fs.readFileSync(swPath, "utf8");
  const slot = 'const FRONTEND_VERSION = "";';
  if (sw.indexOf(slot) === -1) {
    throw new Error("sw.js has no FRONTEND_VERSION to fill in");
  }
  fs.writeFileSync(
    swPath,
    sw.replace(
      slot,
      'const FRONTEND_VERSION = "' + digest.digest("hex").slice(0, 16) + '";',
    ),
  );
}
fs.writeFileSync(
  path.join(out, "version.json"),
  JSON.stringify({
    haxcmsBrowser: commit(root),
    haxcmsNodejs: haxcmsNodejsVersion(),
    built: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
  }),
);
fs.writeFileSync(path.join(out, ".nojekyll"), "");
// last: it lists (and fingerprints) everything written above
const offline = writeOfflineManifest(out);
console.log(
  `site written to ${out}${link ? " (public/ linked)" : ""}; offline copy: ` +
    `${Object.keys(offline.files).length} files, ` +
    `${Math.round(offline.bytes / (1024 * 1024))} MB, build ${offline.build}`,
);
