#!/usr/bin/env node
/**
 * Prestar Hourly Sky & Cloud Observation Collector
 *
 * Collects 65 global & Japan sites combining:
 *   1) Open-Meteo forecasts (now, +3h, +6h, +12h, +24h)
 *   2) NASA GIBS geostationary Clean-IR Band 13 satellite ground truth (center + N/E/S/W)
 *   3) NOAA AviationWeather METAR airport ground-up cloud observations
 *
 * Writes to daily-sharded JSONL files: ml-worker/data/YYYY-MM-DD.jsonl
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeSolarAltitudeDeg,
  extractHourSnapshot,
  fetchMetarBatch,
  fetchOpenMeteoBatch,
  sampleSatelliteCloud
} from './lib/common.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : Infinity;

  const sitesAll = JSON.parse(readFileSync(join(__dirname, 'sites.json'), 'utf8'));
  const sites = Number.isFinite(limit) ? sitesAll.slice(0, limit) : sitesAll;

  const nowMs = Date.now();
  const capturedAtUtc = new Date(nowMs).toISOString();
  const dateShard = capturedAtUtc.slice(0, 10);

  const tileCache = new Map();
  const icaoList = sites.map((s) => s.metarIcao).filter(Boolean);

  const [forecasts, metarMap, satResults] = await Promise.all([
    fetchOpenMeteoBatch(sites, { pastDays: 0, forecastDays: 2 }),
    fetchMetarBatch(icaoList),
    Promise.all(sites.map((s) => sampleSatelliteCloud(s, 'default', tileCache)))
  ]);

  const dataDir = join(__dirname, 'data');
  const outPath = join(dataDir, `${dateShard}.jsonl`);
  if (!dryRun) mkdirSync(dataDir, { recursive: true });

  let satOk = 0;
  let metarOk = 0;

  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    const hourly = forecasts[i]?.hourly;
    const nowSnap = extractHourSnapshot(hourly, nowMs);
    const leads = {};
    for (const h of [3, 6, 12, 24]) {
      const snap = extractHourSnapshot(hourly, nowMs + h * 3600_000);
      if (snap) leads[`+${h}h`] = snap;
    }

    const sat = satResults[i];
    if (sat.available) satOk++;

    const metar = site.metarIcao ? metarMap.get(site.metarIcao) ?? null : null;
    if (metar) metarOk++;

    const record = {
      source: 'live',
      capturedAtUtc,
      siteId: site.id,
      lat: site.lat,
      lon: site.lon,
      terrain: site.terrain,
      sunAltDeg: computeSolarAltitudeDeg(site.lat, site.lon, nowMs),
      now: nowSnap,
      leads,
      satellite: sat,
      metar
    };

    if (!dryRun) {
      appendFileSync(outPath, `${JSON.stringify(record)}\n`, 'utf8');
    }
  }

  console.log(
    `[${capturedAtUtc}] Collected ${sites.length} sites (sat=${satOk}/${sites.length}, metar=${metarOk}/${sites.length}, tiles=${tileCache.size})${
      dryRun ? ' [dry-run]' : ` -> data/${dateShard}.jsonl`
    }`
  );
}

main().catch((err) => {
  console.error('Collector failed:', err);
  process.exit(1);
});
