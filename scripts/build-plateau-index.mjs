#!/usr/bin/env node
/**
 * Builds public/data/plateau-index.json — a compact coverage index of MLIT PLATEAU building
 * 3D Tiles (keyless, CORS `*`, hosted on assets.cms.plateau.reearth.io).
 *
 * The full PLATEAU data catalog is ~10 MB, far too heavy to fetch at runtime, so this script:
 *  1. downloads the catalog once,
 *  2. keeps one building tileset per city/ward (prefers LOD2 without textures — we relight the
 *     geometry ourselves, so textures are wasted bytes — then LOD1, then textured LOD2),
 *  3. Range-fetches the head of every tileset.json to read the root bounding region,
 *  4. writes [name, url, west, south, east, north] rows (degrees) so the app can find the
 *     tilesets covering an observer with a cheap bbox test.
 *
 * Usage: node scripts/build-plateau-index.mjs
 */
import { writeFileSync } from 'node:fs';

const CATALOG = 'https://api.plateau.reearth.io/datacatalog/plateau-datasets';
const OUT = 'public/data/plateau-index.json';
const RAD2DEG = 180 / Math.PI;

const res = await fetch(CATALOG);
if (!res.ok) throw new Error(`catalog HTTP ${res.status}`);
const { datasets } = await res.json();
const bldg = datasets.filter((d) => d.type_en === 'bldg' && d.format === '3D Tiles' && d.url?.endsWith('tileset.json'));

const rank = (d) => {
  const lod = Number(d.lod);
  const textured = d.texture === true || d.texture === 'true';
  if (lod === 2 && !textured) return 0;
  if (lod === 1) return 1;
  if (lod === 2) return 2;
  return 3;
};
const byArea = new Map();
for (const d of bldg) {
  const key = d.ward_code || d.city_code;
  const prev = byArea.get(key);
  if (!prev || rank(d) < rank(prev) || (rank(d) === rank(prev) && (d.year ?? 0) > (prev.year ?? 0))) {
    byArea.set(key, d);
  }
}
const picks = [...byArea.values()];
console.log(`catalog: ${bldg.length} building tilesets -> ${picks.length} areas`);

async function rootRegion(url) {
  for (const bytes of [16384, 131072, 0]) {
    const r = await fetch(url, bytes ? { headers: { Range: `bytes=0-${bytes - 1}` } } : undefined);
    if (!r.ok && r.status !== 206) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    const at = text.indexOf('"root"');
    if (at < 0) continue;
    const m = /"region"\s*:\s*\[([^\]]+)\]/.exec(text.slice(at));
    if (!m) continue;
    const v = m[1].split(',').map(Number);
    if (v.length >= 4 && v.every(Number.isFinite)) return v;
  }
  throw new Error('root region not found');
}

const rows = [];
let next = 0;
let failed = 0;
async function worker() {
  while (next < picks.length) {
    const d = picks[next++];
    try {
      const [w, s, e, n] = await rootRegion(d.url);
      const round = (x) => Math.round(x * RAD2DEG * 1e5) / 1e5;
      const name = [d.pref, d.city, d.ward].filter(Boolean).join(' ');
      rows.push([name, d.url, round(w), round(s), round(e), round(n), Number(d.lod) || 1]);
    } catch (err) {
      failed++;
      console.warn(`skip ${d.id}: ${err.message}`);
    }
  }
}
await Promise.all(Array.from({ length: 12 }, worker));
rows.sort((a, b) => a[0].localeCompare(b[0], 'ja'));

writeFileSync(
  OUT,
  JSON.stringify({
    source: 'MLIT PLATEAU (https://www.mlit.go.jp/plateau/) via api.plateau.reearth.io datacatalog',
    license: 'PLATEAU open data — CC BY 4.0 compatible (出典: 国土交通省 Project PLATEAU)',
    generated: new Date().toISOString().slice(0, 10),
    columns: ['name', 'tilesetUrl', 'westDeg', 'southDeg', 'eastDeg', 'northDeg', 'lod'],
    rows
  })
);
console.log(`wrote ${OUT}: ${rows.length} tilesets (${failed} failed)`);
