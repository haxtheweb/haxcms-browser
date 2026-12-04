# AGENTS.md (browser-notifications)

## Purpose

haxcms-browser's own plugin: hide What's New entries and tips about features the browser lacks, add tips about what only the browser can do. The plugin platform's first plugin (haxtheweb/haxcms-plugins spec/10, browser first).

## Layout

- `plugin.yaml`: manifest (`targets: [browser]`, one hook).
- `data/hide.json`: entries to hide, each with `why`. `data/<feature>.json`: tips for one browser-only feature.
- `config/`: settings form and `settings.defaults.json`; real values are written by haxcms-browser at boot (`src/runtime/worker.cjs`).
- `src/nodejs/index.js`: the hook; `src/nodejs/lib/alter.js`: the logic as a plain function.
- `tests/cases/`: cases the spec harness runs (`node harness/run-cases.mjs <this folder>` in haxtheweb/haxcms-plugins); `test/browser-notifications.test.mjs` in haxcms-browser runs it through the real haxcms-nodejs.

## Rules

- Content changes are JSON edits in `data/`. Keep tips pointing at real parts of the browser's UI, with a screenshot of it in use.
- No `fs`, `process` or network of its own: everything comes through `ctx` (spec/14).
- Node only; the browser runs haxcms-nodejs.

## Diagnose

- `GET /system/api/v1/plugins` in the browser lists it with its status. Inactive with "runs on browser only" means it was loaded somewhere other than the browser, which is expected.
