/**
 * Surge as a Waypoint (haxtheweb/issues#3422, https://github.com/haxtheweb/waypoint-schema).
 *
 * Surge has its own API and doesn't answer browsers, so this route is a
 * bridge: it answers the Waypoint spec's API and calls Surge's. The page
 * then launches to Surge exactly as it launches to any other Waypoint
 * (publish-waypoint.js), with no Surge-specific code. The definition names
 * Surge as owner and this deployment as the bridge's operator.
 *
 *   GET    /api/waypoints/surge                        the definition
 *   GET    /api/waypoints/surge/health                 { ok }
 *   GET    /api/waypoints/surge/connect/authorize      the approval page
 *   POST   /api/waypoints/surge/connect/authorize      its form: Surge sign-in
 *   POST   /api/waypoints/surge/connect/token          code + PKCE -> pass
 *   GET    /api/waypoints/surge/account/capabilities   this account's limits
 *   GET    /api/waypoints/surge/account                the account
 *   GET    /api/waypoints/surge/sites/{name}           where a site is
 *   DELETE /api/waypoints/surge/sites/{name}           take it down
 *   POST   /api/waypoints/surge/sites/{name}/broadcast launch a site tarball
 *   GET    /api/waypoints/surge/jobs/{id}              a finished job
 *
 * vercel.json sends every /api/waypoints/surge/<path> here as ?route=<path>.
 * A {name} is a label (becomes <name>.surge.sh) or a whole domain the
 * person pointed at Surge.
 *
 * Rules this file keeps, beside api/_lib/broker.js:
 * - Off (404) unless HAX_OAUTH_STATE_SECRET is set: codes, passes and jobs
 *   are sealed with it (api/_lib/seal.js), and nothing is stored here.
 * - The bridge serves this deployment's own page only. It sends no CORS
 *   headers, so a page on another origin (even one in
 *   HAX_BROKER_ALLOWED_ORIGINS) couldn't read its answers anyway.
 * - The approval page only returns to the page's return page,
 *   <folder>/waypoint-callback.html with no query, on this deployment's own
 *   origin, and never writes request data into its HTML except as escaped
 *   form values. It takes response_type=code and
 *   an S256 challenge only. It is the only place a
 *   Surge password is typed; it is sent to Surge once and not kept.
 * - A code lasts a minute, works once, and only with its PKCE verifier
 *   (43 to 128 characters, RFC 7636) and redirect_uri, and only from the
 *   origin of that redirect_uri. Used codes are remembered as digests until
 *   they expire, in this function instance's memory only (like limit.js),
 *   so the once is per instance. A pass
 *   lasts fifteen minutes. Both hold the Surge token sealed, so the page
 *   never sees it, and the origin they were issued to.
 * - A request with a pass is answered only from the origin the pass was
 *   issued to, which is this deployment's own, GETs included. Browsers
 *   leave Origin off same-origin GETs, so a request without one is taken as
 *   this deployment's own origin when the browser says it is same-origin
 *   (Sec-Fetch-Site, which a page can't set). A browser that sends no
 *   Sec-Fetch-Site (Safari before 16.4) is judged by the origin of its
 *   Referer instead. Anything else without Origin is refused.
 * - Outbound calls go only to surge.surge.sh, with the validated domain as
 *   the path.
 * - What Surge says when it fails is cut to MAX_ERROR characters before it
 *   is sealed into a job id, so an id stays short enough to be an address.
 */
const crypto = require("node:crypto");
const {
  MAX_BODY_BYTES,
  ownOrigin,
  originAllowed,
  readBody,
  readJson,
  refuse,
  sendJson,
  validDomain,
  validToken,
  basic,
} = require("../_lib/broker.js");
const { withinLimit } = require("../_lib/limit.js");
const sealed = require("../_lib/seal.js");

const BASE = "/api/waypoints/surge";
const SURGE = "https://surge.surge.sh/";
const CODE_S = 60;
const PASS_S = 15 * 60;
const JOB_S = 60 * 60;
const MAX_ERROR = 500;
const RETURN_PAGE = "waypoint-callback.html";

// codes already exchanged: digest -> when it expires. Memory only, per
// function instance, dropped once expired.
const usedCodes = new Map();
const MAX_USED = 5000;

// true the first time a code is spent here, false after
function spend(code) {
  const now = Date.now();
  for (const [key, until] of usedCodes) {
    if (until <= now) {
      usedCodes.delete(key);
    }
  }
  const key = crypto.createHash("sha256").update(String(code)).digest("hex");
  if (usedCodes.has(key)) {
    return false;
  }
  if (usedCodes.size >= MAX_USED) {
    usedCodes.delete(usedCodes.keys().next().value);
  }
  usedCodes.set(key, now + CODE_S * 1000);
  return true;
}

