// The publish broker (api/): its routes run in a local HTTP server and talk
// to a stand-in for the Surge API.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { redirectSurge } from "./helpers/surge-stand-in.mjs";

const require = createRequire(import.meta.url);

// what the stand-in Surge saw, and how it answers
const surge = { requests: [], respond: null };
let surgeServer;
let brokerServer;
let broker;
let restoreFetch;

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve("http://127.0.0.1:" + server.address().port);
    });
  });
}

before(async () => {
  surgeServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      surge.requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      // a stand-in told it must not be called still answers, so the test
      // fails on its checks instead of waiting
      try {
        surge.respond(req, res);
      } catch (e) {
        res.statusCode = 599;
        res.end();
      }
    });
  });
  restoreFetch = redirectSurge(await listen(surgeServer));
  // like Vercel: /api/<path> is the function in api/<path>.js, if there is
  // one (and vercel.json's rewrite for the Surge bridge)
  const apiDir = new URL("../api/", import.meta.url).pathname;
  const routeFor = (pathname) => {
    if (pathname.startsWith("/api/waypoints/surge")) {
      return require("../api/waypoints/surge.js");
    }
    const rel = pathname.replace(/^\/api\//, "");
    if (!/^[a-z]+(\/[a-z]+)*$/.test(rel) || rel.split("/")[0] === "_lib") {
      return null;
    }
    const file = path.join(apiDir, rel + ".js");
    return fs.existsSync(file) ? require(file) : null;
  };
  brokerServer = http.createServer((req, res) => {
    const route = routeFor(new URL(req.url, "http://x").pathname);
    if (!route) {
      res.statusCode = 404;
      res.end();
      return;
    }
    Promise.resolve(route(req, res)).catch((e) => {
      res.statusCode = 500;
      res.end(String(e));
    });
  });
  broker = await listen(brokerServer);
});

after(() => {
  surgeServer.close();
  brokerServer.close();
  restoreFetch();
});

// each test starts with its request limits unused
beforeEach(() => {
  require("../api/_lib/limit.js").resetLimits();
});

function reset(respond) {
  surge.requests = [];
  surge.respond = respond;
}

const tarball = zlib.gzipSync(Buffer.from("a tarball"));

test("status says what this broker can publish to", async () => {
  const response = await fetch(broker + "/api/status");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.broker, 1);
  assert.ok(body.publish.surge.maxBytes > 0);
});

test("the old Surge routes only tell old copies to reload", async () => {
  reset(() => assert.fail("Surge must not be called"));
  for (const route of ["/api/surge/token", "/api/surge/deploy"]) {
    for (const method of ["GET", "POST", "PUT", "DELETE"]) {
      const init = {
        method,
        headers: {
          origin: broker,
          authorization: "Bearer abcdef0123456789",
          "content-type": "application/json",
        },
      };
      if (method === "POST" || method === "PUT") {
        init.body = JSON.stringify({ email: "me@example.com", password: "pw" });
      }
      const response = await fetch(broker + route + "?domain=x.surge.sh", init);
      assert.equal(response.status, 410, route + " " + method);
      assert.deepEqual(await response.json(), {
        error: "This copy of HAX is out of date. Reload it to launch to Surge.",
      });
    }
  }
  assert.equal(surge.requests.length, 0);
});

test("request limits hold digests, not addresses or emails", () => {
  const limit = require("../api/_lib/limit.js");
  limit.resetLimits();
  const res = { setHeader() {}, end() {} };
  const req = { headers: { "x-real-ip": "203.0.113.9" } };
  assert.equal(limit.withinLimit(req, res, "surge-token", "a@b.co"), true);
  assert.equal(limit.callerAddress(req), "203.0.113.9");
  assert.equal(
    limit.callerAddress({
      headers: { "x-forwarded-for": "198.51.100.7, 10.0.0.1" },
    }),
    "198.51.100.7",
  );
  // a route with no limit is always allowed
  assert.equal(limit.withinLimit(req, res, "status"), true);
});

// ---- Surge as a Waypoint, through this deployment's bridge -----------------

