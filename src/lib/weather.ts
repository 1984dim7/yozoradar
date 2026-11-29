import { computeCelestialSnapshot } from './astronomy';
import { predictCalibratedCloudBlock } from './cloudCalibration';
import { bortleToLimitingMag } from './lightPollution';
import type { BestWindowSummary, HourlyWeather, SkyScores, WeatherForecast } from './types';

const forecastCache = new Map<string, WeatherForecast>();

function roundGrid(val: number): number {
  return Math.round(val * 20) / 20; // 0.05 deg grid cache
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  const diff = (((b - a) % 360) + 540) % 360 - 180;
  return (((a + diff * t) % 360) + 360) % 360;
}

function finiteOr(val: unknown, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function buildFallbackForecast(lat: number, lon: number): WeatherForecast {
  const now = Date.now();
  const baseHour = Math.floor(now / 3600_000) * 3600_000;
  const hourly: HourlyWeather[] = [];

  for (let i = 0; i < 72; i++) {
    const ts = baseHour + i * 3600_000;
    const wave = Math.sin(i * 0.22 + lat * 0.1);
    const cloudHigh = Math.max(0, Math.min(100, Math.round(28 + wave * 24)));
    const cloudMid = Math.max(0, Math.min(100, Math.round(14 + Math.cos(i * 0.19) * 14)));
    const cloudLow = Math.max(0, Math.min(100, Math.round(8 + Math.sin(i * 0.14 + 1.2) * 10)));
    const cloudCover = Math.min(100, Math.round(Math.max(cloudLow, cloudMid * 0.85, cloudHigh * 0.6)));
    const baseDir = (((255 + Math.sin(i * 0.12) * 28) % 360) + 360) % 360;
    hourly.push({
      time: new Date(ts).toISOString(),
      timestampMs: ts,
      cloudCover,
      cloudLow,
      cloudMid,
      cloudHigh,
      humidity: Math.round(52 + Math.cos(i * 0.25) * 16),
      visibilityMeters: 24000,
      temperatureC: Math.round((14 - Math.abs(lat) * 0.12 + Math.sin(i * 0.26) * 5) * 10) / 10,
      windSpeedKmh: 9,
      windDirectionDeg: Math.round(baseDir),
      windLowSpeedKmh: 20,
      windLowDirDeg: Math.round((baseDir + 15) % 360),
      windMidSpeedKmh: 42,
      windMidDirDeg: Math.round((baseDir + 25) % 360),
      windHighSpeedKmh: 78,
      windHighDirDeg: 270,
      pressureHpa: 1016
    });
  }

  return {
    lat,
    lon,
    timezone: 'UTC',
    fetchedAtMs: now,
    source: 'fallback',
    hourly
  };
}

const BASE_HOURLY_VARS =
  'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,relative_humidity_2m,visibility,temperature_2m,wind_speed_10m,wind_direction_10m,surface_pressure';
const UPPER_WIND_VARS =
  'wind_speed_850hPa,wind_direction_850hPa,wind_speed_500hPa,wind_direction_500hPa,wind_speed_300hPa,wind_direction_300hPa';

export async function fetchWeatherForecast(lat: number, lon: number): Promise<WeatherForecast> {
  const key = `${roundGrid(lat).toFixed(2)},${roundGrid(lon).toFixed(2)}`;
  const cached = forecastCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < 15 * 60_000) {
    return cached;
  }

  const buildUrl = (includeUpperWind: boolean) => {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', lat.toFixed(4));
    url.searchParams.set('longitude', lon.toFixed(4));
    url.searchParams.set('hourly', includeUpperWind ? `${BASE_HOURLY_VARS},${UPPER_WIND_VARS}` : BASE_HOURLY_VARS);
    url.searchParams.set('forecast_days', '4');
    url.searchParams.set('timezone', 'GMT');
    return url.toString();
  };

  try {
    let res = await fetch(buildUrl(true), { signal: AbortSignal.timeout(9000) });
    if (!res.ok) {
      res = await fetch(buildUrl(false), { signal: AbortSignal.timeout(9000) });
    }
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    const data = await res.json();
    const h = data.hourly;
    if (!h || !Array.isArray(h.time)) throw new Error('Malformed Open-Meteo payload');

    const hourly: HourlyWeather[] = [];
    const nowHourFloor = Math.floor(Date.now() / 3600_000) * 3600_000;

    for (let i = 0; i < h.time.length && hourly.length < 72; i++) {
      const iso = `${h.time[i]}Z`;
      const ts = Date.parse(iso);
      if (Number.isNaN(ts) || ts < nowHourFloor - 3600_000) continue;

      const wind10 = finiteOr(h.wind_speed_10m?.[i], 8);
      const dir10 = ((finiteOr(h.wind_direction_10m?.[i], 255) % 360) + 360) % 360;
      const windLow = finiteOr(h.wind_speed_850hPa?.[i], Math.max(8, wind10 * 1.65));
      const dirLow = ((finiteOr(h.wind_direction_850hPa?.[i], dir10 + 18) % 360) + 360) % 360;
      const windMid = finiteOr(h.wind_speed_500hPa?.[i], Math.max(18, wind10 * 2.8));
      const dirMid = ((finiteOr(h.wind_direction_500hPa?.[i], dir10 + 30) % 360) + 360) % 360;
      const windHigh = finiteOr(h.wind_speed_300hPa?.[i], Math.max(35, wind10 * 4.2));
      const dirHigh = ((finiteOr(h.wind_direction_300hPa?.[i], 270) % 360) + 360) % 360;

      hourly.push({
        time: iso,
        timestampMs: ts,
        cloudCover: Number(h.cloud_cover?.[i] ?? 0),
        cloudLow: Number(h.cloud_cover_low?.[i] ?? 0),
        cloudMid: Number(h.cloud_cover_mid?.[i] ?? 0),
        cloudHigh: Number(h.cloud_cover_high?.[i] ?? 0),
        humidity: Number(h.relative_humidity_2m?.[i] ?? 55),
        visibilityMeters: Number(h.visibility?.[i] ?? 24000),
        temperatureC: Number(h.temperature_2m?.[i] ?? 15),
        windSpeedKmh: wind10,
        windDirectionDeg: Math.round(dir10),
        windLowSpeedKmh: Math.round(windLow * 10) / 10,
        windLowDirDeg: Math.round(dirLow),
        windMidSpeedKmh: Math.round(windMid * 10) / 10,
        windMidDirDeg: Math.round(dirMid),
        windHighSpeedKmh: Math.round(windHigh * 10) / 10,
        windHighDirDeg: Math.round(dirHigh),
        pressureHpa: Number(h.surface_pressure?.[i] ?? 1013)
      });
    }

    if (hourly.length === 0) throw new Error('Empty forecast hours');

    const forecast: WeatherForecast = {
      lat,
      lon,
      timezone: data.timezone || 'UTC',
      fetchedAtMs: Date.now(),
      source: 'open-meteo',
      hourly
    };
    forecastCache.set(key, forecast);
    return forecast;
  } catch {
    return buildFallbackForecast(lat, lon);
  }
}