// the route under BASE: from the rewrite's ?route=, else the path itself
function routeOf(req) {
  const url = new URL(req.url, "http://bridge.invalid");
  let route = url.searchParams.get("route");
  if (route === null) {
    route =
      url.pathname.indexOf(BASE) === 0 ? url.pathname.slice(BASE.length) : "";
  }
  return String(route).replace(/^\/+|\/+$/g, "");
}

function query(req) {
  return new URL(req.url, "http://bridge.invalid").searchParams;
}

// a site name: a label becomes <label>.surge.sh, a domain stays itself
function domainOf(name) {
  const value = String(name || "").toLowerCase();
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) {
    return validDomain(value + ".surge.sh");
  }
  return validDomain(value);
}

function definition(origin) {
  const at = (path) => origin + BASE + (path ? "/" + path : "");
  return {
    waypoint: 1,
    kind: "native",
    identity: {
      name: "Surge",
      machineName: "surge.sh",
      description:
        "Launch a static copy of the site at a name you pick on surge.sh, or on your own domain.",
      icon: null,
      owner: "Surge",
      author: "HAXTheWeb",
      url: "https://surge.sh/",
      terms: null,
      privacy: null,
      plans: "https://surge.sh/docs/platform/plans",
    },
    bridge: { operator: "HAXTheWeb", url: origin + "/", privacy: null },
    capabilities: {
      authenticate: { available: true, methods: ["oauth2-pkce"] },
      beam: { available: false },
      broadcast: { available: true },
      preview: { available: false },
      privateBroadcast: { available: false },
      liveRuntime: { available: false },
      addresses: { modes: ["requested-name", "own-domain"] },
      takeDown: { level: "self-serve" },
    },
    limits: {
      tier: "Free",
      siteBytes: MAX_BODY_BYTES,
      fileBytes: null,
      pages: null,
      sites: null,
    },
    dataLocation: ["unknown"],
    visitorTracking: { tracks: false },
    cost: "free-with-upgrades",
    status: { health: at("health"), page: null },
    connect: {
      authorize: at("connect/authorize"),
      token: at("connect/token"),
      capabilities: at("account/capabilities"),
      account: at("account"),
    },
    endpoints: {
      site: at("sites/{name}"),
      broadcast: at("sites/{name}/broadcast"),
      jobs: at("jobs/{id}"),
    },
  };
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}

// where an approval may return to: the page's return page (in the folder
// the page is served from, which is the root or a path such as GitHub
// Pages'), on this deployment's own origin
function returnAllowed(req, value) {
  try {
    const text = String(value);
    const url = new URL(text);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.href !== text ||
      !/^(\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*\/waypoint-callback\.html$/.test(
        url.pathname,
      ) ||
      url.pathname.split("/").pop() !== RETURN_PAGE
    ) {
      return null;
    }
    return url.origin === ownOrigin(req) ? url : null;
  } catch (e) {
    return null;
  }
}

function approvalParams(source) {
  const get = (key) =>
    typeof source.get === "function" ? source.get(key) : source[key];
  const challenge = String(get("code_challenge") || "");
  const method = String(get("code_challenge_method") || "");
  const state = String(get("state") || "");
  if (
    get("response_type") !== "code" ||
    method !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(state)
  ) {
    return null;
  }
  return {
    challenge,
    state,
    redirect: String(get("redirect_uri") || ""),
  };
}

function page(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  // same-origin, not no-referrer: with no-referrer the browser sends the
  // form's Origin as "null", and the post would be refused
  res.setHeader("referrer-policy", "same-origin");
  res.setHeader(
    "content-security-policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.end(
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      "<title>Connect Surge</title><style>" +
      "body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#1b1b1b;color:#fff}" +
      "main{max-width:420px;margin:0 auto;padding:24px}h1{font-size:22px;margin:0 0 8px}" +
      "p{color:#cfcfcf}label{display:block;font-weight:600;margin-top:12px}" +
      "input[type=email],input[type=password]{box-sizing:border-box;width:100%;padding:8px;margin-top:4px;" +
      "border:1px solid #ffffff2e;border-radius:4px;background:#2f2f2f;color:#fff;font:inherit}" +
      "fieldset{border:1px solid #ffffff2e;border-radius:6px;margin:16px 0 0;padding:8px 12px 12px}" +
      "legend{font-weight:700;padding:0 4px}" +
      ".actions{display:flex;gap:8px;justify-content:flex-end;margin-top:20px}" +
      "button{padding:8px 16px;border:1px solid #ffd100;border-radius:4px;background:none;" +
      "color:#ffd100;font:inherit;font-weight:700;cursor:pointer}" +
      "button.primary{background:#ffd100;color:#262626}" +
      ":focus-visible{outline:2px solid #fff;outline-offset:2px}" +
      ".error{color:#ff7a70}</style></head><body><main>" +
      body +
      "</main></body></html>",
  );
}