const SECRET = "s".repeat(40);
const crypto = require("node:crypto");

function withSecret(run) {
  return async () => {
    const before = process.env.HAX_OAUTH_STATE_SECRET;
    process.env.HAX_OAUTH_STATE_SECRET = SECRET;
    try {
      await run();
    } finally {
      if (before === undefined) {
        delete process.env.HAX_OAUTH_STATE_SECRET;
      } else {
        process.env.HAX_OAUTH_STATE_SECRET = before;
      }
    }
  };
}

const bridge = (route) =>
  broker + "/api/waypoints/surge" + (route ? "/" + route : "");

// a full approval: the form posted with Allow, the code exchanged with the
// PKCE verifier; resolves the pass. `page` is the origin of the page the
// approval goes back to (this deployment unless given).
async function connectSurge(page) {
  const pageOrigin = page || broker;
  reset((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ email: "me@example.com", token: "tok123456789" }));
  });
  const verifier = "v".repeat(48);
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  const redirect = pageOrigin + "/waypoint-callback.html";
  const allowed = await fetch(bridge("connect/authorize"), {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: broker,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      redirect_uri: redirect,
      state: "state-0123456789",
      code_challenge: challenge,
      code_challenge_method: "S256",
      response_type: "code",
      email: "me@example.com",
      password: "pw",
      decision: "allow",
    }).toString(),
  });
  assert.equal(allowed.status, 303);
  const back = new URL(allowed.headers.get("location"));
  assert.equal(back.origin + back.pathname, redirect);
  assert.equal(back.searchParams.get("state"), "state-0123456789");
  const code = back.searchParams.get("code");
  const token = await fetch(bridge("connect/token"), {
    method: "POST",
    headers: { origin: pageOrigin, "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
    }),
  });
  assert.equal(token.status, 200);
  const body = await token.json();
  return { pass: body.access_token, code, verifier, redirect, body };
}

test("the Surge bridge is off without the sealing secret", async () => {
  delete process.env.HAX_OAUTH_STATE_SECRET;
  const response = await fetch(bridge(""));
  assert.equal(response.status, 404);
});

test(
  "the Surge bridge describes itself to the Waypoint spec, every address on this deployment",
  withSecret(async () => {
    const response = await fetch(bridge(""));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    const definition = await response.json();
    assert.equal(definition.waypoint, 1);
    assert.equal(definition.kind, "native");
    assert.equal(definition.identity.owner, "Surge");
    assert.equal(definition.bridge.operator, "HAXTheWeb");
    assert.equal(definition.capabilities.broadcast.available, true);
    assert.equal(definition.capabilities.beam.available, false);
    for (const group of [
      definition.connect,
      definition.endpoints,
      definition.status,
    ]) {
      for (const value of Object.values(group)) {
        if (value) {
          assert.equal(
            new URL(value.replace(/[{}]/g, "")).origin,
            broker,
            value,
          );
        }
      }
    }
    const health = await fetch(definition.status.health);
    assert.deepEqual(await health.json(), { ok: true });
  }),
);

test(
  "the approval page only returns to this deployment, and escapes what it was given",
  withSecret(async () => {
    const challenge = "c".repeat(43);
    const refused = await fetch(
      bridge("connect/authorize") +
        "?" +
        new URLSearchParams({
          redirect_uri: "https://evil.example/cb",
          state: "state-0123456789",
          code_challenge: challenge,
          code_challenge_method: "S256",
          response_type: "code",
        }),
    );
    assert.equal(refused.status, 400);
    const shown = await fetch(
      bridge("connect/authorize") +
        "?" +
        new URLSearchParams({
          redirect_uri: broker + "/waypoint-callback.html",
          state: "state-0123456789",
          code_challenge: challenge,
          code_challenge_method: "S256",
          response_type: "code",
        }),
    );
    assert.equal(shown.status, 200);
    assert.match(
      shown.headers.get("content-security-policy"),
      /default-src 'none'/,
    );
    const html = await shown.text();
    assert.match(html, /name="password"/);
    assert.match(
      html,
      /name="redirect_uri" value="http:\/\/127\.0\.0\.1:\d+\/waypoint-callback\.html"/,
    );
    // a form post from another website is refused
    const crossSite = await fetch(bridge("connect/authorize"), {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "decision=allow",
    });
    assert.equal(crossSite.status, 403);
  }),
);

