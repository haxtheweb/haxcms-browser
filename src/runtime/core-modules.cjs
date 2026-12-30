/**
 * The code of the optional plugins this build ships (CORE in plugins.cjs), by
 * id, bundled: a Worker cannot import a file. haxcms-nodejs carries them in
 * its plugin spec copy, in optional-plugins/ (the spec's home for them) or
 * core-plugins/ (older copies, importers only). One this haxcms-nodejs does
 * not have is an empty module (scripts/build.mjs) and is skipped at boot.
 * Plugins with no code of their own (the media sources) are not here: their
 * folders are all there is to them.
 */
const bundled = (a, b) => (a && (a.default || a.contracts) ? a : b);

module.exports = {
  "import-frontmatter": bundled(
    require("haxcms-nodejs/lib/plugins/spec/optional-plugins/import-frontmatter/src/nodejs/index.js"),
    require("haxcms-nodejs/lib/plugins/spec/core-plugins/import-frontmatter/src/nodejs/index.js"),
  ),
  "import-source": bundled(
    require("haxcms-nodejs/lib/plugins/spec/optional-plugins/import-source/src/nodejs/index.js"),
    require("haxcms-nodejs/lib/plugins/spec/core-plugins/import-source/src/nodejs/index.js"),
  ),
  "importer-astro": bundled(
    require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-astro/src/nodejs/index.js"),
    require("haxcms-nodejs/lib/plugins/spec/core-plugins/importer-astro/src/nodejs/index.js"),
  ),
  "importer-cartridge": bundled(
    require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-cartridge/src/nodejs/index.js"),
    require("haxcms-nodejs/lib/plugins/spec/core-plugins/importer-cartridge/src/nodejs/index.js"),
  ),
  "importer-elmsln": bundled(
    require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-elmsln/src/nodejs/index.js"),
    require("haxcms-nodejs/lib/plugins/spec/core-plugins/importer-elmsln/src/nodejs/index.js"),
  ),
  "importer-grav": bundled(
    require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-grav/src/nodejs/index.js"),
    require("haxcms-nodejs/lib/plugins/spec/core-plugins/importer-grav/src/nodejs/index.js"),
  ),
  "importer-hugo": bundled(
    require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-hugo/src/nodejs/index.js"),
    require("haxcms-nodejs/lib/plugins/spec/core-plugins/importer-hugo/src/nodejs/index.js"),
  ),
  "importer-jekyll": bundled(
    require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-jekyll/src/nodejs/index.js"),
    require("haxcms-nodejs/lib/plugins/spec/core-plugins/importer-jekyll/src/nodejs/index.js"),
  ),
  "importer-moodle": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-moodle/src/nodejs/index.js"),
  "importer-notion-export": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-notion-export/src/nodejs/index.js"),
  "importer-wordpress": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/importer-wordpress/src/nodejs/index.js"),
  comments: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/comments/src/nodejs/index.js"),
  "compare-sites": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/compare-sites/src/nodejs/index.js"),
  events: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/events/src/nodejs/index.js"),
  "feed-remix": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/feed-remix/src/nodejs/index.js"),
  feeds: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/feeds/src/nodejs/index.js"),
  forms: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/forms/src/nodejs/index.js"),
  glossary: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/glossary/src/nodejs/index.js"),
  "google-analytics": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/google-analytics/src/nodejs/index.js"),
  log: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/log/src/nodejs/index.js"),
  "network-bar": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/network-bar/src/nodejs/index.js"),
  ora: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/ora/src/nodejs/index.js"),
  "page-feedback": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/page-feedback/src/nodejs/index.js"),
  pagespeed: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/pagespeed/src/nodejs/index.js"),
  pokeapi: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/pokeapi/src/nodejs/index.js"),
  "publish-scheduler": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/publish-scheduler/src/nodejs/index.js"),
  "quick-poll": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/quick-poll/src/nodejs/index.js"),
  quiz: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/quiz/src/nodejs/index.js"),
  "remix-button": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/remix-button/src/nodejs/index.js"),
  "site-announcement": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/site-announcement/src/nodejs/index.js"),
  "spam-guard": require("haxcms-nodejs/lib/plugins/spec/optional-plugins/spam-guard/src/nodejs/index.js"),
  views: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/views/src/nodejs/index.js"),
  webhooks: require("haxcms-nodejs/lib/plugins/spec/optional-plugins/webhooks/src/nodejs/index.js"),
};
