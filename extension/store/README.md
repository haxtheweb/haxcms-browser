# Remix in Make: store listings

Everything each store asks for, ready to paste ([haxtheweb/issues#3551](https://github.com/haxtheweb/issues/issues/3551)). Build the packages with `npm run build:extension`. CI also uploads them with every build.

| Browser                                      | Package                                | Where it goes                                                                                                                                   |
| -------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome, Brave, Vivaldi, Arc                  | `remix-in-make-chromium-<version>.zip` | [Chrome Web Store](https://chrome.google.com/webstore/devconsole). Brave, Vivaldi and Arc install from it, so they need no listing of their own |
| Microsoft Edge                               | the same Chromium package              | [Edge Add-ons, Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/)                                                          |
| Opera                                        | the same Chromium package              | [Opera add-ons](https://addons.opera.com/developer/). Opera can also install from the Chrome Web Store                                          |
| Firefox (desktop and Android)                | `remix-in-make-firefox-<version>.zip`  | [addons.mozilla.org](https://addons.mozilla.org/developers/)                                                                                    |
| Safari (macOS, iOS, iPadOS, visionOS)        | `remix-in-make-safari-<version>.zip`   | App Store Connect → Safari Web Extension Packager, then TestFlight and the App Store                                                            |
| Source, for reviewers who rebuild `remix.js` | `remix-in-make-source-<version>.zip`   | AMO's "source code" upload and Opera's review notes                                                                                             |

Pictures are in [`images/`](images/), taken from the real extension, a real HAX site and Make by `scripts/extension-store-assets.mjs`. Run it again after the card, the popup or Make changes.

## Shared text

**Name:** Remix in Make

**Summary** (132 characters or fewer, also the manifest description):

> Finds HAX sites whose license allows remixing and sends a copy to Make (browser.hax.cloud), where you can change it.

**Description:**

> Found an open course or site built with HAX that you'd like to make your own? Remix in Make gives you a copy in one click.
>
> On a HAX site whose license allows changed copies (Creative Commons BY, BY-SA, BY-NC or BY-NC-SA, CC0, the public domain or an open software license), a small card offers Remix in Make. Press it and Make (browser.hax.cloud) opens with the site. Make asks you first, then gives you your own copy to cut down, rewrite and publish. Everything stays in your browser.
>
> Your copy keeps the credit: who made the site, its license and where it came from travel with it, and Make shows them before you accept. Sites marked NoDerivatives or all rights reserved, or with no license, are never offered.
>
> • Works on any published HAX site, wherever it is hosted.
> • Nothing runs on a page until you ask: press the toolbar button and Check this page, or turn on "Find HAX sites as I browse".
> • No accounts, no tracking, no analytics. The site goes only to the Make tab you open.
> • Self-hosting Make? Point the extension at your own address in its settings.
>
> Remix in Make is free and open source, from the HAXTheWeb project: https://github.com/haxtheweb/haxcms-browser

**Category:** Education (Chrome Web Store, Edge, Opera, AMO, App Store). Productivity is the second choice where a store takes two.

**Language:** English (all text is in `_locales/en/messages.json`, ready for more).

**Website:** https://haxtheweb.org

**Support:** https://github.com/haxtheweb/issues/issues

**Privacy policy:** https://github.com/haxtheweb/haxcms-browser/blob/main/extension/PRIVACY.md

**Site for reviewers to try it on:** https://learn.hax.cloud (Learn HAX, CC BY-SA). Other remixable HAX sites to name: https://haxtheweb.org, https://lab.hax.cloud and https://btopro.com, all CC BY-SA.

**Cost:** free, no in-app purchases.

## Permissions, with why (for every store's review)

| Permission                                                            | Why                                                                                                                                                                                      |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`                                                           | When the person presses the toolbar button and Check this page, read that one page to see if it is a HAX site, and show the offer there.                                                 |
| `scripting`                                                           | Put the offer card and the page-side script into that page: into a page the person checked, or a HAX page found while "Find HAX sites as I browse" is on.                                |
| `storage`                                                             | Keep two settings on this computer: the Make address, if the person changes it, and the sites where they hid the offer.                                                                  |
| Optional host access, `http://*/*` and `https://*/*` (off by default) | Only after the person turns on "Find HAX sites as I browse": check each page for the HAX generator tag so the offer appears without a click. Pages that aren't HAX are not read further. |

**Remote code:** none. Every script is in the package and nothing is minified. `remix.js` is built by joining three readable files: `extension/remix.js`, Make's `open-in-hax.js` and HAXcms's `hax-site-check.js`. The source package and its `BUILD.md` rebuild it byte for byte.

## Chrome Web Store

- **Store listing:** shared name, summary and description, category Education.
  - Screenshots `web-1-offer.png`, `web-2-make-asks.png`, `web-3-your-copy.png`, `web-4-dark.png`, `web-5-settings.png` (1280x800).
  - Small promo tile `promo-small.png` (440x280); marquee `promo-marquee.png` (1400x560).
- **Privacy practices:**
  - **Single purpose:** "Send a copy of a HAX website whose license allows remixing to Make (browser.hax.cloud), so the person can make their own version of it."
  - **Permission justifications:** the table above.
  - **Remote code:** "No, I am not using remote code."
  - **Data usage:** collects none of the listed kinds of user data. Certify that data is not sold, not used for unrelated purposes and not used for creditworthiness.
  - **Privacy policy:** the URL above.
- **Distribution:** public, all regions.
- **Account:** a Chrome Web Store developer account (one-time registration fee).

## Microsoft Edge Add-ons

Upload the Chromium package unchanged.

- **Properties:** category Education, privacy policy URL, website and support URLs above.
- **Personal information:** "No", this extension doesn't access, collect or transmit personal information.
- **Store listing:** the shared description, the five `web-*.png` screenshots, small promo tile `promo-small.png` and large promo tile `promo-marquee.png`.
- **Notes for certification:** "Open https://learn.hax.cloud (Learn HAX, a HAX site licensed CC BY-SA; https://btopro.com works too), press the toolbar button, then Check this page, then Remix in Make on the page, then Allow and open it in Make."

## Opera add-ons

Upload the Chromium package, and give the source package link or attach it in the review notes. Opera reviews readable code: nothing here is minified, and `remix.js` is the joined files above.

- **Category:** Education, or Productivity if Opera's list has no Education.
- **Screenshots:** `web-1` to `web-3`.
- **Icon:** the 128px one in the package.
- **Review notes:** the same steps as Edge.

## Firefox (addons.mozilla.org)

- **Package:** the Firefox package, compatible with Firefox and Firefox for Android (128 and later).
- **Source code:** "Yes": upload `remix-in-make-source-<version>.zip` (`remix.js` is joined; its `BUILD.md` says how to rebuild it).
- **Summary:** the shared summary (250-character limit). **Description:** the shared description.
- **Categories:** the closest of AMO's categories for Firefox and for Android ("Other" when none fits), plus the tags `education`, `remix`, `open educational resources`, `creative commons`.
- **Privacy policy:** paste PRIVACY.md. **Data collection:** none (the manifest says `data_collection_permissions: { required: ["none"] }`).
- **Screenshots:** `web-1` to `web-5`.
- **Notes to reviewer:** the Edge steps.
- **License:** Apache-2.0 (the repository's).

## Safari (App Store)

Needs an Apple Developer Program membership (yearly fee). No Mac is needed: App Store Connect's Safari Web Extension Packager builds the app from the ZIP.

1. **App Store Connect → Apps → +, New App.** Platforms macOS and iOS; name "Remix in Make"; bundle ID `cloud.hax.remix-in-make`; SKU `remix-in-make`.
2. **Users and Access → Xcode Cloud → Safari Web Extension Packager → Upload**: `remix-in-make-safari-<version>.zip`. Review any compatibility exceptions it reports.
3. **TestFlight** before review (see "Check before submitting").
4. **App information:**
   - Subtitle (30 characters): "Copy open HAX sites to Make"
   - Promotional text (170): "Found an open HAX course you'd like to make your own? One click gives you a copy in Make, with credit to where it came from."
   - Description: the shared description.
   - Keywords (100): `remix,open education,OER,creative commons,HAX,website,course,copy,license,teacher`
   - Support URL and privacy policy URL as above; copyright "The Pennsylvania State University"; category Education, secondary Productivity; price Free.
5. **App Privacy:** "Data Not Collected".
6. **Age rating:** answer "None" throughout (no user content of its own, no web browsing of its own).
7. **Screenshots:** Mac `mac-1` to `mac-3` (2880x1800); iPhone 6.9" `iphone-1` to `iphone-3` (1320x2868); iPad 13" `ipad-1` to `ipad-3` (2064x2752). All JPEG, no transparency.
8. **Review notes:** "Turn the extension on in Safari Settings → Extensions and allow it on websites. Open https://learn.hax.cloud (or https://btopro.com), tap the Remix in Make toolbar item, then Check this page, then Remix in Make on the page, then Allow and open it in Make."

### Check before submitting (Safari)

This build was not run in Safari while it was made: the CI and test machines have no Mac or iPhone. The page-side script is tested in WebKit (`npm run test:engines`), and Safari is documented to support everything the extension uses from 16.4: `scripting.executeScript` in world `MAIN`, `scripting.registerContentScripts`, and the `service_worker` background. In TestFlight, check:

- **On a Mac:** the card appears after Check this page, Remix in Make opens Make, and the copy arrives.
- **"Find HAX sites as I browse":** Safari asks for website access its own way; check that turning it on makes the card appear by itself.
- **On iPhone and iPad:** the card fits, and Make opens in a new tab.