export function interpolateWeatherAt(forecast: WeatherForecast, timestampMs: number): HourlyWeather {
  const list = forecast.hourly;
  if (list.length === 0) return buildFallbackForecast(forecast.lat, forecast.lon).hourly[0];
  if (timestampMs <= list[0].timestampMs) return list[0];
  if (timestampMs >= list[list.length - 1].timestampMs) return list[list.length - 1];

  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i];
    const b = list[i + 1];
    if (timestampMs >= a.timestampMs && timestampMs <= b.timestampMs) {
      const t = (timestampMs - a.timestampMs) / Math.max(1, b.timestampMs - a.timestampMs);
      const lerp = (x: number, y: number) => x + (y - x) * t;
      const aDir10 = a.windDirectionDeg ?? 255;
      const bDir10 = b.windDirectionDeg ?? aDir10;
      const aLowSpd = a.windLowSpeedKmh ?? Math.max(8, a.windSpeedKmh * 1.65);
      const bLowSpd = b.windLowSpeedKmh ?? Math.max(8, b.windSpeedKmh * 1.65);
      const aMidSpd = a.windMidSpeedKmh ?? Math.max(18, a.windSpeedKmh * 2.8);
      const bMidSpd = b.windMidSpeedKmh ?? Math.max(18, b.windSpeedKmh * 2.8);
      const aHighSpd = a.windHighSpeedKmh ?? Math.max(35, a.windSpeedKmh * 4.2);
      const bHighSpd = b.windHighSpeedKmh ?? Math.max(35, b.windSpeedKmh * 4.2);

      return {
        time: new Date(timestampMs).toISOString(),
        timestampMs,
        cloudCover: Math.round(lerp(a.cloudCover, b.cloudCover)),
        cloudLow: Math.round(lerp(a.cloudLow, b.cloudLow)),
        cloudMid: Math.round(lerp(a.cloudMid, b.cloudMid)),
        cloudHigh: Math.round(lerp(a.cloudHigh, b.cloudHigh)),
        humidity: Math.round(lerp(a.humidity, b.humidity)),
        visibilityMeters: Math.round(lerp(a.visibilityMeters, b.visibilityMeters)),
        temperatureC: Math.round(lerp(a.temperatureC, b.temperatureC) * 10) / 10,
        windSpeedKmh: Math.round(lerp(a.windSpeedKmh, b.windSpeedKmh) * 10) / 10,
        windDirectionDeg: Math.round(lerpAngleDeg(aDir10, bDir10, t)),
        windLowSpeedKmh: Math.round(lerp(aLowSpd, bLowSpd) * 10) / 10,
        windLowDirDeg: Math.round(lerpAngleDeg(a.windLowDirDeg ?? aDir10, b.windLowDirDeg ?? bDir10, t)),
        windMidSpeedKmh: Math.round(lerp(aMidSpd, bMidSpd) * 10) / 10,
        windMidDirDeg: Math.round(lerpAngleDeg(a.windMidDirDeg ?? aDir10, b.windMidDirDeg ?? bDir10, t)),
        windHighSpeedKmh: Math.round(lerp(aHighSpd, bHighSpd) * 10) / 10,
        windHighDirDeg: Math.round(lerpAngleDeg(a.windHighDirDeg ?? 270, b.windHighDirDeg ?? 270, t)),
        pressureHpa: Math.round(lerp(a.pressureHpa, b.pressureHpa))
      };
    }
  }
  return list[0];
}