function approvalForm(params, error) {
  const hidden = (name, value) =>
    '<input type="hidden" name="' +
    name +
    '" value="' +
    escapeHtml(value) +
    '">';
  return (
    "<h1>Connect Surge to HAX</h1>" +
    "<p>HAX will launch your sites to your Surge account. Sign in to Surge " +
    "here: your password goes to Surge once to get a key, and isn't kept. " +
    "No Surge account yet? Surge makes one for this email.</p>" +
    (error
      ? '<p class="error" role="alert">' + escapeHtml(error) + "</p>"
      : "") +
    '<form method="post">' +
    hidden("response_type", "code") +
    hidden("redirect_uri", params.redirect) +
    hidden("state", params.state) +
    hidden("code_challenge", params.challenge) +
    hidden("code_challenge_method", "S256") +
    "<fieldset><legend>Your Surge account</legend>" +
    '<label for="email">Email</label>' +
    '<input id="email" name="email" type="email" autocomplete="email" required>' +
    '<label for="password">Password</label>' +
    '<input id="password" name="password" type="password" autocomplete="current-password" required>' +
    "</fieldset>" +
    '<div class="actions">' +
    '<button type="submit" name="decision" value="decline" formnovalidate>Don\'t allow</button>' +
    '<button type="submit" name="decision" value="allow" class="primary">Allow</button>' +
    "</div></form>"
  );
}

function back(res, redirect, params) {
  const url = new URL(redirect.href);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  res.statusCode = 303;
  res.setHeader("cache-control", "no-store");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("location", url.href);
  res.end();
}

async function surgeToken(email, password) {
  let upstream;
  try {
    upstream = await fetch(SURGE + "token", {
      method: "POST",
      headers: {
        authorization: basic(email, password),
        accept: "application/json",
      },
    });
  } catch (e) {
    return { error: "Surge could not be reached. Try again." };
  }
  let body = null;
  try {
    body = await upstream.json();
  } catch (e) {
    body = null;
  }
  if (!upstream.ok || !body || !validToken(body.token)) {
    return {
      error:
        upstream.status === 401
          ? "Surge did not accept that email and password."
          : "Surge did not return a key. Try again.",
    };
  }
  return {
    token: body.token,
    email: typeof body.email === "string" ? body.email : email,
  };
}

// the pass on a request, opened: { token, email, origin }, or null
function passOf(req) {
  const match = /^Bearer\s+(\S+)$/i.exec(
    String(req.headers.authorization || ""),
  );
  const value = match ? sealed.open("pass", match[1]) : null;
  return value && validToken(value.token) && typeof value.origin === "string"
    ? value
    : null;
}

// The origin a request came from: its Origin header; when there is none
// and the browser says the request is same-origin, this deployment's own
// origin; when the browser sends no Sec-Fetch-Site at all, the origin of
// its Referer. "" otherwise.
function requestOrigin(req) {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin) {
    return origin;
  }
  const site = req.headers["sec-fetch-site"];
  if (site === "same-origin") {
    return ownOrigin(req);
  }
  if (site === undefined && typeof req.headers.referer === "string") {
    try {
      return new URL(req.headers.referer).origin;
    } catch (e) {
      return "";
    }
  }
  return "";
}

function job(kind, site, outcome) {
  const value = {
    kind,
    site,
    state: outcome.error ? "failed" : "done",
    step: null,
    progress: outcome.progress || [],
    result: outcome.error ? null : outcome.result,
    error: outcome.error ? String(outcome.error).slice(0, MAX_ERROR) : null,
  };
  return Object.assign({ id: sealed.seal("job", value, JOB_S) }, value);
}

