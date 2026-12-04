// The publish broker (api/): its routes run in a local HTTP server and talk
// to a stand-in for the Surge API.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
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
      surge.respond(req, res);
    });
  });
  restoreFetch = redirectSurge(await listen(surgeServer));
  const routes = {
    "/api/status": require("../api/status.js"),
    "/api/surge/token": require("../api/surge/token.js"),
    "/api/surge/deploy": require("../api/surge/deploy.js"),
  };
  brokerServer = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://x").pathname;
    const route = pathname.startsWith("/api/waypoints/surge")
      ? require("../api/waypoints/surge.js")
      : routes[pathname];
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

function deploy(query, init) {
  return fetch(broker + "/api/surge/deploy" + query, {
    method: "PUT",
    headers: Object.assign(
      {
        origin: broker,
        authorization: "Bearer abcdef0123456789",
        "content-type": "application/gzip",
      },
      init && init.headers,
    ),
    body: init && "body" in init ? init.body : tarball,
  });
}

test("status says what this broker can publish to", async () => {
  const response = await fetch(broker + "/api/status");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.broker, 1);
  assert.ok(body.publish.surge.maxBytes > 0);
});

test("only the page this deployment serves may call the broker", async () => {
  reset(() => assert.fail("Surge must not be called"));
  for (const origin of [undefined, "https://evil.example", "null"]) {
    const headers = { "content-type": "application/json" };
    if (origin) {
      headers.origin = origin;
    }
    const response = await fetch(broker + "/api/surge/token", {
      method: "POST",
      headers,
      body: JSON.stringify({ email: "a@b.co", password: "pw" }),
    });
    assert.equal(response.status, 403, String(origin));
  }
  const allowed = await fetch(broker + "/api/surge/deploy?domain=x.surge.sh", {
    method: "PUT",
    headers: { origin: "https://evil.example" },
    body: tarball,
  });
  assert.equal(allowed.status, 403);
  assert.equal(surge.requests.length, 0);
});

test("wrong methods are refused", async () => {
  const response = await fetch(broker + "/api/surge/deploy", {
    method: "GET",
  });
  assert.equal(response.status, 405);
});

test("a token is minted from email and password, which are not kept", async () => {
  reset((req, res) => {
    res.statusCode = 201;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ email: "me@example.com", token: "tok123456789" }));
  });
  const response = await fetch(broker + "/api/surge/token", {
    method: "POST",
    headers: { origin: broker, "content-type": "application/json" },
    body: JSON.stringify({ email: "me@example.com", password: "secret pw" }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    email: "me@example.com",
    token: "tok123456789",
  });
  assert.equal(surge.requests.length, 1);
  const sent = surge.requests[0];
  assert.equal(sent.method, "POST");
  assert.equal(sent.url, "/token");
  assert.equal(
    sent.headers.authorization,
    "Basic " + Buffer.from("me@example.com:secret pw").toString("base64"),
  );
});

test("a wrong password comes back as 401 without the password", async () => {
  reset((req, res) => {
    res.statusCode = 401;
    res.setHeader("reason", "Password incorrect");
    res.end();
  });
  const response = await fetch(broker + "/api/surge/token", {
    method: "POST",
    headers: { origin: broker, "content-type": "application/json" },
    body: JSON.stringify({ email: "me@example.com", password: "hunter22" }),
  });
  assert.equal(response.status, 401);
  const text = await response.text();
  assert.match(text, /Password incorrect/);
  assert.doesNotMatch(text, /hunter22/);
});

test("bad token requests are refused before reaching Surge", async () => {
  reset(() => assert.fail("Surge must not be called"));
  for (const body of ["not json", "{}", '{"email":"x","password":"y"}']) {
    const response = await fetch(broker + "/api/surge/token", {
      method: "POST",
      headers: { origin: broker, "content-type": "application/json" },
      body,
    });
    assert.equal(response.status, 400, body);
  }
});

test("a deploy passes the tarball and token on and streams Surge's answer back", async () => {
  reset((req, res) => {
    res.statusCode = 200;
    res.setHeader("content-type", "application/x-ndjson");
    res.write('{"type":"progress","id":"1"}\n');
    res.end('{"type":"info","domain":"my-site.surge.sh"}\n');
  });
  const response = await deploy("?domain=My-Site.surge.sh");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /ndjson/);
  const lines = (await response.text()).trim().split("\n").map(JSON.parse);
  assert.deepEqual(
    lines.map((line) => line.type),
    ["progress", "info"],
  );
  const sent = surge.requests[0];
  assert.equal(sent.method, "PUT");
  assert.equal(sent.url, "/my-site.surge.sh");
  assert.equal(
    sent.headers.authorization,
    "Basic " + Buffer.from("token:abcdef0123456789").toString("base64"),
  );
  assert.equal(sent.headers["content-type"], "application/gzip");
  assert.deepEqual(sent.body, tarball);
});

