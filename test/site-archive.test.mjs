// A copy pulled back from a Waypoint (src/site/site-archive.js): a gzipped tar
// is unpacked and checked in the page, then repacked as the site zip HAXcms's
// import reads. Archives here are made with Make's own packer
// (runtime/publish.cjs) and, for the ones a careful host would never send,
// with a raw tar header written by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const archive = require("../src/site/site-archive.js");
const { tar } = require("../src/runtime/publish.cjs");

const enc = new TextEncoder();
const file = (p, text) => ({ path: p, bytes: enc.encode(text) });
const gz = (bytes) => zlib.gzipSync(Buffer.from(bytes));

// one raw ustar entry, for archives Make's packer would never write
function entry(name, type, bytes = new Uint8Array(0)) {
  const block = new Uint8Array(512);
  block.set(enc.encode(name).slice(0, 100), 0);
  const oct = (off, len, value) =>
    block.set(enc.encode(value.toString(8).padStart(len - 1, "0")), off);
  oct(100, 8, 0o644);
  oct(108, 8, 0);
  oct(116, 8, 0);
  oct(124, 12, bytes.length);
  oct(136, 12, 0);
  block.fill(32, 148, 156);
  block[156] = type.charCodeAt(0);
  block.set(enc.encode("ustar"), 257);
  block.set(enc.encode("00"), 263);
  let sum = 0;
  for (const b of block) sum += b;
  block.set(enc.encode(sum.toString(8).padStart(6, "0") + "\0"), 148);
  const pad = new Uint8Array((512 - (bytes.length % 512)) % 512);
  return Buffer.concat([block, bytes, pad]);
}
const rawTar = (...entries) => Buffer.concat([...entries, Buffer.alloc(1024)]);

function unzipped(blobBytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hax-archive-"));
  const zipPath = path.join(dir, "site.zip");
  fs.writeFileSync(zipPath, blobBytes);
  // unzip -t checks every CRC
  execFileSync("unzip", ["-tq", zipPath]);
  const names = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" })
    .trim()
    .split("\n")
    .sort();
  const read = (name) =>
    execFileSync("unzip", ["-p", zipPath, name], { encoding: "utf8" });
  return { names, read, done: () => fs.rmSync(dir, { recursive: true }) };
}

test("a site archive becomes a zip with the same files and bytes", async () => {
  const site = [
    file("site.json", '{"items":[]}'),
    file("pages/welcome/index.html", "<p>Hello</p>"),
    file("files/notes é.txt", "ünïcode"),
  ];
  const { zip, files } = await archive.tarGzToZip(gz(tar(site, 0)));
  assert.equal(files, 3);
  const out = unzipped(Buffer.from(await zip.arrayBuffer()));
  try {
    assert.deepEqual(out.names, [
      "files/notes é.txt",
      "pages/welcome/index.html",
      "site.json",
    ]);
    assert.equal(out.read("pages/welcome/index.html"), "<p>Hello</p>");
    assert.equal(out.read("files/notes é.txt"), "ünïcode");
  } finally {
    out.done();
  }
});

test("long paths (ustar prefix, pax and GNU long names) are read", async () => {
  const deep = "a/".repeat(60) + "page.html"; // over 100 bytes: ustar prefix
  const viaPrefix = await archive.tarGzToZip(
    gz(tar([file("site.json", "{}"), file(deep, "x")], 0)),
  );
  assert.equal(viaPrefix.files, 2);
  const long = "b/".repeat(90) + "long.html"; // too long for ustar
  // a pax record's length counts its own digits
  const record = (() => {
    const body = ` path=${long}\n`;
    let n = body.length + 1;
    while (String(n).length + body.length !== n) n++;
    return enc.encode(String(n) + body);
  })();
  const viaPax = await archive.tarGzToZip(
    gz(
      rawTar(
        entry("./site.json", "0", enc.encode("{}")),
        entry("PaxHeader", "x", record),
        entry("./short", "0", enc.encode("y")),
      ),
    ),
  );
  assert.equal(viaPax.files, 2);
  const viaGnu = await archive.tarGzToZip(
    gz(
      rawTar(
        entry("./site.json", "0", enc.encode("{}")),
        entry("././@LongLink", "L", enc.encode(long + "\0")),
        entry("./short", "0", enc.encode("y")),
      ),
    ),
  );
  assert.equal(viaGnu.files, 2);
});

test("unsafe or broken archives are refused, never quietly changed", async () => {
  const ok = entry("./site.json", "0", enc.encode("{}"));
  const cases = {
    "a path out of the site": rawTar(
      ok,
      entry("../escape.html", "0", enc.encode("x")),
    ),
    "a path in the middle": rawTar(ok, entry("pages/../../x", "0")),
    "an absolute path": rawTar(ok, entry("/etc/passwd", "0")),
    "a backslash": rawTar(ok, entry("pages\\x.html", "0")),
    "a symbolic link": rawTar(ok, entry("link", "2")),
    "a hard link": rawTar(ok, entry("hard", "1")),
    "a device": rawTar(ok, entry("dev", "3")),
    "a file named twice": rawTar(ok, ok),
    "no site.json": rawTar(entry("index.html", "0", enc.encode("x"))),
    "site.json not at the root": rawTar(entry("sub/site.json", "0")),
  };
  for (const [what, bytes] of Object.entries(cases)) {
    await assert.rejects(
      archive.tarGzToZip(gz(bytes)),
      (e) => e.archive === true,
      what,
    );
  }
  // a damaged header (checksum off)
  const damaged = rawTar(ok);
  damaged[0] ^= 1;
  await assert.rejects(archive.tarGzToZip(gz(damaged)), (e) => e.archive);
  // not gzip at all
  await assert.rejects(
    archive.tarGzToZip(enc.encode("not an archive")),
    (e) => e.archive,
  );
  // cut short: a file whose size runs past the end
  const cut = rawTar(ok, entry("big", "0", new Uint8Array(2048))).subarray(
    0,
    1536,
  );
  await assert.rejects(archive.tarGzToZip(gz(cut)), (e) => e.archive);
});

test("what a copy unpacks to is capped, in bytes and in files", async () => {
  // a small archive that unpacks big
  const big = gz(
    tar([file("site.json", "{}"), file("big", "x".repeat(4096))], 0),
  );
  assert.ok(big.length < 1024);
  await assert.rejects(
    archive.tarGzToZip(big, { bytes: 2048 }),
    (e) => e.archive && /more than/.test(e.message),
  );
  const many = gz(
    tar(
      [file("site.json", "{}")].concat(
        Array.from({ length: 5 }, (_, i) => file(`f${i}`, "x")),
      ),
      0,
    ),
  );
  await assert.rejects(
    archive.tarGzToZip(many, { files: 3 }),
    (e) => e.archive,
  );
});

test("paths are cleaned the way the checks expect", () => {
  assert.equal(archive.cleanPath("./site.json"), "site.json");
  assert.equal(archive.cleanPath("./pages/a/"), "pages/a");
  assert.equal(archive.cleanPath("./"), "");
  for (const refused of ["../x", "a/../b", "/abs", "a//b", "a\\b", "a\0b"]) {
    assert.equal(archive.cleanPath(refused), null, refused);
  }
  // the zip's CRC-32 is the standard one
  assert.equal(archive.crc32(enc.encode("123456789")), 0xcbf43926);
});
