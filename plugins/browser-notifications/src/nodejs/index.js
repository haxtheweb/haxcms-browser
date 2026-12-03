// haxcms-browser's own plugin: What's New and tips for HAXcms in the browser
// (haxtheweb/issues#3172, haxtheweb/haxcms-plugins spec/15).
import { alter, features } from "./lib/alter.js";

export default {
  hooks: {
    /**
     * Implements hook announcements.after.read.
     *
     * Hides What's New entries and tips about features the browser does not have (data/hide.json: no git, so no
     * Page history), and adds tips about features only this tab has, each only where boot says it works
     * (data/<feature>.json for each true value in settings.features, such as folder).
     *
     * @param {object} ctx  ctx.subject: { types, releases, tips } merged from every layer; ctx.settings: { features,
     *   tipsPath }, written by haxcms-browser at boot.
     * @returns {object}  the content with entries hidden and added; core checks the additions again.
     */
    "announcements.after.read": async (ctx) => {
      const read = async (file) =>
        JSON.parse(await ctx.package.read(`data/${file}`));
      const featureTips = {};
      for (const name of features(ctx.settings)) {
        featureTips[name] = await read(`${name}.json`);
      }
      return alter(ctx.subject, {
        hide: await read("hide.json"),
        featureTips,
        settings: ctx.settings,
      });
    },
  },
};