test("domains are hostnames only, never paths or other hosts", async () => {
  reset(() => assert.fail("Surge must not be called"));
  for (const domain of [
    "",
    "nodot",
    "a/b.surge.sh",
    "evil.example/..",
    "x.surge.sh:443",
    "127.0.0.1",
    "-bad.surge.sh",
    "a b.surge.sh",
    "%2e%2e",
  ]) {
    const response = await deploy("?domain=" + encodeURIComponent(domain));
    assert.equal(response.status, 422, domain);
  }
});

test("a deploy needs a token and a gzipped body", async () => {
  reset(() => assert.fail("Surge must not be called"));
  const noToken = await deploy("?domain=x.surge.sh", {
    headers: { authorization: "" },
  });
  assert.equal(noToken.status, 401);
  const notGzip = await deploy("?domain=x.surge.sh", { body: "plain text" });
  assert.equal(notGzip.status, 400);
});

test("a site over the size limit is refused with a way forward", async () => {
  reset(() => assert.fail("Surge must not be called"));
  const { MAX_BODY_BYTES } = require("../api/_lib/broker.js");
  const big = Buffer.alloc(MAX_BODY_BYTES + 1);
  big[0] = 0x1f;
  big[1] = 0x8b;
  const response = await deploy("?domain=x.surge.sh", { body: big });
  assert.equal(response.status, 413);
  assert.match((await response.json()).error, /HAX CLI/);
});

test("Surge refusing a deploy comes back with its message", async () => {
  reset((req, res) => {
    res.statusCode = 403;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        messages: ["You do not have permission to publish to x.surge.sh"],
      }),
    );
  });
  const response = await deploy("?domain=x.surge.sh");
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /permission/);
});

test("the token route is limited per account and per caller", async () => {
  const { LIMITS } = require("../api/_lib/limit.js");
  reset((req, res) => {
    res.statusCode = 401;
    res.end("{}");
  });
  const attempt = (email) =>
    fetch(broker + "/api/surge/token", {
      method: "POST",
      headers: { origin: broker, "content-type": "application/json" },
      body: JSON.stringify({ email, password: "guess" }),
    });
  // one account: its limit of wrong guesses, then 429 without calling Surge
  for (let i = 0; i < LIMITS["surge-token"].account; i++) {
    assert.equal((await attempt("One@example.com")).status, 401);
  }
  const blocked = await attempt("one@example.com");
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  assert.equal(JSON.stringify(await blocked.json()).indexOf("guess"), -1);
  assert.equal(surge.requests.length, LIMITS["surge-token"].account);
  // other accounts from the same caller: the caller's limit applies
  let last = null;
  for (let i = 0; i < LIMITS["surge-token"].address; i++) {
    last = await attempt("other" + i + "@example.com");
  }
  assert.equal(last.status, 429);
  assert.ok(surge.requests.length <= LIMITS["surge-token"].address);
});

test("deploys are limited per caller", async () => {
  const { LIMITS } = require("../api/_lib/limit.js");
  reset((req, res) => {
    res.statusCode = 200;
    res.end("ok");
  });
  for (let i = 0; i < LIMITS["surge-deploy"].address; i++) {
    assert.notEqual((await deploy("?domain=x.surge.sh")).status, 429);
  }
  const blocked = await deploy("?domain=x.surge.sh");
  assert.equal(blocked.status, 429);
  assert.equal(surge.requests.length, LIMITS["surge-deploy"].address);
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
// PKCE verifier; resolves the pass
async function connectSurge() {
  reset((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ email: "me@example.com", token: "tok123456789" }));
  });
  const verifier = "v".repeat(48);
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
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
      code_challenge: challenge,
      code_challenge_method: "S256",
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
    headers: { origin: broker, "content-type": "application/json" },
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
        }),
    );
    assert.equal(refused.status, 400);
    const shown = await fetch(
      bridge("connect/authorize") +
        "?" +
        new URLSearchParams({
          redirect_uri: broker + '/waypoint-callback.html?x="><script>',
          state: "state-0123456789",
          code_challenge: challenge,
          code_challenge_method: "S256",
        }),
    );
    assert.equal(shown.status, 200);
    assert.match(
      shown.headers.get("content-security-policy"),
      /default-src 'none'/,
    );
    const html = await shown.text();
    assert.doesNotMatch(html, /"><script>/);
    assert.match(html, /&quot;&gt;&lt;script&gt;/);
    assert.match(html, /name="password"/);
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
      headers: { authorization: "Bearer " + pass },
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