export interface CloudAdvectionState {
  driftLow: [number, number];
  driftMid: [number, number];
  driftHigh: [number, number];
  morph: [number, number, number];
  surfaceWindDirXZ: [number, number];
}

interface CumulativeWindTrack {
  baseMs: number;
  timesMs: number[];
  lowKmX: Float64Array;
  lowKmZ: Float64Array;
  midKmX: Float64Array;
  midKmZ: Float64Array;
  highKmX: Float64Array;
  highKmZ: Float64Array;
}

const windTrackCache = new WeakMap<WeatherForecast, CumulativeWindTrack>();

/** Meteorological direction (deg FROM which wind blows, 0=N, 90=E) -> scene travel vector (km/s, +X=E, +Z=S). */
function windTravelKmPerSec(speedKmh: number, dirFromDeg: number): [number, number] {
  const rad = (dirFromDeg * Math.PI) / 180;
  const kmPerSec = Math.max(0, speedKmh) / 3600;
  return [-Math.sin(rad) * kmPerSec, Math.cos(rad) * kmPerSec];
}

function getWindTrack(forecast: WeatherForecast): CumulativeWindTrack {
  const cached = windTrackCache.get(forecast);
  if (cached) return cached;

  const list = forecast.hourly;
  const n = list.length;
  const timesMs = new Array<number>(n);
  const lowKmX = new Float64Array(n);
  const lowKmZ = new Float64Array(n);
  const midKmX = new Float64Array(n);
  const midKmZ = new Float64Array(n);
  const highKmX = new Float64Array(n);
  const highKmZ = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    timesMs[i] = list[i].timestampMs;
    if (i === 0) continue;
    const dtSec = Math.max(0, (list[i].timestampMs - list[i - 1].timestampMs) * 0.001);
    const a = list[i - 1];
    const b = list[i];

    const [alx, alz] = windTravelKmPerSec(
      a.windLowSpeedKmh ?? Math.max(8, a.windSpeedKmh * 1.65),
      a.windLowDirDeg ?? a.windDirectionDeg ?? 255
    );
    const [blx, blz] = windTravelKmPerSec(
      b.windLowSpeedKmh ?? Math.max(8, b.windSpeedKmh * 1.65),
      b.windLowDirDeg ?? b.windDirectionDeg ?? 255
    );
    lowKmX[i] = lowKmX[i - 1] + 0.5 * (alx + blx) * dtSec;
    lowKmZ[i] = lowKmZ[i - 1] + 0.5 * (alz + blz) * dtSec;

    const [amx, amz] = windTravelKmPerSec(
      a.windMidSpeedKmh ?? Math.max(18, a.windSpeedKmh * 2.8),
      a.windMidDirDeg ?? a.windDirectionDeg ?? 255
    );
    const [bmx, bmz] = windTravelKmPerSec(
      b.windMidSpeedKmh ?? Math.max(18, b.windSpeedKmh * 2.8),
      b.windMidDirDeg ?? b.windDirectionDeg ?? 255
    );
    midKmX[i] = midKmX[i - 1] + 0.5 * (amx + bmx) * dtSec;
    midKmZ[i] = midKmZ[i - 1] + 0.5 * (amz + bmz) * dtSec;

    const [ahx, ahz] = windTravelKmPerSec(
      a.windHighSpeedKmh ?? Math.max(35, a.windSpeedKmh * 4.2),
      a.windHighDirDeg ?? 270
    );
    const [bhx, bhz] = windTravelKmPerSec(
      b.windHighSpeedKmh ?? Math.max(35, b.windSpeedKmh * 4.2),
      b.windHighDirDeg ?? 270
    );
    highKmX[i] = highKmX[i - 1] + 0.5 * (ahx + bhx) * dtSec;
    highKmZ[i] = highKmZ[i - 1] + 0.5 * (ahz + bhz) * dtSec;
  }

  const track: CumulativeWindTrack = {
    baseMs: list[0]?.timestampMs ?? Date.now(),
    timesMs,
    lowKmX,
    lowKmZ,
    midKmX,
    midKmZ,
    highKmX,
    highKmZ
  };
  windTrackCache.set(forecast, track);
  return track;
}

