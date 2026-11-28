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

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeSolarAltitudeDeg,
  extractHourSnapshot,
  fetchMetarBatch,
  fetchOpenMeteoBatch,
  sampleSatelliteCloud
} from './lib/common.mjs';
import { sampleSkycamFeatures } from './lib/skycam.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : Infinity;

  const sitesAll = JSON.parse(readFileSync(join(__dirname, 'sites.json'), 'utf8'));
  const sites = Number.isFinite(limit) ? sitesAll.slice(0, limit) : sitesAll;

  const skycamsPath = join(__dirname, 'skycams.json');
  const skycamsAll = existsSync(skycamsPath) ? JSON.parse(readFileSync(skycamsPath, 'utf8')) : [];
  const siteIdSet = new Set(sites.map((s) => s.id));
  const siteById = new Map(sites.map((s) => [s.id, s]));
  const activeCams = skycamsAll.filter((c) => siteIdSet.has(c.siteId));

  const nowMs = Date.now();
  const capturedAtUtc = new Date(nowMs).toISOString();
  const dateShard = capturedAtUtc.slice(0, 10);

  const tileCache = new Map();
  const icaoList = sites.map((s) => s.metarIcao).filter(Boolean);

  const [forecasts, metarMap, satResults, camResults] = await Promise.all([
    fetchOpenMeteoBatch(sites, { pastDays: 0, forecastDays: 2 }),
    fetchMetarBatch(icaoList),
    Promise.all(sites.map((s) => sampleSatelliteCloud(s, 'default', tileCache))),
    Promise.all(
      activeCams.map((cam) => {
        const s = siteById.get(cam.siteId);
        const sunAlt = s ? computeSolarAltitudeDeg(s.lat, s.lon, nowMs) : 0;
        return sampleSkycamFeatures(cam, sunAlt);
      })
    )
  ]);

  const skycamMap = new Map();
  let skycamOk = 0;
  for (let i = 0; i < activeCams.length; i++) {
    const cam = activeCams[i];
    const res = camResults[i];
    if (res?.available) skycamOk++;
    if (!skycamMap.has(cam.siteId) || res?.available) {
      skycamMap.set(cam.siteId, res);
    }
  }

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

    const skycam = skycamMap.get(site.id) ?? null;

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
      metar,
      skycam
    };

    if (!dryRun) {
      appendFileSync(outPath, `${JSON.stringify(record)}\n`, 'utf8');
    }
  }

  console.log(
    `[${capturedAtUtc}] Collected ${sites.length} sites (sat=${satOk}/${sites.length}, metar=${metarOk}/${sites.length}, skycam=${skycamOk}/${activeCams.length}, tiles=${tileCache.size})${
      dryRun ? ' [dry-run]' : ` -> data/${dateShard}.jsonl`
    }`
  );
}

main().catch((err) => {
  console.error('Collector failed:', err);
  process.exit(1);
});
