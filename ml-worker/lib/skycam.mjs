/**
 * Zero-dependency public skycam optical feature extractor for Prestar / Yozoradar.
 * Decodes JPEG/PNG frames via macOS built-in `sips` -> PNG -> `decodePng`, extracts
 * compact numerical sky/cloud/sunset features, and immediately deletes temp files.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodePng } from './common.mjs';

let seq = 0;

function classifySky({ sunAltDeg, skyCloudFraction, cloudTextureContrast, sunsetVividness }) {
  if (sunAltDeg < -6) return 'night';
  if (sunsetVividness >= 0.14) return 'sunset_glow';
  if (skyCloudFraction !== null && skyCloudFraction < 0.18) return 'clear';
  if (cloudTextureContrast >= 0.16 && (skyCloudFraction ?? 0) < 0.78) return 'cumulus_broken';
  if ((skyCloudFraction ?? 0) >= 0.78) return 'overcast_stratus';
  return 'cirrus_thin';
}

export async function sampleSkycamFeatures(cam, sunAltDeg) {
  const idToken = `${process.pid}_${Date.now()}_${++seq}_${cam.id.replace(/[^a-z0-9_-]/gi, '')}`;
  const inPath = join(tmpdir(), `prestar_cam_${idToken}.img`);
  const outPath = join(tmpdir(), `prestar_cam_${idToken}.png`);

  try {
    const res = await fetch(cam.url, {
      headers: { 'User-Agent': 'YozoradarSkyResearch/1.0' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) {
      return { available: false, camId: cam.id, reason: `http_${res.status}` };
    }
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (ctype && !ctype.startsWith('image/') && !ctype.includes('octet-stream')) {
      return { available: false, camId: cam.id, reason: `non_image_${ctype}` };
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 512) {
      return { available: false, camId: cam.id, reason: 'tiny_payload' };
    }
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (!isJpeg && !isPng) {
      return { available: false, camId: cam.id, reason: 'invalid_image_magic' };
    }

    writeFileSync(inPath, buf);
    execFileSync('/usr/bin/sips', ['-Z', '160', '-s', 'format', 'png', inPath, '--out', outPath], {
      stdio: 'ignore',
      timeout: 8000
    });

    const img = decodePng(readFileSync(outPath));
    const { width, height, rgba } = img;
    if (width < 16 || height < 16) {
      return { available: false, camId: cam.id, reason: 'small_dimensions' };
    }

    const isAllsky = cam.kind === 'allsky';
    const cx = width * 0.5;
    const cy = height * 0.5;
    const maxR2 = Math.pow(0.42 * Math.min(width, height), 2);
    const xMin = isAllsky ? 0 : Math.floor(width * 0.05);
    const xMax = isAllsky ? width - 1 : Math.floor(width * 0.95);
    const yMin = isAllsky ? 0 : Math.floor(height * (cam.skyCropTop ?? 0.06));
    const yMax = isAllsky ? height - 1 : Math.floor(height * (cam.skyCropBottom ?? 0.46));

    const lums = [];
    let sumLum = 0;
    let sumBlueRatio = 0;
    let cloudCount = 0;
    let vividSum = 0;
    let gradSum = 0;
    let gradCount = 0;
    let topLumSum = 0;
    let topCount = 0;
    let botLumSum = 0;
    let botCount = 0;

    const ySpan = Math.max(1, yMax - yMin);
    const topCutoff = yMin + ySpan * 0.33;
    const botCutoff = yMin + ySpan * 0.67;

    const getLum = (x, y) => {
      const idx = (y * width + x) * 4;
      return (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
    };

    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        if (isAllsky) {
          const dx = x - cx;
          const dy = y - cy;
          if (dx * dx + dy * dy > maxR2) continue;
        }
        const idx = (y * width + x) * 4;
        if (rgba[idx + 3] < 16) continue;

        const r = rgba[idx] / 255;
        const g = rgba[idx + 1] / 255;
        const b = rgba[idx + 2] / 255;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        lums.push(lum);
        sumLum += lum;
        sumBlueRatio += (b - r) / (b + r + 1e-4);

        if (r / (b + 1e-4) > 0.82 && lum > 0.16) {
          cloudCount++;
        }

        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const sat = mx > 1e-4 ? (mx - mn) / mx : 0;
        if (r > b * 1.22 && sat > 0.22) {
          vividSum += Math.min(1, sat * ((r - b) * 1.6));
        }

        if (x + 1 <= xMax && y + 1 <= yMax) {
          const gx = Math.abs(getLum(x + 1, y) - lum);
          const gy = Math.abs(getLum(x, y + 1) - lum);
          gradSum += gx + gy;
          gradCount++;
        }

        if (!isAllsky) {
          if (y <= topCutoff) {
            topLumSum += lum;
            topCount++;
          } else if (y >= botCutoff) {
            botLumSum += lum;
            botCount++;
          }
        }
      }
    }

    const n = lums.length;
    if (n === 0) {
      return { available: false, camId: cam.id, reason: 'empty_sky_crop' };
    }

    const skyBrightness = sumLum / n;
    const skyBlueRatio = sumBlueRatio / n;
    const skyCloudFraction = sunAltDeg >= -4 ? cloudCount / n : null;

    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const d = lums[i] - skyBrightness;
      varSum += d * d;
    }
    const stdDev = Math.sqrt(varSum / n);
    const meanGrad = gradCount > 0 ? gradSum / gradCount : 0;
    const cloudTextureContrast = Math.min(1, stdDev * 1.8 + meanGrad * 3.5);
    const sunsetVividness = Math.min(1, (vividSum / n) * 2.5);
    const horizonHaze =
      !isAllsky && topCount > 0 && botCount > 0
        ? Math.min(3, Math.max(0, (botLumSum / botCount) / Math.max(0.02, topLumSum / topCount)))
        : null;

    const skyClass = classifySky({
      sunAltDeg,
      skyCloudFraction,
      cloudTextureContrast,
      sunsetVividness
    });

    return {
      available: true,
      camId: cam.id,
      kind: cam.kind,
      skyBrightness: Number(skyBrightness.toFixed(4)),
      skyBlueRatio: Number(skyBlueRatio.toFixed(4)),
      skyCloudFraction: skyCloudFraction !== null ? Number(skyCloudFraction.toFixed(4)) : null,
      cloudTextureContrast: Number(cloudTextureContrast.toFixed(4)),
      sunsetVividness: Number(sunsetVividness.toFixed(4)),
      horizonHaze: horizonHaze !== null ? Number(horizonHaze.toFixed(4)) : null,
      skyClass
    };
  } catch (err) {
    return {
      available: false,
      camId: cam.id,
      reason: err instanceof Error ? err.message : String(err)
    };
  } finally {
    rmSync(inPath, { force: true });
    rmSync(outPath, { force: true });
  }
}
