# Remix in Make: privacy policy

Remix in Make is a browser extension from the HAXTheWeb project ([haxtheweb](https://github.com/haxtheweb)). This policy covers every build of it: Chrome, Edge, Opera, Brave and other Chromium browsers, Firefox and Safari.

## What it collects

Nothing. The extension has no analytics, no tracking, no accounts and no server of its own, and it loads no code from the web.

## What it reads, and when

- **Pages you check or, if you turn it on, pages you visit.** It looks for the tag a HAX site puts in its page (`<meta name="generator" content="HAXcms">`). On any other page it stops there and reads nothing more.
- **On a HAX site**, it reads the site's `site.json` from that same site, to learn its title and license.
- **When you press Remix in Make**, it reads the site's pages and files from that same site, the way your browser already can when you visit it.

## Where anything goes

Only to the Make tab that opens when you press **Remix in Make**. That is [browser.hax.cloud](https://browser.hax.cloud/), or the Make address you set in the extension. The site goes from the site's tab to the Make tab inside your browser. Make asks you before it takes it, and keeps your copy in your browser or a folder on your computer. Make itself does not send your sites anywhere unless you choose to publish one.

## What it keeps

In your browser's extension storage, on your computer only:

- the Make address you set, if you set one;
- the sites where you hid the offer.

Removing the extension removes both.

## Permissions

- **activeTab** and **scripting**: check the page you're on when you press the toolbar button, and show the offer there.
- **storage**: keep the two settings above.
- **Access to the sites you visit** (optional, off until you turn on "Find HAX sites as I browse"): look for the HAX tag on each page, so the offer appears on its own.

## Contact

Questions and problems: [github.com/haxtheweb/issues](https://github.com/haxtheweb/issues/issues). The source is open: [github.com/haxtheweb/haxcms-browser](https://github.com/haxtheweb/haxcms-browser/tree/main/extension).
