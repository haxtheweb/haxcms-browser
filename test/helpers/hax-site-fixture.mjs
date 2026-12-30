// Published HAX sites on their own origin, for the Remix in Make extension
// (haxtheweb/issues#3551): what a static copy of a HAXcms site serves
// (index.html with the HAXcms generator tag and a <base>, site.json, pages,
// files, the custom build and its public _config), under a few licenses,
// plus a page that is not HAX at all. Every request is recorded.
import http from "node:http";

// a lineage entry the course arrived with
export const ORIGINAL = {
  title: "Intro to the Web",
  source: "https://course.example.edu/intro-to-the-web/",
  author: { name: "Example University", url: "https://example.edu/" },
  license: {
    id: "CC-BY-SA-4.0",
    url: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
  modified: false,
  date: "2026-09-01",
};

// a 1x1 PNG
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function siteJson(license, title) {
  return {
    id: "fixture-" + license,
    title,
    author: "",
    description: "A course to remix",
    license,
    metadata: {
      author: { name: "Fixture Teacher" },
      site: { name: "fixture-course", updated: 1765000000 },
      theme: {
        element: "clean-one",
        path: "@haxtheweb/clean-one/clean-one.js",
      },
    },
    items: [
      {
        id: "item-1",
        title: "Welcome",
        slug: "welcome",
        location: "pages/welcome/index.html",
        parent: null,
        indent: 0,
        order: 0,
        metadata: { files: [{ url: "files/pixel.png" }] },
      },
      {
        id: "item-2",
        title: "Week 1",
        slug: "week-1",
        location: "pages/week-1/index.html",
        parent: null,
        indent: 0,
        order: 1,
        metadata: {
          // a file the site lists but no longer serves: left out
          files: [{ url: "files/missing.pdf" }],
        },
      },
    ],
  };
}

function indexHtml(base, title) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<base href="${base}">
<meta name="generator" content="HAXcms">
<title>${title}</title></head>
<body><haxcms-site-builder><p>${title}</p></haxcms-site-builder></body></html>`;
}

// site folder -> license; each served at /<folder>/
export const SITES = {
  course: ["by-sa", "Remixable course"],
  reserved: ["all-rights-reserved", "Reserved course"],
  nd: ["by-nd", "No derivatives course"],
  unlicensed: ["", "Unlicensed course"],
};

export async function startHaxSites() {
  const requests = [];
  const files = new Map();
  for (const [folder, [license, title]] of Object.entries(SITES)) {
    const base = "/" + folder + "/";
    files.set(base, ["text/html", indexHtml(base, title)]);
    files.set(base + "week-1", ["text/html", indexHtml(base, title)]);
    files.set(base + "site.json", [
      "application/json",
      JSON.stringify(siteJson(license, title)),
    ]);
    files.set(base + "pages/welcome/index.html", [
      "text/html",
      "<p>Welcome to the course</p><script>alert(1)</script>",
    ]);
    files.set(base + "pages/week-1/index.html", [
      "text/html",
      "<p>Week 1 readings</p>",
    ]);
    files.set(base + "files/pixel.png", ["image/png", PIXEL]);
    files.set(base + "custom/build/custom.es6.js", [
      "text/javascript",
      "export const fixture = 'custom build';",
    ]);
    files.set(base + "_config/entities/regions.json", [
      "application/json",
      JSON.stringify({
        items: [
          {
            id: "r-footer",
            title: "r-footer",
            order: 0,
            location: "regions/r-footer.html",
            metadata: {
              region: "footerPrimary",
              visibility: "everywhere",
              page: null,
            },
          },
        ],
      }),
    ]);
    files.set(base + "_config/regions/r-footer.html", [
      "text/html",
      "<p>Made with love</p>",
    ]);
    // an address Week 1 had before (haxtheweb/issues#3580)
    files.set(base + "_config/settings/redirects.json", [
      "application/json",
      JSON.stringify({
        redirects: [{ from: "first-week", item: "item-2", source: "auto" }],
      }),
    ]);
    files.set(base + "_config/lineage.json", [
      "application/json",
      JSON.stringify({ entries: [ORIGINAL] }),
    ]);
  }
  files.set("/plain/", [
    "text/html",
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Plain</title></head><body><p>Not HAX</p></body></html>',
  ]);
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://x").pathname;
    requests.push(req.method + " " + pathname);
    const found = files.get(pathname);
    if (!found) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("content-type", found[0]);
    res.end(found[1]);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: "http://127.0.0.1:" + server.address().port + "/",
    requests,
    close: () => server.close(),
  };
}