test(
  "declining goes back with access_denied and calls nobody",
  withSecret(async () => {
    reset(() => assert.fail("Surge must not be called"));
    const declined = await fetch(bridge("connect/authorize"), {
      method: "POST",
      redirect: "manual",
      headers: {
        origin: broker,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        redirect_uri: broker + "/waypoint-callback.html",
        state: "state-0123456789",
        code_challenge: "c".repeat(43),
        code_challenge_method: "S256",
        response_type: "code",
        decision: "decline",
      }).toString(),
    });
    assert.equal(declined.status, 303);
    const back = new URL(declined.headers.get("location"));
    assert.equal(back.searchParams.get("error"), "access_denied");
    assert.equal(surge.requests.length, 0);
  }),
);

test(
  "a code only becomes a pass with its verifier and redirect, and neither shows the Surge token",
  withSecret(async () => {
    const { pass, code, verifier, redirect, body } = await connectSurge();
    assert.equal(body.token_type, "Bearer");
    assert.ok(body.expires_in > 0);
    assert.equal(surge.requests[0].url, "/token");
    assert.equal(
      surge.requests[0].headers.authorization,
      "Basic " + Buffer.from("me@example.com:pw").toString("base64"),
    );
    for (const sealed of [pass, code]) {
      assert.equal(sealed.includes("tok123456789"), false);
      assert.equal(
        Buffer.from(sealed, "base64url")
          .toString("latin1")
          .includes("tok123456789"),
        false,
      );
    }
    for (const [change, value] of [
      ["code_verifier", "w".repeat(48)],
      ["redirect_uri", broker + "/elsewhere.html"],
      ["code", pass],
    ]) {
      const wrong = await fetch(bridge("connect/token"), {
        method: "POST",
        headers: { origin: broker, "content-type": "application/json" },
        body: JSON.stringify(
          Object.assign(
            {
              grant_type: "authorization_code",
              code,
              code_verifier: verifier,
              redirect_uri: redirect,
            },
            { [change]: value },
          ),
        ),
      });
      assert.equal(wrong.status, 400, change);
    }
  }),
);

test(
  "a launch sends the tarball to Surge with the sealed token, and its job can be read back",
  withSecret(async () => {
    const { pass } = await connectSurge();
    reset((req, res) => {
      res.setHeader("content-type", "application/x-ndjson");
      res.end('{"type":"progress"}\n{"type":"info"}\n');
    });
    const noPass = await fetch(bridge("sites/my-site/broadcast"), {
      method: "POST",
      headers: { origin: broker, "content-type": "application/gzip" },
      body: tarball,
    });
    assert.equal(noPass.status, 401);
    const notGzip = await fetch(bridge("sites/my-site/broadcast"), {
      method: "POST",
      headers: { origin: broker, authorization: "Bearer " + pass },
      body: "not a tarball",
    });
    assert.equal(notGzip.status, 400);
    assert.equal(surge.requests.length, 0);
    const sent = await fetch(bridge("sites/my-site/broadcast"), {
      method: "POST",
      headers: {
        origin: broker,
        authorization: "Bearer " + pass,
        "content-type": "application/gzip",
      },
      body: tarball,
    });
    assert.equal(sent.status, 202);
    const { job } = await sent.json();
    assert.equal(job.kind, "broadcast");
    assert.equal(job.state, "done");
    assert.equal(job.result.url, "https://my-site.surge.sh/");
    assert.equal(surge.requests.length, 1);
    assert.equal(surge.requests[0].method, "PUT");
    assert.equal(surge.requests[0].url, "/my-site.surge.sh");
    assert.equal(
      surge.requests[0].headers.authorization,
      "Basic " + Buffer.from("token:tok123456789").toString("base64"),
    );
    const again = await fetch(bridge("jobs/" + job.id), {
      headers: { origin: broker, authorization: "Bearer " + pass },
    });
    assert.equal(
      (await again.json()).job.result.url,
      "https://my-site.surge.sh/",
    );
    // a domain the person pointed at Surge stays itself
    reset((req, res) => res.end('{"type":"info"}\n'));
    const own = await fetch(bridge("sites/www.example.org/broadcast"), {
      method: "POST",
      headers: {
        origin: broker,
        authorization: "Bearer " + pass,
        "content-type": "application/gzip",
      },
      body: tarball,
    });
    assert.equal((await own.json()).job.result.url, "https://www.example.org/");
    assert.equal(surge.requests[0].url, "/www.example.org");
  }),
);

