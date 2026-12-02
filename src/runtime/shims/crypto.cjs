// crypto for the browser runtime: only what the bundled code calls
// (haxtheweb/issues#3452). Hashes and HMAC from @noble/hashes (MIT),
// randomness from Web Crypto, scrypt from scrypt-js (MIT). Each gives the
// same bytes as Node's, so a hash, HMAC or password hash made here matches
// one made on a server and the other way around.
//
// Who calls what: haxcms-nodejs (sha256 / sha1 hashes, random bytes and
// UUIDs, scrypt, timingSafeEqual, randomInt); express's etag and
// cookie-signature (sha1, HMAC-sha256); express-rate-limit (sha256); uuid
// (md5 / sha1 for v3 / v5, random fill); jsdom (random fill, UUIDs); multer
// (random bytes); jsonwebtoken + jwa, which HAXcms uses with HS256 only
// (HMAC). Ciphers, signatures and asymmetric keys (RS* / ES* / PS* JWTs,
// dotenv's encrypted vaults) throw: nothing here uses them. This replaces
// crypto-browserify, about 1.9 MB of the Worker bundle.
const { md5, sha1 } = require("@noble/hashes/legacy");
const { sha224, sha256, sha384, sha512 } = require("@noble/hashes/sha2");
const { hmac } = require("@noble/hashes/hmac");
const scryptJs = require("scrypt-js");

const HASHES = {
  md5,
  sha1,
  sha224,
  sha256,
  sha384,
  sha512,
};

function hashFunction(algorithm) {
  const name = String(algorithm || "")
    .toLowerCase()
    .replace(/-/g, "");
  if (!Object.prototype.hasOwnProperty.call(HASHES, name)) {
    const error = new Error("Digest method not supported: " + algorithm);
    error.code = "ERR_CRYPTO_INVALID_DIGEST";
    throw error;
  }
  return HASHES[name];
}

function toBytes(data, encoding) {
  if (typeof data === "string") {
    return Buffer.from(data, encoding || "utf8");
  }
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data);
  }
  throw new TypeError(
    'The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView.',
  );
}

function output(bytes, encoding) {
  const buffer = Buffer.from(bytes);
  return encoding && encoding !== "buffer" ? buffer.toString(encoding) : buffer;
}

// Hash and Hmac: update() as often as needed, then digest() once
class Digest {
  constructor(state) {
    this._state = state;
    this._done = false;
  }
  update(data, encoding) {
    if (this._done) {
      const error = new Error("Digest already called");
      error.code = "ERR_CRYPTO_HASH_FINALIZED";
      throw error;
    }
    this._state.update(toBytes(data, encoding));
    return this;
  }
  digest(encoding) {
    if (this._done) {
      const error = new Error("Digest already called");
      error.code = "ERR_CRYPTO_HASH_FINALIZED";
      throw error;
    }
    this._done = true;
    return output(this._state.digest(), encoding);
  }
  copy() {
    const copy = new this.constructor(this._state.clone());
    return copy;
  }
}
class Hash extends Digest {}
class Hmac extends Digest {}

const crypto = {};
crypto.Hash = Hash;
crypto.Hmac = Hmac;
crypto.createHash = (algorithm) => new Hash(hashFunction(algorithm).create());
crypto.getHashes = () => Object.keys(HASHES);
crypto.constants = {};
crypto.randomFillSync = (target, offset, size) => {
  const view = ArrayBuffer.isView(target)
    ? new Uint8Array(target.buffer, target.byteOffset, target.byteLength)
    : new Uint8Array(target);
  const start = offset || 0;
  const end = size === undefined ? view.length : start + size;
  // getRandomValues fills at most 65536 bytes a call
  for (let i = start; i < end; i += 65536) {
    globalThis.crypto.getRandomValues(
      view.subarray(i, Math.min(end, i + 65536)),
    );
  }
  return target;
};
crypto.randomBytes = (size, callback) => {
  const bytes = crypto.randomFillSync(Buffer.alloc(size));
  if (typeof callback === "function") {
    queueMicrotask(() => callback(null, bytes));
    return undefined;
  }
  return bytes;
};
function unavailable(name) {
  return () => {
    const error = new Error(
      "crypto." + name + " is not available in the browser runtime",
    );
    error.code = "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM";
    throw error;
  };
}
for (const name of [
  "createCipheriv",
  "createDecipheriv",
  "createSign",
  "createVerify",
  "sign",
  "verify",
  "createECDH",
  "createDiffieHellman",
  "generateKeyPair",
  "generateKeyPairSync",
  "publicEncrypt",
  "privateDecrypt",
  "pbkdf2",
  "pbkdf2Sync",
]) {
  crypto[name] = unavailable(name);
}

