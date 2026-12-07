// The rules the Publish dialog applies to what someone types for a Waypoint
// (src/site/publish-waypoint.js), before any window opens or request is made.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const waypoint = require("../src/site/publish-waypoint.js");

test("a Waypoint's address is https, or plain http only on this computer", () => {
  const clean = waypoint.cleanAddress;
  assert.equal(clean("waypoint.example.edu"), "https://waypoint.example.edu");
  assert.equal(
    clean(" https://waypoint.example.edu/some/page?x=1 "),
    "https://waypoint.example.edu",
  );
  assert.equal(clean("http://localhost:8080"), "http://localhost:8080");
  assert.equal(clean("http://127.0.0.1:8080/"), "http://127.0.0.1:8080");
  assert.equal(
    clean("http://waypoint.localhost:8080"),
    "http://waypoint.localhost:8080",
  );
  for (const refused of [
    "",
    "http://waypoint.example.edu",
    "http://localhost.example.edu",
    "https://user:secret@waypoint.example.edu",
    "ftp://waypoint.example.edu",
    "javascript:alert(1)",
    "https://",
  ]) {
    assert.equal(clean(refused), null, refused);
  }
});

test("a site name is 3 to 40 characters and can be part of a web address, or a whole domain", () => {
  const clean = waypoint.cleanName;
  assert.equal(clean("my-course"), "my-course");
  assert.equal(clean("  My-Course "), "my-course");
  assert.equal(clean("abc"), "abc");
  assert.equal(clean("a" + "b".repeat(39)), "a" + "b".repeat(39));
  // a domain the person pointed at the host (Surge: their own domain)
  assert.equal(clean("www.example.org"), "www.example.org");
  assert.equal(clean("My-Site.Surge.sh"), "my-site.surge.sh");
  for (const refused of [
    "",
    "ab",
    "1site",
    "-site",
    "site-",
    "my site",
    "my_site",
    "my..site",
    ".site",
    "a.b",
    "site.",
    "a" + "b".repeat(40),
    "../etc",
  ]) {
    assert.equal(clean(refused), null, refused);
  }
});

test("a name is suggested from the site's own name", () => {
  const suggest = waypoint.suggestName;
  assert.equal(suggest("smoke-site"), "smoke-site");
  assert.equal(suggest("My Course 101"), "my-course-101");
  assert.equal(suggest("2026 Syllabus!"), "syllabus");
  assert.equal(suggest("a" + "b".repeat(60)).length, 40);
  assert.equal(suggest("---"), "my-site");
  assert.equal(suggest(""), "my-site");
  // whatever is suggested passes the Waypoint's own rule
  for (const name of [
    "x",
    "Über Kurs",
    "site-",
    "a-very-long-name-".repeat(5),
  ]) {
    assert.equal(waypoint.cleanName(suggest(name)), suggest(name), name);
  }
});

test("a definition is read from a host's address or from its own address", () => {
  const at = waypoint.definitionAddress;
  assert.equal(
    at("https://sites.example.edu"),
    "https://sites.example.edu/.well-known/waypoint.json",
  );
  assert.equal(
    at("https://sites.example.edu/"),
    "https://sites.example.edu/.well-known/waypoint.json",
  );
  // a bridge serves its definition at an address of its own
  assert.equal(
    at("https://browser.hax.cloud/api/waypoints/surge"),
    "https://browser.hax.cloud/api/waypoints/surge",
  );
  for (const refused of ["ftp://x.example", "https://user:pw@x.example/"]) {
    assert.equal(at(refused), null, refused);
  }
});

test("what a card shows is plain text, and only https links and images", () => {
  const info = waypoint.summary(
    {
      identity: {
        name: "  Sample <b>Host</b>  ",
        owner: "Sample Campus",
        icon: "javascript:alert(1)",
        terms: "http://example.org/terms",
        privacy: "https://example.org/privacy",
      },
      bridge: { operator: "HAXTheWeb" },
      capabilities: {
        authenticate: { available: true },
        beam: { available: true, versioned: true },
        broadcast: { available: true },
        liveRuntime: { available: true, runtimes: ["nodejs"] },
        addresses: { modes: ["requested-name", "own-domain"] },
        takeDown: { level: "self-serve" },
      },
      dataLocation: ["US"],
      visitorTracking: { tracks: false },
      cost: "free",
    },
    "https://sites.example.edu",
  );
  assert.equal(info.name, "Sample <b>Host</b>");
  assert.equal(info.icon, "");
  assert.equal(info.terms, "");
  assert.equal(info.privacy, "https://example.org/privacy");
  assert.equal(info.bridge, "HAXTheWeb");
  assert.deepEqual(info.can, {
    authenticate: true,
    beam: true,
    beamVersioned: true,
    broadcast: true,
    preview: false,
    privateBroadcast: false,
    liveRuntime: true,
    runtimes: ["nodejs"],
  });
  assert.deepEqual(info.addresses, ["requested-name", "own-domain"]);
  assert.equal(info.takeDown, "self-serve");
  // the early boolean shape still reads
  assert.equal(
    waypoint.summary({ capabilities: { broadcast: true } }, "").can.broadcast,
    true,
  );
});

