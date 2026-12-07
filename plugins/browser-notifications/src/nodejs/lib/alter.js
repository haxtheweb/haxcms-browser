// What the plugin does, as a plain function of its inputs (spec/13 section 3:
// logic in plain modules the entry calls), so tests can call it directly.

const FEATURE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const FILE = /^[a-z0-9][a-z0-9-]*\.(webp|png|jpg|svg)$/;
const PATH = /^\/([A-Za-z0-9._~-]+\/)*$/;

/** a tip's picture, from the host page's tips/ folder */
function hostTip(entry, tipsPath) {
  const v = entry.visual;
  if (!v || v.mode !== "screenshot" || !FILE.test(String(v.file || ""))) {
    return entry;
  }
  return {
    ...entry,
    visual: { mode: v.mode, alt: v.alt, src: tipsPath + v.file },
  };
}

/**
 * What's New and tips for the browser.
 * @param {{types: object[], releases: object[], tips: object[]}} content
 * @param {{hide: {hide: {uuid: string}[]}, featureTips: Record<string, {tips: object[]}>,
 *   settings: {features?: object, tipsPath?: string}}} input
 * @returns {{types: object[], releases: object[], tips: object[]}}
 */
export function alter(content, input) {
  const hidden = new Set(
    ((input.hide && input.hide.hide) || []).map((h) => h.uuid),
  );
  const keep = (list) =>
    (Array.isArray(list) ? list : []).filter((e) => e && !hidden.has(e.uuid));
  const tipsPath = PATH.test(String(input.settings.tipsPath || ""))
    ? input.settings.tipsPath
    : "/tips/";
  let tips = keep(content.tips);
  for (const file of Object.values(input.featureTips || {})) {
    tips = tips.concat(
      ((file && file.tips) || []).map((t) => hostTip(t, tipsPath)),
    );
  }
  return {
    types: content.types,
    releases: (Array.isArray(content.releases) ? content.releases : []).map(
      (r) => ({
        ...r,
        items: keep(r.items),
      }),
    ),
    tips,
  };
}

/** the features this tab has (settings.features), as names safe to read data/<name>.json with */
export function features(settings) {
  const f = settings && settings.features;
  return f && typeof f === "object"
    ? Object.keys(f).filter((k) => f[k] === true && FEATURE.test(k))
    : [];
}
