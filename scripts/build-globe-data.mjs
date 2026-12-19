// Regenerates src/scripts/globe/geo.json for the visitor globe:
//   land:      evenly spaced dots (lat, lon) that fall on land
//   countries: ISO alpha-2 code → [lat, lon] marker position
// Map data: Natural Earth via world-atlas (public domain).
// Usage: node scripts/build-globe-data.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature } from 'topojson-client';
import { geoContains, geoCentroid, geoArea } from 'd3-geo';
import countries from 'i18n-iso-countries';

const require = createRequire(import.meta.url);
const read = (name) => JSON.parse(readFileSync(require.resolve(`world-atlas/${name}`), 'utf8'));

// Land dots on a Fibonacci sphere.
const SAMPLES = 16000;
const land = feature(read('land-110m.json'), read('land-110m.json').objects.land);
const golden = Math.PI * (3 - Math.sqrt(5));
const dots = [];
for (let i = 0; i < SAMPLES; i++) {
  const y = 1 - (2 * (i + 0.5)) / SAMPLES;
  const lat = (Math.asin(y) * 180) / Math.PI;
  let lon = (((i * golden) * 180) / Math.PI) % 360;
  if (lon > 180) lon -= 360;
  if (lat < -60) continue; // skip Antarctica
  if (geoContains(land, [lon, lat])) dots.push(+lat.toFixed(1), +lon.toFixed(1));
}

// Country marker positions: centroid of each country's largest polygon.
const topo = read('countries-50m.json');
const centroids = {};
const bestArea = {};
// geoArea is ~4π for a ring wound the "wrong" way; fold it back.
const area = (p) => Math.min(geoArea(p), 4 * Math.PI - geoArea(p));
for (const f of feature(topo, topo.objects.countries).features) {
  const code = countries.numericToAlpha2(String(f.id).padStart(3, '0'));
  if (!code) continue;
  let shape = f;
  if (f.geometry?.type === 'MultiPolygon') {
    const polys = f.geometry.coordinates.map((c) => ({ type: 'Polygon', coordinates: c }));
    shape = polys.reduce((a, b) => (area(b) > area(a) ? b : a));
  }
  // Some territories share their country's code (e.g. Ashmore Is. → AU): keep the biggest.
  if (bestArea[code] >= area(shape)) continue;
  bestArea[code] = area(shape);
  const [lon, lat] = geoCentroid(shape);
  centroids[code] = [+lat.toFixed(2), +lon.toFixed(2)];
}
// Small places missing from the 1:50m data.
Object.assign(centroids, {
  SG: centroids.SG ?? [1.35, 103.82],
  HK: centroids.HK ?? [22.32, 114.17],
  MO: centroids.MO ?? [22.2, 113.55],
  BH: centroids.BH ?? [26.07, 50.56],
  MT: centroids.MT ?? [35.9, 14.4],
});

const out = { land: dots, countries: centroids };
writeFileSync(new URL('../src/scripts/globe/geo.json', import.meta.url), JSON.stringify(out));
console.log(`${dots.length / 2} land dots, ${Object.keys(centroids).length} countries`);
