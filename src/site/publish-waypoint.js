/**
 * Native Waypoints: places that answer the Waypoint spec's API
 * (https://github.com/haxtheweb/waypoint-schema, haxtheweb/issues#3422).
 *
 * "Waypoint" is the developer's word for a destination a site can go to.
 * People never see it: the dialog shows the place's own name, which it gives
 * in its definition, and "Launch" for going live. Two kinds are native here:
 * a host connected by its web address, and Surge through this deployment's
 * own bridge (api/waypoints/surge.js), whose definition has its own address.
 *
 * What this page asks a place, in order:
 * 1. its definition: who it is, what it can do, where to call, and whether
 *    it is up (its health address);
 * 2. on Connect, the person's approval on the place's own page
 *    (authorization code + PKCE, no client secret), in a window that starts
 *    on waypoint-callback.html and comes back to it; the two pages talk over
 *    a BroadcastChannel, which only reaches pages of this origin;
 * 3. on Launch, what this account can do now (the capabilities check), then
 *    the site, to its broadcast address;
 * 4. on Preview, where the place offers one (capabilities.preview and
 *    endpoints.preview), the same checks, then the site to its preview
 *    address. A preview is a private copy: it never changes what is live.
 *    Its address is opened in a new tab only when it is https (plain http
 *    only on this computer) on the place's own host or a name under it.
 *
 * Nobody types a secret into this page. The pass a place hands back is kept
 * in this tab's memory only (passes, below): never stored or logged, gone
 * when it expires, when the person disconnects or when the tab closes. Every
 * address used must be on the definition's own origin. Only the place's
 * address, its name and the site names last used are remembered in this
 * browser.
 *
 * publish.js calls connect(), launch() and the helpers in api.
 */
