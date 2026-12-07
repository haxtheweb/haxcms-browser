# What's New in the browser (`browser-notifications`)

haxcms-browser's own plugin. HAXcms in the browser is haxcms-nodejs in a Worker, and it can't do everything a server can, while it can do a few things a server can't. This plugin makes What's New and the tip pool say so:

- **Hides** entries about features the browser doesn't have, listed in `data/hide.json` with the reason. There's no git here, so the Page history tip goes.
- **Adds** tips about features only this tab has, one file per feature (`data/<feature>.json`). Each one shows only where haxcms-browser says the feature works: `data/folder.json` ("Keep your sites in a folder on your computer") needs a browser that can pick a folder (Chrome, Edge).

It ships in the browser build only, is locked on by haxcms-browser's deployment config, and has `targets: [browser]`, so any other HAXcms leaves it inactive.

## Settings

Defaults in `config/settings.defaults.json`; haxcms-browser writes the real values at every boot (`_config/plugins/config/browser-notifications.json`), not a person:

| Setting    |                                                                       |
| ---------- | --------------------------------------------------------------------- |
| `features` | `{ folder: true }` when this tab can pick a folder                    |
| `tipsPath` | the host page's `tips/` folder, under the path the app is served from |

## What it implements

|                                 |                                                                                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| hook `announcements.after.read` | hides `data/hide.json`'s entries and adds `data/<feature>.json`'s tips for each feature in `settings.features`, with pictures from `tipsPath` |

## Changing what the browser says

- Hide another entry: add its uuid (and why) to `data/hide.json`.
- Tip about a new browser-only feature: add `data/<feature>.json` (the What's New pipeline's tip format, with a `capture` recipe), have haxcms-browser's boot set `features.<feature>`, take the picture with `npm run capture:tips`, and list it in `HOST_FILES` in `src/site/sw.js`.
