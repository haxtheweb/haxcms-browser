/**
 * Remix in Make: the part that runs as the page (haxtheweb/issues#3551).
 *
 * scripts/build-extension.mjs wraps this file, with haxcms-nodejs's
 * hax-site-check.js (HAXSiteCheck) and Make's own open-in-hax.js
 * (openInHax), in one function, so nothing here is added to the page's
 * globals. It runs in the page's own world (scripting world "MAIN") because
 * Open in HAX is a contract between two pages: the offer must come from the
 * site's own origin for Make to keep its lineage, and the site's files are
 * read the way the site itself would read them, same origin, with no
 * permission beyond what the page already has.
 *
 * It talks to the extension's button (content.js, the isolated world) only
 * through events on document whose detail is a JSON string:
 *   in   hax-remix-in-make:inspect  {}                 what is this page?
 *   in   hax-remix-in-make:remix    { make }           send it to Make
 *   out  hax-remix-in-make:ready    {}                 this script is here
 *   out  hax-remix-in-make:inspected  { hax, remixable, reason, ... }
 *   out  hax-remix-in-make:progress { done, total }
 *   out  hax-remix-in-make:result   { ok, name? , error? }
 *
 * Rules this file keeps:
 * - Nothing is read until the page says it is HAX (meta generator HAXcms,
 *   or haxcms-site-builder), and then only site.json at the page's base.
 * - A site is offered only when its license allows derivatives (LICENSES):
 *   no license, an unknown one, NoDerivatives and all rights reserved are
 *   never sent. Make checks the lineage again and refuses ND itself.
 * - Only the files the HAXcms import reads are fetched (site.json, each
 *   page, each page's listed files, the custom build, the public _config
 *   files the zip import reads), only on the page's origin and under the
 *   site's base, by paths hax-site-check accepts, within size, count and
 *   time limits. Credentials are the page's own (same-origin only).
 * - The zip is checked with hax-site-check before it is offered.
 * - Make is opened only inside the click, at the address the person set
 *   (https, or http for this computer).
 */
/* global HAXSiteCheck, openInHax */
const EVENT = "hax-remix-in-make";
// what Make takes in one handoff (handoff.js MAX_BYTES)
const MAX_BYTES = 100 * 1024 * 1024;
const MAX_SITE_JSON_BYTES = 10 * 1024 * 1024;
const FETCH_MS = 30 * 1000;
const PARALLEL = 6;
const DEFAULT_MAKE = "https://browser.hax.cloud/";

