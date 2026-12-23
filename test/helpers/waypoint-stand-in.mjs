// A stand-in for a native Waypoint (https://github.com/haxtheweb/waypoint-schema,
// spec version 1), answering what the Publish dialog uses: its definition
// (/.well-known/waypoint.json), whether it is up, the approval page, the one-time
// code for a pass (with the PKCE proof checked), the capabilities check, the
// person's account, setting a name aside, launching, how a job is going and
// a site's address. It is launch-only, like the spec's sample-campus
// example, unless `preview` is set: then it also offers a private preview
// (haxtheweb/waypoint-schema#7), served at /previews/<name>/. It answers
// pages of one allowed origin only, the way a host answers the websites its
// operator listed.
//
// Preview options: `preview: true` declares it and lists endpoints.preview;
// "declared" declares it without listing it; "listed" lists it without
// declaring it. `previewUrl(origin, name)` gives the address the job returns,
// and `previewExpires` its expiry (null leaves it out; an hour from now if
// not given). `previewKind` and `previewLive` change what the job says.
//
// `store: true` makes it keep copies too (capabilities.beam with
// endpoints.beams and beam): a copy sent there is kept, listed newest first
// and handed back as it arrived. `copyBody(name, id)` replaces what is handed
// back (a damaged or unsafe archive), and state.beams holds what was kept.
//
// The approval page answers by itself (a person would sign in and press
// Allow or Decline): `decline` makes it come back with access_denied.
import crypto from "node:crypto";
import http from "node:http";

