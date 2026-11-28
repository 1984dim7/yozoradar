import type { LightDome, LightPollutionEstimate } from './types';
import {
  computeGridSkyglow,
  getLoadedLightGrid,
  mpsasToBortle,
  ratioToMpsas,
  type LightGrid
} from './lightGrid';

interface UrbanCenter {
  name: string;
  lat: number;
  lon: number;
  /** Relative radiative flux (1.0 = mid-size city, 10.0 = mega-metro like Tokyo/NYC) */
  flux: number;
}

// Compact global light-source database for zero-cost directional skyglow modeling
const GLOBAL_URBAN_CENTERS: UrbanCenter[] = [
  { name: 'Tokyo', lat: 35.6762, lon: 139.6503, flux: 14.0 },
  { name: 'Yokohama', lat: 35.4437, lon: 139.638, flux: 5.5 },
  { name: 'Sagamihara / Hachioji', lat: 35.61, lon: 139.35, flux: 1.8 },
  { name: 'Saitama', lat: 35.8617, lon: 139.6455, flux: 2.6 },
  { name: 'Chiba', lat: 35.6074, lon: 140.1065, flux: 2.0 },
  { name: 'Atsugi / Shonan', lat: 35.44, lon: 139.36, flux: 0.95 },
  { name: 'Odawara', lat: 35.2646, lon: 139.1522, flux: 0.35 },
  { name: 'Gotemba', lat: 35.3087, lon: 138.9347, flux: 0.16 },
  { name: 'Fujiyoshida', lat: 35.4875, lon: 138.8078, flux: 0.1 },
  { name: 'Numazu / Fuji', lat: 35.12, lon: 138.75, flux: 0.55 },
  { name: 'Shizuoka', lat: 34.9756, lon: 138.3828, flux: 1.1 },
  { name: 'Osaka', lat: 34.6937, lon: 135.5023, flux: 9.5 },
  { name: 'Kyoto', lat: 35.0116, lon: 135.7681, flux: 2.2 },
  { name: 'Kobe', lat: 34.6901, lon: 135.1955, flux: 2.2 },
  { name: 'Nagoya', lat: 35.1815, lon: 136.9066, flux: 6.0 },
  { name: 'Sapporo', lat: 43.0618, lon: 141.3545, flux: 3.2 },
  { name: 'Fukuoka', lat: 33.5902, lon: 130.4017, flux: 3.4 },
  { name: 'Sendai', lat: 38.2682, lon: 140.8694, flux: 2.4 },
  { name: 'Kofu', lat: 35.6621, lon: 138.5683, flux: 0.45 },
  { name: 'Matsumoto', lat: 36.238, lon: 137.972, flux: 0.4 },
  { name: 'Seoul', lat: 37.5665, lon: 126.978, flux: 10.0 },
  { name: 'Shanghai', lat: 31.2304, lon: 121.4737, flux: 11.0 },
  { name: 'Beijing', lat: 39.9042, lon: 116.4074, flux: 10.5 },
  { name: 'Hong Kong', lat: 22.3193, lon: 114.1694, flux: 7.0 },
  { name: 'Taipei', lat: 25.033, lon: 121.5654, flux: 5.5 },
  { name: 'Singapore', lat: 1.3521, lon: 103.8198, flux: 7.5 },
  { name: 'Bangkok', lat: 13.7563, lon: 100.5018, flux: 8.0 },
  { name: 'Mumbai', lat: 19.076, lon: 72.8777, flux: 8.5 },
  { name: 'Delhi', lat: 28.7041, lon: 77.1025, flux: 9.0 },
  { name: 'Dubai', lat: 25.2048, lon: 55.2708, flux: 7.5 },
  { name: 'London', lat: 51.5072, lon: -0.1276, flux: 9.5 },
  { name: 'Paris', lat: 48.8566, lon: 2.3522, flux: 9.0 },
  { name: 'Berlin', lat: 52.52, lon: 13.405, flux: 5.5 },
  { name: 'Madrid', lat: 40.4168, lon: -3.7038, flux: 6.0 },
  { name: 'Rome', lat: 41.9028, lon: 12.4964, flux: 5.5 },
  { name: 'Milan', lat: 45.4642, lon: 9.19, flux: 6.0 },
  { name: 'Amsterdam', lat: 52.3676, lon: 4.9041, flux: 5.5 },
  { name: 'Cairo', lat: 30.0444, lon: 31.2357, flux: 8.0 },
  { name: 'Reykjavik', lat: 64.1466, lon: -21.9426, flux: 1.4 },
  { name: 'New York', lat: 40.7128, lon: -74.006, flux: 12.0 },
  { name: 'Los Angeles', lat: 34.0522, lon: -118.2437, flux: 10.5 },
  { name: 'Chicago', lat: 41.8781, lon: -87.6298, flux: 8.5 },
  { name: 'Las Vegas', lat: 36.1699, lon: -115.1398, flux: 6.5 },
  { name: 'Phoenix', lat: 33.4484, lon: -112.074, flux: 6.0 },
  { name: 'San Francisco', lat: 37.7749, lon: -122.4194, flux: 7.0 },
  { name: 'Seattle', lat: 47.6062, lon: -122.3321, flux: 5.0 },
  { name: 'Toronto', lat: 43.6532, lon: -79.3832, flux: 7.5 },
  { name: 'Mexico City', lat: 19.4326, lon: -99.1332, flux: 9.5 },
  { name: 'Sao Paulo', lat: -23.5505, lon: -46.6333, flux: 10.0 },
  { name: 'Santiago', lat: -33.4489, lon: -70.6693, flux: 5.5 },
  { name: 'Sydney', lat: -33.8688, lon: 151.2093, flux: 6.5 },
  { name: 'Melbourne', lat: -37.8136, lon: 144.9631, flux: 6.0 },
  { name: 'Auckland', lat: -36.8509, lon: 174.7645, flux: 3.5 },
  { name: 'Honolulu', lat: 21.3069, lon: -157.8583, flux: 3.0 },
  { name: 'Hilo', lat: 19.7297, lon: -155.09, flux: 0.7 }
];

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function haversineAndBearing(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): { distanceKm: number; azimuthDeg: number } {
  const phi1 = lat1 * DEG2RAD;
  const phi2 = lat2 * DEG2RAD;
  const dPhi = (lat2 - lat1) * DEG2RAD;
  const dLambda = (lon2 - lon1) * DEG2RAD;

  const a =
    Math.sin(dPhi / 2) * Math.sin(dPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) * Math.sin(dLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distanceKm = 6371 * c;

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const azimuthDeg = (Math.atan2(y, x) * RAD2DEG + 360) % 360;

  return { distanceKm, azimuthDeg };
}

export function bortleToMpsas(bortle: number): number {
  const table: Record<number, number> = {
    1: 21.99,
    2: 21.89,
    3: 21.69,
    4: 21.25,
    5: 20.49,
    6: 19.5,
    7: 18.94,
    8: 18.38,
    9: 17.8
  };
  return table[Math.min(9, Math.max(1, Math.round(bortle)))] ?? 20.5;
}

export function bortleToLimitingMag(bortle: number): number {
  const table: Record<number, number> = {
    1: 7.6,
    2: 7.1,
    3: 6.6,
    4: 6.2,
    5: 5.6,
    6: 5.1,
    7: 4.6,
    8: 4.1,
    9: 3.6
  };
  return table[Math.min(9, Math.max(1, Math.round(bortle)))] ?? 5.5;
}

const COMPASS_16 = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW'
];

