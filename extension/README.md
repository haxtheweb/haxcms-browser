# Remix in Make (browser extension)

A browser extension for Chrome, Edge, Opera, Brave and other Chromium browsers, Firefox (desktop and Android) and Safari (macOS, iOS and iPadOS) that finds HAX sites whose license allows remixing and sends a copy to [Make](https://browser.hax.cloud/) with one click. You get your own copy to cut down and change, with credit to the site you started from ([haxtheweb/issues#3551](https://github.com/haxtheweb/issues/issues/3551)).

The `?remix=` link already works for sites whose host lets other websites read them (GitHub Pages, Vercel). This extension works for any published HAX site, because it reads the site from inside the site's own tab.

## Using it

- **On a remixable HAX site**, a small _Remix in Make_ card shows at the bottom right. Press **Remix in Make**, then **Allow and open it** in Make. The card's × hides it on that site; the toolbar popup can show it again.
- **The toolbar button** shows what the current page is. Until you turn on _Find HAX sites as I browse_, nothing runs on any page: press the toolbar button, then **Check this page**.
- **Find HAX sites as I browse** asks for access to the sites you visit. It is optional and can be turned off at any time. With it on, the card appears by itself, and the toolbar button shows ✓ on remixable sites.
- **Make address** sends sites to another Make, such as a self-hosted copy of haxcms-browser. Use https, or http for this computer. Leave it empty for `https://browser.hax.cloud/`.

## What is offered

A page is a HAX site when it has `<meta name="generator" content="HAXcms">` or a `haxcms-site-builder`, and the `site.json` at its `<base>` (same origin) is a HAXcms site outline.

What is offered depends on `license` in `site.json`:

- **Offered:** Creative Commons BY, BY-SA, BY-NC and BY-NC-SA, CC0, the Public Domain Mark, and the software licenses on HAX's license list (MIT, Apache-2.0, BSD, ISC, MPL-2.0, GPL, LGPL, AGPL, Unlicense). ShareAlike and NonCommercial terms are shown on the card.
- **Not offered:** NoDerivatives (`by-nd`, `by-nc-nd`), all rights reserved, no license, or a license HAX doesn't know. _Check this page_ says why.

Make checks again when the site arrives. It refuses a site whose lineage has a NoDerivatives license anywhere, even if the page's own license looked fine.

## What it sends, and where

Nothing goes anywhere but the Make tab it opens, and only after you allow it there. There is no analytics and no remote code.

The click runs Make's own Open in HAX contract (`hax-handoff` v1, the same `open-in-hax.js` other generators use) from the site's own origin. So Make's prompt names the site, and Make keeps its lineage. The site is packed in the tab the way the HAXcms import reads a site:

- `site.json`, every page (`item.location`) and every file a page lists (`metadata.files`)
- the custom build (`custom/build/custom.es6.js`)
- the public `_config` files a site zip carries: region and template records, the active theme's settings and `lineage.json`

Every path is checked with HAXcms's own rules (`hax-site-check.js`), and only files under the site's folder on that origin are read. Up to 100 MB in all.

The offer carries the site's **lineage**: what the site arrived with, plus an entry for this site. That entry has its title, address, author, license and last change date. Make shows who made it and the license, and records the credit in the new site's `_config/lineage.json`.

## Building and testing

```bash
export HAXCMS_NODEJS_SRC=/path/to/haxcms-nodejs/src
npm run build:extension
```

This writes one build per family of browsers. It also writes a store package for each, `dist/extension/remix-in-make-<browser>-<version>.zip`, and a source package for reviewers. CI uploads them all with every build, and each version tag (`v26.12.0`) gets them attached to its GitHub release by `.github/workflows/release-extension.yml`, so the packages for a version are at `https://github.com/haxtheweb/haxcms-browser/releases`. A release that did not exist yet is made as a draft; its downloads work once a maintainer publishes it. The release also carries `remix-in-make-safari-macos-unsigned-<version>.zip`, a Safari app for macOS built on a Mac runner with Apple's converter and signed ad hoc only (no Apple Developer account): open the app, then turn on Develop > Allow Unsigned Extensions in Safari, which Safari asks for again each time it starts. iOS and iPadOS need a paid account and are not built. A pull request that changes the extension runs the same builds and keeps them as run artifacts.

| Build                      | Browsers                                      | Try it unpacked                                                                                                                                           |
| -------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dist/extension/chromium/` | Chrome 111+, Edge, Opera, Brave, Vivaldi, Arc | `chrome://extensions` (or `edge://extensions`, `opera://extensions`, `brave://extensions`) → Developer mode → Load unpacked                               |
| `dist/extension/firefox/`  | Firefox 128+, Firefox for Android 128+        | `about:debugging` → This Firefox → Load Temporary Add-on → `manifest.json`                                                                                |
| `dist/extension/safari/`   | Safari 16.4+ on macOS, iOS, iPadOS            | On a Mac: `xcrun safari-web-extension-packager dist/extension/safari`, then run the app. Otherwise upload the zip to App Store Connect and use TestFlight |

Store listings, privacy answers and pictures for every store are in [`store/`](store/README.md). The privacy policy is [`PRIVACY.md`](PRIVACY.md).

`remix.js` runs as the page, so the build wraps it in one function with haxcms-nodejs's `hax-site-check.js` and this repo's `src/site/open-in-hax.js`, taken unchanged. Each rule then has one copy, and nothing is added to the page's globals. If either file changes shape, the build stops and says so.

- `npm test` runs `test/extension.test.mjs`: the extension in Chrome against fixture HAX sites and the real Make. It covers the offer, the handoff, the saved copy and its lineage, the licenses not offered, non-HAX pages, hiding, Check this page, and axe on the popup.
- `npm run test:engines` runs `test/engines/remix.test.mjs`: the page-side script in Firefox and WebKit, against a stand-in Make that records the offer and the zip.

## Files

- `manifest.json`: the shared manifest. The build adds the Chrome background (`service_worker`, Chrome 111+) and the Firefox background (`scripts`, gecko id, Firefox 128+).
- `remix.js`: runs as the page. It inspects the site, checks the license, packs the zip, builds the lineage and runs the handoff.
- `content.js`: the card, in a closed shadow root, in the extension's isolated world. It looks for the HAX tag itself, and only on a HAX page asks for `remix.js`, so nothing else of the extension runs as any other page.
- `background.js`: registers `content.js` while _Find HAX sites as I browse_ is granted, puts `remix.js` into HAX pages (`scripting.executeScript`, world `MAIN`, which every engine supports; a registered script in world `MAIN` is not supported in Safari), runs _Check this page_, and sets the toolbar badge.
- `popup.html`, `popup.js`, `popup.css`: the toolbar popup.
- `_locales/en/messages.json`: every string shown.
