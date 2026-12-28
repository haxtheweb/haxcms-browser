/**
 * What plugins say in other languages (haxtheweb/issues#3522).
 *
 * A plugin's translations are files in its folder: registries/locales/ (its
 * name, settings form, dashboard and Merlin entries, which haxcms-nodejs puts
 * in its answers when a request says ?lang=) and frontend/dist/locales/ (its
 * blocks' words). All languages together are bigger than the rest of the
 * snapshot, and a visit needs one at most, so the build leaves them out of it
 * and writes one file per language (scripts/build.mjs): plugin-text/locales/
 * plugins.<language>.json, { files: { path in the plugins folder: JSON } }.
 * The Worker fetches a language the first time something asks for it and puts
 * its files where haxcms-nodejs looks for them.
 *
 * INDEX is in the snapshot: { root, languages: { code: version } }. A
 * language not in it is never asked for, and one that cannot be had leaves
 * English and is tried again next time.
 */
const INDEX = "/haxcms-browser/plugin-languages.json";

/** A plugin's own file in another language, by address: .../assets/locales/<name>.<language>.json */
const LOCALE_ASSET =
  /\/plugins\/[a-z0-9-]+\/assets\/locales\/[^/?#]+\.([A-Za-z-]+)\.json$/;

function createPluginText({ fs, path, getLanguage, fetchJson }) {
  let index = null;
  const loading = new Map();

  function known() {
    if (index === null) {
      try {
        index = JSON.parse(fs.readFileSync(INDEX, "utf8"));
      } catch {
        index = { root: "", languages: {} };
      }
    }
    return new Map(Object.entries(index.languages));
  }

  /** The language whose files `lang` reads ("fr-CA" reads fr), or "" for English and one there is nothing for. */
  function codeOf(lang) {
    if (typeof lang !== "string" || lang === "" || lang.length > 35) {
      return "";
    }
    const found = getLanguage(lang) || getLanguage(lang.split(/[-_]/)[0]);
    const code = found ? found.locale || found.code : lang;
    return known().has(code) ? code : "";
  }

  async function put(code) {
    const pack = await fetchJson(
      "plugin-text/locales/plugins." + code + ".json?v=" + known().get(code),
    );
    for (const [file, words] of Object.entries(pack.files)) {
      const target = path.join(index.root, file);
      if (target.indexOf(index.root + "/") !== 0) {
        continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(words));
    }
  }

  /** Resolves once a language's files are in place, or cannot be; never rejects. */
  function load(lang) {
    const code = codeOf(lang);
    if (code === "") {
      return Promise.resolve();
    }
    if (!loading.has(code)) {
      loading.set(
        code,
        put(code).catch((e) => {
          loading.delete(code);
          console.warn(
            "[haxcms-browser] plugins stay in English: " +
              String((e && e.message) || e),
          );
        }),
      );
    }
    return loading.get(code);
  }

  /** What a request needs: the language it names, or the one of the plugin file it asks for. */
  function loadFor(target) {
    const [address, query] = String(target).split("?");
    if (address.indexOf("/plugins") === -1) {
      return Promise.resolve();
    }
    const asset = LOCALE_ASSET.exec(address);
    return load(
      asset ? asset[1] : new URLSearchParams(query || "").get("lang"),
    );
  }

  return { load, loadFor };
}

module.exports = { createPluginText, INDEX };