function findNearestCity(lat: number, lon: number): { name: string | null; distKm: number | null } {
  let name: string | null = null;
  let distKm: number | null = null;
  for (const city of GLOBAL_URBAN_CENTERS) {
    const { distanceKm } = haversineAndBearing(lat, lon, city.lat, city.lon);
    if (distKm === null || distanceKm < distKm) {
      distKm = distanceKm;
      name = city.name;
    }
  }
  return { name, distKm: distKm !== null ? Math.round(distKm) : null };
}

function smoothCircular(src: Float32Array, sigmaBins: number): Float32Array {
  const n = src.length;
  const out = new Float32Array(n);
  const reach = Math.ceil(sigmaBins * 3);
  const weights: number[] = [];
  let wSum = 0;
  for (let k = -reach; k <= reach; k++) {
    const w = Math.exp(-(k * k) / (2 * sigmaBins * sigmaBins));
    weights.push(w);
    wSum += w;
  }
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -reach; k <= reach; k++) {
      acc += src[(((i + k) % n) + n) % n] * weights[k + reach];
    }
    out[i] = acc / wSum;
  }
  return out;
}

/**
 * VIIRS-grid model: integrates real satellite-measured upward radiance within 300 km, so rural towns,
 * coastal strips and remote islands get their own zenith skyglow and directional horizon domes.
 */