function toBuffer(value) {
  return typeof value === "string"
    ? Buffer.from(value, "utf8")
    : Buffer.from(value);
}
function scryptParams(options) {
  const o = options || {};
  return {
    N: o.N || o.cost || 16384,
    r: o.r || o.blockSize || 8,
    p: o.p || o.parallelization || 1,
  };
}

crypto.webcrypto = globalThis.crypto;
crypto.randomUUID = () => globalThis.crypto.randomUUID();
crypto.getRandomValues = (array) => globalThis.crypto.getRandomValues(array);
// randomInt([min,] max[, callback]): uniform in [min, max), by rejection
// sampling over 48 random bits like Node's
crypto.randomInt = (a, b, c) => {
  let min = 0;
  let max = a;
  let callback = b;
  if (typeof b === "number") {
    min = a;
    max = b;
    callback = c;
  }
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || max <= min) {
    throw new RangeError("randomInt: need safe integers with min < max");
  }
  const range = max - min;
  const limit = 2 ** 48 - (2 ** 48 % range);
  let value;
  const words = new Uint16Array(3);
  do {
    globalThis.crypto.getRandomValues(words);
    value = words[0] * 2 ** 32 + words[1] * 2 ** 16 + words[2];
  } while (value >= limit);
  const result = min + (value % range);
  if (typeof callback === "function") {
    queueMicrotask(() => callback(null, result));
    return undefined;
  }
  return result;
};
crypto.scryptSync = (password, salt, keylen, options) => {
  const { N, r, p } = scryptParams(options);
  return Buffer.from(
    scryptJs.syncScrypt(toBuffer(password), toBuffer(salt), N, r, p, keylen),
  );
};
crypto.scrypt = (password, salt, keylen, options, callback) => {
  let opts = options;
  let cb = callback;
  if (typeof opts === "function") {
    cb = opts;
    opts = {};
  }
  const { N, r, p } = scryptParams(opts);
  scryptJs.scrypt(toBuffer(password), toBuffer(salt), N, r, p, keylen).then(
    (key) => cb(null, Buffer.from(key)),
    (err) => cb(err),
  );
};
// KeyObject for secret (HMAC) keys, which is what HAXcms signs its JWTs
// with. jsonwebtoken wraps secrets in a KeyObject and jwa hands that to
// createHmac. Asymmetric keys (createPrivateKey / createPublicKey) are not
// supported; jsonwebtoken falls back to createSecretKey when they throw.
class KeyObject {
  constructor(type, data) {
    this.type = type;
    this._data = data;
    this.symmetricKeySize = data.length;
  }
  export() {
    return Buffer.from(this._data);
  }
  equals(other) {
    return (
      other instanceof KeyObject &&
      other.type === this.type &&
      Buffer.compare(other._data, this._data) === 0
    );
  }
}
crypto.KeyObject = KeyObject;
crypto.createSecretKey = (key, encoding) =>
  new KeyObject(
    "secret",
    typeof key === "string" ? Buffer.from(key, encoding) : Buffer.from(key),
  );
crypto.createPrivateKey = () => {
  throw new Error("asymmetric keys are not available in the browser runtime");
};
crypto.createPublicKey = crypto.createPrivateKey;
crypto.createHmac = (algorithm, key) =>
  new Hmac(
    hmac.create(
      hashFunction(algorithm),
      key instanceof KeyObject ? key.export() : toBytes(key),
    ),
  );

if (!crypto.timingSafeEqual) {
  crypto.timingSafeEqual = (a, b) => {
    if (a.length !== b.length) {
      throw new RangeError("Input buffers must have the same byte length");
    }
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a[i] ^ b[i];
    }
    return diff === 0;
  };
}

module.exports = crypto;
