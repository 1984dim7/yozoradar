#!/usr/bin/env node
/**
 * Milky Way map registration check.
 *  1. Projection contract: TS helper vs. an independent SVS-convention formula vs. a JS replica of the
 *     GLSL sampler, for every BRIGHT_STARS entry and the galactic landmarks (core, Cygnus, anticentre,
 *     NGP) — must agree to < 1 deg (in practice ~1e-12).
 *  2. If public/data/milkyway_4k.webp exists: decode it and measure the galactic-plane brightness
 *     ridge along l = -180..180 using GALACTIC_BASIS_EQ. The luminance-weighted mean latitude must be
 *     within 1 deg of b = 0, the band must be far stronger than with an RA-mirrored mapping, and the
 *     Sagittarius core (l = 0) must outshine the anticentre (l = 180).
 * Missing map = SKIP for part 2 (the app then keeps its procedural Milky Way).
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { importTsGroup } from './ts-import.mjs';

const { astro, mw } = await importTsGroup({ astro: 'src/lib/astronomy.ts', mw: 'src/lib/milkyWay.ts' });
const { BRIGHT_STARS, GALACTIC_BASIS_EQ, raDecToEquatorialUnit, galacticToEquatorialUnit } = astro;
const { equatorialToMilkyWayUv, milkyWayUvToEquatorial, MILKY_WAY_SIZE } = mw;
const D2R = Math.PI / 180;
const errors = [];

// --- 1. projection contract ---
const angSep = (ra1, de1, ra2, de2) => {
  const a = raDecToEquatorialUnit(ra1 / 15, de1);
  const b = raDecToEquatorialUnit(ra2 / 15, de2);
  return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / D2R;
};
// GLSL replica: milkyWayUv(eq) returns (u, v_tex) with v_tex = 1 - v_image (flipY upload)
const glslUv = (eq) => {
  const ra = Math.atan2(eq[1], eq[0]);
  const dec = Math.asin(Math.max(-1, Math.min(1, eq[2])));
  const u = 0.5 - ra / (2 * Math.PI);
  return [u - Math.floor(u), 0.5 + dec / Math.PI];
};
const W = MILKY_WAY_SIZE.width;
const H = MILKY_WAY_SIZE.height;
const toRaDec = (v) => {
  const [x, y, z] = v;
  return [((Math.atan2(y, x) / D2R) % 360 + 360) % 360, Math.asin(z) / D2R];
};
const landmarks = [
  ['Galactic Core', ...toRaDec(GALACTIC_BASIS_EQ.core)],
  ['l=90 (Cygnus)', ...toRaDec(GALACTIC_BASIS_EQ.east)],
  ['Anticentre', ...toRaDec(galacticToEquatorialUnit(180, 0))],
  ['NGP', ...toRaDec(GALACTIC_BASIS_EQ.pole)],
  ...BRIGHT_STARS.map((s) => [s.name, s.raHours * 15, s.decDeg])
];
let maxErr = 0;
let worst = '';
for (const [name, ra, dec] of landmarks) {
  const [u, v] = equatorialToMilkyWayUv(ra, dec);
  // independent SVS convention: pixel column from the left, RA 0h at the centre, RA increasing left
  const col = (((W / 2 - (ra / 360) * W) % W) + W) % W;
  const row = (90 - dec) / 180 * H;
  const e1 = Math.hypot(((u * W - col + W / 2) % W + W) % W - W / 2, v * H - row) * (360 / W);
  const [ra2, dec2] = milkyWayUvToEquatorial(u, v);
  const e2 = angSep(ra, dec, ra2, dec2);
  const [gu, gv] = glslUv(raDecToEquatorialUnit(ra / 15, dec));
  const [ra3, dec3] = milkyWayUvToEquatorial(gu, 1 - gv);
  const e3 = Math.abs(dec) > 89.9 ? Math.abs(dec3 - dec) : angSep(ra, dec, ra3, dec3);
  const e = Math.max(e1, e2, e3);
  if (e > maxErr) {
    maxErr = e;
    worst = name;
  }
}
console.log(`projection contract: ${landmarks.length} directions · max error ${maxErr.toExponential(2)} deg (${worst})`);
if (!(maxErr < 1)) errors.push(`projection mismatch ${maxErr} deg at ${worst}`);
// Orientation sanity: Sirius (RA 101 deg) sits left of centre, Vega (RA 279 deg) right of centre
const [uSirius] = equatorialToMilkyWayUv(101.29, -16.72);
const [uVega] = equatorialToMilkyWayUv(279.23, 38.78);
if (!(uSirius < 0.5 && uVega > 0.5)) errors.push('RA must increase to the left (SVS convention)');

// --- 2. image registration ---
const FILE = 'public/data/milkyway_4k.webp';
if (!existsSync(FILE)) {
  console.log(`SKIP image checks: ${FILE} not present (run npm run build:milkyway) — procedural fallback stays active`);
} else {
  const w = 1024;
  const h = 512;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', FILE, '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], {
    maxBuffer: w * h + 1024
  });
  if (r.status !== 0 || r.stdout.length !== w * h) {
    errors.push(`cannot decode ${FILE} with ffmpeg: ${r.stderr}`);
  } else {
    const img = r.stdout;
    const sample = (ra, dec, mirror) => {
      let [u, v] = equatorialToMilkyWayUv(ra, dec);
      if (mirror) u = 1 - u;
      const x = Math.min(w - 1, Math.floor(u * w));
      const y = Math.min(h - 1, Math.max(0, Math.floor(v * h)));
      return img[y * w + x];
    };
    const atGal = (l, b, mirror = false) => {
      const [ra, dec] = toRaDec(galacticToEquatorialUnit(l, b));
      return sample(ra, dec, mirror);
    };
    // Measure the 45% outer-envelope midpoint across |b| <= 25 deg so the central Great Rift dust lane
    // doesn't bias the ridge latitude toward the unobscured southern side.
    let sumW = 0;
    let sumB = 0;
    let used = 0;
    for (let l = -180; l < 180; l += 2) {
      const prof = [];
      for (let b = -25; b <= 25; b += 0.5) {
        let acc = 0;
        for (let dl = -1; dl <= 1; dl += 0.5) acc += atGal(l + dl, b);
        prof.push([b, acc / 5]);
      }
      const min = Math.min(...prof.map((p) => p[1]));
      const max = Math.max(...prof.map((p) => p[1]));
      if (max - min < 10) continue; // featureless (e.g. washed-out anticentre column)
      const thresh = min + (max - min) * 0.45;
      const above = prof.filter((p) => p[1] >= thresh).map((p) => p[0]);
      if (above.length < 2) continue;
      const midB = 0.5 * (above[0] + above[above.length - 1]);
      sumB += midB;
      sumW += 1;
      used++;
    }
    const meanB = sumW > 0 ? sumB / sumW : NaN;
    const bandScore = (mirror) => {
      let inside = 0;
      let outside = 0;
      let ni = 0;
      let no = 0;
      for (let l = -180; l < 180; l += 3) {
        for (const b of [-4, -2, 0, 2, 4]) {
          inside += atGal(l, b, mirror);
          ni++;
        }
        for (const b of [-60, -45, -35, 35, 45, 60]) {
          outside += atGal(l, b, mirror);
          no++;
        }
      }
      return inside / ni / Math.max(1, outside / no);
    };
    const band = bandScore(false);
    const bandMirror = bandScore(true);
    let core = 0;
    let anti = 0;
    for (let b = -3; b <= 3; b += 1) {
      for (let dl = -8; dl <= 8; dl += 2) {
        core += atGal(dl, b);
        anti += atGal(180 + dl, b);
      }
    }
    console.log(
      `ridge: ${used} longitude columns · mean b = ${meanB.toFixed(3)} deg · band/halo = ${band.toFixed(2)} (RA-mirrored ${bandMirror.toFixed(2)}) · core/anticentre = ${(core / Math.max(1, anti)).toFixed(2)}`
    );
    if (!(Math.abs(meanB) < 1)) errors.push(`galactic ridge offset ${meanB.toFixed(2)} deg (>= 1 deg)`);
    if (!(band > 1.6 && band > bandMirror * 1.3)) errors.push('galactic band not aligned (orientation / RA direction?)');
    if (!(core > anti * 1.2)) errors.push('Sagittarius core not brighter than anticentre (longitude origin?)');
  }
}

if (errors.length) {
  for (const e of errors) console.error('FAIL:', e);
  process.exit(1);
}
console.log('PASS: Milky Way map registered to J2000 / GALACTIC_BASIS_EQ within 1 deg');