function estimateFromGrid(
  grid: LightGrid,
  lat: number,
  lon: number,
  bortleOverride: number | undefined,
  observerElevationM: number
): LightPollutionEstimate {
  const sg = computeGridSkyglow(grid, lat, lon, observerElevationM);
  const modelMpsas = ratioToMpsas(sg.artificialRatio);
  const estimatedBortle = mpsasToBortle(modelMpsas);
  const bortle =
    bortleOverride !== undefined ? Math.min(9, Math.max(1, Math.round(bortleOverride))) : estimatedBortle;

  // Narrow city cores + broad scattered dome, compressed to the shader's 0..~1 range
  const narrow = smoothCircular(sg.azimuthRaw, 1.6);
  const broad = smoothCircular(sg.azimuthRaw, 5.0);
  const domeShape = new Float32Array(72);
  for (let i = 0; i < 72; i++) {
    const raw = narrow[i] * 0.55 + broad[i] * 0.75;
    domeShape[i] = 0.95 * (1 - Math.exp(-raw));
  }

  const ambientBase = Math.max(0, (bortle - 2) / 7) * 0.25;
  const scaleFactor =
    bortleOverride !== undefined ? Math.max(0.04, (bortle - 1) / Math.max(1, estimatedBortle - 1)) : 1;
  const azimuthGlow = new Float32Array(72);
  for (let i = 0; i < 72; i++) {
    azimuthGlow[i] = Math.min(1.2, ambientBase + domeShape[i] * scaleFactor);
  }

  // Name horizon domes: greedy peak picking with 25 deg non-maximum suppression (saturated city
  // skies produce plateaus), labelled by a catalogued city in that direction when one exists.
  const domes: LightDome[] = [];
  const taken = new Uint8Array(72);
  const order = Array.from({ length: 72 }, (_, i) => i).sort((a, b) => sg.azimuthRaw[b] - sg.azimuthRaw[a]);
  for (const i of order) {
    if (domes.length >= 6) break;
    const v = domeShape[i];
    if (v < 0.04 || sg.azimuthRaw[i] <= 0) break;
    if (taken[i]) continue;
    for (let k = -5; k <= 5; k++) taken[(i + k + 72) % 72] = 1;
    const azimuthDeg = i * 5 + 2.5;
    const distanceKm = Math.round(sg.azimuthDistKm[i] || 0);
    let cityName = `Town glow ${COMPASS_16[Math.round(azimuthDeg / 22.5) % 16]}`;
    let bestScore = Infinity;
    for (const city of GLOBAL_URBAN_CENTERS) {
      const hb = haversineAndBearing(lat, lon, city.lat, city.lon);
      let dAz = Math.abs(hb.azimuthDeg - azimuthDeg);
      if (dAz > 180) dAz = 360 - dAz;
      if (dAz > 14 || hb.distanceKm > 320 || hb.distanceKm < 3) continue;
      const score = dAz / 14 + Math.abs(Math.log((hb.distanceKm + 5) / (distanceKm + 5)));
      if (score < bestScore && score < 1.4) {
        bestScore = score;
        cityName = city.name;
      }
    }
    let halfWidth = 1;
    while (halfWidth < 12 && domeShape[(i + halfWidth) % 72] > v * 0.5) halfWidth++;
    domes.push({
      cityName,
      azimuthDeg,
      distanceKm,
      intensity: v,
      angularRadiusDeg: Math.max(10, Math.min(58, halfWidth * 5))
    });
  }
  domes.sort((a, b) => b.intensity - a.intensity);

  const nearest = findNearestCity(lat, lon);
  return {
    bortle,
    zenithMpsas: bortleOverride !== undefined ? bortleToMpsas(bortle) : Math.round(modelMpsas * 100) / 100,
    limitingMagnitude: bortleToLimitingMag(bortle),
    domes: domes.slice(0, 6),
    azimuthGlow,
    nearestCity: nearest.name,
    nearestCityDistKm: nearest.distKm,
    source: 'viirs-grid',
    artificialRatio: Math.round(sg.artificialRatio * 1000) / 1000
  };
}