// send the tarball to Surge; Surge answers newline-delimited JSON, and a line
// with type "info" means the site is live
async function deploy(domain, token, body) {
  let upstream;
  try {
    upstream = await fetch(SURGE + encodeURIComponent(domain), {
      method: "PUT",
      headers: {
        authorization: basic("token", token),
        "content-type": "application/gzip",
        accept: "application/x-ndjson",
        "content-length": String(body.length),
      },
      body,
    });
  } catch (e) {
    return { error: "Surge could not be reached." };
  }
  if (!upstream.ok) {
    let message = "Surge refused the launch (" + upstream.status + ").";
    try {
      const detail = await upstream.json();
      if (detail && Array.isArray(detail.messages) && detail.messages.length) {
        message = detail.messages.map(String).join(" ");
      }
    } catch (e) {
      // keep the status message
    }
    return { error: message, status: upstream.status };
  }
  const text = await upstream.text();
  let live = false;
  let failure = "";
  for (const line of text.split("\n")) {
    let item = null;
    try {
      item = line.trim() ? JSON.parse(line) : null;
    } catch (e) {
      item = null;
    }
    if (!item || typeof item !== "object") {
      continue;
    }
    if (item.type === "info") {
      live = true;
    } else if (item.type === "error" || item.type === "fail") {
      failure =
        (Array.isArray(item.messages) && item.messages.join(" ")) ||
        String(item.message || item.msg || "Surge stopped the launch.");
    }
  }
  if (failure) {
    return { error: String(failure) };
  }
  if (!live) {
    return { error: "Surge ended without saying the site is live. Try again." };
  }
  return {
    progress: ["Sent to Surge", "Live"],
    result: { site: domain, url: "https://" + domain + "/", live: true },
  };
}

async function teardown(domain, token) {
  let upstream;
  try {
    upstream = await fetch(SURGE + encodeURIComponent(domain), {
      method: "DELETE",
      headers: {
        authorization: basic("token", token),
        accept: "application/json",
      },
    });
  } catch (e) {
    return { error: "Surge could not be reached." };
  }
  if (!upstream.ok) {
    return {
      error: "Surge did not take the site down (" + upstream.status + ").",
    };
  }
  return { progress: ["Taken down"], result: { site: domain, live: false } };
}

