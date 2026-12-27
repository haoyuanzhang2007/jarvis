/**
 * Rebuild the offline Natural Earth atlas from the official v5.1.2 GeoJSON
 * layers. This is an explicit maintainer task. No network during builds,
 * startup, page reads or place search. Public domain, see public/maps/NOTICE.
 *   node scripts/build-map-data.mjs /path/to/geojson
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("Pass the Natural Earth v5.1.2 geojson directory");
const hashes = {
  "10m_populated_places": "9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b",
  "50m_admin_0_boundary_lines_land": "2faac4f6b34386f3d21b6e018cf151f241f00e5c936d44dd17d7d9bfb147fa48",
  "50m_lakes": "d350b75978b26fe839b797c2c529b2fb8f47fb3983c03f4964e36d5df9378a52",
  "50m_land": "e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b",
};
function features(name) {
  const data = readFileSync(join(root, "ne_" + name + ".geojson"));
  if (createHash("sha256").update(data).digest("hex") !== hashes[name])
    throw new Error("Unexpected source for " + name);
  return JSON.parse(data.toString("utf8")).features;
}

const output = new URL("../public/maps/", import.meta.url);
mkdirSync(output, { recursive: true });
const save = (name, data) => writeFileSync(new URL(name, output), JSON.stringify(data) + "\n");
const cities = features("10m_populated_places").map(f => f.properties)
  .sort((a,b) => b.POP_MAX - a.POP_MAX)
  .map(p => {
    const label = p.NAME_EN || p.NAME;
    const alternate = [...new Set([p.NAME, p.NAMEASCII].filter(name => name && name !== label))].join(" ");
    return [label, p.NAME_ZH || "", p.ADM1NAME || "", p.ADM0NAME || "", p.LATITUDE, p.LONGITUDE, p.MIN_ZOOM, alternate];
  });
save("cities.json", cities);

// Project once and delta-encode in integer Web Mercator units. Rebuild paths
// lazily on the client. Keep polygon holes and +/-180 meridian edges intact.
const size = 1_000_000;
function path(coords) {
  let x = 0, y = 0;
  const result = [];
  for (const [lng, lat] of coords) {
    const phi = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180;
    const u = Math.round((lng + 180) * size / 360);
    const v = Math.round((1 - Math.asinh(Math.tan(phi)) / Math.PI) * size / 2);
    if (result.length && x === u && y === v) continue;
    result.push(u - x, v - y);
    x = u;
    y = v;
  }
  return result;
}
function shapes(name) {
  return features(name).flatMap(({ geometry: { type, coordinates } }) => {
    const parts = type.startsWith("Multi") ? coordinates : [coordinates];
    return parts.map(part => type.endsWith("Polygon") ? part.map(path) : [path(part)]);
  });
}
save("earth.json", {
  size, land: shapes("50m_land"), lakes: shapes("50m_lakes"),
  borders: shapes("50m_admin_0_boundary_lines_land"),
});