/**
 * Computes continuous, wind-driven UV advection and morph phase for all 3 cloud layers.
 * Combines cumulative forecast-time wind integration (so scrubbing the timeline moves clouds
 * deterministically without swinging when wind rotates) with real-time live elapsed seconds.
 */
export function computeCloudAdvection(
  forecast: WeatherForecast | null,
  activeWeather: HourlyWeather,
  timestampMs: number,
  liveElapsedSec: number
): CloudAdvectionState {
  const dir10 = activeWeather.windDirectionDeg ?? 255;
  const dir10Rad = (dir10 * Math.PI) / 180;
  const surfaceWindDirXZ: [number, number] = [-Math.sin(dir10Rad), Math.cos(dir10Rad)];

  const [vlx, vlz] = windTravelKmPerSec(
    activeWeather.windLowSpeedKmh ?? Math.max(8, activeWeather.windSpeedKmh * 1.65),
    activeWeather.windLowDirDeg ?? dir10
  );
  const [vmx, vmz] = windTravelKmPerSec(
    activeWeather.windMidSpeedKmh ?? Math.max(18, activeWeather.windSpeedKmh * 2.8),
    activeWeather.windMidDirDeg ?? dir10
  );
  const [vhx, vhz] = windTravelKmPerSec(
    activeWeather.windHighSpeedKmh ?? Math.max(35, activeWeather.windSpeedKmh * 4.2),
    activeWeather.windHighDirDeg ?? 270
  );

  let lowKmX = 0;
  let lowKmZ = 0;
  let midKmX = 0;
  let midKmZ = 0;
  let highKmX = 0;
  let highKmZ = 0;
  let simSec = liveElapsedSec;

  if (forecast && forecast.hourly.length > 0) {
    const tr = getWindTrack(forecast);
    const times = tr.timesMs;
    const n = times.length;
    const inForecastRange =
      timestampMs >= times[0] - 86400_000 && timestampMs <= times[n - 1] + 86400_000;

    if (!inForecastRange) {
      // Astro Simulator Mode (months/years away): anchor to a local 7-day epoch so float32 GLSL UVs stay crisp
      const weekMs = 7 * 86400_000;
      const localSec = (((timestampMs % weekMs) + weekMs) % weekMs) * 0.001;
      simSec = localSec + liveElapsedSec;
      lowKmX = vlx * localSec;
      lowKmZ = vlz * localSec;
      midKmX = vmx * localSec;
      midKmZ = vmz * localSec;
      highKmX = vhx * localSec;
      highKmZ = vhz * localSec;
    } else {
      simSec = (timestampMs - tr.baseMs) * 0.001 + liveElapsedSec;

      if (timestampMs <= times[0]) {
        const dt = (timestampMs - times[0]) * 0.001;
        lowKmX = vlx * dt;
        lowKmZ = vlz * dt;
        midKmX = vmx * dt;
        midKmZ = vmz * dt;
        highKmX = vhx * dt;
        highKmZ = vhz * dt;
      } else if (timestampMs >= times[n - 1]) {
        const dt = (timestampMs - times[n - 1]) * 0.001;
        lowKmX = tr.lowKmX[n - 1] + vlx * dt;
        lowKmZ = tr.lowKmZ[n - 1] + vlz * dt;
        midKmX = tr.midKmX[n - 1] + vmx * dt;
        midKmZ = tr.midKmZ[n - 1] + vmz * dt;
        highKmX = tr.highKmX[n - 1] + vhx * dt;
        highKmZ = tr.highKmZ[n - 1] + vhz * dt;
      } else {
        let lo = 0;
        let hi = n - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (times[mid] <= timestampMs) lo = mid;
          else hi = mid;
        }
        const f = (timestampMs - times[lo]) / Math.max(1, times[hi] - times[lo]);
        lowKmX = tr.lowKmX[lo] + (tr.lowKmX[hi] - tr.lowKmX[lo]) * f;
        lowKmZ = tr.lowKmZ[lo] + (tr.lowKmZ[hi] - tr.lowKmZ[lo]) * f;
        midKmX = tr.midKmX[lo] + (tr.midKmX[hi] - tr.midKmX[lo]) * f;
        midKmZ = tr.midKmZ[lo] + (tr.midKmZ[hi] - tr.midKmZ[lo]) * f;
        highKmX = tr.highKmX[lo] + (tr.highKmX[hi] - tr.highKmX[lo]) * f;
        highKmZ = tr.highKmZ[lo] + (tr.highKmZ[hi] - tr.highKmZ[lo]) * f;
      }
    }
  }

  // Add real-time drift so clouds visibly travel over tens of seconds even when timeline is paused
  lowKmX += vlx * liveElapsedSec;
  lowKmZ += vlz * liveElapsedSec;
  midKmX += vmx * liveElapsedSec;
  midKmZ += vmz * liveElapsedSec;
  highKmX += vhx * liveElapsedSec;
  highKmZ += vhz * liveElapsedSec;

  // Convert real-world km travel into shader UV drift (-travel / layerHeightKm * layerUvScale)
  const H_LOW_KM = 1.6;
  const H_MID_KM = 4.8;
  const H_HIGH_KM = 9.2;

  return {
    driftLow: [(-lowKmX / H_LOW_KM) * 1.35, (-lowKmZ / H_LOW_KM) * 1.35],
    driftMid: [(-midKmX / H_MID_KM) * 1.1875, (-midKmZ / H_MID_KM) * 1.1875],
    driftHigh: [(-highKmX / H_HIGH_KM) * 0.77, (-highKmZ / H_HIGH_KM) * 1.89],
    // Organic evolution (turnover timescales: low ~10 min, mid ~22 min, high ~40 min)
    morph: [simSec / 600, simSec / 1320, simSec / 2400],
    surfaceWindDirXZ
  };
}

