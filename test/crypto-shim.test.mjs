// The browser runtime's crypto (src/runtime/shims/crypto.cjs) against Node's
// own: every hash and HMAC the bundled code uses must give the same bytes,
// so what the runtime signs, hashes or derives matches a server
// (haxtheweb/issues#3452).
import test from "node:test";
import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const shim = require("../src/runtime/shims/crypto.cjs");

const INPUTS = [
  "",
  "abc",
  "HAXcms ✓ ünïcode",
  Buffer.from([0, 1, 2, 250, 255]),
  new Uint8Array(70000).fill(7),
];
const ALGORITHMS = ["md5", "sha1", "sha224", "sha256", "sha384", "sha512"];
const ENCODINGS = ["hex", "base64", "base64url", "latin1", undefined];

test("hashes match Node's for every algorithm, input and encoding", () => {
  for (const algorithm of ALGORITHMS) {
    for (const input of INPUTS) {
      for (const encoding of ENCODINGS) {
        const ours = shim.createHash(algorithm).update(input).digest(encoding);
        const node = nodeCrypto
          .createHash(algorithm)
          .update(input)
          .digest(encoding);
        assert.deepEqual(ours, node, algorithm + " " + encoding);
      }
    }
  }
  // several updates, and a string with its encoding
  assert.equal(
    shim.createHash("sha256").update("ab").update("cd").digest("hex"),
    nodeCrypto.createHash("sha256").update("abcd").digest("hex"),
  );
  assert.equal(
    shim.createHash("sha1").update("616263", "hex").digest("hex"),
    nodeCrypto.createHash("sha1").update("abc").digest("hex"),
  );
});

test("HMACs match Node's, with string, Buffer and KeyObject keys", () => {
  for (const algorithm of ["sha1", "sha256", "sha384", "sha512"]) {
    for (const key of ["secret", Buffer.alloc(200, 3), ""]) {
      for (const input of INPUTS) {
        assert.equal(
          shim.createHmac(algorithm, key).update(input).digest("base64"),
          nodeCrypto.createHmac(algorithm, key).update(input).digest("base64"),
          algorithm,
        );
      }
    }
    const keyObject = shim.createSecretKey(Buffer.from("k3y"));
    assert.equal(
      shim.createHmac(algorithm, keyObject).update("x").digest("hex"),
      nodeCrypto.createHmac(algorithm, "k3y").update("x").digest("hex"),
    );
  }
});

test("an HS256 token made with Node verifies here and the other way round", () => {
  const sign = (c, secret, body) =>
    c.createHmac("sha256", secret).update(body).digest("base64url");
  const body = "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoiYWRtaW4ifQ";
  assert.equal(sign(shim, "s3cret", body), sign(nodeCrypto, "s3cret", body));
});

test("scrypt gives Node's bytes", () => {
  const options = { N: 1024, r: 8, p: 1 };
  assert.deepEqual(
    shim.scryptSync("pw", "salt", 32, options),
    nodeCrypto.scryptSync("pw", "salt", 32, options),
  );
});

test("random bytes, fills and UUIDs", () => {
  assert.equal(shim.randomBytes(100000).length, 100000);
  const filled = shim.randomFillSync(Buffer.alloc(16), 4, 8);
  assert.deepEqual(filled.subarray(0, 4), Buffer.alloc(4));
  assert.deepEqual(filled.subarray(12), Buffer.alloc(4));
  assert.match(shim.randomUUID(), /^[0-9a-f-]{36}$/);
  return new Promise((resolve) => {
    shim.randomBytes(8, (err, bytes) => {
      assert.equal(err, null);
      assert.equal(bytes.length, 8);
      resolve();
    });
  });
});

test("a finished digest can't be used again, and unknown digests throw", () => {
  const hash = shim.createHash("sha256");
  hash.digest();
  assert.throws(() => hash.digest(), { code: "ERR_CRYPTO_HASH_FINALIZED" });
  assert.throws(() => shim.createHash("whirlpool"), {
    code: "ERR_CRYPTO_INVALID_DIGEST",
  });
});

test("ciphers, signatures and asymmetric keys say they are unavailable", () => {
  for (const name of [
    "createCipheriv",
    "createDecipheriv",
    "createSign",
    "createVerify",
    "createPrivateKey",
  ]) {
    assert.throws(
      () => shim[name]("x"),
      /not available in the browser runtime/,
    );
  }
  assert.ok(shim.timingSafeEqual(Buffer.from("ab"), Buffer.from("ab")));
  assert.ok(!shim.timingSafeEqual(Buffer.from("ab"), Buffer.from("ac")));
});