module.exports = async function surgeWaypoint(req, res) {
  if (!sealed.ready()) {
    refuse(res, 404, "Surge launching is not set up on this deployment");
    return;
  }
  const origin = ownOrigin(req);
  if (!origin) {
    refuse(res, 400, "Unknown host");
    return;
  }
  const route = routeOf(req);
  const method = req.method;

  // read by anyone: who this Waypoint is, and whether it is up
  if (route === "" || route === "health") {
    if (method !== "GET") {
      refuse(res, 405, "Method not allowed");
      return;
    }
    res.setHeader("access-control-allow-origin", "*");
    sendJson(res, 200, route ? { ok: true } : definition(origin));
    return;
  }

  if (route === "connect/authorize") {
    if (method === "GET") {
      const params = approvalParams(query(req));
      if (!params || !returnAllowed(req, params.redirect)) {
        page(
          res,
          400,
          "<h1>This link can't be used</h1><p>Start again from HAX.</p>",
        );
        return;
      }
      page(res, 200, approvalForm(params, ""));
      return;
    }
    if (method !== "POST" || !originAllowed(req)) {
      refuse(res, method === "POST" ? 403 : 405, "Not allowed");
      return;
    }
    let form;
    try {
      form = new URLSearchParams(
        (await readBody(req, 8 * 1024)).toString("utf8"),
      );
    } catch (e) {
      refuse(res, 400, "The form could not be read");
      return;
    }
    const params = approvalParams(form);
    const redirect = params ? returnAllowed(req, params.redirect) : null;
    if (!params || !redirect) {
      page(
        res,
        400,
        "<h1>This link can't be used</h1><p>Start again from HAX.</p>",
      );
      return;
    }
    if (form.get("decision") !== "allow") {
      back(res, redirect, { error: "access_denied", state: params.state });
      return;
    }
    const email = String(form.get("email") || "").trim();
    const password = String(form.get("password") || "");
    if (
      !/^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(email) ||
      email.length > 254 ||
      !password ||
      password.length > 1024
    ) {
      page(
        res,
        400,
        approvalForm(params, "Enter your Surge email and password."),
      );
      return;
    }
    if (!withinLimit(req, res, "surge-token", email)) {
      return;
    }
    const got = await surgeToken(email, password);
    if (got.error) {
      page(res, 401, approvalForm(params, got.error));
      return;
    }
    // the page the code goes back to is the only origin that may exchange
    // it, and the pass is bound to that origin
    const code = sealed.seal(
      "code",
      {
        token: got.token,
        email: got.email,
        challenge: params.challenge,
        redirect: redirect.href,
        origin: redirect.origin,
      },
      CODE_S,
    );
    back(res, redirect, { code, state: params.state });
    return;
  }

  // everything else is for the page that launches
  if (!originAllowed(req) && method !== "GET") {
    refuse(res, 403, "This broker only answers the HAXcms page it serves");
    return;
  }

  if (route === "connect/token") {
    if (method !== "POST") {
      refuse(res, 405, "Method not allowed");
      return;
    }
    const input = await readJson(req);
    const grant =
      input && input.grant_type === "authorization_code"
        ? sealed.open("code", input.code)
        : null;
    // RFC 7636: 43 to 128 unreserved characters
    const proof =
      input &&
      typeof input.code_verifier === "string" &&
      /^[A-Za-z0-9._~-]{43,128}$/.test(input.code_verifier)
        ? crypto
            .createHash("sha256")
            .update(input.code_verifier)
            .digest("base64url")
        : "";
    let redirect = "";
    try {
      redirect = new URL(String(input && input.redirect_uri)).href;
    } catch (e) {
      redirect = "";
    }
    if (
      !grant ||
      grant.challenge !== proof ||
      grant.redirect !== redirect ||
      typeof grant.origin !== "string" ||
      grant.origin !== req.headers.origin ||
      !spend(input.code)
    ) {
      refuse(res, 400, "That approval is invalid or has expired");
      return;
    }
    sendJson(res, 200, {
      access_token: sealed.seal(
        "pass",
        { token: grant.token, email: grant.email, origin: grant.origin },
        PASS_S,
      ),
      token_type: "Bearer",
      expires_in: PASS_S,
    });
    return;
  }

  const pass = passOf(req);
  if (!pass) {
    refuse(res, 401, "Connect Surge first");
    return;
  }
  const from = requestOrigin(req);
  if (!from || from !== pass.origin || from !== ownOrigin(req)) {
    refuse(res, 403, "This pass only works from the page it was issued to");
    return;
  }

  if (route === "account/capabilities" && method === "GET") {
    sendJson(res, 200, {
      tier: null,
      limits: { siteBytes: MAX_BODY_BYTES },
    });
    return;
  }
  if (route === "account" && method === "GET") {
    sendJson(res, 200, {
      account: { displayName: pass.email || null, namespace: null, sites: [] },
    });
    return;
  }
  const jobMatch = /^jobs\/([A-Za-z0-9_-]{1,8192})$/.exec(route);
  if (jobMatch && method === "GET") {
    const found = sealed.open("job", jobMatch[1]);
    if (!found) {
      refuse(res, 404, "No such job");
      return;
    }
    sendJson(res, 200, { job: Object.assign({ id: jobMatch[1] }, found) });
    return;
  }
  const siteMatch = /^sites\/([^/]{1,253})(\/broadcast)?$/.exec(route);
  let domain = null;
  try {
    domain = siteMatch ? domainOf(decodeURIComponent(siteMatch[1])) : null;
  } catch (e) {
    domain = null;
  }
  if (!siteMatch || !domain) {
    refuse(res, 404, "Not found");
    return;
  }
  if (!siteMatch[2] && method === "GET") {
    sendJson(res, 200, {
      site: { name: domain, status: "live", url: "https://" + domain + "/" },
    });
    return;
  }
  if (!siteMatch[2] && method === "DELETE") {
    if (!withinLimit(req, res, "surge-deploy")) {
      return;
    }
    const outcome = await teardown(domain, pass.token);
    sendJson(res, 202, { job: job("take-down", domain, outcome) });
    return;
  }
  if (siteMatch[2] && method === "POST") {
    if (!withinLimit(req, res, "surge-deploy")) {
      return;
    }
    let body;
    try {
      body = await readBody(req, MAX_BODY_BYTES);
    } catch (e) {
      refuse(
        res,
        e && e.status === 413 ? 413 : 400,
        e && e.status === 413
          ? "This site is too large to launch from the browser. Download it and publish it with the HAX CLI instead."
          : "The site could not be read",
      );
      return;
    }
    if (body.length < 2 || body[0] !== 0x1f || body[1] !== 0x8b) {
      refuse(res, 400, "Send the site as a gzipped tarball");
      return;
    }
    const outcome = await deploy(domain, pass.token, body);
    if (outcome.status === 401) {
      refuse(
        res,
        401,
        "Surge no longer accepts this sign-in. Connect Surge again.",
      );
      return;
    }
    sendJson(res, 202, { job: job("broadcast", domain, outcome) });
    return;
  }
  refuse(res, 405, "Method not allowed");
};