/**
 * Synthetic seasonal weather for Astro Simulator Mode (dates outside the 72h Open-Meteo window).
 * Clear sky by default (manualCloudPct = 0) with hemisphere-aware seasonal temperature, humidity,
 * and upper-air jet-stream speed.
 */
export function buildAstroModeWeather(timestampMs: number, lat: number, manualCloudPct = 0): HourlyWeather {
  const d = new Date(timestampMs);
  const startOfYear = Date.UTC(d.getUTCFullYear(), 0, 1);
  const doy = (timestampMs - startOfYear) / 86400_000;
  const hemiSign = lat >= 0 ? 1 : -1;
  const seasonCos = Math.cos(((doy - 200) / 365.2422) * Math.PI * 2) * hemiSign;
  const absLat = Math.abs(lat);
  const meanTemp = 27 - absLat * 0.42;
  const seasonalSwing = Math.min(14, absLat * 0.34);
  const temperatureC = Math.round((meanTemp + seasonCos * seasonalSwing) * 10) / 10;
  const humidity = Math.round(Math.max(22, Math.min(85, 52 + seasonCos * 16)));
  const winterFactor = (1 - seasonCos) * 0.5;
  const midLatJet = Math.exp(-Math.pow((absLat - 36) / 18, 2));
  const windHighSpeedKmh = Math.round((45 + winterFactor * 75 * midLatJet) * 10) / 10;

  const c = Math.max(0, Math.min(100, Math.round(manualCloudPct)));
  const cloudLow = Math.round(c * 0.65);
  const cloudMid = Math.round(c * 0.8);
  const cloudHigh = Math.round(Math.min(100, c * 1.1));

  return {
    time: d.toISOString(),
    timestampMs,
    cloudCover: c,
    cloudLow,
    cloudMid,
    cloudHigh,
    humidity,
    visibilityMeters: Math.round(32000 - humidity * 140),
    temperatureC,
    windSpeedKmh: Math.round((7 + winterFactor * 6) * 10) / 10,
    windDirectionDeg: 265,
    windLowSpeedKmh: Math.round((16 + winterFactor * 12) * 10) / 10,
    windLowDirDeg: 270,
    windMidSpeedKmh: Math.round((34 + winterFactor * 26) * 10) / 10,
    windMidDirDeg: 272,
    windHighSpeedKmh,
    windHighDirDeg: 270,
    pressureHpa: 1016
  };
}

