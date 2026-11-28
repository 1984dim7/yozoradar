#!/usr/bin/env node
/**
 * Builds public/data/milkyway_4k.webp from NASA SVS "Deep Star Maps 2020" (SVS 4851, public domain):
 *   https://svs.gsfc.nasa.gov/4851  — Milky Way background (bright Hipparcos/Tycho stars removed),
 *   plate carrée, ICRF/J2000 equatorial, centred on RA 0h with RA increasing to the left.
 *
 * Usage
 *   npm run build:milkyway                       # download milkyway_2020_4k.exr (≈30 MB) and convert
 *   npm run build:milkyway -- --input <file>     # convert a file you downloaded in a browser
 *                                                #   (.exr / .tif / .png / .jpg, celestial or *_gal)
 *   options: --frame celestial|galactic (default: from the file name, "_gal" = galactic)
 *            --quality 80   (downloads are cached in $TMPDIR/yozoradar-milkyway for offline re-runs)
 *
 * Galactic-frame inputs are re-projected to J2000 with the same IAU basis as GALACTIC_BASIS_EQ, so the
 * shipped texture always follows the projection contract in src/lib/milkyWay.ts. The linear HDR data is
 * compressed with an asinh stretch (black point = 1st percentile, white point = 99.97th percentile of
 * luminance), which keeps the Great Rift and faint outer arms while leaving headroom for the core.
 * Requires ffmpeg (EXR decoder) and cwebp (libwebp) on PATH.
 */
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { importTsGroup } from './ts-import.mjs';

const SVS_PAGE = 'https://svs.gsfc.nasa.gov/4851';
const DEFAULT_URL =
  'https://upload.wikimedia.org/wikipedia/commons/thumb/1/15/Deep_Star_Maps_2020_%E2%80%93_Milkyway_2020_64k_gal.jpg/3840px-Deep_Star_Maps_2020_%E2%80%93_Milkyway_2020_64k_gal.jpg';
const OUT_W = 4096;
const OUT_H = 2048;
const OUT_FILE = resolve('public/data/milkyway_4k.webp');
const META_FILE = resolve('public/data/milkyway_4k.json');
const TARGET_MAX_BYTES = 1.8 * 1024 * 1024;

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};

function need(cmd, versionArg) {
  const r = spawnSync(cmd, [versionArg], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    console.error(`FAIL: "${cmd}" not found on PATH (macOS: brew install ${cmd === 'cwebp' ? 'webp' : 'ffmpeg'})`);
    process.exit(1);
  }
}

async function download(url, dest) {
  console.log(`Downloading ${url}`);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'YozoradarSkyObservatory/1.0 (https://github.com/1984dim7/yozoradar; fetch-milkyway.mjs)' }
  });
  if (!res.ok || !res.body) {
    console.error(`\nFAIL: HTTP ${res.status} for ${url}`);
    console.error(`NASA SVS sometimes refuses non-browser downloads. Open ${SVS_PAGE} in a browser,`);
    console.error('download "milkyway_2020_4k.exr" (Milky Way background, celestial), then run:');
    console.error('  npm run build:milkyway -- --input ~/Downloads/milkyway_2020_4k.exr');
    process.exit(2);
  }
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
  console.log(`  -> ${(statSync(dest).size / 1048576).toFixed(1)} MB`);
}

function probeSize(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], {
    encoding: 'utf8'
  });
  const [w, h] = (r.stdout || '').trim().split(',').map(Number);
  if (!w || !h) {
    console.error(`FAIL: cannot read image size of ${file}\n${r.stderr}`);
    process.exit(1);
  }
  return { w, h };
}

/** Decode any ffmpeg-readable image to planar float32 (G, B, R planes), resampled to w x h. */
function decodeFloat(file, w, h) {
  const r = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gbrpf32le', '-'],
    { maxBuffer: w * h * 4 * 3 + 1024 }
  );
  if (r.status !== 0 || !r.stdout || r.stdout.length !== w * h * 12) {
    console.error(`FAIL: ffmpeg could not decode ${file}\n${r.stderr?.toString() ?? ''}`);
    process.exit(1);
  }
  const f = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, w * h * 3);
  const n = w * h;
  return { g: f.subarray(0, n), b: f.subarray(n, 2 * n), r: f.subarray(2 * n, 3 * n) };
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linearToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

function percentile(values, p) {
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
}