test(
  "Surge's refusal comes back as a failed job, and take down asks Surge to remove it",
  withSecret(async () => {
    const { pass } = await connectSurge();
    reset((req, res) => {
      res.setHeader("content-type", "application/x-ndjson");
      res.end(
        '{"type":"error","messages":["That domain belongs to someone else"]}\n',
      );
    });
    const sent = await fetch(bridge("sites/taken/broadcast"), {
      method: "POST",
      headers: {
        origin: broker,
        authorization: "Bearer " + pass,
        "content-type": "application/gzip",
      },
      body: tarball,
    });
    const { job } = await sent.json();
    assert.equal(job.state, "failed");
    assert.match(job.error, /belongs to someone else/);
    reset((req, res) => res.end("{}"));
    const down = await fetch(bridge("sites/my-site"), {
      method: "DELETE",
      headers: { origin: broker, authorization: "Bearer " + pass },
    });
    assert.equal(down.status, 202);
    assert.equal((await down.json()).job.kind, "take-down");
    assert.equal(surge.requests[0].method, "DELETE");
    assert.equal(surge.requests[0].url, "/my-site.surge.sh");
  }),
);

// ---- the pass: bound to the page it was issued to, fifteen minutes ---------

const OTHER = "https://other.example";

function withOtherOrigin(run) {
  return withSecret(async () => {
    const before = process.env.HAX_BROKER_ALLOWED_ORIGINS;
    process.env.HAX_BROKER_ALLOWED_ORIGINS = OTHER;
    try {
      await run();
    } finally {
      if (before === undefined) {
        delete process.env.HAX_BROKER_ALLOWED_ORIGINS;
      } else {
        process.env.HAX_BROKER_ALLOWED_ORIGINS = before;
      }
    }
  });
}

function launchWith(pass, headers) {
  return fetch(bridge("sites/my-site/broadcast"), {
    method: "POST",
    headers: Object.assign(
      { authorization: "Bearer " + pass, "content-type": "application/gzip" },
      headers,
    ),
    body: tarball,
  });
}

function capabilitiesWith(pass, headers) {
  return fetch(bridge("account/capabilities"), {
    headers: Object.assign({ authorization: "Bearer " + pass }, headers),
  });
}

test(
  "a pass only works from this deployment's own page, GETs included",
  withOtherOrigin(async () => {
    const { pass } = await connectSurge();
    reset(() => assert.fail("Surge must not be called"));
    // OTHER may call the broker, but the bridge serves its own page only
    const get = await capabilitiesWith(pass, { origin: OTHER });
    assert.equal(get.status, 403);
    const post = await launchWith(pass, { origin: OTHER });
    assert.equal(post.status, 403);
    assert.equal(surge.requests.length, 0);
    // from its own page it works
    const own = await capabilitiesWith(pass, { origin: broker });
    assert.equal(own.status, 200);
  }),
);

test(
  "an approval never returns to another allowed origin",
  withOtherOrigin(async () => {
    reset(() => assert.fail("Surge must not be called"));
    const shown = await fetch(
      authorizeQuery({ redirect_uri: OTHER + "/waypoint-callback.html" }),
    );
    assert.equal(shown.status, 400);
    const posted = await fetch(bridge("connect/authorize"), {
      method: "POST",
      redirect: "manual",
      headers: {
        origin: broker,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        response_type: "code",
        redirect_uri: OTHER + "/waypoint-callback.html",
        state: "state-0123456789",
        code_challenge: "c".repeat(43),
        code_challenge_method: "S256",
        email: "me@example.com",
        password: "pw",
        decision: "allow",
      }).toString(),
    });
    assert.equal(posted.status, 400);
    assert.equal(surge.requests.length, 0);
  }),
);

