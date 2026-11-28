export interface ObserverLocation {
  id?: string;
  name: string;
  region: string;
  lat: number;
  lon: number;
  elevationOverride?: number;
  defaultBortle?: number;
  description?: string;
}

export interface HourlyWeather {
  time: string; // ISO string (UTC or local with offset)
  timestampMs: number;
  cloudCover: number; // 0..100
  cloudLow: number; // 0..100
  cloudMid: number; // 0..100
  cloudHigh: number; // 0..100
  humidity: number; // 0..100
  visibilityMeters: number;
  temperatureC: number;
  windSpeedKmh: number;
  pressureHpa: number;
}

export interface WeatherForecast {
  lat: number;
  lon: number;
  timezone: string;
  fetchedAtMs: number;
  source: 'open-meteo' | 'fallback';
  hourly: HourlyWeather[];
}

export interface LightDome {
  cityName: string;
  azimuthDeg: number; // 0 = N, 90 = E, 180 = S, 270 = W
  distanceKm: number;
  intensity: number; // 0..1
  angularRadiusDeg: number;
}

export interface LightPollutionEstimate {
  bortle: number; // 1..9
  zenithMpsas: number; // mag/arcsec^2
  limitingMagnitude: number; // naked-eye limiting mag at zenith
  domes: LightDome[];
  azimuthGlow: Float32Array; // 72 bins (every 5 deg) 0..1 glow intensity
  nearestCity: string | null;
  nearestCityDistKm: number | null;
  /** 'viirs-grid' = bundled NASA VIIRS Black Marble radiance grid; 'city-model' = fallback metro list */
  source: 'viirs-grid' | 'city-model';
  /** Artificial / natural zenith brightness ratio (grid model only) */
  artificialRatio?: number;
}

export interface TerrainProfile {
  observerElevationM: number;
  horizonAnglesRad: Float32Array; // 120 azimuth bins (0..360 deg), elevation angle in radians
  maxPeakDeg: number;
  source: 'aws-terrarium' | 'flat-fallback';
}

export interface CelestialBodyPos {
  name: string;
  azimuthDeg: number; // 0=N, 90=E
  altitudeDeg: number; // -90..90
  occludedByTerrain: boolean;
}

export interface CelestialSnapshot {
  timestampMs: number;
  lstDeg: number;
  sun: CelestialBodyPos;
  moon: CelestialBodyPos & {
    illumination: number; // 0..1
    phaseAngleDeg: number; // 0..360
    phaseName: string;
  };
  galacticCore: CelestialBodyPos;
  planets: CelestialBodyPos[];
  twilightPhase:
    | 'day'
    | 'golden-hour'
    | 'civil-twilight'
    | 'nautical-twilight'
    | 'astronomical-twilight'
    | 'night';
  nextSunsetMs: number | null;
  nextSunriseMs: number | null;
}

export interface SkyScores {
  stargazingScore: number; // 0..100
  sunsetGlowScore: number; // 0..100
  effectiveLimitingMag: number;
  milkyWayVisibility: 'Hidden' | 'Faint' | 'Good' | 'Spectacular';
  stargazingVerdict: string;
  sunsetVerdict: string;
}

export interface BestWindowSummary {
  bestStargazingHour: HourlyWeather | null;
  bestStargazingScore: number;
  bestSunsetHour: HourlyWeather | null;
  bestSunsetScore: number;
  hourlyScores: Array<{
    timestampMs: number;
    time: string;
    stargazingScore: number;
    sunsetGlowScore: number;
  }>;
}
