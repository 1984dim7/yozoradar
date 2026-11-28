import type { TerrainGrid, TerrainProfile } from './types';

const terrainCache = new Map<string, TerrainProfile>();

const ZOOM = 11; // ~76m/pixel at equator, ~62m at 35 deg lat
const TILE_SIZE = 256;
const NUM_RAYS = 120; // 3 deg azimuth resolution
const MAX_DIST_M = 34000; // 34 km horizon raymarch
const EARTH_RADIUS_M = 6371000;

/** Polar 3D mesh resolution: 240 azimuths (1.5 deg) x 58 concentric rings out to 34 km */
export const GRID_AZIMUTHS = 240;
/** Dense near-field rings (the flat urban plate where OSM/PLATEAU buildings stand) */
const NEAR_RINGS_M = [0, 22, 48, 78, 112, 150, 192, 238, 288, 342, 400, 462, 528, 596];
const FAR_RINGS = 44;

export function gridRingDistances(): Float32Array {
  const out = new Float32Array(NEAR_RINGS_M.length + FAR_RINGS);
  NEAR_RINGS_M.forEach((d, i) => (out[i] = d));
  // Exponential spacing from 670 m to 34 km (~9.4% per ring) — matches angular detail falloff
  const d0 = 670;
  for (let k = 0; k < FAR_RINGS; k++) {
    out[NEAR_RINGS_M.length + k] = d0 * Math.pow(MAX_DIST_M / d0, k / (FAR_RINGS - 1));
  }
  return out;
}

function lonToTileX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * Math.pow(2, zoom);
}

function latToTileY(lat: number, zoom: number): number {
  const latRad = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * Math.pow(2, zoom);
}

function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