async function main() {
  need('ffmpeg', '-version');
  need('cwebp', '-version');

  const cacheDir = join(tmpdir(), 'yozoradar-milkyway');
  mkdirSync(cacheDir, { recursive: true });
  let input = opt('input', '');
  let sourceUrl = opt('url', DEFAULT_URL);
  if (input) {
    input = resolve(input.replace(/^~(?=\/)/, process.env.HOME ?? '~'));
    if (!existsSync(input)) {
      console.error(`FAIL: input not found: ${input}`);
      process.exit(1);
    }
    sourceUrl = `${SVS_PAGE} (${basename(input)})`;
  } else {
    input = join(cacheDir, basename(new URL(sourceUrl).pathname));
    if (!existsSync(input)) await download(sourceUrl, input);
    else console.log(`Using cached ${input}`);
  }

  const name = decodeURIComponent(basename(input)).toLowerCase();
  const frame = opt('frame', /[_ -]gal(\b|_|\.)/i.test(name) ? 'galactic' : 'celestial');
  const isHdr = ['.exr', '.hdr'].includes(extname(name));
  const { w: srcW, h: srcH } = probeSize(input);
  if (Math.abs(srcW / srcH - 2) > 0.01) {
    console.error(`FAIL: expected a 2:1 equirectangular map, got ${srcW}x${srcH}`);
    process.exit(1);
  }
  console.log(`Input ${srcW}x${srcH} · frame=${frame} · ${isHdr ? 'linear HDR' : 'sRGB 8/16-bit'}`);

  // Decode at the output resolution (or 2x for galactic inputs so the re-projection stays sharp)
  const decW = frame === 'galactic' ? Math.min(srcW, OUT_W * 2) : OUT_W;
  const decH = decW / 2;
  const src = decodeFloat(input, decW, decH);
  if (!isHdr) {
    for (const ch of [src.r, src.g, src.b]) for (let i = 0; i < ch.length; i++) ch[i] = srgbToLinear(Math.max(0, ch[i]));
  }

  // --- Re-project to the J2000 contract (identity for celestial maps) ---
  const n = OUT_W * OUT_H;
  const R = new Float32Array(n);
  const G = new Float32Array(n);
  const B = new Float32Array(n);
  if (frame === 'celestial') {
    R.set(src.r);
    G.set(src.g);
    B.set(src.b);
  } else {
    const { astro } = await importTsGroup({ astro: 'src/lib/astronomy.ts' });
    const { core, east, pole } = astro.GALACTIC_BASIS_EQ;
    const sample = (ch, u, v) => {
      const x = u * decW - 0.5;
      const y = Math.min(decH - 1.001, Math.max(0, v * decH - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const xa = ((x0 % decW) + decW) % decW;
      const xb = (xa + 1) % decW;
      const i00 = y0 * decW + xa;
      const i01 = y0 * decW + xb;
      const i10 = (y0 + 1) * decW + xa;
      const i11 = (y0 + 1) * decW + xb;
      return (ch[i00] * (1 - fx) + ch[i01] * fx) * (1 - fy) + (ch[i10] * (1 - fx) + ch[i11] * fx) * fy;
    };
    for (let y = 0; y < OUT_H; y++) {
      const dec = (0.5 - (y + 0.5) / OUT_H) * Math.PI;
      const cd = Math.cos(dec);
      const sd = Math.sin(dec);
      for (let x = 0; x < OUT_W; x++) {
        const ra = (0.5 - (x + 0.5) / OUT_W) * 2 * Math.PI;
        const e = [cd * Math.cos(ra), cd * Math.sin(ra), sd];
        const gx = e[0] * core[0] + e[1] * core[1] + e[2] * core[2];
        const gy = e[0] * east[0] + e[1] * east[1] + e[2] * east[2];
        const gz = e[0] * pole[0] + e[1] * pole[1] + e[2] * pole[2];
        const l = Math.atan2(gy, gx);
        const b = Math.asin(Math.max(-1, Math.min(1, gz)));
        // Galactic map: centred on l = 0, l increasing to the left
        const u = (((0.5 - l / (2 * Math.PI)) % 1) + 1) % 1;
        const v = 0.5 - b / Math.PI;
        const i = y * OUT_W + x;
        R[i] = sample(src.r, u, v);
        G[i] = sample(src.g, u, v);
        B[i] = sample(src.b, u, v);
      }
    }
  }

  // --- stretch luminance while preserving colour ratios ---
  const Y = new Float32Array(n);
  for (let i = 0; i < n; i++) Y[i] = Math.max(0, 0.2126 * R[i] + 0.7152 * G[i] + 0.0722 * B[i]);
  const stride = 7;
  const sampleY = new Float32Array(Math.floor(n / stride));
  for (let i = 0, j = 0; j < sampleY.length; i += stride, j++) sampleY[j] = Y[i];
  const black = percentile(sampleY, isHdr ? 0.01 : 0.02);
  const white = percentile(sampleY, isHdr ? 0.9997 : 0.9995);
  const K = 9;
  const norm = Math.asinh(K);
  console.log(
    `Stretch: black=${black.toExponential(3)} white=${white.toExponential(3)} ${isHdr ? `asinh K=${K}` : 'linear-norm -> sRGB'}`
  );

  const ppm = Buffer.alloc(OUT_W * OUT_H * 3 + 64);
  const header = Buffer.from(`P6\n${OUT_W} ${OUT_H}\n255\n`);
  header.copy(ppm, 0);
  let o = header.length;
  for (let i = 0; i < n; i++) {
    const y = Y[i];
    const t = Math.max(0, (y - black) / Math.max(1e-12, white - black));
    const s = isHdr ? Math.min(1, Math.asinh(K * t) / norm) : Math.min(1, Math.pow(t, 0.95));
    const k = y > 1e-12 ? s / y : 0;
    // Gentle chroma preservation: blend toward the stretched grey for very faint pixels (sensor noise)
    const chroma = Math.min(1, t * 6);
    const rLin = Math.min(1, Math.max(0, s + (R[i] * k - s) * chroma));
    const gLin = Math.min(1, Math.max(0, s + (G[i] * k - s) * chroma));
    const bLin = Math.min(1, Math.max(0, s + (B[i] * k - s) * chroma));
    const r = isHdr ? rLin : linearToSrgb(rLin);
    const g = isHdr ? gLin : linearToSrgb(gLin);
    const b = isHdr ? bLin : linearToSrgb(bLin);
    ppm[o++] = Math.round(Math.min(1, Math.max(0, r)) * 255);
    ppm[o++] = Math.round(Math.min(1, Math.max(0, g)) * 255);
    ppm[o++] = Math.round(Math.min(1, Math.max(0, b)) * 255);
  }
  const ppmPath = join(cacheDir, 'milkyway_4k.ppm');
  writeFileSync(ppmPath, ppm.subarray(0, o));

  mkdirSync(resolve('public/data'), { recursive: true });
  let quality = Number(opt('quality', '80'));
  for (;;) {
    const r = spawnSync('cwebp', ['-quiet', '-q', String(quality), '-m', '6', '-sharp_yuv', '-metadata', 'none', ppmPath, '-o', OUT_FILE], {
      encoding: 'utf8'
    });
    if (r.status !== 0) {
      console.error(`FAIL: cwebp\n${r.stderr}`);
      process.exit(1);
    }
    const size = statSync(OUT_FILE).size;
    console.log(`  webp q=${quality}: ${(size / 1048576).toFixed(2)} MB`);
    if (size <= TARGET_MAX_BYTES || quality <= 50) break;
    quality -= 8;
  }
  rmSync(ppmPath, { force: true });

  writeFileSync(
    META_FILE,
    `${JSON.stringify(
      {
        source: 'NASA/Goddard Space Flight Center Scientific Visualization Studio, Deep Star Maps 2020 (SVS 4851). Public domain.',
        sourceUrl,
        sourcePage: SVS_PAGE,
        sourceFrame: frame,
        projection: 'plate carree, J2000/ICRF equatorial, centre RA 0h, RA increases to the left, top = Dec +90',
        width: OUT_W,
        height: OUT_H,
        stretch: isHdr
          ? { kind: 'asinh', k: K, blackPoint: black, whitePoint: white }
          : { kind: 'linear-norm', blackPoint: black, whitePoint: white },
        webpQuality: quality,
        generated: new Date().toISOString()
      },
      null,
      2
    )}\n`
  );
  console.log(`DONE: ${OUT_FILE} (${(statSync(OUT_FILE).size / 1048576).toFixed(2)} MB) + ${basename(META_FILE)}`);
  console.log('Next: npm run verify:milkyway  (checks the galactic ridge against GALACTIC_BASIS_EQ)');
}

await main();
