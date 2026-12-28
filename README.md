# haxcms-browser

[![Project Status: Active – The project has reached a stable, usable state and is being actively developed.](https://www.repostatus.org/badges/latest/active.svg)](https://www.repostatus.org/#active)
[![build](https://github.com/haxtheweb/haxcms-browser/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/haxtheweb/haxcms-browser/actions/workflows/build.yml?query=branch%3Amain)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/haxtheweb/haxcms-browser/badge)](https://securityscorecards.dev/viewer/?uri=github.com/haxtheweb/haxcms-browser)
[![Published on npm](https://img.shields.io/npm/v/@haxtheweb/haxcms-browser?style=flat)](https://www.npmjs.com/package/@haxtheweb/haxcms-browser)
[![License](https://img.shields.io/github/license/haxtheweb/haxcms-browser)](https://github.com/haxtheweb/haxcms-browser/blob/main/LICENSE.md)
[![Contributor Covenant](https://img.shields.io/badge/Contributor%20Covenant-2.1-4baaaa.svg)](/CODE_OF_CONDUCT.md)
[![Community Support](https://badgen.net/badge/support/community/cyan?icon=awesome)](/SUPPORT.md)
[![Discord](https://badgen.net/badge/icon/discord?icon=discord&label)](https://discord.gg/aCGxmRHEJP)
[![#HAXTheWeb](https://img.shields.io/badge/-HAXTheWeb-999999FF?style=flat&logo=data:image/svg%2bxml;base64,PHN2ZyBpZD0iZmVhMTExZTAtMjEwZC00Y2QwLWJhMWQtZGZmOTQyODc0Njg1IiBkYXRhLW5hbWU9IkxheWVyIDEiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgdmlld0JveD0iMCAwIDE4NC40IDEzNS45NyI+PGRlZnM+PHN0eWxlPi5lMWJjMjAyNS0xODAwLTRkYzItODc4NS1jNDZlZDEwM2Y0OTJ7ZmlsbDojMjMxZjIwO308L3N0eWxlPjwvZGVmcz48cGF0aCBjbGFzcz0iZTFiYzIwMjUtMTgwMC00ZGMyLTg3ODUtYzQ2ZWQxMDNmNDkyIiBkPSJNNzguMDcsODMuNDVWNTVIODYuMnY4LjEzaDE2LjI2djQuMDdoNC4wN1Y4My40NUg5OC40VjY3LjE5SDg2LjJWODMuNDVaIi8+PHBvbHlnb24gcG9pbnRzPSIxNTMuMTMgNjMuNyAxNTMuMTMgNTEuMzkgMTQwLjU0IDUxLjM5IDE0MC41NCAzOS4wOSAxMjcuOTUgMzkuMDkgMTI3Ljk1IDI2Ljc5IDEwMi43OCAyNi43OSAxMDIuNzggMzkuMDkgMTE1LjM2IDM5LjA5IDExNS4zNiA1MS4zOSAxMjcuOTUgNTEuMzkgMTI3Ljk1IDYzLjcgMTQwLjU0IDYzLjcgMTQwLjU0IDc2IDEyNy4zNiA3NiAxMjcuMzYgODguMyAxMTQuNzggODguMyAxMTQuNzggMTAwLjYxIDEwMi4xOSAxMDAuNjEgMTAyLjE5IDExMi45MSAxMjcuMzYgMTEyLjkxIDEyNy4zNiAxMDAuNjEgMTM5Ljk1IDEwMC42MSAxMzkuOTUgODguMyAxNTIuNTQgODguMyAxNTIuNTQgNzYgMTY1LjcyIDc2IDE2NS43MiA2My43IDE1My4xMyA2My43Ii8+PHBvbHlnb24gcG9pbnRzPSIzMy4xMyA2My43IDMzLjEzIDUxLjM5IDQ1LjcyIDUxLjM5IDQ1LjcyIDM5LjA5IDU4LjMxIDM5LjA5IDU4LjMxIDI2Ljc5IDgzLjQ4IDI2Ljc5IDgzLjQ4IDM5LjA5IDcwLjg5IDM5LjA5IDcwLjg5IDUxLjM5IDU4LjMxIDUxLjM5IDU4LjMxIDYzLjcgNDUuNzIgNjMuNyA0NS43MiA3NiA1OC44OSA3NiA1OC44OSA4OC4zIDcxLjQ4IDg4LjMgNzEuNDggMTAwLjYxIDg0LjA3IDEwMC42MSA4NC4wNyAxMTIuOTEgNTguODkgMTEyLjkxIDU4Ljg5IDEwMC42MSA0Ni4zMSAxMDAuNjEgNDYuMzEgODguMyAzMy43MiA4OC4zIDMzLjcyIDc2IDIwLjU0IDc2IDIwLjU0IDYzLjcgMzMuMTMgNjMuNyIvPjwvc3ZnPg==)](https://haxtheweb.org/)

**Make**: HAXcms running in the browser, at **https://browser.hax.cloud** (make.hax.cloud redirects there). This repository keeps the name haxcms-browser; people know the product as Make. [haxcms-nodejs](https://github.com/haxtheweb/haxcms-nodejs) is bundled to run in a Worker, the same way [create](https://github.com/haxtheweb/create) builds on it for the HAX CLI. People can try HAX, and build real sites, with nothing installed and nothing saved on a server we run.

Scope and plan: [haxtheweb/issues#3331](https://github.com/haxtheweb/issues/issues/3331)

## Try it

**https://haxtheweb.github.io/haxcms-browser/** (published from `main`, and rebuilt nightly against haxcms-nodejs `main`)

You get the real HAX dashboard and editor. Make a site from a template, open it, edit pages, save. What to know while it is this early:

- **Your sites are saved in this browser by default**, so a reload brings them back. The bar always says where they are being saved.
- **Save to a folder** (Chrome, Edge) writes them to a folder you pick on your computer instead. Pick an empty folder, or one that already holds HAX sites. Each site is its own folder there, a normal HAXsite you can open later with `hax serve` or deploy. The folder is remembered for next time.
- **A save only succeeds once it is written.** If the folder can't be written (moved, deleted, permission lost), the editor gets an error and the bar says "Not saved".
- **Keep the first tab open.** "Go to Site" opens a new tab; that page is still served by the tab where HAXcms started. A second HAXcms tab runs without saving, so two tabs can't overwrite each other.
- **Download site** in the dashboard gives you a zip of a site.
- **Launch** (on Make, browser.hax.cloud) puts a site on the web: pick a card for Surge, GitHub Pages, GitLab Pages, Codeberg Pages, Netlify, Vercel or a host you connect by address, connect, and launch. See [Publishing a site](#publishing-a-site).
- **Sign in** with Google, Microsoft, GitHub, GitLab or Apple: new sites get you as their author, an About page with your name and picture, and on a blog a first post.
- **Save to the cloud** keeps your sites in Google Drive, OneDrive, Dropbox, Box or a WebDAV server such as Nextcloud, so they aren't tied to one browser.

Which services a deployment offers depends on the OAuth apps whoever runs it has registered: see [docs/providers.md](docs/providers.md).

- **Details** in the top bar shows what is running, what is not available in the browser, and the build to quote in a bug report.
- Problems go to [haxtheweb/issues](https://github.com/haxtheweb/issues/issues).

### Link straight to making a site

`https://browser.hax.cloud/?skeleton=<machine name>&name=<site name>` opens the dashboard's create step with that starter picked and the name filled in; nothing is made until the person confirms. It is the browser version of `hax site <name> --skeleton-machine-name <machine name>`, so an agent that would run that command for someone at a terminal can hand a person without one this link instead (`?skeleton=portfolio&name=My%20work`). `skeleton` must be the machine name of a starter HAXcms lists (online-course, portfolio, art-portfolio, club-website, docs, blog, resume-journey, ...); anything else opens the normal start screen. Both values are taken out of the address once read, so a reload does not start over.

### Link straight to remixing a site

`https://browser.hax.cloud/?remix=<address of a published HAX site>` opens the dashboard's From a URL import with that address and the HAXcms kind filled in; nothing is fetched or made until the person continues. Every published HAX site whose license allows derivatives links here from its `remix_site` WebMCP tool and form, so a visitor or their agent can make their own copy to change. Published HAX sites answer cross-origin requests (`Access-Control-Allow-Origin: *` on GitHub Pages and Vercel), which is what lets the browser read them. Only an `http(s)` address without a login is taken; its query and fragment are dropped.

### Remix any HAX site: the Remix in Make extension

`?remix=` needs the site's host to let other websites read it. The Remix in Make browser extension (Chrome, Edge, Opera, Brave, Firefox and Safari, [`extension/`](extension/README.md), [haxtheweb/issues#3551](https://github.com/haxtheweb/issues/issues/3551)) works on any published HAX site. On a site whose license allows derivatives, it offers **Remix in Make**. It packs the site in that site's own tab and sends it here through Open in HAX (below), with its lineage, so the new site credits where it came from. NoDerivatives, all-rights-reserved and unlicensed sites are never offered. Build it with `npm run build:extension`.

### Open in HAX: hand a site over from another website

A website that builds a HAXcms site in the browser (a site generator, a converter, a wizard) can open what it made straight in HAX, with no download and no publishing step ([haxtheweb/issues#3405](https://github.com/haxtheweb/issues/issues/3405)). It opens `https://browser.hax.cloud/?handoff=1` and passes the site zip from its tab to the new one with `postMessage`. The zip never reaches a server. Before anything is accepted, HAX asks the person, naming the sending website. Then the site goes through HAXcms's own import and create routes, so it is checked and sanitized like any import, and it opens in the editor.

The easy way is the helper this site serves. It has no dependencies, and it opens whichever HAX it was loaded from, so a self-hosted copy works the same way:

```html
<script type="module" src="https://browser.hax.cloud/open-in-hax.js"></script>
<open-in-hax site-title="My homepage" generator="My generator"></open-in-hax>
<script>
  // resolve the site as a HAXcms site zip (a Blob or ArrayBuffer)
  document.querySelector("open-in-hax").getSite = async () => zipBlob;
  document.addEventListener("open-in-hax-result", (e) => console.log(e.detail));
</script>
```

Or call `openInHax({ getSite, title, generator })` from your own button's click handler (`import { openInHax } from "https://browser.hax.cloud/open-in-hax.js"`). Call it from a click, or the browser blocks the new tab. Don't set `Cross-Origin-Opener-Policy: same-origin` on the generator page: it cuts the link between the two tabs.

**The site zip** is what HAXcms's Download site gives: `site.json` with `pages/`, `files/` and optionally `custom/build/custom.es6.js` (a custom theme), at the top of the zip or one folder down. `site.json` must be a HAXcms site outline. That means 1 to 5000 items, each with a unique id (letters, digits, `_ . : -`), its page at `pages/…/….html`, any `metadata.files` under `files/`, and `title`, `slug` and `parent` as text if given. Anything else is refused whole. The theme named in `metadata.theme.element` is used when this HAX has it; otherwise the site gets the default theme. Up to 100 MB.

**The protocol** (`hax-handoff`, version 1), for anyone writing their own sender. Every message is `{ protocol: "hax-handoff", version: 1, type, ... }`:

| type      | from             | carries                                                                                                                                           |
| --------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`   | HAX → the opener | `versions: [1]`                                                                                                                                   |
| `offer`   | generator        | `generator: { name, url }`, `title`, `format: "haxcms-zip"`, `size` (bytes), optionally `kit` and `lineage`. Shown in the prompt                  |
| `consent` | HAX              | `allowed: true` or `false`                                                                                                                        |
| `payload` | generator        | `data`: the zip as a `Blob` or `ArrayBuffer`                                                                                                      |
| `result`  | HAX              | `ok: true, name` or `ok: false, error`: `declined`, `too-large`, `not-a-zip`, `invalid-site`, `timeout`, `import-failed`, `license-forbids-remix` |

Rules HAX keeps:

- It takes messages only from the window that opened it, and after the offer only from that offer's origin.
- It reads no payload before the person allows it, and refuses a payload bigger than its offer said.
- It ignores unknown versions and types.
- Each tab does one handoff, and `?handoff` is removed from the address once read.
- The prompt names the sending website by the origin the browser reports, not by what the sender claims.

Senders should post only to HAX's origin, never `"*"`.

**Saying which Kit a site came from.** A Kit supplier (the GeoCities Generator is one) can add `kit: { supplier, id }` to its offer: the address of its supplier definition, which must be on its own origin, and the Kit's id ([kit-schema](https://github.com/haxtheweb/kit-schema)). With `openInHax`, pass `kit: { supplier: location.origin + "/.well-known/kit-supplier.json", id: "homepage" }`; on the element, set `kit-supplier` and `kit-id`. The prompt then shows the supplier's logo (https only), name and maker, the Kit, what it does as labeled icons (built in your browser, asked you questions, carries its own code, turns on plugins), and whether it is certified. Certified suppliers are listed by origin in `src/site/kit-suppliers.json`. A `kit` pointing at another origin is ignored; a definition that doesn't arrive within a few seconds leaves the prompt as it always was.

**Offering a site for remixing.** A sender can add `lineage` to its offer ([kit-schema, Lineage](https://github.com/haxtheweb/kit-schema/blob/main/SPEC.md#lineage)): the lineage the site arrived with plus a last entry for the site being offered, whose `source` is on the sender's own origin. With `openInHax`, pass `lineage: [...]`. HAX ignores a lineage whose last entry points at another origin. It refuses an offer with `license-forbids-remix`, before asking the person, when the lineage breaks a lineage rule or its last license allows no derivatives (`ND`). Otherwise the prompt shows the last entry's author and license, and says so when any license is ShareAlike (`SA`). The new site keeps the lineage in its `_config/lineage.json`: the offer's when it extends the one the zip already had, and the zip's otherwise. The zip's region and template records and its theme's settings come along too.

**Why this is on here and off on servers.** A site zip can carry the site's own JavaScript (`custom.es6.js`). Here HAXcms runs in the person's own tab and serves only them, so this build turns site zip import on (`HAXCMS_SITE_ZIP_IMPORT=true` in the Worker). haxcms-nodejs and haxcms-php leave it off unless the operator turns it on (`security.siteZipImport`).

> Status: early. The full haxcms-nodejs Express app runs in a Worker and the real HAX front end talks to it through a service worker, with the same results as Node (see [Parity](#parity)). Sites are saved to browser storage or a folder on your computer. Next: the status element inside HAX's own top bar, opening a single site folder directly, and other browsers.

## How it works

```
host page (index.html)                     HAXcms pages (in a frame)
  ├─ Worker: haxcms-nodejs (unmodified)      dashboard, sites, editor
  │    + browser shims                         │ every request
  │    └─ fs → in-memory volume (memfs)        ▼
  │         ⇅ sites folder ⇄ your folder / browser storage
  └─ answers relayed requests  ◄────────  service worker (sw.js)
                                            ├─ front-end build files → static files
                                            └─ everything else → relayed to the host page
```

- **Nothing in haxcms-nodejs is copied or rewritten.** `scripts/build.mjs` bundles it with esbuild, swaps Node built-ins for browser versions, and replaces packages that need a server (git, puppeteer, ...) with stubs that throw when used. sharp (image handling, a native binary) is replaced by a small stand-in built on the browser's own image decoding (`src/runtime/shims/sharp.cjs`), so uploads are checked and resized the way the backend expects.
- **The real Express app answers requests.** haxcms-nodejs is loaded with `HAXCMS_EMBEDDED=1` (it builds the app and every route but creates no server) in local mode, the same single-user mode as `hax serve`. The Worker's `http` replacement turns each request message into a request object Express can handle and collects the response.
- **A service worker connects the editor to the Worker.** HAXcms pages are mounted at `app/<session>/`. The service worker answers their requests: front-end build files come from a static copy of haxcms-nodejs's own `public/` folder, and everything else (pages, API calls, site files) is relayed to the host page, which passes it to its Worker. Nothing HAXcms asks for reaches a web server. The backend is told the page's real address, so the links it builds (an uploaded file's address, for one) point back into the mount. One exception: the code editor runs in a blank frame, which Chrome does not route through a service worker, so its script is pointed at the static copy directly.
- **One local user, signed in for you.** The host page signs in through the real login route with the credentials haxcms-nodejs seeds on first start, and keeps the session cookie itself (a service worker cannot set cookies).
- **Files live in memory while you work, and are written out on every change.** haxcms-nodejs makes many synchronous file calls and browsers have no synchronous file API, so the Worker works on an in-memory volume. `src/runtime/storage.cjs` loads the sites folder from a directory handle on start (a folder you picked, or the browser's private file system: the same API) and writes what changed back after every request that can change something, before that request is answered. A failed write turns the response into an error. When you come back to the tab, files changed in the folder by other programs are picked up.
- **Your site is a normal HAXsite folder.** What you make here opens with `hax serve` and deploys like any other HAX site.

## Install it and work offline

The page is an installable web app (`src/site/manifest.webmanifest`). When the browser says the page can be installed (Chrome, Edge), a notice offers to install it; on iPhone and iPad the notice says how (Share, then Add to Home Screen). **Not now** keeps it quiet for two weeks, and **Install this app** under Details is always there. The manifest is requested with the page's cookies (`crossorigin="use-credentials"`), so a copy behind a sign-in, such as a Vercel preview with Deployment Protection, stays installable. The app icons are the Future Traveler logo (`hax:future-traveler`), copied unchanged from [haxtheweb/art `future-traveler-logo/png`](https://github.com/haxtheweb/art/tree/main/future-traveler-logo): `logo-192` and `logo-512` as `icon-192.png` and `icon-512.png`, and the on-white versions for the maskable and Apple icons, which the device crops. Installed, it opens in its own window, the browser keeps what it has saved (Safari clears a site it has not seen for a week unless it is on the home screen), and it shows up in the device's share sheet.

**Offline.** Installing, or **Make available offline** under Details, saves a copy of the whole site in the browser: the host page, the Worker, and the HAXcms front end with the translations for the languages your browser asks for (about 65 MB on disk, less to download). From then on HAX opens and works with no connection: making sites, editing, saving, managing. Publishing still needs a connection.

- **Nothing is cached until you ask.** In a browser that has not installed HAX or asked for offline use, every load comes from the web server, exactly as before. This is only ever part of the browser version: sites you make, publish or run with haxcms-nodejs or haxcms-php never get a service worker from it.
- **A copy is one build, whole.** `scripts/offline-manifest.mjs` lists every file with its size and gives the set a build id (`offline-manifest.json`). The copy is saved only by the host page (`src/site/offline.js`), counts once the last file is in, and is never added to as pages load, so the parts always match each other. With a copy, the browser uses it for the host page and the front end, with or without a connection.
- **Updates are offered, not taken.** When the web server has a newer build, a notice says so and **Update** saves it beside the old copy (only changed files are downloaded) and swaps them when it is complete. It is used from the next reload. Until then you keep working on the build you have.
- **Getting out is easy.** **Remove offline copy** under Details goes back to loading from the web. **Reset the app** (`reset.html`) also removes the service worker; it needs nothing else to work and the service worker never answers for it, so it works even when HAX will not start. Neither touches your sites. For a problem that reaches everyone, changing `OFFLINE_FORMAT` in `src/site/sw.js` makes every browser drop its copy the next time it checks in.

Not saved offline: fonts and anything else HAXcms loads from other websites (pages fall back to the device's fonts), and translations for languages the browser did not ask for when the copy was saved.

**Sharing to HAX.** Installed (Android, Chrome OS, desktop Chrome and Edge), HAX is a share target: share a photo, a file, a link or some text from another app, pick the site, and it becomes a new page. Files go to the site's `files/` folder and the page is created through HAXcms's own API, so it is sanitized and saved like anything made in the editor. Nothing is added until you confirm (`src/site/share.js`).

## What is not available in the browser

The Worker reports these on boot (`unavailable`), so the editor and the status page can say so:

| Feature                 | Why                     | Instead                                                                                  |
| ----------------------- | ----------------------- | ---------------------------------------------------------------------------------------- |
| Revisions (git)         | needs the `git` program | not yet ([haxtheweb/issues#3389](https://github.com/haxtheweb/issues/issues/3389))       |
| PDFs made by the server | puppeteer drives Chrome | PDF export opens the browser's print dialog (Save as PDF), as on a server without Chrome |

Content sanitizing is **not** on this list: jsdom and DOMPurify are bundled, so what you save is cleaned by the same code as on a server. Word import and export, PDF import, EPUB export and readability scores are not on it either: their packages are bundled and give the same results as on Node (`test/parity.test.mjs`).

**Limited here: anything fetched from a web address.** Importing a site from its address, adding a file from a link, video details and link checks are made by the browser (`src/runtime/shims/outbound.cjs`), so they only work for sites that allow requests from other websites (CORS). For the rest, download the file and upload it. haxcms-nodejs's own checks run first (scheme, size, timeout, private addresses); names that only mean something on this device or a local network (`localhost`, `*.local`, a single label like `router`) and private addresses are refused before any request, the browser never sends this page's cookies, and an address a redirect lands on is checked the same way before its body is read. Details lists this under "Limited here".

## Run it locally

```bash
npm install
npm start          # first run builds the site (several minutes), then serves it
```

Open http://127.0.0.1:8080/haxcms-browser/ in Chrome or Edge. `npm start -- --rebuild` builds again after pulling changes.

## Develop

```bash
npm ci
export HAXCMS_NODEJS_SRC=/path/to/haxcms-nodejs/src   # optional, see below
npm run build      # dist/haxcms-worker.js + dist/haxcms-snapshot.json + dist/plugin-text/
npm test           # parity + hosted-demo tests in headless Chrome
npm run test:engines   # the demo in WebKit and Firefox (once: npx playwright-core install webkit firefox)
npm run precheck   # prettier + eslint on changed files

# run the demo locally, served like GitHub Pages
npm run build:site -- --link
npm run serve      # http://127.0.0.1:8080/haxcms-browser/
```

`HAXCMS_NODEJS_SRC` builds and tests against a haxcms-nodejs checkout. CI uses the latest `main`, because the runtime has to keep up with what is about to ship; for a pull request whose branch name also exists in haxcms-nodejs, CI uses that branch, so changes that need both repos can be tested before either lands. Without `HAXCMS_NODEJS_SRC`, the published `@haxtheweb/haxcms-nodejs` package is used (it does not support `HAXCMS_EMBEDDED` yet). Tests need Chrome or Chromium (`PUPPETEER_EXECUTABLE_PATH`, default `/usr/bin/google-chrome`).

## Parity

`test/parity.test.mjs` sends the same HTTP requests to haxcms-nodejs on Node (real disk) and in the browser Worker (in-memory volume) and requires identical results: the dashboard and editor handshakes, site creation, outline saves, and the failures (a parent cycle, a page that is its own parent, a missing site token) that must be refused without touching `site.json`. It also checks that a password hash made in the browser verifies on a Node server.

`test/site.test.mjs` runs the hosted demo itself, served under `/haxcms-browser/` like GitHub Pages: the dashboard opens signed in, a site is created, opened in its own tab and saved to (with a `<script>` in the content, which must come back stripped), sites survive a reload, a second tab does not save, Save to a folder writes the sites there and later saves follow, a folder that is not for HAX sites is refused, a save that cannot reach the folder is reported as failed, Download site returns a zip, a file uploaded in the editor is stored and served back from the page's own address, a site is saved as a template, clicking a site on the dashboard opens it, the code editor loads, writes from outside a session are refused, and no HAXcms request reaches the web server.

`test/root.test.mjs` serves the same site at the root of a domain (Vercel, a custom domain) and checks it starts, makes a site and opens it.

`test/storage.test.mjs` checks the storage layer on its own against a stand-in folder, including writes that fail part-way: the old file is kept and the change is retried.

## Publishing a site

Scope and plan: [haxtheweb/issues#3341](https://github.com/haxtheweb/issues/issues/3341). Setting up each service: [docs/providers.md](docs/providers.md).

**Launch** in the top bar picks a site and where it goes. Every place is a card (`src/site/waypoint-cards.js`) drawn from its Waypoint definition ([waypoint-schema](https://github.com/haxtheweb/waypoint-schema)): its name and logo, who runs it (and through whom), what it can do as labeled icons, its cost level and who certifies it. A place this tab is connected to is lit; picking any other shows an About panel (what it is, the address you get, who can take the site down, where data is kept, whether it tracks visitors) and **Connect**. Launch is ready once the picked place is connected. The built-in supported list is `src/site/waypoints.json`.

- **Surge**: a native Waypoint through this deployment's own bridge (`api/waypoints/surge`, needs `HAX_OAUTH_STATE_SECRET`). Connect opens the bridge's approval page in a window, where the person signs in to Surge once; the Surge token stays sealed inside the pass, which this tab keeps in memory for an hour. Launch sends the tarball through the bridge to the [Surge deploy API](https://surge.sh/docs/api/deploys). A name becomes `name.surge.sh`, or use a domain you pointed at Surge.
- **GitHub Pages, GitLab Pages, Codeberg Pages, Netlify, Vercel** (when the deployment has set them up): adapters. Connect is signing in to the host with a popup; the page then publishes straight to the host's API from the browser (`src/site/publish-hosts.js`), so there is no size limit of ours.
- **A host you connect by address** (on every copy, with or without the publish service): a server that follows the Waypoint spec, such as one your organization runs. See [Launching at a host by address](#launching-at-a-host-by-address).

Every host gets the same files (`src/runtime/publish.cjs`): what `hax site site:surge` publishes, with `ghpages.html` served as `index.html`, `llms-full.txt` added as the in-browser HAXcms serves it (none for private sites; a site's own file is kept), and without what only a local HAXcms needs (`build/`, `wc-registry.json`, `assets/babel*`, `node_modules`, `dist`, logs, dotfiles, symbolic links). The site itself is not changed. GitHub Pages also gets `.nojekyll`; GitLab Pages gets the site in `public/` plus a `.gitlab-ci.yml`.

The place and name last used are remembered for each site in this browser; never a password, token or pass.

### Launching at a host by address

"Waypoint" is the developer's word for a destination a site can go to; the spec is [haxtheweb/waypoint-schema](https://github.com/haxtheweb/waypoint-schema) ([issues#3422](https://github.com/haxtheweb/issues/issues/3422)). People are never shown the word. The dialog shows each host's own name, and **Launch** for going live.

One kind of Waypoint is a server that builds a static copy of a site and serves it at a web address. You keep editing here; launching again to the same name replaces what is there, and the host keeps earlier versions to go back to. It answers this page directly, so it needs no publish broker and is offered on every copy of the page (`src/site/publish-waypoint.js`).

1. The person picks the card, gives the host's address and presses **Connect**. The page reads the host's Waypoint definition (`/.well-known/waypoint.json`): its name, what it can do and where to call. It stops if the host does not take sites from other websites or if its health address says it is down.
2. A window opens on `waypoint-callback.html`, a small page of this site, and goes on to the host's own approval page. The person signs in there if needed and presses Allow. Nobody types a password or a token into this page.
3. The host sends the window back to `waypoint-callback.html` with a one-time code (authorization code with PKCE, no client secret), which the page exchanges for a pass. The pass is kept in this tab's memory until it expires or the person disconnects. The host decides how long a pass lasts and where it may be used from; Surge's bridge on this deployment ends it after fifteen minutes and only takes it from the page it was issued to. The card is now lit, with the host's own name.
4. **Launch** asks the host what this account can do now (the capabilities check) and checks the packed site against what anyone gets and the account's own limits.
5. It sets the name aside on the host if the person has no site of that name, sends the same tarball every other host gets to the host's broadcast address, and waits while the host checks the site, cleans its pages and builds it. The bar shows each step the host reports.
6. The bar shows the site's address. The site is live.

What is kept: the host's address, its name and the site name last used, in this browser. The code and the pass are never stored. The two pages talk over a `BroadcastChannel`, which only reaches pages of this origin, and the window drops its link to the page that opened it before it goes to the host. Plain http is accepted only for a host on this computer (`localhost`, `127.0.0.1`, `*.localhost`).

The operator of each host decides which websites may do this: this page's origin (for example `https://browser.hax.cloud`) has to be on that host's list, or its approval page says so. A host also sets how many sites a person may have; the bar says so when an account is full. A host connected by address is shown as not certified; the card links to how to run your own.

Not done yet from the spec: building the list from signed trust lists (the built-in `waypoints.json` stands in), beam (storing a copy and pulling it back), and taking a site down from here.

To try it against a host running on your own computer, set `WAYPOINT_URL` and run `test/site.test.mjs` (see the tests near "A host that follows the Waypoint spec").

## Sign-in and cloud storage

**Sign in** (`src/site/accounts.js`, `src/site/auth.js`) opens the service in a popup. The broker runs the sign-in (`api/oauth/start`, `api/oauth/callback`) and finishes it with the app's client secret, and the page fetches the person's profile from the service. When someone has signed in, every site they make next gets their name, email and picture as its author, saved through HAXcms's own SEO settings route right after the site is created. It then gets an About page with their name and picture, unless the site already has a page called About (or About me, About us), and, when the site is a blog (the blog skeleton or the Simple Blog, Haxor Slevin or VHS Blog theme), a short first post titled "Hello from" their name. Both are added through HAXcms's items API, the request the editor's Add page makes; a skeleton's own pages are never changed. The email is not put on the About page.

**Save to the cloud** moves HAXcms onto cloud storage (`src/runtime/remote.cjs`): Google Drive (a `HAXcms sites` folder, `drive.file` scope), OneDrive (the app's own folder), Dropbox (the app folder), Box (a `HAXcms sites` folder) or a WebDAV server. It plugs into the same `storage.cjs` a folder on the computer uses, so the same saving rules hold: a change is answered only after it is written, and a failed upload leaves the cloud copy as it was. The Worker asks the page for current tokens and renews an expired one once.

Tokens stay in the tab: memory, and `sessionStorage` so a reload doesn't sign people out. A WebDAV app password is only kept in memory, so after a reload Reconnect asks for it again. The cloud choice (not its sign-in) is remembered, so the next visit offers **Reconnect**.

### The publish broker (`api/`)

Small [Vercel functions](https://vercel.com/docs/functions) deployed with the site. They keep nothing (no database, no files, no logs of what passed through) and only answer the page they are deployed with.

| Route                          | Does                                                                  |
| ------------------------------ | --------------------------------------------------------------------- |
| `GET /api/status`              | what this broker can publish to; the page asks before showing Publish |
| `/api/waypoints/surge/...`     | Surge as a Waypoint: definition, approval page, pass, launch, jobs    |
| `/api/surge/token`, `/deploy`  | stubs: 410, telling old copies of the page to reload                  |
| `GET /api/oauth/providers`     | the sign-in services set up here, public parts only                   |
| `GET /api/oauth/start`         | the sign-in popup opens here; sends the person to the service         |
| `GET/POST /api/oauth/callback` | every service sends people back here; code → tokens, client secret    |
| `GET /api/oauth/done`          | hands the sealed result to the page that started the sign-in          |
| `POST /api/oauth/refresh`      | a refresh token → a new access token                                  |

Rules it keeps (`api/_lib/broker.js`):

- Only the deployment's own origin, or origins listed in `HAX_BROKER_ALLOWED_ORIGINS` (comma-separated), may call it. It is not a public proxy.
- Requests only go to fixed addresses written in the code (Surge, each sign-in service's token endpoint); the domain a caller sends is validated as a hostname and used as one path segment, and a provider name only picks from the list.
- The Surge bridge seals its codes, passes and jobs (AES-256-GCM, a key per purpose derived from `HAX_OAUTH_STATE_SECRET`, `api/_lib/seal.js`), so the page never sees a Surge token and nothing is stored; it serves this deployment's own page only, not the origins in `HAX_BROKER_ALLOWED_ORIGINS`, and its approval page only returns to `waypoint-callback.html` on that origin. A code lasts a minute and is exchanged once, from the origin it returns to; a pass lasts fifteen minutes and is taken only from that origin, GETs included.
- A sign-in is finished only when its state matches the signed cookie `api/oauth/start` set in the same browser (`HAX_OAUTH_STATE_SECRET`), and the tokens go back sealed with a key only the page that started it has.
- Passwords, tokens and client secrets never go into a log, a response header or an error message; `GET /api/oauth/providers` never returns secrets.
- Sites over 4 MB packed are refused (Vercel functions take at most 4.5 MB). Surge's API sends no CORS headers, so a browser can't reach it without the broker: the dialog states the limit up front and, for bigger sites, stops before uploading and points to Download site and the HAX CLI, which has no size limit.

### Forks and other copies

The page looks for the broker at `/api/` on its own origin. A fork deployed to Vercel from its own repository gets a working broker with no setup for Surge; for the other services it registers its own OAuth apps and sets the variables in [docs/providers.md](docs/providers.md). Copies on hosts without functions (the GitHub Pages copy, a fork on GitHub Pages) have no broker: Publish there says to use Download site and the HAX CLI.

## Publishing the demo

`.github/workflows/pages.yml` builds the site on every push to `main` (and nightly) and publishes it to GitHub Pages. One-time setup in the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**. The site is about 260 MB, nearly all of it haxcms-nodejs's front-end build.

### Vercel (or any host that builds from the repository)

`vercel.json` is in the repository: import the project in Vercel and deploy, no settings to change. It runs `npm run build:hosted` (`scripts/build-hosted.mjs`), which fetches haxcms-nodejs `main` (or the branch in `HAXCMS_NODEJS_REF`), builds the Worker and puts the site in `site/`. The site works at the root of a domain or under any path. For another host, use the same build command and publish `site/`.

Vercel only builds when this repository changes, so `.github/workflows/vercel-nightly.yml` asks for a production build of `main` every night (and on demand from the Actions tab), to follow haxcms-nodejs `main`. It calls a [Deploy Hook](https://vercel.com/docs/deploy-hooks): create one in the Vercel project (Settings → Git → Deploy Hooks, branch `main`) and store its URL as the repository secret `VERCEL_DEPLOY_HOOK`. Without the secret the job does nothing and says so.

The site's address goes into a canonical link, social cards, `sitemap.xml` and the `Sitemap:` line of `robots.txt`, for search engines and AI agents. On Vercel it is the project's production domain (`VERCEL_PROJECT_PRODUCTION_URL`); elsewhere set `HAX_SITE_URL` (for example `https://hax.example.edu/`). Without either, those are left out rather than guessed. `llms.txt` and `robots.txt` are always there. Publish also packs each published page as its own HTML file with its title, description and text, rendered by haxcms-nodejs as the HAX CLI does ([haxtheweb/issues#3352](https://github.com/haxtheweb/issues/issues/3352)).

## Licenses

The Worker bundle ships its dependencies' code, so every package in it must have a license compatible with Apache-2.0. `license-check` enforces this on every dependency change. Runtime pieces: memfs (Apache-2.0), @jspm/core (Apache-2.0), scrypt-js (MIT), plus haxcms-nodejs and its dependencies.

## License

[Apache-2.0](LICENSE.md)
