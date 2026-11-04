// Builds public/geo/india.json: a simplified outline of India's official boundary for the S-13 hero.
//
// Source: DataMeet "india-soi.geojson", dissolved from the Survey of India / Census 2011 official boundary
// shapefiles (https://github.com/datameet/maps/tree/master/Country, licence CC BY-SA 2.5 IN / ODbL).
// Natural Earth is deliberately NOT used (handoff.md §7 Open 1: its India outline differs from the official
// boundary in the north). The derived file keeps the source attribution and licence in its properties.
//
// Usage: npm run gen:geo -w apps/web   (downloads once into apps/web/.cache/geo, which is gitignored)
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_URL = 'https://raw.githubusercontent.com/datameet/maps/master/Country/india-soi.geojson';
const CACHE = join(ROOT, '.cache', 'geo', 'india-soi.geojson');
const OUT = join(ROOT, 'public', 'geo', 'india.json');
// Simplification tolerance in degrees (Douglas–Peucker). 0.035° ≈ 3.9 km: invisible at hero scale.
const TOLERANCE = Number(process.env.GEO_TOLERANCE ?? 0.035);
// Keep island polygons whose ring spans at least this many degrees² of bbox area (Andamans, larger islands).
const MIN_BBOX_AREA = Number(process.env.GEO_MIN_AREA ?? 0.05);

async function source() {
  try {
    await stat(CACHE);
  } catch {
    await mkdir(dirname(CACHE), { recursive: true });
    const res = await fetch(SRC_URL);
    if (!res.ok) throw new Error(`Download failed: ${res.status} ${SRC_URL}`);
    await writeFile(CACHE, Buffer.from(await res.arrayBuffer()));
  }
  return JSON.parse(await readFile(CACHE, 'utf8'));
}

function perpDist([x, y], [x1, y1], [x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = dx * dx + dy * dy;
  if (len === 0) return Math.hypot(x - x1, y - y1);
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

// Iterative Douglas–Peucker (rings have tens of thousands of points; recursion would overflow).
function simplify(points, tol) {
  if (points.length < 4) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = perpDist(points[i], points[a], points[b]);
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (max > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const bboxArea = (ring) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return (maxX - minX) * (maxY - minY);
};

const geo = await source();
const polygons = [];
for (const f of geo.features ?? [geo]) {
  const g = f.geometry;
  if (g.type === 'Polygon') polygons.push(g.coordinates);
  else if (g.type === 'MultiPolygon') polygons.push(...g.coordinates);
}
// Outer rings only: holes in a dissolved boundary are slivers, and the hero extrudes solid land.
const rings = polygons
  .map((p) => p[0])
  .filter((r) => bboxArea(r) >= MIN_BBOX_AREA)
  .sort((a, b) => bboxArea(b) - bboxArea(a))
  .map((r) => {
    // Drop the duplicated closing point; the hero closes the shape itself.
    const open = r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1] ? r.slice(0, -1) : r;
    return simplify(open, TOLERANCE).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
  })
  .filter((r) => r.length >= 4);

const out = {
  type: 'Feature',
  properties: {
    name: 'India',
    boundary: 'Official boundary of India as per the Survey of India',
    source: 'DataMeet india-soi.geojson (dissolved Survey of India / Census 2011 boundaries)',
    source_url: 'https://github.com/datameet/maps/blob/master/Country/india-soi.geojson',
    attribution: 'India boundary: Survey of India via DataMeet India community (datameet.org)',
    license: 'CC BY-SA 2.5 IN / ODbL (as stated by the source); this derived, simplified file is shared under the same terms',
    derived: `Outer rings with bbox ≥ ${MIN_BBOX_AREA} deg², Douglas–Peucker ${TOLERANCE}°, 3-decimal coordinates; mainland first`,
  },
  geometry: { type: 'MultiPolygon', coordinates: rings.map((r) => [r]) },
};
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(out));
const kb = (Buffer.byteLength(JSON.stringify(out)) / 1024).toFixed(1);
console.log(`india.json: ${rings.length} rings, ${rings.reduce((n, r) => n + r.length, 0)} points, ${kb} KB`);