export function startWaypoint(allowedOrigin, options = {}) {
  const state = {
    // what anyone gets, and what this account gets (the capabilities check)
    maxBytes: options.maxBytes || 50 * 1024 * 1024,
    accountBytes: options.accountBytes || options.maxBytes || 50 * 1024 * 1024,
    limit: options.limit || 2,
    // the host's own name, which is what people are shown
    name: options.name || "Sample Campus Sites",
    // answers its health address with an error
    down: !!options.down,
    // names the person already has there
    sites: new Set(options.sites || []),
    decline: false,
    // makes the build fail with this reason
    failBuild: options.failBuild || "",
    requests: [],
    responseTypes: [],
    codes: new Map(),
    passes: new Set(),
    created: [],
    uploads: [],
    openers: [],
    jobs: new Map(),
    polls: 0,
    previews: [],
    previewVisits: [],
    beams: [],
  };
  const declarePreview =
    options.preview === true || options.preview === "declared";
  const listPreview = options.preview === true || options.preview === "listed";
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const origin = "http://127.0.0.1:" + server.address().port;
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      state.requests.push({
        method: req.method,
        path: url.pathname,
        origin: req.headers.origin || "",
      });
      const json = (status, value) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(value));
      };
      // a job is queued, then running with a line of progress, then done
      const startJob = (kind, site, result, error) => {
        const id = crypto.randomBytes(6).toString("hex");
        state.jobs.set(id, { id, kind, site, seen: 0, result, error });
        return { id, kind, site, state: "queued", step: null, progress: [] };
      };
      if (url.pathname === "/.well-known/waypoint.json") {
        res.setHeader("access-control-allow-origin", "*");
        const definition = {
          waypoint: 1,
          kind: "native",
          identity: {
            name: state.name,
            machineName: "sites.test",
            description: "Sites for a sample campus.",
            icon: null,
            owner: "Sample Campus",
            author: null,
            url: origin + "/",
            terms: null,
            privacy: null,
            plans: null,
          },
          capabilities: {
            // a closed host only takes tokens its admins issue
            authenticate: {
              available: true,
              methods: options.closed ? ["token"] : ["oauth2-pkce", "token"],
            },
            beam: options.store
              ? { available: true, versioned: true }
              : { available: false },
            broadcast: { available: true },
            preview: { available: declarePreview },
            privateBroadcast: { available: false },
            liveRuntime: options.live
              ? { available: true, runtimes: ["nodejs"] }
              : { available: false },
            addresses: { modes: ["requested-name", "own-domain"] },
            takeDown: { level: "self-serve" },
          },
          limits: {
            tier: null,
            siteBytes: state.maxBytes,
            fileBytes: null,
            pages: 5000,
            sites: state.limit,
          },
          dataLocation: ["US"],
          visitorTracking: { tracks: false },
          cost: "free",
          status: { health: origin + "/healthz", page: null },
          endpoints: {
            site: origin + "/api/v1/sites/{name}",
            broadcast: origin + "/api/v1/sites/{name}/broadcast",
            jobs: origin + "/api/v1/jobs/{id}",
            cancel: origin + "/api/v1/jobs/{id}/cancel",
          },
        };
        if (listPreview) {
          definition.endpoints.preview =
            origin + "/api/v1/sites/{name}/preview";
        }
        if (options.store) {
          definition.endpoints.beams = origin + "/api/v1/sites/{name}/beams";
          definition.endpoints.beam =
            origin + "/api/v1/sites/{name}/beams/{beam}";
        }
        if (!options.closed) {
          definition.connect = {
            authorize: origin + "/connect/authorize",
            token: origin + "/connect/token",
            capabilities: origin + "/api/v1/account/capabilities",
            account: origin + "/api/v1/account",
            sites: origin + "/api/v1/account/sites",
          };
        }
        json(200, definition);
        return;
      }
      if (url.pathname === "/healthz") {
        res.setHeader("access-control-allow-origin", "*");
        json(state.down ? 503 : 200, { ok: !state.down });
        return;
      }
      if (url.pathname === "/connect/authorize") {
        state.responseTypes.push(url.searchParams.get("response_type"));
        const redirect = new URL(url.searchParams.get("redirect_uri"));
        if (redirect.origin !== allowedOrigin) {
          json(403, { error: "This website is not on the allowed list" });
          return;
        }
        const code = crypto.randomBytes(32).toString("base64url");
        state.codes.set(code, {
          challenge: url.searchParams.get("code_challenge"),
          method: url.searchParams.get("code_challenge_method"),
          redirect: redirect.href,
        });
        redirect.searchParams.set("state", url.searchParams.get("state"));
        if (state.decline) {
          redirect.searchParams.set("error", "access_denied");
        } else {
          redirect.searchParams.set("code", code);
        }
        res.setHeader("content-type", "text/html; charset=utf-8");
        // says whether this page can reach the page that opened the window
        res.end(
          "<!doctype html><title>Allow?</title><script>" +
            "fetch('/saw-opener?value=' + (window.opener === null ? 'none' : 'present'))" +
            ".then(function () { location.replace(" +
            JSON.stringify(redirect.href) +
            "); });</script>",
        );
        return;
      }
      const shown = /^\/previews\/([a-z0-9-]+)\/$/.exec(url.pathname);
      if (shown && req.method === "GET") {
        state.previewVisits.push({
          name: shown[1],
          key: url.searchParams.get("k"),
        });
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end("<!doctype html><title>Preview</title><p>A preview</p>");
        return;
      }
      if (url.pathname === "/saw-opener") {
        state.openers.push(url.searchParams.get("value"));
        res.end("ok");
        return;
      }
      const api =
        url.pathname === "/connect/token" ||
        url.pathname.startsWith("/api/v1/");
      if (!api) {
        json(404, { error: "Not found" });
        return;
      }
      // only the listed website's pages are answered
      if (req.headers.origin !== allowedOrigin) {
        json(403, { error: "This website is not on the allowed list" });
        return;
      }
      res.setHeader("access-control-allow-origin", allowedOrigin);
      res.setHeader("vary", "Origin");
      if (req.method === "OPTIONS") {
        res.statusCode = 204;
        res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
        res.setHeader(
          "access-control-allow-headers",
          "authorization, content-type, idempotency-key",
        );
        res.end();
        return;
      }
      if (url.pathname === "/connect/token" && req.method === "POST") {
        const input = JSON.parse(body.toString() || "{}");
        const grant = state.codes.get(input.code);
        state.codes.delete(input.code);
        const proof = crypto
          .createHash("sha256")
          .update(String(input.code_verifier))
          .digest("base64url");
        if (
          !grant ||
          input.grant_type !== "authorization_code" ||
          grant.method !== "S256" ||
          grant.challenge !== proof ||
          grant.redirect !== new URL(input.redirect_uri).href
        ) {
          json(400, { error: "That approval is invalid or has expired" });
          return;
        }
        const pass = "wpc_" + crypto.randomBytes(32).toString("base64url");
        state.passes.add(pass);
        json(200, {
          access_token: pass,
          token_type: "Bearer",
          expires_in: 900,
        });
        return;
      }
      const pass = String(req.headers.authorization || "").replace(
        /^Bearer /,
        "",
      );
      if (!state.passes.has(pass)) {
        json(401, { error: "Connect to this Waypoint first" });
        return;
      }
      const siteUrl = (name) => origin + "/sites/" + name + "/";
      if (
        url.pathname === "/api/v1/account/capabilities" &&
        req.method === "GET"
      ) {
        state.checks = (state.checks || 0) + 1;
        json(200, {
          tier: "Standard",
          limits: {
            siteBytes: state.accountBytes,
            fileBytes: null,
            pages: 5000,
            sites: state.limit,
            sitesUsed: state.sites.size,
          },
          capabilities: {
            broadcast: { available: true },
            takeDown: { level: "self-serve" },
          },
        });
        return;
      }
      if (url.pathname === "/api/v1/account" && req.method === "GET") {
        json(200, {
          account: {
            displayName: "person@example.org",
            namespace: null,
            sites: Array.from(state.sites, (name) => ({
              name,
              status: "live",
              url: siteUrl(name),
            })),
          },
        });
        return;
      }
      if (url.pathname === "/api/v1/account/sites" && req.method === "POST") {
        const name = String(JSON.parse(body.toString() || "{}").name || "");
        state.created.push(name);
        if (state.sites.size >= state.limit) {
          json(202, {
            job: startJob(
              "reserve",
              name,
              null,
              "Your account already has " +
                state.sites.size +
                " sites, which is the limit here. Remove one to add another",
            ),
          });
          return;
        }
        state.sites.add(name);
        json(202, {
          job: startJob("reserve", name, { site: name, url: siteUrl(name) }),
        });
        return;
      }
      const job = /^\/api\/v1\/jobs\/([a-f0-9]+)$/.exec(url.pathname);
      if (job && req.method === "GET") {
        state.polls += 1;
        const found = state.jobs.get(job[1]);
        if (!found) {
          json(404, { error: "No such job" });
          return;
        }
        found.seen += 1;
        const working = found.seen < 2;
        const stateNow = working ? "working" : found.error ? "failed" : "done";
        const answer = {
          id: found.id,
          kind: found.kind,
          site: found.site,
          state: stateNow,
          step: working ? "Building" : null,
          progress: ["Checking and sanitizing the upload", "Building"],
        };
        if (!working) {
          answer.result = found.error ? null : found.result;
          answer.error = found.error || null;
        }
        json(200, { job: answer });
        return;
      }
      const site =
        /^\/api\/v1\/sites\/([a-z0-9-]+)(\/[a-z-]+)?(?:\/([A-Za-z0-9_.-]+))?$/.exec(
          url.pathname,
        );
      if (!site || !state.sites.has(site[1])) {
        json(403, { error: "That site is not in your account" });
        return;
      }
      const name = site[1];
      if (site[2] === "/broadcast" && req.method === "POST") {
        if (body.length > state.maxBytes) {
          json(413, { error: "The archive is larger than the limit" });
          return;
        }
        state.uploads.push({
          name,
          type: req.headers["content-type"],
          key: req.headers["idempotency-key"],
          body,
        });
        json(202, {
          job: startJob(
            "broadcast",
            name,
            {
              site: name,
              url: siteUrl(name),
              release: "26.11.0-u1234abcd",
              live: true,
            },
            state.failBuild,
          ),
        });
        return;
      }
      if (site[2] === "/preview" && req.method === "POST") {
        if (!listPreview) {
          json(404, { error: "Not found" });
          return;
        }
        state.previews.push({
          name,
          type: req.headers["content-type"],
          body,
        });
        const result = {
          site: name,
          url: options.previewUrl
            ? options.previewUrl(origin, name)
            : origin + "/previews/" + name + "/?k=4f9a1c7e2b",
          release: "26.11.0-u1234abcd",
          live: false,
        };
        if (options.previewExpires !== null) {
          result.expires =
            options.previewExpires ||
            new Date(Date.now() + 60 * 60 * 1000).toISOString();
        }
        if (options.previewLive) {
          result.live = true;
        }
        json(202, {
          job: startJob(options.previewKind || "preview", name, result),
        });
        return;
      }
      if (options.store && site[2] === "/beams" && !site[3]) {
        if (req.method === "POST") {
          const id = "c" + (state.beams.length + 1);
          state.beams.push({
            id,
            name,
            type: req.headers["content-type"],
            key: req.headers["idempotency-key"],
            created: new Date(Date.UTC(2026, 11, 1 + state.beams.length))
              .toISOString()
              .replace(".000", ""),
            body,
          });
          json(202, { job: startJob("beam", name, { site: name, beam: id }) });
          return;
        }
        if (req.method === "GET") {
          json(200, {
            beams: state.beams
              .filter((kept) => kept.name === name)
              .reverse()
              .map((kept) => ({
                id: kept.id,
                created: kept.created,
                bytes: kept.body.length,
                live: false,
              })),
          });
          return;
        }
      }
      if (options.store && site[2] === "/beams" && site[3]) {
        const kept = state.beams.find(
          (item) => item.id === site[3] && item.name === name,
        );
        if (!kept || req.method !== "GET") {
          json(404, { error: "No such copy" });
          return;
        }
        const handed = options.copyBody
          ? options.copyBody(name, kept.id, kept.body)
          : kept.body;
        // the allowed origin was already set above for every API answer
        res.writeHead(200, { "content-type": "application/gzip" });
        res.end(handed);
        return;
      }
      if (!site[2] && req.method === "GET") {
        json(200, { site: { name, status: "live", url: siteUrl(name) } });
        return;
      }
      json(404, { error: "Not found" });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: "http://127.0.0.1:" + server.address().port,
        state,
        close: () => server.close(),
      });
    });
  });
}
