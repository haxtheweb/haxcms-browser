/**
 * Launch a site at a host that follows the Waypoint spec, version 1
 * (https://github.com/haxtheweb/waypoint-schema, SPEC.md).
 *
 * "Waypoint" is the developer's word for a destination a site can go to.
 * People never see it: the dialog shows the host's own name, which the host
 * gives in its Waypoint definition, and "Launch" for going live.
 *
 * This kind of Waypoint is a server that builds a static copy of a site and
 * serves it at a web address. You keep editing here; launching again to the
 * same name replaces what is there, and the host keeps earlier versions to go
 * back to. It needs no publish broker: the host answers this page directly
 * when its operator has listed this origin, so it works on every copy of the
 * page.
 *
 * What this page asks the host, in order:
 * 1. its definition (/.well-known/waypoint.json): who it is, what it can do, where
 *    to call, and whether it is up (its health address);
 * 2. the person's approval, on the host's own page (authorization code +
 *    PKCE, no client secret), in a window that starts on
 *    waypoint-callback.html and comes back to it; the two pages talk over a
 *    BroadcastChannel, which only reaches pages of this origin;
 * 3. what this account can do now (the capabilities check): its tier and
 *    limits, which the packed site is checked against before it is sent.
 *
 * Nobody types a secret. The pass the host hands back lasts fifteen minutes,
 * only works from this origin, and is held in one function call: never stored
 * or logged. Every address used must be on the host the person named. Only
 * its address, its name and the site name last used are remembered in this
 * browser.
 *
 * publish.js calls HaxcmsPublishWaypoint.publish(ctx).
 */
