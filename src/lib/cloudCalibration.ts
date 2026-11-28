import type { HourlyWeather } from './types';

export interface LinearCalibrationModel {
  samplePairs: number;
  features: string[];
  weights: number[];
  metrics: {
    mae: number;
    rmse: number;
    r2: number;
  };
}

export interface CloudCalibrationArtifact {
  trainedAtUtc: string;
  uniqueObservations: number;
  satelliteIrModel: LinearCalibrationModel | null;
  metarSkyModel: LinearCalibrationModel | null;
}

const CALIBRATION_URL = './data/cloud_calibration.json';

let loadedCalibration: CloudCalibrationArtifact | null = null;
let loadPromise: Promise<CloudCalibrationArtifact | null> | null = null;

export function getLoadedCloudCalibration(): CloudCalibrationArtifact | null {
  return loadedCalibration;
}

export async function loadCloudCalibration(): Promise<CloudCalibrationArtifact | null> {
  if (loadedCalibration) return loadedCalibration;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const res = await fetch(CALIBRATION_URL, { cache: 'no-cache' });
      if (!res.ok) return null;
      const json = (await res.json()) as CloudCalibrationArtifact;
      if (!json || typeof json.uniqueObservations !== 'number') return null;
      loadedCalibration = json;
      return json;
    } catch {
      return null;
    }
  })();

  return loadPromise;
}

function dot(weights: number[], features: number[]): number {
  let sum = 0;
  const n = Math.min(weights.length, features.length);
  for (let i = 0; i < n; i++) sum += weights[i] * features[i];
  return Math.max(0, Math.min(1, sum));
}

export function predictCalibratedCloudBlock(
  weather: HourlyWeather,
  opts: { sunAltDeg: number; elevationM: number; leadHours?: number }
): {
  rawCloudBlock: number;
  calibratedCloudBlock: number;
  predictedMetarCloud: number | null;
  applied: boolean;
  samplePairs: number;
} {
  const rawCloudBlock = Math.min(
    1,
    (weather.cloudLow * 1.0 + weather.cloudMid * 0.72 + weather.cloudHigh * 0.35) / 100
  );

  const model = loadedCalibration;
  if (!model?.satelliteIrModel || !model?.metarSkyModel) {
    return {
      rawCloudBlock,
      calibratedCloudBlock: rawCloudBlock,
      predictedMetarCloud: null,
      applied: false,
      samplePairs: 0
    };
  }

  const leadNorm = (opts.leadHours ?? 0) / 24;
  const isMountain = opts.elevationM >= 700 ? 1 : 0;
  const isCoastal = opts.elevationM <= 40 ? 1 : 0;

  const satIrPred = dot(model.satelliteIrModel.weights, [
    1,
    weather.cloudLow / 100,
    weather.cloudMid / 100,
    weather.cloudHigh / 100,
    weather.humidity / 100,
    (weather.temperatureC ?? 12) / 40,
    opts.sunAltDeg / 90,
    leadNorm,
    isMountain,
    isCoastal
  ]);

  const metarPred = dot(model.metarSkyModel.weights, [
    1,
    weather.cloudLow / 100,
    weather.cloudMid / 100,
    weather.cloudHigh / 100,
    weather.humidity / 100,
    satIrPred,
    leadNorm
  ]);

  // Blend conservatively so the linear intercept doesn't turn crystal-clear skies cloudy
  const activity = Math.min(1, (weather.cloudLow + weather.cloudMid + weather.cloudHigh) / 25);
  const blendWeight = 0.35 * activity;
  const calibratedCloudBlock = Math.max(
    0,
    Math.min(1, rawCloudBlock * (1 - blendWeight) + metarPred * blendWeight)
  );

  return {
    rawCloudBlock,
    calibratedCloudBlock,
    predictedMetarCloud: metarPred,
    applied: true,
    samplePairs: model.metarSkyModel.samplePairs
  };
}