function loadTileImage(tx: number, ty: number): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 5000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${ZOOM}/${tx}/${ty}.png`;
  });
}

/** Flat polar grid (no DEM): still gives a continuous ground to the curved-Earth horizon. */
function createFlatGrid(elevationM: number): TerrainGrid {
  const ringDistM = gridRingDistances();
  const n = ringDistM.length * GRID_AZIMUTHS;
  const normals = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) normals[i * 3 + 1] = 1;
  return {
    azimuths: GRID_AZIMUTHS,
    rings: ringDistM.length,
    ringDistM,
    elevM: new Float32Array(n).fill(elevationM),
    normals,
    seaMask: new Float32Array(n),
    demObserverElevM: elevationM
  };
}

export function createFlatTerrain(elevationM = 20): TerrainProfile {
  return {
    observerElevationM: elevationM,
    horizonAnglesRad: new Float32Array(NUM_RAYS),
    maxPeakDeg: 0,
    source: 'flat-fallback',
    grid: createFlatGrid(elevationM)
  };
}

/**
 * Open-ocean mask on the DEM canvas: pixels <= 0.5 m that are 4-connected to real bathymetry
 * (<= -2 m). Inland zero-metre polders / reclaimed land that never touch deep water stay land.
 */
function computeSeaMask(elev: Float32Array, w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < w * h; i++) {
    if (elev[i] <= -2) {
      mask[i] = 1;
      queue[qt++] = i;
    }
  }
  while (qh < qt) {
    const i = queue[qh++];
    const x = i % w;
    const y = (i - x) / w;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of nb) {
      if (j >= 0 && !mask[j] && elev[j] <= 0.5) {
        mask[j] = 1;
        queue[qt++] = j;
      }
    }
  }
  return mask;
}

export async function fetchTerrainProfile(lat: number, lon: number): Promise<TerrainProfile> {
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = terrainCache.get(cacheKey);
  if (cached) return cached;

  try {
    const centerTileXf = lonToTileX(lon, ZOOM);
    const centerTileYf = latToTileY(lat, ZOOM);
    const centerTx = Math.floor(centerTileXf);
    const centerTy = Math.floor(centerTileYf);
    const maxTiles = Math.pow(2, ZOOM);

    // Fetch 3x3 tile grid (~50-60 km coverage)
    const tilePromises: Array<Promise<{ dx: number; dy: number; img: HTMLImageElement | null }>> = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = ((centerTx + dx) % maxTiles + maxTiles) % maxTiles;
        const ty = Math.max(0, Math.min(maxTiles - 1, centerTy + dy));
        tilePromises.push(loadTileImage(tx, ty).then((img) => ({ dx, dy, img })));
      }
    }

    const tiles = await Promise.all(tilePromises);
    const centerTile = tiles.find((t) => t.dx === 0 && t.dy === 0)?.img;
    if (!centerTile) {
      return createFlatTerrain(25);
    }

    const canvas = document.createElement('canvas');
    canvas.width = TILE_SIZE * 3;
    canvas.height = TILE_SIZE * 3;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return createFlatTerrain(25);

    for (const tile of tiles) {
      if (tile.img) {
        ctx.drawImage(tile.img, (tile.dx + 1) * TILE_SIZE, (tile.dy + 1) * TILE_SIZE);
      }
    }

    const W = canvas.width;
    const H = canvas.height;
    const imgData = ctx.getImageData(0, 0, W, H).data;
    // Decode once: Float32 DEM (missing tiles decode to 0 m via transparent pixels -> treated as land)
    const dem = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const a = imgData[i * 4 + 3];
      dem[i] = a === 0 ? 0.6 : decodeTerrarium(imgData[i * 4], imgData[i * 4 + 1], imgData[i * 4 + 2]);
    }
    const sea = computeSeaMask(dem, W, H);

    // Observer pixel coordinates on the 3x3 canvas
    const obsPxX = (centerTileXf - centerTx + 1) * TILE_SIZE;
    const obsPxY = (centerTileYf - centerTy + 1) * TILE_SIZE;

    const sampleElev = (pxX: number, pxY: number): number => {
      const ix = Math.max(0, Math.min(W - 1, Math.round(pxX)));
      const iy = Math.max(0, Math.min(H - 1, Math.round(pxY)));
      return dem[iy * W + ix];
    };
    const bilinear = (arr: Float32Array | Uint8Array, pxX: number, pxY: number): number => {
      const x = Math.max(0, Math.min(W - 1.001, pxX - 0.5));
      const y = Math.max(0, Math.min(H - 1.001, pxY - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const i = y0 * W + x0;
      const a = arr[i] * (1 - fx) + arr[i + 1] * fx;
      const b = arr[i + W] * (1 - fx) + arr[i + W + 1] * fx;
      return a * (1 - fy) + b * fy;
    };

    const observerElevationM = Math.max(0, sampleElev(obsPxX, obsPxY));

    // Meters per pixel at this latitude and zoom
    const metersPerPixel =
      (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, ZOOM);

    const horizonAnglesRad = new Float32Array(NUM_RAYS);
    let maxPeakRad = 0;

    // Raymarch each azimuth
    const numSteps = 34;
    for (let i = 0; i < NUM_RAYS; i++) {
      const azRad = (i / NUM_RAYS) * Math.PI * 2;
      const dirX = Math.sin(azRad); // East
      const dirY = -Math.cos(azRad); // North is -Y in image space
      let maxAngle = 0;

      for (let s = 1; s <= numSteps; s++) {
        // Non-linear step spacing: dense near observer, wider far away
        const frac = s / numSteps;
        const distM = 250 + frac * frac * MAX_DIST_M;
        const distPx = distM / metersPerPixel;
        const sx = obsPxX + dirX * distPx;
        const sy = obsPxY + dirY * distPx;

        if (sx < 1 || sx >= W - 1 || sy < 1 || sy >= H - 1) break;

        const elev = sampleElev(sx, sy);
        // Earth curvature drop: d^2 / (2R)
        const curvatureDrop = (distM * distM) / (2 * EARTH_RADIUS_M);
        const relHeight = elev - (observerElevationM + 2.0) - curvatureDrop;
        const angle = Math.atan2(relHeight, distM);
        if (angle > maxAngle) {
          maxAngle = angle;
        }
      }

      horizonAnglesRad[i] = maxAngle;
      if (maxAngle > maxPeakRad) maxPeakRad = maxAngle;
    }

    // ---- Polar 3D terrain grid ----
    const ringDistM = gridRingDistances();
    const rings = ringDistM.length;
    const az = GRID_AZIMUTHS;
    const elevM = new Float32Array(rings * az);
    const normals = new Float32Array(rings * az * 3);
    const seaMask = new Float32Array(rings * az);
    for (let r = 0; r < rings; r++) {
      const d = ringDistM[r];
      // Tangential cell width; far rings take a peak-preserving blend over the cell so
      // ridgelines between azimuth samples are not lost to aliasing.
      const cellM = (2 * Math.PI * d) / az;
      const cellPx = cellM / metersPerPixel;
      const gradStepPx = Math.max(1, Math.min(6, cellPx * 0.5));
      for (let a = 0; a < az; a++) {
        const azRad = (a / az) * Math.PI * 2;
        const ex = Math.sin(azRad);
        const ey = -Math.cos(azRad);
        const px = obsPxX + (ex * d) / metersPerPixel;
        const py = obsPxY + (ey * d) / metersPerPixel;
        let e = bilinear(dem, px, py);
        if (cellPx > 2) {
          // tangent direction (perpendicular to the ray) in pixel space
          const tx = -ey;
          const ty = ex;
          let mx = e;
          let sum = e;
          for (const t of [-0.33, 0.33]) {
            const v = bilinear(dem, px + tx * cellPx * t, py + ty * cellPx * t);
            mx = Math.max(mx, v);
            sum += v;
          }
          e = mx * 0.6 + (sum / 3) * 0.4;
        }
        const idx = r * az + a;
        elevM[idx] = e;
        seaMask[idx] = bilinear(sea, px, py);
        // Central-difference gradient (image +x = East, image +y = South)
        const ddx =
          (bilinear(dem, px + gradStepPx, py) - bilinear(dem, px - gradStepPx, py)) / (2 * gradStepPx * metersPerPixel);
        const ddz =
          (bilinear(dem, px, py + gradStepPx) - bilinear(dem, px, py - gradStepPx)) / (2 * gradStepPx * metersPerPixel);
        const nl = Math.hypot(ddx, 1, ddz);
        normals[idx * 3] = -ddx / nl;
        normals[idx * 3 + 1] = 1 / nl;
        normals[idx * 3 + 2] = -ddz / nl;
      }
    }

    const profile: TerrainProfile = {
      observerElevationM: Math.round(observerElevationM),
      horizonAnglesRad,
      maxPeakDeg: Math.round(((maxPeakRad * 180) / Math.PI) * 10) / 10,
      source: 'aws-terrarium',
      grid: {
        azimuths: az,
        rings,
        ringDistM,
        elevM,
        normals,
        seaMask,
        // Same bilinear sampling as the grid's ring 0, so the plate and the mesh agree exactly
        demObserverElevM: Math.max(0, bilinear(dem, obsPxX, obsPxY))
      }
    };
    terrainCache.set(cacheKey, profile);
    return profile;
  } catch {
    return createFlatTerrain(25);
  }
}
