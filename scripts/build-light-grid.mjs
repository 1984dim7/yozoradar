#!/usr/bin/env node
/**
 * Builds public/data/viirs_lights_0p1.png — a compact quantized global night-lights grid
 * (3600 x 1800, 0.1 deg equirectangular, 8-bit grayscale) derived from NASA's VIIRS
 * Black Marble 2016 composite served by NASA GIBS (public domain, keyless, CORS-enabled).
 *
 * Usage:
 *   node scripts/build-light-grid.mjs            # fetches 4 quadrants (7200x3600) from GIBS
 *   node scripts/build-light-grid.mjs a.png ...  # or re-use previously downloaded quadrant PNGs (NW, NE, SW, SE)
 *
 * Encoding: v = 255 * log10(1 + 999 * rad) / 3, where rad in [0,1] is background-removed relative
 * upward radiance. Decoders recover rad = (10^(3v/255) - 1) / 999.
 * No dependencies beyond Node's built-in zlib.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { decodePng, encodeGrayPng } from './png-lite.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'public/data/viirs_lights_0p1.png');
const OUT_W = 3600;
const OUT_H = 1800;
const SRC_W = 7200;
const SRC_H = 3600;

// ---------- Fetch / load source quadrants ----------
const QUADS = [
  { name: 'NW', bbox: '0,-180,90,0', ox: 0, oy: 0 },
  { name: 'NE', bbox: '0,0,90,180', ox: SRC_W / 2, oy: 0 },
  { name: 'SW', bbox: '-90,-180,0,0', ox: 0, oy: SRC_H / 2 },
  { name: 'SE', bbox: '-90,0,0,180', ox: SRC_W / 2, oy: SRC_H / 2 }
];

async function loadQuadrant(q, idx) {
  const local = process.argv[2 + idx];
  if (local) return readFileSync(local);
  const url =
    'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0' +
    `&LAYERS=VIIRS_Black_Marble&CRS=EPSG:4326&BBOX=${q.bbox}&WIDTH=${SRC_W / 2}&HEIGHT=${SRC_H / 2}` +
    '&FORMAT=image/png&TIME=2016-01-01';
  process.stdout.write(`Fetching ${q.name} quadrant from NASA GIBS...\n`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GIBS HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Black Marble is a log-stretched visual product. Non-urban land / ice / desert shows as a faint
// blue-grey background (B ~= 1.9 R) while artificial light is orange-white (R >= B). Removing the
// background-coloured component isolates artificial light; the stretched value is kept as a
// log-radiance index so 8 bits span ~3 decades of upward radiance.
const BG_RB = 0.53; // background R/B ratio measured over Sahara, Siberia, Antarctica, Atacama
const NOISE_FLOOR = 10;
const DECADES = 3;

/** Stretched lights index (0..255) -> relative linear radiance (0..1). */
const toRadiance = (v) => (Math.pow(10, (DECADES * v) / 255) - 1) / (Math.pow(10, DECADES) - 1);
const toIndex = (rad) => (255 * Math.log10(1 + rad * (Math.pow(10, DECADES) - 1))) / DECADES;

const src = new Float32Array(SRC_W * SRC_H);
for (let i = 0; i < QUADS.length; i++) {
  const q = QUADS[i];
  const png = decodePng(await loadQuadrant(q, i));
  if (png.width !== SRC_W / 2 || png.height !== SRC_H / 2) throw new Error(`Unexpected quadrant size ${png.width}x${png.height}`);
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const j = (y * png.width + x) * 4;
      const r = png.rgba[j];
      const b = png.rgba[j + 2];
      const a = png.rgba[j + 3];
      const lights = a < 8 ? 0 : Math.min(255, Math.max(0, r - BG_RB * b) / (1 - BG_RB));
      src[(q.oy + y) * SRC_W + q.ox + x] = lights < NOISE_FLOOR ? 0 : toRadiance(lights);
    }
  }
}

// 2x2 box average in linear radiance space, then back to the 8-bit log index.
const pixels = new Uint8Array(OUT_W * OUT_H);
let nonzero = 0;
for (let y = 0; y < OUT_H; y++) {
  for (let x = 0; x < OUT_W; x++) {
    const i0 = y * 2 * SRC_W + x * 2;
    const rad = (src[i0] + src[i0 + 1] + src[i0 + SRC_W] + src[i0 + SRC_W + 1]) / 4;
    const v = Math.round(toIndex(rad));
    pixels[y * OUT_W + x] = v < 4 ? 0 : v;
    if (v >= 4) nonzero++;
  }
}

const png = encodeGrayPng(OUT_W, OUT_H, pixels, {
  Source: 'NASA VIIRS Black Marble 2016 via NASA GIBS (public domain)',
  Encoding: 'relative radiance = (10^(3v/255)-1)/999; 0.1 deg equirectangular, row 0 = +90 lat, col 0 = -180 lon',
  Generator: 'scripts/build-light-grid.mjs'
});
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, png);
console.log(
  `Wrote ${OUT} (${(png.length / 1024 / 1024).toFixed(2)} MB, ${OUT_W}x${OUT_H}, ${((nonzero / pixels.length) * 100).toFixed(2)}% lit cells)`
);
