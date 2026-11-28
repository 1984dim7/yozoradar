#!/usr/bin/env node
/**
 * Prestar Cloud Bias & Dual-Target Calibration Trainer (Zero-Dependency)
 *
 * Reads all daily shards in `ml-worker/data/*.jsonl` (deduplicating by siteId + hour),
 * and fits two Ridge Regression calibration models:
 *   1) satelliteIrModel: Forecast + terrain + sun altitude -> NASA GIBS IR cloud signal
 *   2) metarSkyModel:    Forecast + satellite IR -> METAR ground-observed cloud fraction
 *
 * Outputs `ml-worker/output/cloud_calibration.json`.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function fitRidge(X, y, lambda = 0.05) {
  const n = X.length;
  const p = X[0].length;
  const A = Array.from({ length: p }, () => new Float64Array(p));
  const b = new Float64Array(p);

  for (let i = 0; i < n; i++) {
    const row = X[i];
    const yi = y[i];
    for (let j = 0; j < p; j++) {
      b[j] += row[j] * yi;
      for (let k = 0; k < p; k++) {
        A[j][k] += row[j] * row[k];
      }
    }
  }
  for (let j = 1; j < p; j++) A[j][j] += lambda;

  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < p; col++) {
    let pivot = col;
    for (let r = col + 1; r < p; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col] || 1e-9;
    for (let k = col; k <= p; k++) M[col][k] /= diag;
    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let k = col; k <= p; k++) M[r][k] -= factor * M[col][k];
    }
  }
  return M.map((row) => row[p]);
}

function evaluateMetrics(X, y, w) {
  let absErr = 0;
  let sqErr = 0;
  const meanY = y.reduce((s, v) => s + v, 0) / y.length;
  let totVar = 0;
  for (let i = 0; i < X.length; i++) {
    let pred = 0;
    for (let j = 0; j < w.length; j++) pred += X[i][j] * w[j];
    pred = Math.max(0, Math.min(1, pred));
    const err = pred - y[i];
    absErr += Math.abs(err);
    sqErr += err * err;
    totVar += (y[i] - meanY) ** 2;
  }
  return {
    mae: Number((absErr / X.length).toFixed(4)),
    rmse: Number(Math.sqrt(sqErr / X.length).toFixed(4)),
    r2: totVar > 1e-8 ? Number((1 - sqErr / totVar).toFixed(4)) : 0
  };
}

function loadAllRecords(dataDir) {
  if (!existsSync(dataDir)) return [];
  const files = readdirSync(dataDir)
    .filter((f) => f.endsWith('.jsonl'))
    .sort();

  const dedup = new Map();
  for (const file of files) {
    const lines = readFileSync(join(dataDir, file), 'utf8').split('\n');
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      try {
        const rec = JSON.parse(line);
        const hourKey = Math.round(Date.parse(rec.capturedAtUtc) / 3600_000);
        const key = `${rec.siteId}:${hourKey}`;
        // Prefer 'live' records (which have leads + metar) over 'backfill',
        // prefer backfill records that include METAR over older metar:null backfill records,
        // and prefer same-source records that include live skycam optical features.
        const prev = dedup.get(key);
        const shouldReplace =
          !prev ||
          (prev.source === 'backfill' && rec.source === 'live') ||
          (prev.source === 'backfill' && rec.source === 'backfill' && !prev.metar && Boolean(rec.metar)) ||
          (prev.source === rec.source && !prev.skycam?.available && Boolean(rec.skycam?.available));
        if (shouldReplace) {
          dedup.set(key, rec);
        }
      } catch {
        // Skip malformed line
      }
    }
  }
  return [...dedup.values()];
}

function main() {
  const dataDir = join(__dirname, 'data');
  const records = loadAllRecords(dataDir);

  if (records.length === 0) {
    console.log('No observations found yet in ml-worker/data/*.jsonl.');
    console.log('Run `node ml-worker/backfill.mjs` or `node ml-worker/collect.mjs` first.');
    process.exit(0);
  }

  // Ground-truth lookup by (siteId, hourBucket)
  const truthMap = new Map();
  for (const r of records) {
    const hourKey = Math.round(Date.parse(r.capturedAtUtc) / 3600_000);
    truthMap.set(`${r.siteId}:${hourKey}`, r);
  }

  const satX = [];
  const satY = [];
  const metarX = [];
  const metarY = [];
  const camTextureX = [];
  const camTextureY = [];
  const camSunsetX = [];
  const camSunsetY = [];

  for (const r of records) {
    const snapshots = [
      { leadH: 0, snap: r.now },
      ...(r.leads
        ? Object.entries(r.leads).map(([k, snap]) => ({
            leadH: Number(k.replace('+', '').replace('h', '')) || 0,
            snap
          }))
        : [])
    ];

    for (const { leadH, snap } of snapshots) {
      if (!snap?.forecastTimeUtc) continue;
      const targetHourKey = Math.round(Date.parse(snap.forecastTimeUtc) / 3600_000);
      const truthRec = truthMap.get(`${r.siteId}:${targetHourKey}`);
      if (!truthRec) continue;

      const isMountain = truthRec.terrain === 'mountain' ? 1 : 0;
      const isCoastal = truthRec.terrain === 'coastal' || truthRec.terrain === 'island' ? 1 : 0;
      const irVal = truthRec.satellite?.available ? truthRec.satellite.irMean : 0.5;
      const sunAltDeg = truthRec.sunAltDeg ?? 0;

      if (truthRec.satellite?.available) {
        satX.push([
          1,
          snap.cloudLow / 100,
          snap.cloudMid / 100,
          snap.cloudHigh / 100,
          snap.humidity / 100,
          (snap.temperatureC ?? 12) / 40,
          sunAltDeg / 90,
          leadH / 24,
          isMountain,
          isCoastal
        ]);
        satY.push(truthRec.satellite.irMean);
      }

      if (truthRec.metar && typeof truthRec.metar.cloudFrac === 'number') {
        metarX.push([
          1,
          snap.cloudLow / 100,
          snap.cloudMid / 100,
          snap.cloudHigh / 100,
          snap.humidity / 100,
          irVal,
          leadH / 24
        ]);
        metarY.push(truthRec.metar.cloudFrac);
      }

      const cam = truthRec.skycam;
      if (cam?.available) {
        if (sunAltDeg >= -4 && typeof cam.cloudTextureContrast === 'number') {
          camTextureX.push([
            1,
            snap.cloudLow / 100,
            snap.cloudMid / 100,
            snap.cloudHigh / 100,
            snap.humidity / 100,
            (snap.temperatureC ?? 12) / 40,
            sunAltDeg / 90,
            irVal,
            isMountain,
            isCoastal
          ]);
          camTextureY.push(cam.cloudTextureContrast);
        }
        if (sunAltDeg >= -10 && sunAltDeg <= 18 && typeof cam.sunsetVividness === 'number') {
          camSunsetX.push([
            1,
            snap.cloudLow / 100,
            snap.cloudMid / 100,
            snap.cloudHigh / 100,
            snap.humidity / 100,
            sunAltDeg / 90,
            irVal
          ]);
          camSunsetY.push(cam.sunsetVividness);
        }
      }
    }
  }

  const output = {
    trainedAtUtc: new Date().toISOString(),
    uniqueObservations: records.length,
    satelliteIrModel: null,
    metarSkyModel: null,
    skycamCloudTextureModel: null,
    skycamSunsetVividnessModel: null
  };

  if (satX.length >= 20) {
    const weights = fitRidge(satX, satY, 0.1);
    output.satelliteIrModel = {
      samplePairs: satX.length,
      features: [
        'intercept',
        'cloudLow',
        'cloudMid',
        'cloudHigh',
        'humidity',
        'tempNorm',
        'sunAltNorm',
        'leadHoursNorm',
        'isMountain',
        'isCoastalOrIsland'
      ],
      weights: weights.map((v) => Number(v.toFixed(6))),
      metrics: evaluateMetrics(satX, satY, weights)
    };
  }

  if (metarX.length >= 20) {
    const weights = fitRidge(metarX, metarY, 0.1);
    output.metarSkyModel = {
      samplePairs: metarX.length,
      features: ['intercept', 'cloudLow', 'cloudMid', 'cloudHigh', 'humidity', 'satIrMean', 'leadHoursNorm'],
      weights: weights.map((v) => Number(v.toFixed(6))),
      metrics: evaluateMetrics(metarX, metarY, weights)
    };
  }

  if (camTextureX.length >= 20) {
    const weights = fitRidge(camTextureX, camTextureY, 0.15);
    output.skycamCloudTextureModel = {
      samplePairs: camTextureX.length,
      features: [
        'intercept',
        'cloudLow',
        'cloudMid',
        'cloudHigh',
        'humidity',
        'tempNorm',
        'sunAltNorm',
        'satIrMean',
        'isMountain',
        'isCoastalOrIsland'
      ],
      weights: weights.map((v) => Number(v.toFixed(6))),
      metrics: evaluateMetrics(camTextureX, camTextureY, weights)
    };
  }

  if (camSunsetX.length >= 20) {
    const weights = fitRidge(camSunsetX, camSunsetY, 0.15);
    output.skycamSunsetVividnessModel = {
      samplePairs: camSunsetX.length,
      features: ['intercept', 'cloudLow', 'cloudMid', 'cloudHigh', 'humidity', 'sunAltNorm', 'satIrMean'],
      weights: weights.map((v) => Number(v.toFixed(6))),
      metrics: evaluateMetrics(camSunsetX, camSunsetY, weights)
    };
  }

  const outDir = join(__dirname, 'output');
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, 'cloud_calibration.json');
  writeFileSync(outFile, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log(`Processed ${records.length} deduplicated hourly observations.`);
  if (output.satelliteIrModel) {
    const m = output.satelliteIrModel.metrics;
    console.log(
      `  • Satellite IR Model (${output.satelliteIrModel.samplePairs} pairs): MAE=${m.mae}, RMSE=${m.rmse}, R2=${m.r2}`
    );
  } else {
    console.log(`  • Satellite IR Model: ${satX.length} pairs (need >= 20 to fit)`);
  }
  if (output.metarSkyModel) {
    const m = output.metarSkyModel.metrics;
    console.log(
      `  • METAR Sky Model (${output.metarSkyModel.samplePairs} pairs): MAE=${m.mae}, RMSE=${m.rmse}, R2=${m.r2}`
    );
  } else {
    console.log(`  • METAR Sky Model: ${metarX.length} pairs (need >= 20 to fit)`);
  }
  if (output.skycamCloudTextureModel) {
    const m = output.skycamCloudTextureModel.metrics;
    console.log(
      `  • Skycam Cloud Texture Model (${output.skycamCloudTextureModel.samplePairs} pairs): MAE=${m.mae}, RMSE=${m.rmse}, R2=${m.r2}`
    );
  } else {
    console.log(`  • Skycam Cloud Texture Model: ${camTextureX.length} pairs (need >= 20 to fit)`);
  }
  if (output.skycamSunsetVividnessModel) {
    const m = output.skycamSunsetVividnessModel.metrics;
    console.log(
      `  • Skycam Sunset Vividness Model (${output.skycamSunsetVividnessModel.samplePairs} pairs): MAE=${m.mae}, RMSE=${m.rmse}, R2=${m.r2}`
    );
  } else {
    console.log(`  • Skycam Sunset Vividness Model: ${camSunsetX.length} pairs (need >= 20 to fit)`);
  }
}

main();