// HAX license codes (haxcms-nodejs lib/licenses.json) that allow a remix,
// with the SPDX-style id and link a lineage entry carries. Anything not
// listed (by-nd, by-nc-nd, all-rights-reserved, unknown) is not offered.
const LICENSES = {
  by: ["CC-BY-4.0", "https://creativecommons.org/licenses/by/4.0/"],
  "by-sa": ["CC-BY-SA-4.0", "https://creativecommons.org/licenses/by-sa/4.0/"],
  "by-nc": ["CC-BY-NC-4.0", "https://creativecommons.org/licenses/by-nc/4.0/"],
  "by-nc-sa": [
    "CC-BY-NC-SA-4.0",
    "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  ],
  cc0: ["CC0-1.0", "https://creativecommons.org/publicdomain/zero/1.0/"],
  pdm: ["PDM-1.0", "https://creativecommons.org/publicdomain/mark/1.0/"],
  mit: ["MIT", "https://opensource.org/license/mit"],
  "apache-2.0": ["Apache-2.0", "https://www.apache.org/licenses/LICENSE-2.0"],
  "bsd-2-clause": [
    "BSD-2-Clause",
    "https://opensource.org/license/bsd-2-clause",
  ],
  "bsd-3-clause": [
    "BSD-3-Clause",
    "https://opensource.org/license/bsd-3-clause",
  ],
  isc: ["ISC", "https://opensource.org/license/isc-license-txt"],
  "mpl-2.0": ["MPL-2.0", "https://www.mozilla.org/MPL/2.0/"],
  "gpl-2.0": [
    "GPL-2.0",
    "https://www.gnu.org/licenses/old-licenses/gpl-2.0.html",
  ],
  "gpl-3.0": ["GPL-3.0", "https://www.gnu.org/licenses/gpl-3.0.html"],
  "lgpl-3.0": ["LGPL-3.0", "https://www.gnu.org/licenses/lgpl-3.0.html"],
  "agpl-3.0": ["AGPL-3.0", "https://www.gnu.org/licenses/agpl-3.0.html"],
  unlicense: ["Unlicense", "https://unlicense.org/"],
};
// codes that HAX knows and that do not allow a remix, by reason
const NOT_REMIXABLE = {
  "by-nd": "no-derivatives",
  "by-nc-nd": "no-derivatives",
  "all-rights-reserved": "all-rights-reserved",
};
// the public _config files a HAXcms site zip import reads (haxcms-nodejs
// lib/siteZip.js CONFIG_FILE)
const CONFIG_HTML =
  /^(regions|templates)\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.html$/;
const THEME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

let inspected = null;
// what inspect read, for the remix: { base, manifest, site, license, lineage }
let found = null;
let busy = false;

function emit(type, value) {
  document.dispatchEvent(
    new CustomEvent(EVENT + ":" + type, {
      detail: JSON.stringify(value || {}),
    }),
  );
}

function isObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isHaxPage() {
  const generator = document.querySelector('meta[name="generator" i]');
  if (generator && /^\s*haxcms\b/i.test(generator.getAttribute("content"))) {
    return true;
  }
  return !!document.querySelector("haxcms-site-builder");
}

// the site's folder: where its index.html put <base>, on this origin
function siteBase() {
  let base;
  try {
    base = new URL("./", document.baseURI);
  } catch (e) {
    return null;
  }
  if (
    base.origin !== globalThis.location.origin ||
    (base.protocol !== "https:" && base.protocol !== "http:")
  ) {
    return null;
  }
  base.search = "";
  base.hash = "";
  return base;
}

// a file of the site by its site-relative path, or null when the path is not
// one hax-site-check allows or the address leaves the site's folder
function siteUrl(base, relative) {
  const safe = HAXSiteCheck.siteRelativePath(relative);
  if (safe === "") {
    return null;
  }
  let url;
  try {
    url = new URL(safe, base);
  } catch (e) {
    return null;
  }
  return url.origin === base.origin && url.href.startsWith(base.href)
    ? { path: safe, url }
    : null;
}

// fetch one file: bytes, null when it isn't there; throws when over limits
async function fetchBytes(url, base, max) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetch(url.href, {
      credentials: "same-origin",
      cache: "no-cache",
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    // a redirect may only land inside the same site
    if (response.url && !String(response.url).startsWith(base.href)) {
      return null;
    }
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > max) {
      throw Object.assign(new Error("too large"), { remix: "too-large" });
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > max) {
      throw Object.assign(new Error("too large"), { remix: "too-large" });
    }
    return bytes;
  } catch (error) {
    if (error && error.remix) {
      throw error;
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, base, max) {
  const bytes = await fetchBytes(url, base, max);
  if (!bytes) {
    return null;
  }
  try {
    return { bytes, json: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch (e) {
    return null;
  }
}

function licenseOf(site) {
  const code = text(site.license, 64).toLowerCase();
  if (code === "") {
    return { code, reason: "no-license" };
  }
  if (NOT_REMIXABLE[code]) {
    return { code, reason: NOT_REMIXABLE[code] };
  }
  const known = LICENSES[code];
  if (!known) {
    return { code, reason: "unknown-license" };
  }
  const terms = [];
  if (/(^|-)sa$/.test(code)) {
    terms.push("share-alike");
  }
  if (/(^|-)nc(-|$)/.test(code)) {
    terms.push("non-commercial");
  }
  return { code, id: known[0], url: known[1], terms, reason: null };
}

async function inspect() {
  if (inspected) {
    return inspected;
  }
  if (!isHaxPage()) {
    inspected = { hax: false, remixable: false, reason: "not-hax" };
    return inspected;
  }
  const base = siteBase();
  const manifest = base
    ? await fetchJson(new URL("site.json", base), base, MAX_SITE_JSON_BYTES)
    : null;
  if (!manifest || !HAXSiteCheck.isSiteOutline(manifest.json)) {
    inspected = { hax: true, remixable: false, reason: "unreadable" };
    return inspected;
  }
  const site = manifest.json;
  const license = licenseOf(site);
  // the lineage it arrived with (public _config, served by static copies)
  let carried = null;
  if (license.reason === null) {
    const file = siteUrl(base, "_config/lineage.json");
    carried = file ? await fetchJson(file.url, base, 1024 * 1024) : null;
  }
  found = { base, manifest, site, license, lineage: carried };
  inspected = {
    hax: true,
    remixable: license.reason === null,
    reason: license.reason,
    title: text(site.title, 200) || text(document.title, 200),
    license: license.code,
    licenseId: license.id || "",
    terms: license.terms || [],
    pages: site.items.length,
    base: base.href,
  };
  return inspected;
}

// YYYY-MM-DD of the site's last change, else today (UTC)
function siteDate(site) {
  const updated =
    isObject(site.metadata) && isObject(site.metadata.site)
      ? Number(site.metadata.site.updated)
      : NaN;
  const when =
    Number.isFinite(updated) && updated > 0
      ? new Date(updated * 1000)
      : new Date();
  return Number.isNaN(when.getTime())
    ? new Date().toISOString().slice(0, 10)
    : when.toISOString().slice(0, 10);
}

// what the site arrived with (its public _config/lineage.json), plus an entry
// for this site, whose source is on this origin so Make keeps it
function lineageFor(site, base, license, carriedDoc) {
  const carried =
    isObject(carriedDoc) && Array.isArray(carriedDoc.entries)
      ? carriedDoc.entries.filter(isObject).slice(0, 99)
      : [];
  const last = carried[carried.length - 1];
  if (last && last.source === base.href) {
    return carried;
  }
  const meta = isObject(site.metadata) ? site.metadata : {};
  const author =
    (isObject(meta.author) && text(meta.author.name, 200)) ||
    text(site.author, 200) ||
    globalThis.location.host;
  return carried.concat([
    {
      title: text(site.title, 200) || text(document.title, 200) || base.host,
      source: base.href,
      author: { name: author },
      license: { id: license.id, url: license.url },
      modified: carried.length > 0,
      date: siteDate(site),
    },
  ]);
}

// --- zip (stored entries; Make's importer inflates nothing it doesn't need)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * @param {Array<{path: string, bytes: Uint8Array}>} files
 * @returns {Blob}
 */
function zipStored(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const encoder = new TextEncoder();
  for (const file of files) {
    const name = encoder.encode(file.path);
    const crc = crc32(file.bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    // bit 11: the name is UTF-8
    local.setUint16(6, 0x0800, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, file.bytes.length, true);
    local.setUint32(22, file.bytes.length, true);
    local.setUint16(26, name.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, file.bytes.length, true);
    entry.setUint32(24, file.bytes.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    parts.push(local.buffer, name, file.bytes);
    central.push(entry.buffer, name);
    offset += 30 + name.length + file.bytes.length;
  }
  const centralSize = central.reduce(
    (sum, part) => sum + (part.byteLength || part.length),
    0,
  );
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob(parts.concat(central, [end.buffer]), {
    type: "application/zip",
  });
}

// every file the HAXcms import reads, by site-relative path
function wantedPaths(site, config) {
  const paths = new Set();
  for (const item of site.items) {
    if (!isObject(item)) {
      continue;
    }
    if (typeof item.location === "string") {
      paths.add(item.location);
    }
    const files = isObject(item.metadata) ? item.metadata.files : null;
    if (Array.isArray(files)) {
      for (const file of files) {
        if (isObject(file) && typeof file.url === "string") {
          paths.add(file.url);
        }
      }
    }
  }
  paths.add(HAXSiteCheck.CUSTOM_BUILD || "custom/build/custom.es6.js");
  for (const [entity, doc] of Object.entries(config.entities)) {
    paths.add("_config/entities/" + entity + ".json");
    const items = isObject(doc) && Array.isArray(doc.items) ? doc.items : [];
    for (const item of items) {
      if (
        isObject(item) &&
        typeof item.location === "string" &&
        CONFIG_HTML.test(item.location)
      ) {
        paths.add("_config/" + item.location);
      }
    }
  }
  const theme =
    isObject(site.metadata) && isObject(site.metadata.theme)
      ? text(site.metadata.theme.element, 100)
      : "";
  if (THEME.test(theme)) {
    paths.add("_config/themes/" + theme + ".json");
  }
  // the old page addresses a static copy publishes (haxtheweb/issues#3580)
  paths.add("_config/settings/redirects.json");
  return paths;
}

// the site as a HAXcms site zip, as Download site gives it, from what
// inspect read
async function packSite() {
  const { base, manifest, site } = found;
  const limits = HAXSiteCheck.LIMITS || {};
  const maxFiles = Math.min(Number(limits.maxZipEntries) || 10000, 10000);
  // the public _config a static copy may serve; each one is optional
  const config = { entities: {}, files: [] };
  for (const entity of ["regions", "templates"]) {
    const hit = siteUrl(base, "_config/entities/" + entity + ".json");
    const read = hit ? await fetchJson(hit.url, base, 1024 * 1024) : null;
    if (read) {
      config.entities[entity] = read.json;
    }
  }
  if (found.lineage) {
    config.files.push({
      path: "_config/lineage.json",
      bytes: found.lineage.bytes,
    });
  }
  const files = [{ path: "site.json", bytes: manifest.bytes }];
  let total = manifest.bytes.length;
  const queue = [];
  for (const relative of wantedPaths(site, config)) {
    const hit = siteUrl(base, relative);
    if (hit && hit.path !== "site.json") {
      queue.push(hit);
    }
  }
  if (queue.length + files.length > maxFiles) {
    throw Object.assign(new Error("too many files"), { remix: "too-large" });
  }
  let done = 0;
  emit("progress", { done, total: queue.length });
  async function worker() {
    while (queue.length > 0) {
      const next = queue.shift();
      const bytes = await fetchBytes(next.url, base, MAX_BYTES - total);
      if (bytes) {
        total += bytes.length;
        if (total > MAX_BYTES) {
          throw Object.assign(new Error("too large"), { remix: "too-large" });
        }
        files.push({ path: next.path, bytes });
      }
      done++;
      emit("progress", { done, total: done + queue.length });
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  for (const file of config.files) {
    if (!files.some((kept) => kept.path === file.path)) {
      files.push(file);
    }
  }
  const zip = zipStored(files);
  if (typeof HAXSiteCheck.checkHaxSite === "function") {
    const checked = HAXSiteCheck.checkHaxSite({
      siteJson: site,
      files: files.map((file) => file.path),
      zipBytes: zip.size,
    });
    if (checked && checked.ok === false) {
      throw Object.assign(new Error("invalid site"), { remix: "invalid-site" });
    }
  }
  return zip;
}

// Make's address the person set: https, or http on this computer
function makeAddress(value) {
  try {
    const url = new URL(String(value || DEFAULT_MAKE));
    const local =
      url.protocol === "http:" &&
      (url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname.endsWith(".localhost"));
    if (
      (url.protocol === "https:" || local) &&
      !url.username &&
      !url.password
    ) {
      url.hash = "";
      return url.href;
    }
  } catch (e) {
    // the default below
  }
  return DEFAULT_MAKE;
}

function remix(make) {
  if (busy || !found || !inspected || !inspected.remixable) {
    emit("result", { ok: false, error: busy ? "busy" : "not-remixable" });
    return;
  }
  busy = true;
  // packed while Make starts (openInHax waits for it before the offer)
  const packed = packSite();
  packed.catch(() => {});
  // opened here, inside the click
  const started = openInHax({
    getSite: () => packed,
    title: inspected.title,
    generator: { name: "Remix in Make", url: globalThis.location.href },
    lineage: lineageFor(
      found.site,
      found.base,
      found.license,
      found.lineage ? found.lineage.json : null,
    ),
    target: new URL("./?handoff=1", makeAddress(make)).href,
  });
  Promise.allSettled([packed, started]).then(([pack, run]) => {
    busy = false;
    if (pack.status === "rejected") {
      emit("result", {
        ok: false,
        error: (pack.reason && pack.reason.remix) || "not-a-zip",
      });
      return;
    }
    emit(
      "result",
      run.status === "fulfilled"
        ? run.value
        : { ok: false, error: "import-failed" },
    );
  });
}

document.addEventListener(EVENT + ":inspect", () => {
  inspect().then(
    (result) => emit("inspected", result),
    () => emit("inspected", { hax: false, remixable: false, reason: "error" }),
  );
});
document.addEventListener(EVENT + ":remix", (event) => {
  let make = "";
  try {
    const detail = JSON.parse(String(event.detail || "{}"));
    make = isObject(detail) ? detail.make : "";
  } catch (e) {
    make = "";
  }
  remix(make);
});
emit("ready");