export function estimateLightPollution(
  lat: number,
  lon: number,
  bortleOverride?: number,
  observerElevationM = 0
): LightPollutionEstimate {
  const grid = getLoadedLightGrid();
  if (grid) return estimateFromGrid(grid, lat, lon, bortleOverride, observerElevationM);
  return estimateFromCityModel(lat, lon, bortleOverride);
}

/** Fallback (grid not yet loaded / unavailable): compact 55-city Walker's-law model. */
function estimateFromCityModel(lat: number, lon: number, bortleOverride?: number): LightPollutionEstimate {
  const domes: LightDome[] = [];
  let totalSkyFlux = 0;
  let nearestCity: string | null = null;
  let nearestCityDistKm: number | null = null;

  for (const city of GLOBAL_URBAN_CENTERS) {
    const { distanceKm, azimuthDeg } = haversineAndBearing(lat, lon, city.lat, city.lon);
    if (nearestCityDistKm === null || distanceKm < nearestCityDistKm) {
      nearestCityDistKm = distanceKm;
      nearestCity = city.name;
    }

    if (distanceKm < 260) {
      // Walker's law approximation for skyglow contribution
      const effectiveDist = Math.max(8, distanceKm);
      const contribution = (city.flux * 95) / Math.pow(effectiveDist, 2.05);
      totalSkyFlux += contribution;

      // Horizon dome visual intensity decays a bit slower with distance than zenith brightness
      const horizonIntensity = Math.min(0.95, (city.flux * 130) / Math.pow(effectiveDist, 1.65));
      if (horizonIntensity > 0.03) {
        domes.push({
          cityName: city.name,
          azimuthDeg,
          distanceKm: Math.round(distanceKm),
          intensity: horizonIntensity,
          angularRadiusDeg: Math.max(16, Math.min(58, 52 - distanceKm * 0.18))
        });
      }
    }
  }

  domes.sort((a, b) => b.intensity - a.intensity);

  // Convert flux to Bortle 1..9
  let estimatedBortle = 1;
  if (totalSkyFlux > 6.0) estimatedBortle = 9;
  else if (totalSkyFlux > 3.2) estimatedBortle = 8;
  else if (totalSkyFlux > 1.7) estimatedBortle = 7;
  else if (totalSkyFlux > 0.95) estimatedBortle = 6;
  else if (totalSkyFlux > 0.52) estimatedBortle = 5;
  else if (totalSkyFlux > 0.22) estimatedBortle = 4;
  else if (totalSkyFlux > 0.08) estimatedBortle = 3;
  else if (totalSkyFlux > 0.02) estimatedBortle = 2;

  const bortle =
    bortleOverride !== undefined ? Math.min(9, Math.max(1, Math.round(bortleOverride))) : estimatedBortle;

  // Build 72-bin (5 deg resolution) directional glow array
  const azimuthGlow = new Float32Array(72);
  const ambientBase = Math.max(0, (bortle - 2) / 7) * 0.25;
  const scaleFactor =
    bortleOverride !== undefined ? Math.max(0.04, (bortle - 1) / Math.max(1, estimatedBortle - 1)) : 1;

  for (let i = 0; i < 72; i++) {
    const az = i * 5;
    let glow = ambientBase;
    for (const dome of domes.slice(0, 12)) {
      let diff = Math.abs(az - dome.azimuthDeg);
      if (diff > 180) diff = 360 - diff;
      if (diff < dome.angularRadiusDeg * 1.65) {
        const w = Math.exp(-(diff * diff) / (2 * dome.angularRadiusDeg * dome.angularRadiusDeg * 0.36));
        glow += dome.intensity * w * scaleFactor;
      }
    }
    azimuthGlow[i] = Math.min(1.2, glow);
  }

  return {
    bortle,
    zenithMpsas: bortleToMpsas(bortle),
    limitingMagnitude: bortleToLimitingMag(bortle),
    domes: domes.slice(0, 6),
    azimuthGlow,
    nearestCity,
    nearestCityDistKm: nearestCityDistKm !== null ? Math.round(nearestCityDistKm) : null,
    source: 'city-model'
  };
}
