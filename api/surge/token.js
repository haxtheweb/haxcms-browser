/**
 * /api/surge/token: gone. Copies of the page from before Surge became a
 * Waypoint called it to turn a Surge password into a token. Surge is now reached only through the bridge
 * (api/waypoints/surge.js). This stub tells those copies to reload: it
 * answers every method the same way, reads no body and takes no password
 * or token.
 */
const { sendJson } = require("../_lib/broker.js");

module.exports = function surgeTokenGone(req, res) {
  sendJson(res, 410, {
    error: "This copy of HAX is out of date. Reload it to launch to Surge.",
  });
};