test(
  "a request with a pass and no Origin is refused, unless the browser shows it is same-origin",
  withOtherOrigin(async () => {
    const { pass } = await connectSurge();
    reset(() => assert.fail("Surge must not be called"));
    assert.equal((await capabilitiesWith(pass, {})).status, 403);
    assert.equal((await launchWith(pass, {})).status, 403);
    for (const site of ["cross-site", "same-site", "none"]) {
      const response = await capabilitiesWith(pass, {
        "sec-fetch-site": site,
      });
      assert.equal(response.status, 403, site);
      // a Referer doesn't outweigh what Sec-Fetch-Site says
      const referred = await capabilitiesWith(pass, {
        "sec-fetch-site": site,
        referer: broker + "/index.html",
      });
      assert.equal(referred.status, 403, site + " with Referer");
    }
    // browsers leave Origin off a same-origin GET; Sec-Fetch-Site says so
    const same = await capabilitiesWith(pass, {
      "sec-fetch-site": "same-origin",
    });
    assert.equal(same.status, 200);
    // a browser without Sec-Fetch-Site (Safari before 16.4): its Referer
    const referred = await capabilitiesWith(pass, {
      referer: broker + "/haxcms-browser/index.html",
    });
    assert.equal(referred.status, 200);
    for (const referer of [OTHER + "/index.html", "not a url", ""]) {
      const response = await capabilitiesWith(pass, { referer });
      assert.equal(response.status, 403, referer);
    }
  }),
);

test(
  "a code is exchanged only from the origin it goes back to",
  withOtherOrigin(async () => {
    reset((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({ email: "me@example.com", token: "tok123456789" }),
      );
    });
    const verifier = "v".repeat(48);
    const redirect = broker + "/waypoint-callback.html";
    const allowed = await fetch(bridge("connect/authorize"), {
      method: "POST",
      redirect: "manual",
      headers: {
        origin: broker,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        redirect_uri: redirect,
        state: "state-0123456789",
        code_challenge: crypto
          .createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
        response_type: "code",
        email: "me@example.com",
        password: "pw",
        decision: "allow",
      }).toString(),
    });
    const code = new URL(allowed.headers.get("location")).searchParams.get(
      "code",
    );
    const exchange = await fetch(bridge("connect/token"), {
      method: "POST",
      headers: { origin: OTHER, "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
      }),
    });
    assert.equal(exchange.status, 400);
  }),
);

test(
  "a pass lasts fifteen minutes",
  withSecret(async () => {
    const { pass, body } = await connectSurge();
    assert.equal(body.expires_in, 15 * 60);
    const realNow = Date.now;
    const issued = realNow();
    try {
      Date.now = () => issued + 14 * 60 * 1000;
      assert.equal(
        (await capabilitiesWith(pass, { origin: broker })).status,
        200,
      );
      Date.now = () => issued + 15 * 60 * 1000 + 1000;
      reset(() => assert.fail("Surge must not be called"));
      assert.equal(
        (await capabilitiesWith(pass, { origin: broker })).status,
        401,
      );
      assert.equal((await launchWith(pass, { origin: broker })).status, 401);
      assert.equal(surge.requests.length, 0);
    } finally {
      Date.now = realNow;
    }
  }),
);