(function (root) {
  "use strict";

  const STORE_KEY = "haxcms-browser:publish-waypoint";
  const CHANNEL = "haxcms-browser:waypoint";
  const RETURN_PAGE = "waypoint-callback.html";
  // how long the person has to sign in and allow it, and how long the host
  // has to check and build the site once it has it
  const APPROVAL_MS = 10 * 60 * 1000;
  const BUILD_MS = 10 * 60 * 1000;

  // The origin of a host from what someone typed: https, or plain http
  // only on this computer (for people running their own).
  function cleanAddress(value) {
    let text = String(value || "").trim();
    if (!text) {
      return null;
    }
    if (!/^https?:\/\//i.test(text)) {
      // another kind of address (ftp://…) is not a web host
      if (text.indexOf("://") !== -1) {
        return null;
      }
      text = "https://" + text;
    }
    let url;
    try {
      url = new URL(text);
    } catch (e) {
      return null;
    }
    const local =
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      /\.localhost$/.test(url.hostname);
    if (url.username || url.password) {
      return null;
    }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
      return null;
    }
    return url.origin;
  }

  // the host's rule for a site name, which becomes part of its address
  function cleanName(value) {
    const name = String(value || "")
      .trim()
      .toLowerCase();
    return /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(name) ? name : null;
  }

  function suggestName(name) {
    const suggested = String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+/, "")
      .slice(0, 40)
      .replace(/-+$/, "");
    return cleanName(suggested) || "my-site";
  }

  function remembered() {
    try {
      const value = JSON.parse(root.localStorage.getItem(STORE_KEY) || "{}");
      return value && typeof value === "object" ? value : {};
    } catch (e) {
      return {};
    }
  }

  // the address, what the host calls itself and the site name: never a code
  // or a pass
  function remember(address, site, name, hostName) {
    try {
      const all = remembered();
      all.address = address;
      all.name = String(hostName || "").slice(0, 60);
      all.names = all.names && typeof all.names === "object" ? all.names : {};
      all.names[site] = name;
      root.localStorage.setItem(STORE_KEY, JSON.stringify(all));
    } catch (e) {
      // storage is a convenience
    }
  }

  function base64url(bytes) {
    let text = "";
    for (const byte of bytes) {
      text += String.fromCharCode(byte);
    }
    return btoa(text)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  function randomText(length) {
    return base64url(root.crypto.getRandomValues(new Uint8Array(length)));
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 * 1024) {
      return (bytes / (1024 * 1024)).toFixed(1) + " MB";
    }
    return Math.max(1, Math.round(bytes / 1024)) + " KB";
  }

  // the host's answer as JSON, or its own words for what went wrong
  async function answer(response, fallback) {
    let body = null;
    try {
      body = await response.json();
    } catch (e) {
      body = null;
    }
    if (!response.ok) {
      throw new Error(
        body && typeof body.error === "string"
          ? body.error
          : fallback + " (" + response.status + ")",
      );
    }
    if (!body) {
      throw new Error(fallback);
    }
    return body;
  }

  // The host's Waypoint definition (its /.well-known/waypoint.json): who it is,
  // what it can do and where to call. Every address it names must be on the
  // host itself: the pass and the site are never sent anywhere else.
  async function describe(origin) {
    let response;
    try {
      response = await fetch(origin + "/.well-known/waypoint.json", {
        cache: "no-store",
      });
    } catch (e) {
      throw new Error(
        "Could not reach " + origin + ". Check the address and try again.",
      );
    }
    let body = null;
    if (response.ok) {
      try {
        body = await response.json();
      } catch (e) {
        body = null;
      }
    }
    if (!body || body.waypoint !== 1 || !body.endpoints) {
      throw new Error(origin + " is not a host HAX can launch to.");
    }
    const identity = body.identity || {};
    // what people are shown: the host's own name, as plain text
    const name =
      (typeof identity.name === "string" &&
        identity.name.trim().slice(0, 60)) ||
      new URL(origin).hostname;
    // each capability is an object with `available` and its parameters
    const can = body.capabilities || {};
    const available = (capability) =>
      !!capability &&
      typeof capability === "object" &&
      capability.available === true;
    const signIn = can.authenticate || {};
    const takesSites =
      available(can.broadcast) &&
      available(signIn) &&
      Array.isArray(signIn.methods) &&
      signIn.methods.indexOf("oauth2-pkce") !== -1 &&
      !!body.connect;
    if (!takesSites) {
      throw new Error(
        name +
          " does not take sites sent from other websites. Use Download site, then ask whoever runs it to launch your site.",
      );
    }
    const found = {};
    // what this page calls; `account` and `sites` are optional in the spec
    const wanted = [
      [body.connect, "authorize", true],
      [body.connect, "token", true],
      [body.connect, "capabilities", true],
      [body.connect, "account", false],
      [body.connect, "sites", false],
      [body.endpoints, "site", true],
      [body.endpoints, "broadcast", true],
      [body.endpoints, "jobs", true],
      [body.status || {}, "health", true],
    ];
    for (const [from, key, required] of wanted) {
      if (!required && (from[key] === undefined || from[key] === null)) {
        continue;
      }
      let url;
      try {
        url = new URL(
          String(from[key]).replace("{name}", "name").replace("{id}", "id"),
        );
      } catch (e) {
        url = null;
      }
      // one origin: a definition can't send the site or the sign-in elsewhere
      if (!url || url.origin !== origin) {
        throw new Error(name + " gave an answer this page cannot use.");
      }
      found[key] = String(from[key]);
    }
    return {
      name,
      endpoints: found,
      // what anyone gets without signing in; the account's own limits come
      // from the capabilities check
      maxBytes: Number(body.limits && body.limits.siteBytes) || 0,
    };
  }

  // Is the host up? Asked before anything is packed or anyone signs in.
  async function checkHealth(waypoint) {
    let up = false;
    try {
      const response = await fetch(waypoint.endpoints.health, {
        cache: "no-store",
      });
      up = response.ok;
    } catch (e) {
      up = false;
    }
    if (!up) {
      throw new Error(
        waypoint.name + " is not answering right now. Try again in a while.",
      );
    }
  }

  // Ask the person to sign in and allow this on the host's own page, in the
  // window `popup` (opened on waypoint-callback.html while the click was
  // still fresh, so the browser lets it open). Resolves with the one-time
  // code; the window is closed whatever happens.
  function approve(popup, id, authorize, state, setStatus, hostName) {
    return new Promise((resolve, reject) => {
      const channel = new BroadcastChannel(CHANNEL);
      let sent = false;
      let finished = false;
      function finish(error, code) {
        if (finished) {
          return;
        }
        finished = true;
        clearInterval(watching);
        clearTimeout(ready);
        clearTimeout(deadline);
        channel.close();
        try {
          popup.close();
        } catch (e) {
          // already gone
        }
        if (error) {
          reject(error);
        } else {
          resolve(code);
        }
      }
      // the person closed the window instead of answering
      const watching = setInterval(() => {
        if (popup.closed) {
          finish(new Error("Nothing was sent: the window was closed."));
        }
      }, 500);
      // The return page comes straight from the web server. A browser that
      // has not picked up this version yet answers with something else, and
      // a reload fixes that.
      const ready = setTimeout(() => {
        if (!sent) {
          finish(
            new Error(
              "The sign-in window did not start. Reload this page once, then try again.",
            ),
          );
        }
      }, 15000);
      const deadline = setTimeout(() => {
        finish(
          new Error("Timed out waiting for an answer from " + hostName + "."),
        );
      }, APPROVAL_MS);
      channel.onmessage = (event) => {
        const message = event.data;
        if (!message || typeof message !== "object") {
          return;
        }
        if (message.type === "ready" && message.id === id && !sent) {
          sent = true;
          channel.postMessage({ type: "go", id, url: authorize });
          setStatus(
            "Waiting for you to sign in and allow this at " + hostName + "…",
            "busy",
          );
          return;
        }
        // an answer for another publish, or not from this request
        if (message.type !== "result" || message.state !== state) {
          return;
        }
        if (message.error || !message.code) {
          finish(
            new Error(
              message.error === "access_denied"
                ? "Nothing was sent: the request was declined at " +
                  hostName +
                  "."
                : hostName + " did not approve this.",
            ),
          );
        } else {
          finish(null, String(message.code));
        }
      };
    });
  }

  // Ask the host how a job is going until it is done. A host does one job at
  // a time, so this can wait behind other people's builds. The job follows
  // the long-running job shape (haxtheweb/issues#3460): state is queued,
  // working, done, failed or cancelled, and step says what it is doing.
  async function waitFor(waypoint, authorization, job, doing, setStatus) {
    const address = (id) =>
      waypoint.endpoints.jobs.replace("{id}", encodeURIComponent(id));
    const stateOf = (item) => String((item && item.state) || "");
    const until = Date.now() + BUILD_MS;
    let current = job;
    while (/^(queued|working)$/.test(stateOf(current))) {
      if (Date.now() > until) {
        throw new Error(
          waypoint.name +
            " is still working on it. Look at My sites there in a few minutes.",
        );
      }
      const steps = Array.isArray(current.progress) ? current.progress : [];
      const step =
        (typeof current.step === "string" && current.step) ||
        (steps.length ? String(steps[steps.length - 1]) : "");
      setStatus(
        stateOf(current) === "queued"
          ? "Waiting for a turn at " + waypoint.name + "…"
          : step
            ? step + "…"
            : doing,
        "busy",
      );
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const told = await answer(
        await fetch(address(current.id), { headers: { authorization } }),
        "Could not ask " + waypoint.name + " how it is going",
      );
      current = told.job;
    }
    if (stateOf(current) === "cancelled") {
      throw new Error("Nothing was launched: it was cancelled.");
    }
    if (stateOf(current) !== "done") {
      throw new Error(
        String(
          (current && current.error) || waypoint.name + " could not finish.",
        ),
      );
    }
    return current.result || {};
  }

  // The window the approval happens in. Call this in the click handler,
  // before anything is awaited, or the browser blocks it. Returns
  // { popup, id }, or null when the browser refused.
  function openWindow() {
    const id = randomText(12);
    const popup = root.open(
      new URL(
        RETURN_PAGE + "?id=" + encodeURIComponent(id),
        root.location.origin + root.location.pathname,
      ).href,
      "haxcms-waypoint",
      "popup,width=560,height=760",
    );
    return popup ? { popup, id } : null;
  }

  function supported() {
    return (
      typeof root.BroadcastChannel === "function" &&
      !!root.crypto &&
      !!root.crypto.subtle
    );
  }

  /**
   * Launch one site to the person's account on a host that follows the
   * Waypoint spec.
   * ctx: { send, site: { name }, origin, name, setStatus, popup, id } where
   * popup and id come from openWindow(). Resolves with
   * { link, origin, name }: the site's address and what the host calls itself.
   */
  async function publish(ctx) {
    const { send, site, origin, name, setStatus, popup, id } = ctx;
    const returnPage = new URL(
      RETURN_PAGE,
      root.location.origin + root.location.pathname,
    ).href;
    setStatus("Asking " + origin + " what it accepts…", "busy");
    const waypoint = await describe(origin);
    await checkHealth(waypoint);
    setStatus("Packing " + site.name + "…", "busy");
    const packed = await send("packSite", { name: site.name });
    const tooBig = (limit, whose) =>
      new Error(
        "This site is " +
          formatBytes(packed.body.byteLength) +
          " packed, over the " +
          formatBytes(limit) +
          " " +
          waypoint.name +
          " accepts" +
          whose +
          ".",
      );
    if (waypoint.maxBytes && packed.body.byteLength > waypoint.maxBytes) {
      throw tooBig(waypoint.maxBytes, "");
    }
    const state = randomText(24);
    const verifier = randomText(48);
    const challenge = base64url(
      new Uint8Array(
        await root.crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(verifier),
        ),
      ),
    );
    const authorize = new URL(waypoint.endpoints.authorize);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("redirect_uri", returnPage);
    authorize.searchParams.set("code_challenge", challenge);
    authorize.searchParams.set("code_challenge_method", "S256");
    authorize.searchParams.set("state", state);
    const code = await approve(
      popup,
      id,
      authorize.href,
      state,
      setStatus,
      waypoint.name,
    );

    setStatus("Allowed. Getting ready to launch…", "busy");
    // the pass lives in this function only: fifteen minutes, never stored
    const granted = await answer(
      await fetch(waypoint.endpoints.token, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          code,
          code_verifier: verifier,
          redirect_uri: returnPage,
        }),
      }),
      waypoint.name + " did not accept the approval",
    );
    if (typeof granted.access_token !== "string") {
      throw new Error(waypoint.name + " did not accept the approval.");
    }
    const authorization = "Bearer " + granted.access_token;

    // what this account can do now: its own limits, which may differ from
    // what anyone gets
    const now = await answer(
      await fetch(waypoint.endpoints.capabilities, {
        headers: { authorization },
      }),
      "Could not ask " + waypoint.name + " what your account can do",
    );
    const limits = (now && now.limits) || {};
    if (
      Number(limits.siteBytes) &&
      packed.body.byteLength > Number(limits.siteBytes)
    ) {
      throw tooBig(Number(limits.siteBytes), " for your account");
    }

    // set the name aside there unless the person already has a site of it
    let have = [];
    if (waypoint.endpoints.account) {
      const mine = await answer(
        await fetch(waypoint.endpoints.account, { headers: { authorization } }),
        "Could not read your account at " + waypoint.name,
      );
      have =
        mine.account && Array.isArray(mine.account.sites)
          ? mine.account.sites
          : [];
    }
    if (
      waypoint.endpoints.sites &&
      !have.some((item) => item && item.name === name)
    ) {
      setStatus("Setting aside " + name + " at " + waypoint.name + "…", "busy");
      const making = await answer(
        await fetch(waypoint.endpoints.sites, {
          method: "POST",
          headers: { authorization, "content-type": "application/json" },
          body: JSON.stringify({ name }),
        }),
        waypoint.name + " could not set aside that name",
      );
      await waitFor(
        waypoint,
        authorization,
        making.job,
        "Setting aside " + name + " at " + waypoint.name + "…",
        setStatus,
      );
    }
    remember(origin, site.name, name, waypoint.name);

    // Launch: the site archive goes to the broadcast endpoint
    const target = new URL(
      waypoint.endpoints.broadcast.replace("{name}", encodeURIComponent(name)),
    );
    setStatus(
      "Sending " +
        packed.files +
        " files (" +
        formatBytes(packed.body.byteLength) +
        ") to " +
        waypoint.name +
        "…",
      "busy",
    );
    const sent = await answer(
      await fetch(target.href, {
        method: "POST",
        headers: {
          authorization,
          "content-type": "application/gzip",
          "idempotency-key": randomText(24),
        },
        body: packed.body,
      }),
      waypoint.name + " did not accept the site",
    );
    // the host checks the site, cleans the pages and builds it
    await waitFor(
      waypoint,
      authorization,
      sent.job,
      waypoint.name + " is checking and building the site…",
      setStatus,
    );
    const live = await answer(
      await fetch(
        waypoint.endpoints.site.replace("{name}", encodeURIComponent(name)),
        { headers: { authorization } },
      ),
      "Could not ask " + waypoint.name + " for the site's address",
    );
    return {
      link: String((live.site && live.site.url) || ""),
      origin,
      name: waypoint.name,
    };
  }

  const api = {
    cleanAddress,
    cleanName,
    suggestName,
    remembered,
    supported,
    openWindow,
    publish,
  };

  /* global module */
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.HaxcmsPublishWaypoint = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
