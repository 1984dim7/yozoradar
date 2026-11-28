import { computeCelestialSnapshot } from './astronomy';
import { predictCalibratedCloudBlock } from './cloudCalibration';
import { bortleToLimitingMag } from './lightPollution';
import type { BestWindowSummary, HourlyWeather, SkyScores, WeatherForecast } from './types';

const forecastCache = new Map<string, WeatherForecast>();

function roundGrid(val: number): number {
  return Math.round(val * 20) / 20; // 0.05 deg grid cache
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

export async function fetchWeatherForecast(lat: number, lon: number): Promise<WeatherForecast> {
  const key = `${roundGrid(lat).toFixed(2)},${roundGrid(lon).toFixed(2)}`;
  const cached = forecastCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < 15 * 60_000) {
    return cached;
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', lat.toFixed(4));
  url.searchParams.set('longitude', lon.toFixed(4));
  url.searchParams.set(
    'hourly',
    'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,relative_humidity_2m,visibility,temperature_2m,wind_speed_10m,surface_pressure'
  );
  url.searchParams.set('forecast_days', '4');
  url.searchParams.set('timezone', 'GMT');

  try {
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(9000) });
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
        windSpeedKmh: Number(h.wind_speed_10m?.[i] ?? 8),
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
        pressureHpa: Math.round(lerp(a.pressureHpa, b.pressureHpa))
      };
    }
  }
  return list[0];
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
