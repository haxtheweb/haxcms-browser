/**
 * The browser's notifications plugin (haxtheweb/issues#3172): a small alter
 * on haxcms-nodejs's notification content, for what is different here.
 *
 * haxcms-nodejs merges What's New and tips from every layer (app-hax's
 * build, its own coreConfig, the install's _config) and then runs each
 * registered alter. This one:
 * - hides what the browser doesn't have (notifications/hide.json: no git,
 *   so no Page history)
 * - adds tips about what only the browser has, one key-named file per
 *   feature, each only where the feature works (notifications/folder.json:
 *   saving to a folder needs showDirectoryPicker, Chromium only)
 *
 * Pictures for these tips live in the host page (src/site/tips/) and are
 * given as a path under the host's scope, so they work under a path (GitHub
 * Pages) and at the root of a domain alike.
 *
 * To change what the browser says: edit the JSON files. To cover a new
 * feature: add <feature>.json and a line in FEATURE_TIPS.
 */
const hide = require("./notifications/hide.json");
const folder = require("./notifications/folder.json");

/** tips by the feature they need; boot says which features this tab has */
const FEATURE_TIPS = { folder };

/** the host page's folder, from the mount HAXcms runs at (<scope>app/<session>/) */
function scopeOf(basePath) {
  const m = /^((?:\/[^/]+)*\/)app\/[^/]+\/$/.exec(String(basePath || ""));
  return m ? m[1] : "/";
}

/** a browser tip, its picture pointed at the host page's tips/ folder */
function hostTip(entry, scope) {
  const v = entry.visual;
  if (!v || v.mode !== "screenshot" || !v.file) {
    return entry;
  }
  const visual = { mode: v.mode, alt: v.alt, src: scope + "tips/" + v.file };
  return Object.assign({}, entry, { visual });
}

/**
 * The alter: content in, content out ({ types, releases, tips }).
 * @param {{basePath?: string, features?: object}} options
 */
function browserAlter(options) {
  const opts = options || {};
  const scope = scopeOf(opts.basePath);
  const features = opts.features || {};
  const hidden = new Set((hide.hide || []).map((h) => h.uuid));
  const keep = (list) =>
    (Array.isArray(list) ? list : []).filter((e) => e && !hidden.has(e.uuid));
  return function alter(content) {
    let tips = keep(content.tips);
    for (const name of Object.keys(FEATURE_TIPS)) {
      if (features[name]) {
        tips = tips.concat(
          (FEATURE_TIPS[name].tips || []).map((t) => hostTip(t, scope)),
        );
      }
    }
    return {
      types: content.types,
      releases: (Array.isArray(content.releases) ? content.releases : []).map(
        (r) => Object.assign({}, r, { items: keep(r.items) }),
      ),
      tips,
    };
  };
}

/**
 * Register with haxcms-nodejs; false when it has no alter hook (older
 * versions), and then nothing changes.
 */
function registerBrowserNotifications(notifications, options) {
  if (
    !notifications ||
    typeof notifications.registerNotificationAlter !== "function"
  ) {
    return false;
  }
  notifications.registerNotificationAlter("browser", browserAlter(options));
  return true;
}

module.exports = {
  browserAlter,
  registerBrowserNotifications,
  scopeOf,
  FEATURE_TIPS,
};
