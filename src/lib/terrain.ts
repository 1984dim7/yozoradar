import type { TerrainProfile } from './types';

const terrainCache = new Map<string, TerrainProfile>();

const ZOOM = 11; // ~76m/pixel at equator, ~62m at 35 deg lat
const TILE_SIZE = 256;
const NUM_RAYS = 120; // 3 deg azimuth resolution
const MAX_DIST_M = 34000; // 34 km horizon raymarch
const EARTH_RADIUS_M = 6371000;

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

export function createFlatTerrain(elevationM = 20): TerrainProfile {
  return {
    observerElevationM: elevationM,
    horizonAnglesRad: new Float32Array(NUM_RAYS),
    maxPeakDeg: 0,
    source: 'flat-fallback'
  };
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

    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    // Observer pixel coordinates on the 3x3 canvas
    const obsPxX = (centerTileXf - centerTx + 1) * TILE_SIZE;
    const obsPxY = (centerTileYf - centerTy + 1) * TILE_SIZE;

    const sampleElev = (pxX: number, pxY: number): number => {
      const ix = Math.max(0, Math.min(canvas.width - 1, Math.round(pxX)));
      const iy = Math.max(0, Math.min(canvas.height - 1, Math.round(pxY)));
      const idx = (iy * canvas.width + ix) * 4;
      return decodeTerrarium(imgData[idx], imgData[idx + 1], imgData[idx + 2]);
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

        if (sx < 1 || sx >= canvas.width - 1 || sy < 1 || sy >= canvas.height - 1) break;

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

    const profile: TerrainProfile = {
      observerElevationM: Math.round(observerElevationM),
      horizonAnglesRad,
      maxPeakDeg: Math.round(((maxPeakRad * 180) / Math.PI) * 10) / 10,
      source: 'aws-terrarium'
    };
    terrainCache.set(cacheKey, profile);
    return profile;
  } catch {
    return createFlatTerrain(25);
  }
}