test(
  "the approval page's Surge sign-in is limited per account and per caller",
  withSecret(async () => {
    const { LIMITS } = require("../api/_lib/limit.js");
    reset((req, res) => {
      res.statusCode = 401;
      res.end("{}");
    });
    const attempt = (email) =>
      fetch(bridge("connect/authorize"), {
        method: "POST",
        redirect: "manual",
        headers: {
          origin: broker,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          redirect_uri: broker + "/waypoint-callback.html",
          state: "state-0123456789",
          code_challenge: "c".repeat(43),
          code_challenge_method: "S256",
          response_type: "code",
          email,
          password: "guess",
          decision: "allow",
        }).toString(),
      });
    // one account: its limit of wrong guesses, then 429 without calling Surge
    for (let i = 0; i < LIMITS["surge-token"].account; i++) {
      assert.equal((await attempt("One@example.com")).status, 401);
    }
    const blocked = await attempt("One@example.com");
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);
    assert.equal((await blocked.text()).indexOf("guess"), -1);
    assert.equal(surge.requests.length, LIMITS["surge-token"].account);
    // other accounts from the same caller: the caller's limit applies
    let last = null;
    for (let i = 0; i < LIMITS["surge-token"].address; i++) {
      last = await attempt("other" + i + "@example.com");
    }
    assert.equal(last.status, 429);
    assert.ok(surge.requests.length <= LIMITS["surge-token"].address);
  }),
);

// ---- the approval: exact return page, short single-use codes, PKCE --------

function authorizeQuery(change) {
  return (
    bridge("connect/authorize") +
    "?" +
    new URLSearchParams(
      Object.assign(
        {
          response_type: "code",
          redirect_uri: broker + "/waypoint-callback.html",
          state: "state-0123456789",
          code_challenge: "c".repeat(43),
          code_challenge_method: "S256",
        },
        change,
      ),
    )
  );
}

test(
  "the approval only returns to the return page, not any page on an allowed origin",
  withSecret(async () => {
    for (const redirect of [
      broker + "/elsewhere.html",
      broker + "/",
      broker + "/waypoint-callback.html?x=1",
      broker + "/waypoint-callback.html#x",
      broker + "/waypoint-callback.htmlx",
      broker + "/x/../waypoint-callback.html/x",
      "https://evil.example/waypoint-callback.html",
    ]) {
      const response = await fetch(authorizeQuery({ redirect_uri: redirect }));
      assert.equal(response.status, 400, redirect);
    }
    // the page served under a path (GitHub Pages) returns to its own folder
    for (const redirect of [
      broker + "/waypoint-callback.html",
      broker + "/haxcms-browser/waypoint-callback.html",
    ]) {
      const response = await fetch(authorizeQuery({ redirect_uri: redirect }));
      assert.equal(response.status, 200, redirect);
    }
    // the form post is held to the same rule
    reset(() => assert.fail("Surge must not be called"));
    const posted = await fetch(bridge("connect/authorize"), {
      method: "POST",
      redirect: "manual",
      headers: {
        origin: broker,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        response_type: "code",
        redirect_uri: broker + "/elsewhere.html",
        state: "state-0123456789",
        code_challenge: "c".repeat(43),
        code_challenge_method: "S256",
        email: "me@example.com",
        password: "pw",
        decision: "allow",
      }).toString(),
    });
    assert.equal(posted.status, 400);
    assert.equal(surge.requests.length, 0);
  }),
);

test(
  "the approval asks for response_type=code",
  withSecret(async () => {
    for (const type of ["", "token", "code token"]) {
      const response = await fetch(authorizeQuery({ response_type: type }));
      assert.equal(response.status, 400, type);
    }
  }),
);

// an approval up to the code, with a verifier of our choosing (each one
// starts with the sign-in limits unused)
async function codeFor(verifier) {
  require("../api/_lib/limit.js").resetLimits();
  reset((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ email: "me@example.com", token: "tok123456789" }));
  });
  const redirect = broker + "/waypoint-callback.html";
  const allowed = await fetch(bridge("connect/authorize"), {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: broker,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      response_type: "code",
      redirect_uri: redirect,
      state: "state-0123456789",
      code_challenge: crypto
        .createHash("sha256")
        .update(verifier)
        .digest("base64url"),
      code_challenge_method: "S256",
      email: "me@example.com",
      password: "pw",
      decision: "allow",
    }).toString(),
  });
  assert.equal(allowed.status, 303);
  const code = new URL(allowed.headers.get("location")).searchParams.get(
    "code",
  );
  const exchange = () =>
    fetch(bridge("connect/token"), {
      method: "POST",
      headers: { origin: broker, "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
      }),
    });
  return { code, exchange };
}

