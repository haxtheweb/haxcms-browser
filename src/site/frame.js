/**
 * Runs in the wrapper the service worker puts around a HAXcms page opened in
 * its own tab, and in the host page: keeps the tab's title and address in
 * step with the page inside the frame, so the tab reads like the page it
 * shows and a reload comes back to the same place, and saves files HAXcms
 * offers for download from the session (see Downloads below).
 */
(function () {
  "use strict";

  const frame = document.getElementById("app");
  const wrapper = globalThis.location.pathname.indexOf("/app/") !== -1;

  function sync() {
    let inner;
    try {
      inner = frame.contentWindow.location;
      if (inner.origin !== globalThis.location.origin) {
        return;
      }
    } catch (e) {
      return; // the frame is showing another site
    }
    const title = frame.contentDocument && frame.contentDocument.title;
    if (title && document.title !== title) {
      document.title = title;
    }
    // only the wrapper shares its address with the page it frames
    if (
      wrapper &&
      inner.href !== globalThis.location.href &&
      inner.pathname.indexOf("/app/") !== -1
    ) {
      globalThis.history.replaceState(null, "", inner.href);
    }
  }

  // Downloads (haxtheweb/issues#3458). HAXcms saves a file by clicking an
  // <a download> (Download site, a site's skeleton). Chrome sends that
  // request straight to the network without asking the service worker, so
  // a file HAXcms made in this tab would come back as a 404 ("No file").
  // A download link to an address in the frame's own session is fetched
  // here instead, which the service worker does answer, and saved from the
  // bytes. Links anywhere else are left to the browser.
  const MOUNT = /^(.*\/app\/[a-z0-9]{6,32}\/)/;
  function downloadLink(event) {
    const route = event.composedPath ? event.composedPath() : [event.target];
    for (const node of route) {
      if (
        node &&
        node.tagName === "A" &&
        node.hasAttribute("download") &&
        node.href
      ) {
        return node;
      }
    }
    return null;
  }
  function onClick(event) {
    const link = downloadLink(event);
    if (!link || event.defaultPrevented) {
      return;
    }
    let inner;
    let target;
    try {
      inner = frame.contentWindow.location;
      target = new URL(link.href, inner.href);
    } catch (e) {
      return;
    }
    const mount = MOUNT.exec(inner.pathname);
    if (
      !mount ||
      target.origin !== globalThis.location.origin ||
      target.pathname.indexOf(mount[1]) !== 0
    ) {
      return;
    }
    event.preventDefault();
    const name =
      link.getAttribute("download") ||
      decodeURIComponent(target.pathname.split("/").pop() || "download");
    // from the frame, so the service worker sees a page in the session
    frame.contentWindow
      .fetch(target.href, { credentials: "same-origin" })
      .then((response) => {
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        return response.blob();
      })
      .then((blob) => {
        const address = URL.createObjectURL(blob);
        const save = document.createElement("a");
        save.href = address;
        save.download = name;
        save.hidden = true;
        document.body.appendChild(save);
        save.click();
        save.remove();
        // long enough for the browser to start reading it
        setTimeout(() => URL.revokeObjectURL(address), 60000);
      })
      .catch((error) => {
        console.error("[haxcms-browser] download " + target.pathname, error);
      });
  }
  function watchDownloads() {
    try {
      frame.contentDocument.addEventListener("click", onClick, true);
    } catch (e) {
      // the frame is showing another site
    }
  }

  frame.addEventListener("load", sync);
  frame.addEventListener("load", watchDownloads);
  watchDownloads();
  setInterval(sync, 1000);
})();
