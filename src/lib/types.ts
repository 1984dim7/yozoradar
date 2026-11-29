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
  windDirectionDeg?: number; // meteorological deg FROM which wind blows (0=N, 90=E)
  windLowSpeedKmh?: number; // ~850 hPa (~1.5 km)
  windLowDirDeg?: number;
  windMidSpeedKmh?: number; // ~500 hPa (~5.5 km)
  windMidDirDeg?: number;
  windHighSpeedKmh?: number; // ~300 hPa (~9 km)
  windHighDirDeg?: number;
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

/**
 * Polar (concentric) DEM grid around the observer for the real 3D terrain mesh.
 * Vertex (ring r, azimuth a) lives at index r * azimuths + a; azimuth 0 = North, clockwise.
 */
export interface TerrainGrid {
  azimuths: number;
  rings: number;
  /** Real ground distance of each ring from the observer (m); ring 0 = 0 m */
  ringDistM: Float32Array;
  /** DEM elevation (m above sea level), peak-preserving filtered for far rings */
  elevM: Float32Array;
  /** Unit surface normal per vertex in scene axes (x = East, y = Up, z = South) */
  normals: Float32Array;
  /** 0..1 open-ocean fraction (DEM <= 0.5 m connected to real bathymetry) */
  seaMask: Float32Array;
  /** DEM elevation directly under the observer (m), independent of any manual override */
  demObserverElevM: number;
}

export interface TerrainProfile {
  observerElevationM: number;
  horizonAnglesRad: Float32Array; // 120 azimuth bins (0..360 deg), elevation angle in radians
  maxPeakDeg: number;
  source: 'aws-terrarium' | 'flat-fallback';
  /** Polar 3D terrain grid (absent only for legacy callers) */
  grid?: TerrainGrid;
}

export interface CelestialBodyPos {
  name: string;
  azimuthDeg: number; // 0=N, 90=E
  altitudeDeg: number; // -90..90
  occludedByTerrain: boolean;
}

import type { EclipseState } from './eclipses';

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
  eclipse?: EclipseState;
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