export function computeSkyScores(
  weather: HourlyWeather,
  bortle: number,
  sunAltDeg: number,
  moonAltDeg: number,
  moonIllum: number,
  galacticCoreAltDeg: number,
  elevationM = 0
): SkyScores {
  // 1. Stargazing Score (0..100)
  // Cloud penalty: calibrated by 11k-observation M1 Air ML model (Satellite IR + NOAA/IEM METAR)
  const effectiveCloudBlock = predictCalibratedCloudBlock(weather, {
    sunAltDeg,
    elevationM
  }).calibratedCloudBlock;
  const cloudClearFactor = Math.pow(1 - effectiveCloudBlock, 1.35);

  // Twilight penalty
  let darknessFactor = 1;
  if (sunAltDeg >= 0) darknessFactor = 0.0;
  else if (sunAltDeg > -6) darknessFactor = 0.08;
  else if (sunAltDeg > -12) darknessFactor = 0.42;
  else if (sunAltDeg > -18) darknessFactor = 0.78;

  // Moon glare penalty when Moon is above horizon
  const moonAbove = Math.max(0, Math.min(1, (moonAltDeg + 2) / 30));
  const moonPenalty = moonAbove * Math.pow(moonIllum, 1.2) * 0.38;

  // Bortle darkness quality
  const bortleFactor = Math.max(0.28, 1 - (bortle - 1) * 0.08);

  // Humidity haze penalty
  const humidityFactor = weather.humidity > 85 ? 0.85 : weather.humidity > 72 ? 0.93 : 1.0;

  const rawStar = 100 * cloudClearFactor * darknessFactor * (1 - moonPenalty) * bortleFactor * humidityFactor;
  const stargazingScore = Math.round(Math.max(0, Math.min(100, rawStar)));

  // 2. Sunset / Sunrise Glow Score (0..100)
  // High & mid clouds (20-70%) create vivid red/magenta undersides; low clouds block the sun.
  const highMidScore =
    weather.cloudHigh * 0.65 + weather.cloudMid * 0.45 > 0
      ? Math.exp(-Math.pow((weather.cloudHigh * 0.65 + weather.cloudMid * 0.45 - 45) / 38, 2))
      : 0.35;
  const lowCloudPenalty = Math.max(0, 1 - (weather.cloudLow / 100) * 1.15);
  const sunWindowWeight =
    sunAltDeg >= -8 && sunAltDeg <= 12
      ? 1.0
      : Math.max(0.35, 1 - Math.abs(sunAltDeg - 1) / 45);
  const aerosolWarmth = weather.humidity >= 35 && weather.humidity <= 78 ? 1.0 : 0.82;
  const sunsetGlowScore = Math.round(
    Math.max(0, Math.min(100, 100 * highMidScore * lowCloudPenalty * sunWindowWeight * aerosolWarmth))
  );

  // Effective limiting magnitude
  const baseLim = bortleToLimitingMag(bortle);
  const moonMagLoss = moonAbove * moonIllum * 1.9;
  const cloudMagLoss = effectiveCloudBlock * 4.5;
  const twilightMagLoss = sunAltDeg > -18 ? Math.max(0, (sunAltDeg + 18) * 0.35) : 0;
  const effectiveLimitingMag = Math.round((baseLim - moonMagLoss - cloudMagLoss - twilightMagLoss) * 10) / 10;

  let milkyWayVisibility: SkyScores['milkyWayVisibility'] = 'Hidden';
  if (
    sunAltDeg < -13 &&
    galacticCoreAltDeg > 5 &&
    effectiveCloudBlock < 0.4 &&
    bortle <= 5 &&
    moonAbove * moonIllum < 0.45
  ) {
    if (bortle <= 2 && effectiveCloudBlock < 0.15 && moonAbove * moonIllum < 0.15) {
      milkyWayVisibility = 'Spectacular';
    } else if (bortle <= 4 && effectiveCloudBlock < 0.28) {
      milkyWayVisibility = 'Good';
    } else {
      milkyWayVisibility = 'Faint';
    }
  }

  let stargazingVerdict = 'Overcast or daylight — stars obscured';
  if (sunAltDeg > -6) stargazingVerdict = 'Daylight / bright twilight — wait for astronomical dusk';
  else if (stargazingScore >= 80) stargazingVerdict = 'Prime transparent dark sky — ideal for Milky Way & deep sky';
  else if (stargazingScore >= 58) stargazingVerdict = 'Good observing window — bright constellations & clusters clear';
  else if (stargazingScore >= 35) stargazingVerdict = 'Partial breaks or haze — planets & brightest stars visible';

  let sunsetVerdict = 'Muted horizon — heavy low cloud or dry clear sky';
  if (sunsetGlowScore >= 75) sunsetVerdict = 'High fire potential — high/mid canvas catches golden-crimson light';
  else if (sunsetGlowScore >= 50) sunsetVerdict = 'Balanced golden hour — gentle warm cloud reflections';
  else if (weather.cloudLow > 65) sunsetVerdict = 'Low stratus likely blocks direct solar disk at horizon';

  return {
    stargazingScore,
    sunsetGlowScore,
    effectiveLimitingMag,
    milkyWayVisibility,
    stargazingVerdict,
    sunsetVerdict
  };
}

