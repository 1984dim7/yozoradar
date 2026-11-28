import { computeCelestialSnapshot } from './astronomy';
import { estimateLightPollution } from './lightPollution';
import type { HourlyWeather } from './types';
import { computeSkyScores } from './weather';

export interface NearbySpotResult {
  direction: string;
  distanceKm: number;
  lat: number;
  lon: number;
  bortle: number;
  cloudTotal: number;
  cloudLow: number;
  stargazingScore: number;
  sunsetGlowScore: number;
  bestTimeUtc: string;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function destinationPoint(latDeg: number, lonDeg: number, bearingDeg: number, distanceKm: number) {
  const R = 6371;
  const brng = bearingDeg * DEG2RAD;
  const lat1 = latDeg * DEG2RAD;
  const lon1 = lonDeg * DEG2RAD;
  const d = distanceKm / R;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng)
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );

  return {
    lat: Number((lat2 * RAD2DEG).toFixed(4)),
    lon: Number(((((lon2 * RAD2DEG + 540) % 360) - 180)).toFixed(4))
  };
}

const RADAR_VECTORS: Array<{ direction: string; bearing: number; distanceKm: number }> = [
  { direction: 'N', bearing: 0, distanceKm: 55 },
  { direction: 'NE', bearing: 45, distanceKm: 55 },
  { direction: 'E', bearing: 90, distanceKm: 55 },
  { direction: 'SE', bearing: 135, distanceKm: 55 },
  { direction: 'S', bearing: 180, distanceKm: 55 },
  { direction: 'SW', bearing: 225, distanceKm: 55 },
  { direction: 'W', bearing: 270, distanceKm: 55 },
  { direction: 'NW', bearing: 315, distanceKm: 55 },
  { direction: 'N', bearing: 0, distanceKm: 110 },
  { direction: 'E', bearing: 90, distanceKm: 110 },
  { direction: 'S', bearing: 180, distanceKm: 110 },
  { direction: 'W', bearing: 270, distanceKm: 110 }
];

export async function scanNearbyClearSkies(
  centerLat: number,
  centerLon: number,
  targetTimestampMs: number
): Promise<NearbySpotResult[]> {
  const candidates = RADAR_VECTORS.map((v) => ({
    ...v,
    ...destinationPoint(centerLat, centerLon, v.bearing, v.distanceKm)
  }));

  const lats = candidates.map((c) => c.lat.toFixed(4)).join(',');
  const lons = candidates.map((c) => c.lon.toFixed(4)).join(',');

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', lats);
  url.searchParams.set('longitude', lons);
  url.searchParams.set(
    'hourly',
    'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,relative_humidity_2m'
  );
  url.searchParams.set('forecast_days', '2');
  url.searchParams.set('timezone', 'GMT');

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Open-Meteo batch radar HTTP ${res.status}`);
  const raw = await res.json();
  const payloadList: Array<{ hourly?: Record<string, unknown[]> }> = Array.isArray(raw) ? raw : [raw];

  const results: NearbySpotResult[] = [];

  for (let idx = 0; idx < candidates.length; idx++) {
    const c = candidates[idx];
    const h = payloadList[idx]?.hourly;
    if (!h || !Array.isArray(h.time)) continue;

    const lp = estimateLightPollution(c.lat, c.lon);

    // Evaluate best dark-sky hour in next 24h (or closest to targetTimestampMs if dark)
    let bestStarScore = -1;
    let bestSunsetScore = 0;
    let bestHour: HourlyWeather | null = null;

    const times = h.time as string[];
    for (let i = 0; i < Math.min(30, times.length); i++) {
      const iso = `${times[i]}Z`;
      const ts = Date.parse(iso);
      if (Number.isNaN(ts) || ts < Date.now() - 3600_000) continue;

      const wx: HourlyWeather = {
        time: iso,
        timestampMs: ts,
        cloudCover: Number(h.cloud_cover?.[i] ?? 0),
        cloudLow: Number(h.cloud_cover_low?.[i] ?? 0),
        cloudMid: Number(h.cloud_cover_mid?.[i] ?? 0),
        cloudHigh: Number(h.cloud_cover_high?.[i] ?? 0),
        humidity: Number(h.relative_humidity_2m?.[i] ?? 55),
        visibilityMeters: 24000,
        temperatureC: 12,
        windSpeedKmh: 8,
        pressureHpa: 1015
      };

      const cel = computeCelestialSnapshot(c.lat, c.lon, 100, ts, null);
      const sc = computeSkyScores(
        wx,
        lp.bortle,
        cel.sun.altitudeDeg,
        cel.moon.altitudeDeg,
        cel.moon.illumination,
        cel.galacticCore.altitudeDeg
      );

      // Prefer dark hours; if targetTimestampMs is already dark and close, break ties toward it
      const isDark = cel.sun.altitudeDeg < -10;
      const proximityBonus = Math.abs(ts - targetTimestampMs) < 3 * 3600_000 ? 0.5 : 0;
      const rankScore = isDark ? sc.stargazingScore + proximityBonus : sc.stargazingScore * 0.25;

      if (rankScore > bestStarScore) {
        bestStarScore = rankScore;
        bestSunsetScore = sc.sunsetGlowScore;
        bestHour = wx;
      }
    }

    if (bestHour) {
      results.push({
        direction: c.direction,
        distanceKm: c.distanceKm,
        lat: c.lat,
        lon: c.lon,
        bortle: lp.bortle,
        cloudTotal: Math.round(bestHour.cloudCover),
        cloudLow: Math.round(bestHour.cloudLow),
        stargazingScore: Math.min(100, Math.round(bestStarScore)),
        sunsetGlowScore: bestSunsetScore,
        bestTimeUtc: bestHour.time
      });
    }
  }

  results.sort((a, b) => b.stargazingScore - a.stargazingScore);
  return results;
}