test("this tab is not connected anywhere until a pass comes back", () => {
  assert.equal(waypoint.connected("https://sites.example.edu"), false);
  waypoint.disconnect("https://sites.example.edu");
  assert.equal(waypoint.connected("https://sites.example.edu"), false);
});

// a definition with or without preview, read through a stand-in fetch
async function describeWith(change) {
  const origin = "https://labs.example.edu";
  const body = {
    waypoint: 1,
    kind: "native",
    identity: { name: "Sample Lab Host" },
    capabilities: {
      authenticate: { available: true, methods: ["oauth2-pkce"] },
      broadcast: { available: true },
      preview: { available: false },
    },
    status: { health: origin + "/healthz" },
    connect: {
      authorize: origin + "/connect/authorize",
      token: origin + "/connect/token",
      capabilities: origin + "/api/v1/account/capabilities",
    },
    endpoints: {
      site: origin + "/api/v1/sites/{name}",
      broadcast: origin + "/api/v1/sites/{name}/broadcast",
      jobs: origin + "/api/v1/jobs/{id}",
    },
  };
  change(body, origin);
  const before = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => body,
  });
  try {
    return await waypoint.describe(origin);
  } finally {
    globalThis.fetch = before;
  }
}

test("Preview is offered only when the definition declares it and lists where", async () => {
  const none = await describeWith(() => {});
  assert.equal(none.preview, false);
  assert.equal(none.endpoints.preview, undefined);
  const both = await describeWith((body, origin) => {
    body.capabilities.preview = { available: true };
    body.endpoints.preview = origin + "/api/v1/sites/{name}/preview";
  });
  assert.equal(both.preview, true);
  assert.equal(
    both.endpoints.preview,
    "https://labs.example.edu/api/v1/sites/{name}/preview",
  );
  const declaredOnly = await describeWith((body) => {
    body.capabilities.preview = { available: true };
  });
  assert.equal(declaredOnly.preview, false);
  const listedOnly = await describeWith((body, origin) => {
    body.endpoints.preview = origin + "/api/v1/sites/{name}/preview";
  });
  assert.equal(listedOnly.preview, false);
  assert.equal(listedOnly.endpoints.preview, undefined);
  // a preview address that is the launch address is refused
  for (const preview of [
    "https://labs.example.edu/api/v1/sites/{name}/broadcast",
    "https://labs.example.edu/api/v1/sites/name/broadcast",
    "https://LABS.example.edu:443/api/v1/sites/{name}/broadcast",
    "https://labs.example.edu/api/v1/./sites/{name}/broadcast",
  ]) {
    await assert.rejects(
      describeWith((body) => {
        body.capabilities.preview = { available: true };
        body.endpoints.preview = preview;
      }),
      /cannot use/,
    );
  }
  // like every other address, it must be on the definition's own origin
  await assert.rejects(
    describeWith((body) => {
      body.capabilities.preview = { available: true };
      body.endpoints.preview = "https://evil.example/{name}/preview";
    }),
    /cannot use/,
  );
});

test("a preview's address is opened only when https on the host's own name or one under it", () => {
  const link = waypoint.previewLink;
  const home = "https://labs.example.edu";
  for (const allowed of [
    "https://labs.example.edu/previews/intro-lab/?k=4f9a1c7e2b",
    "https://intro-lab.preview.labs.example.edu/?k=4f9a1c7e2b",
  ]) {
    assert.equal(link(allowed, home), allowed, allowed);
  }
  for (const refused of [
    "http://intro-lab.preview.labs.example.edu/",
    "https://evil.example/?k=1",
    "https://labs.example.edu.evil.example/",
    "https://evillabs.example.edu/",
    "https://labs.example.edu:8443/",
    "https://user:pw@labs.example.edu/",
    "javascript:alert(1)",
    "",
    null,
  ]) {
    assert.equal(link(refused, home), "", String(refused));
  }
  // plain http only for a host on this computer
  assert.equal(
    link("http://127.0.0.1:8080/previews/x/", "http://127.0.0.1:8080"),
    "http://127.0.0.1:8080/previews/x/",
  );
  assert.equal(
    link("http://x.waypoint.localhost:8080/", "http://waypoint.localhost:8080"),
    "http://x.waypoint.localhost:8080/",
  );
  assert.equal(
    link("http://127.0.0.1:9999/previews/x/", "http://127.0.0.1:8080"),
    "",
  );
});

test("a preview's expiry is said in plain words, or not at all", () => {
  const note = waypoint.expiryNote;
  const now = Date.parse("2026-12-01T00:00:00Z");
  assert.match(
    note("2026-12-05T17:00:00Z", now),
    /^It works until .*2026.*\.$/,
  );
  assert.doesNotMatch(note("2026-12-05T17:00:00Z", now), /T17|Z\.$/);
  // one in the past says so instead
  assert.equal(note("2026-11-30T17:00:00Z", now), "It has already expired.");
  for (const value of ["", "tomorrow", null, undefined, 5]) {
    assert.equal(note(value, now), "", String(value));
  }
});