test(
  "a code is redeemed once",
  withSecret(async () => {
    const { exchange } = await codeFor("v".repeat(48));
    assert.equal((await exchange()).status, 200);
    assert.equal((await exchange()).status, 400);
  }),
);

test(
  "a code lasts a minute",
  withSecret(async () => {
    const { exchange } = await codeFor("v".repeat(48));
    const realNow = Date.now;
    const issued = realNow();
    try {
      Date.now = () => issued + 61 * 1000;
      assert.equal((await exchange()).status, 400);
    } finally {
      Date.now = realNow;
    }
  }),
);

test(
  "the PKCE verifier is 43 to 128 of the characters RFC 7636 allows",
  withSecret(async () => {
    for (const verifier of [
      "v".repeat(42),
      "v".repeat(129),
      "v".repeat(42) + "!",
      "v".repeat(42) + "+",
    ]) {
      const { exchange } = await codeFor(verifier);
      assert.equal((await exchange()).status, 400, verifier);
    }
    for (const verifier of ["v".repeat(43), "aZ09-._~".repeat(16)]) {
      const { exchange } = await codeFor(verifier);
      assert.equal((await exchange()).status, 200, verifier);
    }
  }),
);

test(
  "a long Surge error is cut short, so the job id stays a usable address",
  withSecret(async () => {
    const { pass } = await connectSurge();
    reset((req, res) => {
      res.setHeader("content-type", "application/x-ndjson");
      res.end(JSON.stringify({ type: "error", messages: ["x".repeat(6000)] }));
    });
    const sent = await launchWith(pass, { origin: broker });
    const { job } = await sent.json();
    assert.equal(job.state, "failed");
    assert.ok(job.error.length <= 500, String(job.error.length));
    assert.ok(job.id.length < 2048, String(job.id.length));
    const again = await fetch(bridge("jobs/" + job.id), {
      headers: { origin: broker, authorization: "Bearer " + pass },
    });
    assert.equal(again.status, 200);
  }),
);

test(
  "a launch only goes to a site name or domain, and is held to the size limit",
  withSecret(async () => {
    const { pass } = await connectSurge();
    reset(() => assert.fail("Surge must not be called"));
    for (const name of [
      "a%2Fb.surge.sh",
      "x.surge.sh%3A443",
      "127.0.0.1",
      "-bad",
      "a%20b",
      "..",
    ]) {
      const response = await fetch(bridge("sites/" + name + "/broadcast"), {
        method: "POST",
        headers: {
          origin: broker,
          authorization: "Bearer " + pass,
          "content-type": "application/gzip",
        },
        body: tarball,
      });
      assert.equal(response.status, 404, name);
    }
    const { MAX_BODY_BYTES } = require("../api/_lib/broker.js");
    const big = Buffer.alloc(MAX_BODY_BYTES + 1);
    big[0] = 0x1f;
    big[1] = 0x8b;
    const tooBig = await fetch(bridge("sites/my-site/broadcast"), {
      method: "POST",
      headers: {
        origin: broker,
        authorization: "Bearer " + pass,
        "content-type": "application/gzip",
      },
      body: big,
    });
    assert.equal(tooBig.status, 413);
    assert.match((await tooBig.json()).error, /HAX CLI/);
  }),
);

test(
  "launches are limited per caller",
  withSecret(async () => {
    const { LIMITS } = require("../api/_lib/limit.js");
    const { pass } = await connectSurge();
    reset((req, res) => res.end('{"type":"info"}\n'));
    for (let i = 0; i < LIMITS["surge-deploy"].address; i++) {
      assert.notEqual((await launchWith(pass, { origin: broker })).status, 429);
    }
    const blocked = await launchWith(pass, { origin: broker });
    assert.equal(blocked.status, 429);
    assert.equal(surge.requests.length, LIMITS["surge-deploy"].address);
  }),
);
