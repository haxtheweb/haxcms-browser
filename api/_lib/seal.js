/**
 * Sealed values for the Waypoint bridges (api/waypoints/): an approval code,
 * a pass, or a finished job, handed to the page and read back later without
 * storing anything here.
 *
 * Each value is AES-256-GCM encrypted with a key derived from
 * HAX_OAUTH_STATE_SECRET (HKDF-SHA256, one key per purpose), so what it holds
 * (a Surge token, an email) can't be read or changed by whoever carries it,
 * and a value sealed for one purpose can't be used as another.
 *
 * Rules this file keeps:
 * - Nothing is sealed or opened without the secret (32 characters or more).
 * - Every value carries its own expiry; an expired, altered or foreign value
 *   opens as null.
 */
const crypto = require("node:crypto");
const { secret } = require("./state.js");

const MAX_LENGTH = 8192;

function keyFor(purpose) {
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      Buffer.from(secret(), "utf8"),
      Buffer.from("haxcms-browser waypoint", "utf8"),
      Buffer.from(purpose, "utf8"),
      32,
    ),
  );
}

function ready() {
  return !!secret();
}

// value -> base64url(iv | ciphertext | tag), good for `seconds`
function seal(purpose, value, seconds) {
  if (!ready()) {
    throw new Error("sealing is not set up");
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFor(purpose), iv);
  const data = Buffer.concat([
    cipher.update(
      JSON.stringify({ v: value, x: Date.now() + seconds * 1000 }),
      "utf8",
    ),
    cipher.final(),
  ]);
  return Buffer.concat([iv, data, cipher.getAuthTag()]).toString("base64url");
}

// what seal() sealed for this purpose, or null
function open(purpose, text) {
  if (
    !ready() ||
    typeof text !== "string" ||
    text.length > MAX_LENGTH ||
    !/^[A-Za-z0-9_-]+$/.test(text)
  ) {
    return null;
  }
  const raw = Buffer.from(text, "base64url");
  if (raw.length < 12 + 16 + 2) {
    return null;
  }
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      keyFor(purpose),
      raw.subarray(0, 12),
    );
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    const plain = Buffer.concat([
      decipher.update(raw.subarray(12, raw.length - 16)),
      decipher.final(),
    ]).toString("utf8");
    const body = JSON.parse(plain);
    if (!body || typeof body.x !== "number" || Date.now() > body.x) {
      return null;
    }
    return body.v;
  } catch (e) {
    return null;
  }
}

module.exports = { ready, seal, open };
