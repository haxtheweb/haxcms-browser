/**
 * The status light in the bar, drawn with the DDD indicator contract
 * (@haxtheweb/d-d-d/lib/DDDIndicator.js; PRAW rule
 * 336aa15d-fa60-4313-9dad-414f97ba383b, haxtheweb/issues#3437).
 *
 * shell.js keeps owning the state: it sets data-state on #dot ("" while
 * HAXcms starts, "ready" when it runs, "error" when it could not start or a
 * save failed) and the words in #status. This draws the matching badge:
 *
 *   ""      working  an arc     HAXcms is starting
 *   ready   online   a dot      HAXcms is running
 *   error   fix      a ! badge  something needs you
 *
 * The words beside it always say the state too, so the badge is decoration
 * (aria-hidden). It beats once when the state gets worse, never when it gets
 * better. The bar is Coaly gray in every scheme, so the light uses the dark
 * fills and a ring in the bar's colour (shell.css, .bar-status).
 *
 * The indicator comes from the same HAX build the editor and the network bar
 * use. A build without it keeps the plain dot shell.css draws, in the same
 * colours.
 */
const BUILD = "./public/build/es6/node_modules/";
const STATE = {
  "": { state: "working" },
  ready: { state: "online" },
  error: { state: "fix" },
};
const RANK = { "": 0, ready: 0, error: 1 };

async function startIndicator() {
  const dot = globalThis.document.getElementById("dot");
  if (!dot) {
    return;
  }
  let indicator = null;
  let lit = null;
  let motion = null;
  try {
    [indicator, lit, motion] = await Promise.all([
      import(BUILD + "@haxtheweb/d-d-d/lib/DDDIndicator.js"),
      import(BUILD + "lit/index.js"),
      import(BUILD + "@haxtheweb/d-d-d/lib/DDDMotion.js"),
    ]);
  } catch (e) {
    // an older build: the plain dot stays
    return;
  }
  if (!indicator || typeof indicator.renderDDDIndicator !== "function") {
    return;
  }
  const sheets = [];
  const add = (style) => {
    if (style && style.styleSheet) {
      sheets.push(style.styleSheet);
    }
  };
  (indicator.DDDIndicatorStyles || []).forEach(add);
  add(motion && motion.DDDMotionIconStyles);
  const doc = globalThis.document;
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, ...sheets];
  dot.classList.add("has-indicator");

  let last = dot.dataset.state || "";
  let beatTimer = null;
  const draw = (beat) => {
    const key = Object.prototype.hasOwnProperty.call(STATE, last) ? last : "";
    const opts = Object.assign({}, STATE[key]);
    opts.part = beat ? "ddd-motion-beat ddd-motion-play" : "";
    lit.render(indicator.renderDDDIndicator(opts), dot);
  };
  draw(false);
  new MutationObserver(() => {
    const next = dot.dataset.state || "";
    if (next === last) {
      return;
    }
    const worse = (RANK[next] || 0) > (RANK[last] || 0);
    last = next;
    draw(worse);
    if (worse) {
      clearTimeout(beatTimer);
      beatTimer = setTimeout(() => draw(false), 1000);
    }
  }).observe(dot, { attributes: true, attributeFilter: ["data-state"] });
}

startIndicator();