export function findBestWindows(
  forecast: WeatherForecast,
  lat: number,
  lon: number,
  elevationM: number,
  bortle: number
): BestWindowSummary {
  let bestStargazingHour: HourlyWeather | null = null;
  let bestStargazingScore = -1;
  let bestSunsetHour: HourlyWeather | null = null;
  let bestSunsetScore = -1;
  const hourlyScores: BestWindowSummary['hourlyScores'] = [];

  for (const h of forecast.hourly) {
    const snap = computeCelestialSnapshot(lat, lon, elevationM, h.timestampMs, null);
    const scores = computeSkyScores(
      h,
      bortle,
      snap.sun.altitudeDeg,
      snap.moon.altitudeDeg,
      snap.moon.illumination,
      snap.galacticCore.altitudeDeg,
      elevationM
    );

    hourlyScores.push({
      timestampMs: h.timestampMs,
      time: h.time,
      stargazingScore: scores.stargazingScore,
      sunsetGlowScore: scores.sunsetGlowScore
    });

    if (snap.sun.altitudeDeg < -10 && scores.stargazingScore > bestStargazingScore) {
      bestStargazingScore = scores.stargazingScore;
      bestStargazingHour = h;
    }

    if (snap.sun.altitudeDeg >= -12 && snap.sun.altitudeDeg <= 14 && scores.sunsetGlowScore > bestSunsetScore) {
      bestSunsetScore = scores.sunsetGlowScore;
      bestSunsetHour = h;
    }
  }

  return {
    bestStargazingHour,
    bestStargazingScore: Math.max(0, bestStargazingScore),
    bestSunsetHour,
    bestSunsetScore: Math.max(0, bestSunsetScore),
    hourlyScores
  };
}