(function (root) {
  "use strict";

  const { t } =
    typeof require === "function" ? require("./i18n.js") : root.HaxcmsI18n;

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
    if (/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(name)) {
      return name;
    }
    // or a whole domain the person pointed at the host themselves: labels
    // checked one by one (no nested pattern), a letters-only last label
    if (name.length < 4 || name.length > 253) {
      return null;
    }
    const labels = name.split(".");
    if (labels.length < 2 || !/^[a-z]{2,63}$/.test(labels[labels.length - 1])) {
      return null;
    }
    return labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )
      ? name
      : null;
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

  // per Waypoint (by definition address): what it calls itself and the
  // site name last used for each site; for a host connected by its address,
  // that address too. Never a code or a pass.
  function remember(source, site, name, hostName) {
    try {
      const all = remembered();
      const sources =
        all.sources && typeof all.sources === "object" ? all.sources : {};
      const entry =
        sources[source] && typeof sources[source] === "object"
          ? sources[source]
          : {};
      entry.name = String(hostName || "").slice(0, 60);
      entry.names =
        entry.names && typeof entry.names === "object" ? entry.names : {};
      entry.names[site] = name;
      sources[source] = entry;
      all.sources = sources;
      if (/\/\.well-known\/waypoint\.json$/.test(source)) {
        all.address = new URL(source).origin;
        all.name = entry.name;
      }
      root.localStorage.setItem(STORE_KEY, JSON.stringify(all));
    } catch (e) {
      // storage is a convenience
    }
  }

  // the site name last used for this site at this Waypoint, or ""
  function rememberedName(source, site) {
    const all = remembered();
    const entry = all.sources && all.sources[source];
    return entry && entry.names && typeof entry.names[site] === "string"
      ? entry.names[site]
      : "";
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
          ? t(body.error)
          : fallback + " (" + response.status + ")",
      );
    }
    if (!body) {
      throw new Error(fallback);
    }
    return body;
  }

  // true for a capability the spec's way ({ available: true }) or the
  // early boolean way
  function flag(value) {
    return value === true || (!!value && value.available === true);
  }

  // where a definition is read from: a host's address means its
  // /.well-known/waypoint.json; anything with a path is the definition's own
  // address (a bridge, such as this deployment's own for Surge)
  function definitionAddress(source) {
    let url;
    try {
      url = new URL(
        String(source),
        root.location ? root.location.href : undefined,
      );
    } catch (e) {
      return null;
    }
    if (url.username || url.password || !/^https?:$/.test(url.protocol)) {
      return null;
    }
    if (url.pathname === "/" && !url.search) {
      return url.origin + "/.well-known/waypoint.json";
    }
    return url.origin + url.pathname;
  }

  // what a card shows about a Waypoint: plain text, https links only
  function summary(body, origin) {
    const identity = (body && body.identity) || {};
    const can = (body && body.capabilities) || {};
    const text = (value, max) =>
      typeof value === "string" ? value.trim().slice(0, max) : "";
    const link = (value) => {
      try {
        const url = new URL(String(value));
        return url.protocol === "https:" ? url.href : "";
      } catch (e) {
        return "";
      }
    };
    const list = (value) =>
      Array.isArray(value) ? value.map(String).slice(0, 8) : [];
    return {
      name: text(identity.name, 60) || (origin ? new URL(origin).hostname : ""),
      machineName: text(identity.machineName, 253),
      description: text(identity.description, 280),
      owner: text(identity.owner, 120),
      icon: link(identity.icon),
      terms: link(identity.terms),
      privacy: link(identity.privacy),
      plans: link(identity.plans),
      bridge:
        body && body.bridge && typeof body.bridge === "object"
          ? text(body.bridge.operator, 120)
          : "",
      kind: body && body.kind === "adapter" ? "adapter" : "native",
      can: {
        authenticate: flag(can.authenticate),
        beam: flag(can.beam),
        beamVersioned: !!(can.beam && can.beam.versioned),
        broadcast: flag(can.broadcast),
        preview: flag(can.preview),
        privateBroadcast: flag(can.privateBroadcast),
        liveRuntime: flag(can.liveRuntime),
        runtimes: list(can.liveRuntime && can.liveRuntime.runtimes),
      },
      addresses: list(can.addresses && can.addresses.modes),
      takeDown:
        can.takeDown && typeof can.takeDown === "object"
          ? text(can.takeDown.level, 20)
          : text(can.takeDown, 20),
      dataLocation: list(body && body.dataLocation),
      tracks: !!(body && body.visitorTracking && body.visitorTracking.tracks),
      cost: text(body && body.cost, 30),
    };
  }

  // A Waypoint's definition: who it is, what it can do and where to call.
  // Every address it names must be on the definition's own origin: the pass
  // and the site are never sent anywhere else.
  async function describe(source) {
    const address = definitionAddress(source);
    if (!address) {
      throw new Error(t("That is not a web address HAX can use."));
    }
    const origin = new URL(address).origin;
    let response;
    try {
      response = await fetch(address, { cache: "no-store" });
    } catch (e) {
      throw new Error(
        t("Could not reach {place}. Check the address and try again.", {
          place: origin,
        }),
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
      throw new Error(
        t("{place} is not a host HAX can launch to.", { place: origin }),
      );
    }
    const info = summary(body, origin);
    const name = info.name;
    // a native Waypoint this page can launch to broadcasts and signs people
    // in with the spec's connect flow (oauth2-pkce)
    const signIn = (body.capabilities && body.capabilities.authenticate) || {};
    const pkce =
      Array.isArray(signIn.methods) &&
      signIn.methods.indexOf("oauth2-pkce") !== -1;
    if (
      !body.connect ||
      !info.can.broadcast ||
      !info.can.authenticate ||
      !pkce
    ) {
      throw new Error(
        t(
          "{place} does not take sites sent from other websites. Use Download site, then ask whoever runs it to launch your site.",
          { place: name },
        ),
      );
    }
    const found = {};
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
    // offered only when the definition both declares it and lists where
    if (info.can.preview && body.endpoints.preview) {
      wanted.push([body.endpoints, "preview", true]);
    }
    // keeping a copy there: store it (beams), list them (beams) and pull
    // one back (beam), all three or none
    if (info.can.beam && body.endpoints.beams && body.endpoints.beam) {
      wanted.push([body.endpoints, "beams", true]);
      wanted.push([body.endpoints, "beam", true]);
    }
    for (const [from, key, required] of wanted) {
      if (!required && (from[key] === undefined || from[key] === null)) {
        continue;
      }
      let url;
      try {
        url = new URL(
          String(from[key])
            .replace("{name}", "name")
            .replace("{id}", "id")
            .replace("{beam}", "beam"),
        );
      } catch (e) {
        url = null;
      }
      if (!url || url.origin !== origin) {
        throw new Error(
          t("{place} gave an answer this page cannot use.", { place: name }),
        );
      }
      found[key] = String(from[key]);
    }
    // a preview address that is the launch address would put a preview live
    // compared as parsed addresses, so case, a default port or ./ can't hide it
    const filled = (template) => {
      const text = String(template || "")
        .replace("{name}", "name")
        .replace("{id}", "id")
        .replace("{beam}", "beam");
      try {
        return new URL(text).href;
      } catch (error) {
        return text;
      }
    };
    if (found.preview && filled(found.preview) === filled(found.broadcast)) {
      throw new Error(
        t("{place} gave an answer this page cannot use.", { place: name }),
      );
    }
    return {
      name,
      source: address,
      origin,
      info,
      endpoints: found,
      preview: !!found.preview,
      // keeps copies that can be pulled back here (endpoints.beams + beam)
      store: !!(found.beams && found.beam),
      // what anyone gets without signing in; the account's own limits come
      // from the capabilities check
      maxBytes: Number(body.limits && body.limits.siteBytes) || 0,
    };
  }

  // A preview's address, if this page may open it: https (plain http only on
  // this computer), with no user name or password, on the host the
  // definition came from or a name under it (previews often get their own
  // name, such as site.preview.host.example), on the same port. "" if not.
  function previewLink(value, origin) {
    let url;
    let home;
    try {
      url = new URL(String(value));
      home = new URL(String(origin));
    } catch (e) {
      return "";
    }
    const local = (host) =>
      host === "localhost" || host === "127.0.0.1" || /\.localhost$/.test(host);
    if (
      url.username ||
      url.password ||
      url.port !== home.port ||
      url.protocol !== home.protocol ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" && local(url.hostname))
      ) ||
      !(
        url.hostname === home.hostname ||
        url.hostname.endsWith("." + home.hostname)
      )
    ) {
      return "";
    }
    return url.href;
  }

  // when a preview stops working, as a sentence: "It works until …." or
  // "It has already expired.", or "" if not given or not a date
  function expiryNote(value, now) {
    if (typeof value !== "string" || !value) {
      return "";
    }
    const when = new Date(value);
    if (isNaN(when.getTime())) {
      return "";
    }
    if (when.getTime() <= (typeof now === "number" ? now : Date.now())) {
      return t("It has already expired.");
    }
    let text;
    try {
      text = when.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
    } catch (e) {
      text = when.toString();
    }
    return t("It works until {text}.", { text });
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
        t("{place} is not answering right now. Try again in a while.", {
          place: waypoint.name,
        }),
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
          finish(new Error(t("Nothing was sent: the window was closed.")));
        }
      }, 500);
      // The return page comes straight from the web server. A browser that
      // has not picked up this version yet answers with something else, and
      // a reload fixes that.
      const ready = setTimeout(() => {
        if (!sent) {
          finish(
            new Error(
              t(
                "The sign-in window did not start. Reload this page once, then try again.",
              ),
            ),
          );
        }
      }, 15000);
      const deadline = setTimeout(() => {
        finish(
          new Error(
            t("Timed out waiting for an answer from {place}.", {
              place: hostName,
            }),
          ),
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
            t("Waiting for you to sign in and allow this at {place}…", {
              place: hostName,
            }),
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
                ? t("Nothing was sent: the request was declined at {place}.", {
                    place: hostName,
                  })
                : t("{place} did not approve this.", { place: hostName }),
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
    while (/^(queued|working|running)$/.test(stateOf(current))) {
      if (Date.now() > until) {
        throw new Error(
          t(
            "{place} is still working on it. Look at My sites there in a few minutes.",
            { place: waypoint.name },
          ),
        );
      }
      const steps = Array.isArray(current.progress) ? current.progress : [];
      const step =
        (typeof current.step === "string" && current.step) ||
        (steps.length ? String(steps[steps.length - 1]) : "");
      setStatus(
        stateOf(current) === "queued"
          ? t("Waiting for a turn at {place}…", { place: waypoint.name })
          : step
            ? step + "…"
            : doing,
        "busy",
      );
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const told = await answer(
        await fetch(address(current.id), { headers: { authorization } }),
        t("Could not ask {place} how it is going", { place: waypoint.name }),
      );
      current = told.job;
    }
    if (stateOf(current) === "cancelled") {
      throw new Error(t("Nothing was launched: it was cancelled."));
    }
    if (stateOf(current) !== "done") {
      throw new Error(
        current && current.error
          ? t(String(current.error))
          : t("{place} could not finish.", { place: waypoint.name }),
      );
    }
    return current;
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

  // Passes for this tab only: { [definition address]: { token, until } }.
  // Kept in this page's memory, never in storage, and dropped when they
  // expire, when the person disconnects or when the tab closes.
  const passes = {};

  function connected(source) {
    const address = definitionAddress(source);
    const pass = address ? passes[address] : null;
    if (pass && pass.until > Date.now()) {
      return true;
    }
    if (address) {
      delete passes[address];
    }
    return false;
  }

  function disconnect(source) {
    const address = definitionAddress(source);
    if (address) {
      delete passes[address];
    }
  }

  /**
   * Connect to a Waypoint: the person signs in and allows HAX at its own
   * approval page, and the pass that comes back is kept for this tab.
   * ctx: { source, setStatus, popup, id } where popup and id come from
   * openWindow(), called in the click. Resolves with the definition
   * (describe()).
   */
  async function connect(ctx) {
    const { source, setStatus, popup, id } = ctx;
    const returnPage = new URL(
      RETURN_PAGE,
      root.location.origin + root.location.pathname,
    ).href;
    setStatus(
      t("Asking {place} what it accepts…", {
        place: new URL(definitionAddress(source) || root.location.href).host,
      }),
      "busy",
    );
    const waypoint = await describe(source);
    await checkHealth(waypoint);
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
    setStatus(
      t("Allowed. Connecting to {place}…", { place: waypoint.name }),
      "busy",
    );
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
      t("{place} did not accept the approval", { place: waypoint.name }),
    );
    if (typeof granted.access_token !== "string") {
      throw new Error(
        t("{place} did not accept the approval.", { place: waypoint.name }),
      );
    }
    const seconds = Number(granted.expires_in) || 900;
    passes[waypoint.source] = {
      token: granted.access_token,
      // a minute early, so a launch never starts on a pass about to end
      until: Date.now() + Math.max(60, seconds - 60) * 1000,
    };
    return waypoint;
  }

  /**
   * Send one site to a Waypoint this tab is connected to: to its broadcast
   * address (kind "broadcast", goes live) or its preview address (kind
   * "preview", a private copy). Resolves with
   * { waypoint, result, authorization }: the job's result once done.
   */
  async function sendSite(ctx, kind) {
    const { send, site, source, name, setStatus } = ctx;
    const waypoint = await describe(source);
    if (!connected(waypoint.source)) {
      throw new Error(t("Connect to {place} first.", { place: waypoint.name }));
    }
    if (kind === "preview" && !waypoint.preview) {
      throw new Error(
        t("{place} does not offer a preview.", { place: waypoint.name }),
      );
    }
    if (kind === "beam" && !waypoint.store) {
      throw new Error(
        t("{place} does not keep copies.", { place: waypoint.name }),
      );
    }
    const authorization = "Bearer " + passes[waypoint.source].token;
    await checkHealth(waypoint);
    setStatus(t("Packing {name}…", { name: site.name }), "busy");
    const packed = await send("packSite", { name: site.name });
    const tooBig = (limit, forAccount) => {
      const size = formatBytes(packed.body.byteLength);
      const most = formatBytes(limit);
      return new Error(
        forAccount
          ? t(
              "This site is {size} packed, over the {most} {place} accepts for your account.",
              { size, most, place: waypoint.name },
            )
          : t("This site is {size} packed, over the {most} {place} accepts.", {
              size,
              most,
              place: waypoint.name,
            }),
      );
    };
    if (waypoint.maxBytes && packed.body.byteLength > waypoint.maxBytes) {
      throw tooBig(waypoint.maxBytes, false);
    }
    // what this account can do now: its own limits, which may differ from
    // what anyone gets
    let now;
    try {
      now = await answer(
        await fetch(waypoint.endpoints.capabilities, {
          headers: { authorization },
        }),
        t("Could not ask {place} what your account can do", {
          place: waypoint.name,
        }),
      );
    } catch (error) {
      // a pass the host no longer takes: connect again
      disconnect(waypoint.source);
      throw error;
    }
    const limits = (now && now.limits) || {};
    if (
      Number(limits.siteBytes) &&
      packed.body.byteLength > Number(limits.siteBytes)
    ) {
      throw tooBig(Number(limits.siteBytes), true);
    }

    // set the name aside first where the host asks for that and the person
    // doesn't have it yet; account and sites are both optional in the spec
    let have = [];
    if (waypoint.endpoints.account) {
      const mine = await answer(
        await fetch(waypoint.endpoints.account, {
          headers: { authorization },
        }),
        t("Could not read your account at {place}", { place: waypoint.name }),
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
      setStatus(
        t("Setting aside {name} at {place}…", { name, place: waypoint.name }),
        "busy",
      );
      const making = await answer(
        await fetch(waypoint.endpoints.sites, {
          method: "POST",
          headers: { authorization, "content-type": "application/json" },
          body: JSON.stringify({ name }),
        }),
        t("{place} could not set aside that name", { place: waypoint.name }),
      );
      await waitFor(
        waypoint,
        authorization,
        making.job,
        t("Setting aside {name} at {place}…", { name, place: waypoint.name }),
        setStatus,
      );
    }
    remember(waypoint.source, site.name, name, waypoint.name);

    setStatus(
      t("Sending {files} files ({size}) to {place}…", {
        files: packed.files,
        size: formatBytes(packed.body.byteLength),
        place: waypoint.name,
      }),
      "busy",
    );
    const sent = await answer(
      await fetch(
        waypoint.endpoints[kind === "beam" ? "beams" : kind].replace(
          "{name}",
          encodeURIComponent(name),
        ),
        {
          method: "POST",
          headers: {
            authorization,
            "content-type": "application/gzip",
            "idempotency-key": randomText(24),
          },
          body: packed.body,
        },
      ),
      t("{place} did not accept the site", { place: waypoint.name }),
    );
    // the host checks the site, cleans the pages and builds it
    const done = await waitFor(
      waypoint,
      authorization,
      sent.job,
      kind === "preview"
        ? t("{place} is checking and building a preview…", {
            place: waypoint.name,
          })
        : kind === "beam"
          ? t("{place} is checking and keeping a copy…", {
              place: waypoint.name,
            })
          : t("{place} is checking and building the site…", {
              place: waypoint.name,
            }),
      setStatus,
    );
    // a job of another kind than asked for is not taken as this one; a
    // preview's job must say it is one
    if (
      done &&
      (kind === "preview"
        ? done.kind !== "preview"
        : typeof done.kind === "string" && done.kind !== kind)
    ) {
      throw new Error(
        t("{place} gave an answer this page cannot use.", {
          place: waypoint.name,
        }),
      );
    }
    if (
      kind === "preview" &&
      done &&
      done.result &&
      done.result.live === true
    ) {
      throw new Error(
        t("{place} launched the site instead of previewing it.", {
          place: waypoint.name,
        }),
      );
    }
    return { waypoint, result: (done && done.result) || {}, authorization };
  }

  /**
   * Launch one site to a Waypoint this tab is connected to.
   * ctx: { send, site: { name }, source, name, setStatus }. Resolves with
   * { link, name }: the site's address and what the host calls itself.
   */
  async function launch(ctx) {
    const { name } = ctx;
    const { waypoint, result, authorization } = await sendSite(
      ctx,
      "broadcast",
    );
    let link = result && typeof result.url === "string" ? result.url : "";
    if (!link) {
      const live = await answer(
        await fetch(
          waypoint.endpoints.site.replace("{name}", encodeURIComponent(name)),
          { headers: { authorization } },
        ),
        t("Could not ask {place} for the site's address", {
          place: waypoint.name,
        }),
      );
      link = String((live.site && live.site.url) || "");
    }
    return { link, name: waypoint.name, origin: waypoint.origin };
  }

  /**
   * Preview one site at a Waypoint this tab is connected to, where it
   * offers that: a private copy, never what is live. ctx as for launch().
   * Resolves with { link, expires, name }: the preview's address if this
   * page may open it (previewLink), else "", and when it stops working as
   * a sentence (expiryNote), else "".
   */
  async function preview(ctx) {
    const { waypoint, result } = await sendSite(ctx, "preview");
    return {
      link: previewLink(result && result.url, waypoint.origin),
      expires: expiryNote(result && result.expires),
      name: waypoint.name,
    };
  }

  // a stored copy's id, as the spec writes them
  function cleanCopyId(value) {
    const id = String(value || "");
    return /^[A-Za-z0-9_.-]{1,128}$/.test(id) ? id : null;
  }

  /**
   * Keep a copy of one site at a Waypoint this tab is connected to, where it
   * keeps copies (capabilities.beam with endpoints.beams and beam). Nothing
   * goes live. ctx as for launch(). Resolves with { id, name }: the stored
   * copy's id and what the host calls itself.
   */
  async function store(ctx) {
    const { waypoint, result } = await sendSite(ctx, "beam");
    const id = cleanCopyId(result && result.beam);
    if (!id) {
      throw new Error(
        t("{place} gave an answer this page cannot use.", {
          place: waypoint.name,
        }),
      );
    }
    return { id, name: waypoint.name };
  }

  /**
   * The copies of a site a connected Waypoint keeps, newest first:
   * [{ id, created, bytes, live, note }]. ctx: { source, name }.
   */
  async function copies(ctx) {
    const waypoint = await describe(ctx.source);
    if (!waypoint.store || !connected(waypoint.source)) {
      return [];
    }
    const listed = await answer(
      await fetch(
        waypoint.endpoints.beams.replace(
          "{name}",
          encodeURIComponent(ctx.name),
        ),
        {
          headers: {
            authorization: "Bearer " + passes[waypoint.source].token,
          },
        },
      ),
      t("Could not ask {place} which copies it keeps", {
        place: waypoint.name,
      }),
    );
    const text = (value, max) =>
      typeof value === "string" ? value.slice(0, max) : "";
    return (Array.isArray(listed.beams) ? listed.beams : [])
      .filter((item) => item && cleanCopyId(item.id))
      .slice(0, 50)
      .map((item) => ({
        id: item.id,
        created: text(item.created, 40),
        bytes: Number(item.bytes) || 0,
        live: item.live === true,
        note: text(item.note, 280),
      }));
  }

  /**
   * Pull one stored copy back: its site archive (a gzipped tar) as an
   * ArrayBuffer, refused past maxBytes. ctx: { source, name, id, maxBytes }.
   */
  async function fetchCopy(ctx) {
    const waypoint = await describe(ctx.source);
    const id = cleanCopyId(ctx.id);
    if (!waypoint.store || !id) {
      throw new Error(
        t("{place} does not keep that copy.", { place: waypoint.name }),
      );
    }
    if (!connected(waypoint.source)) {
      throw new Error(t("Connect to {place} first.", { place: waypoint.name }));
    }
    const response = await fetch(
      waypoint.endpoints.beam
        .replace("{name}", encodeURIComponent(ctx.name))
        .replace("{beam}", encodeURIComponent(id)),
      {
        headers: { authorization: "Bearer " + passes[waypoint.source].token },
      },
    );
    if (!response.ok) {
      await answer(
        response,
        t("Could not get that copy from {place}", { place: waypoint.name }),
      );
    }
    const declared = Number(response.headers.get("content-length")) || 0;
    if (ctx.maxBytes && declared > ctx.maxBytes) {
      throw new Error(t("That copy is too large to open here."));
    }
    const body = await response.arrayBuffer();
    if (ctx.maxBytes && body.byteLength > ctx.maxBytes) {
      throw new Error(t("That copy is too large to open here."));
    }
    return body;
  }

  // connect if needed, then launch: the old one-step call
  async function publish(ctx) {
    const source = ctx.source || ctx.origin;
    if (!connected(source)) {
      await connect(Object.assign({}, ctx, { source }));
    } else if (ctx.popup) {
      try {
        ctx.popup.close();
      } catch (e) {
        // already gone
      }
    }
    return launch(Object.assign({}, ctx, { source }));
  }

  const api = {
    cleanAddress,
    cleanName,
    suggestName,
    remembered,
    rememberedName,
    supported,
    openWindow,
    definitionAddress,
    summary,
    describe,
    connected,
    disconnect,
    connect,
    launch,
    preview,
    store,
    copies,
    fetchCopy,
    cleanCopyId,
    previewLink,
    expiryNote,
    publish,
  };

  /* global module, require */
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.HaxcmsPublishWaypoint = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
