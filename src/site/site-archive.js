/**
 * A stored copy pulled back from a Waypoint (haxtheweb/issues#3422, the
 * Waypoint spec's GET endpoints.beam) arrives as a site archive: a gzipped
 * tar with site.json at its root. HAXcms imports a site zip (the same import
 * Open in HAX uses), so this turns one into the other, in this page.
 *
 * What a host sends is not trusted. Before anything is written:
 * - the archive and what it unpacks to are capped (bytes and files);
 * - only regular files and folders are taken; links, devices and anything
 *   else are refused, not skipped, so nothing is quietly changed;
 * - a path is refused when it is absolute, has a "..", "\", NUL or empty
 *   part, or names a file twice;
 * - site.json must be at the root.
 * HAXcms's own zip import (readSiteZip) then checks the zip again and
 * sanitizes the pages, as it does for every import.
 *
 * tarGzToZip(bytes, limits) -> Promise<{ zip: Blob, files: number }>
 */
(function (root) {
  "use strict";

  const { t } =
    typeof require === "function" ? require("./i18n.js") : root.HaxcmsI18n;

  const LIMITS = {
    // what the archive may unpack to, and how many files
    bytes: 100 * 1024 * 1024,
    files: 20000,
  };

  function fail(message) {
    const error = new Error(message);
    error.archive = true;
    return error;
  }

  // gunzip with a running cap, so a small archive can't unpack to gigabytes
  async function gunzip(bytes, cap) {
    if (typeof root.DecompressionStream !== "function") {
      throw fail(
        t("This browser cannot unpack the copy (DecompressionStream)."),
      );
    }
    const reader = new Blob([bytes])
      .stream()
      .pipeThrough(new root.DecompressionStream("gzip"))
      .getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      let step;
      try {
        step = await reader.read();
      } catch (e) {
        throw fail(t("The copy is not a gzipped archive."));
      }
      if (step.done) {
        break;
      }
      total += step.value.length;
      if (total > cap) {
        try {
          await reader.cancel();
        } catch (e) {
          // stopping anyway
        }
        throw fail(t("The copy unpacks to more than this page takes."));
      }
      chunks.push(step.value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  const decoder = new TextDecoder();

  function field(block, offset, length) {
    const part = block.subarray(offset, offset + length);
    const end = part.indexOf(0);
    return decoder.decode(end === -1 ? part : part.subarray(0, end));
  }

  function octal(block, offset, length) {
    const text = field(block, offset, length).trim();
    if (!/^[0-7]*$/.test(text)) {
      throw fail(t("The copy's archive is damaged."));
    }
    return text ? parseInt(text, 8) : 0;
  }

  // a path from the archive, made relative to the site, or null to refuse it
  function cleanPath(raw) {
    let path = String(raw);
    if (path.indexOf("\0") !== -1 || path.indexOf("\\") !== -1) {
      return null;
    }
    while (path.startsWith("./")) {
      path = path.slice(2);
    }
    if (path.endsWith("/")) {
      path = path.slice(0, -1);
    }
    if (path === "" || path === ".") {
      return "";
    }
    if (path.startsWith("/")) {
      return null;
    }
    const parts = path.split("/");
    if (parts.some((part) => part === "" || part === "." || part === "..")) {
      return null;
    }
    return path;
  }

  // pax records: "<len> key=value\n"; only path is used
  function paxPath(bytes) {
    const text = decoder.decode(bytes);
    let at = 0;
    let found = null;
    while (at < text.length) {
      const space = text.indexOf(" ", at);
      if (space === -1) {
        break;
      }
      const length = parseInt(text.slice(at, space), 10);
      if (!(length > 0)) {
        break;
      }
      const record = text.slice(space + 1, at + length - 1);
      const equals = record.indexOf("=");
      if (equals !== -1 && record.slice(0, equals) === "path") {
        found = record.slice(equals + 1);
      }
      at += length;
    }
    return found;
  }

  /**
   * The files in a tar: [{ path, bytes }], folders left out (a zip doesn't
   * need them). Refuses anything but regular files and folders.
   */
  function readTar(tar, limits) {
    const files = [];
    const seen = new Set();
    let offset = 0;
    let longName = null;
    while (offset + 512 <= tar.length) {
      const block = tar.subarray(offset, offset + 512);
      if (block.every((byte) => byte === 0)) {
        break; // end of archive
      }
      // the checksum counts its own field as spaces
      let sum = 0;
      for (let i = 0; i < 512; i++) {
        sum += i >= 148 && i < 156 ? 32 : block[i];
      }
      if (sum !== octal(block, 148, 8)) {
        throw fail(t("The copy's archive is damaged."));
      }
      const size = octal(block, 124, 12);
      const type = String.fromCharCode(block[156] || 48);
      const dataStart = offset + 512;
      const dataEnd = dataStart + size;
      if (dataEnd > tar.length) {
        throw fail(t("The copy's archive is cut short."));
      }
      const data = tar.subarray(dataStart, dataEnd);
      offset = dataStart + Math.ceil(size / 512) * 512;
      if (type === "x" || type === "L") {
        // the next entry's long name (pax or GNU)
        longName = type === "x" ? paxPath(data) : field(data, 0, data.length);
        continue;
      }
      if (type === "g") {
        continue; // global pax settings: nothing here uses them
      }
      let name = field(block, 0, 100);
      const prefix = field(block, 345, 155);
      if (field(block, 257, 6).startsWith("ustar") && prefix) {
        name = prefix + "/" + name;
      }
      if (longName !== null) {
        name = longName;
        longName = null;
      }
      const path = cleanPath(name);
      if (path === null) {
        throw fail(t("The copy has a file at a path this page won't write."));
      }
      if (type === "5") {
        continue;
      }
      if (type !== "0" && type !== "\0" && type !== "7") {
        throw fail(
          t("The copy holds something that isn't a file (a link or device)."),
        );
      }
      if (path === "" || seen.has(path)) {
        throw fail(t("The copy names a file twice."));
      }
      seen.add(path);
      files.push({ path, bytes: data.slice() });
      if (files.length > limits.files) {
        throw fail(t("The copy has more files than this page takes."));
      }
    }
    if (!seen.has("site.json")) {
      throw fail(t("The copy has no site.json at its root."));
    }
    return files;
  }

  // ---- zip (stored, no compression) ---------------------------------------

  let crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
          c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        crcTable[n] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  const encoder = new TextEncoder();

  function zip(files) {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const file of files) {
      const name = encoder.encode(file.path);
      const crc = crc32(file.bytes);
      const size = file.bytes.length;
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true); // version needed
      local.setUint16(6, 0x0800, true); // names are UTF-8
      local.setUint16(8, 0, true); // stored
      local.setUint32(14, crc, true);
      local.setUint32(18, size, true);
      local.setUint32(22, size, true);
      local.setUint16(26, name.length, true);
      parts.push(new Uint8Array(local.buffer), name, file.bytes);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint16(10, 0, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, size, true);
      entry.setUint32(24, size, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      central.push(new Uint8Array(entry.buffer), name);
      offset += 30 + name.length + size;
    }
    let centralSize = 0;
    for (const part of central) {
      centralSize += part.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), {
      type: "application/zip",
    });
  }

  async function tarGzToZip(bytes, limits) {
    const caps = Object.assign({}, LIMITS, limits || {});
    // a stored zip counts its entries in 16 bits
    if (caps.files > 65535) {
      throw fail(t("This page can't take that many files."));
    }
    const tar = await gunzip(bytes, caps.bytes);
    const files = readTar(tar, caps);
    return { zip: zip(files), files: files.length };
  }

  const api = { tarGzToZip, readTar, cleanPath, crc32, LIMITS };

  /* global module, require */
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.HaxcmsSiteArchive = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
