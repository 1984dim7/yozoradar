#!/usr/bin/env node
/**
 * Prestar Historical Backfill Script (Day-1 Dataset Generator)
 *
 * Fetches up to 7 past days of hourly Open-Meteo weather and pairs each step
 * against historical NASA GIBS Clean-IR Band 13 satellite tiles so you can
 * generate thousands of labeled pairs immediately on Day 1.
 *
 * Usage:
 *   node ml-worker/backfill.mjs                     # 5 days, every 6 hours (~1,300 records)
 *   node ml-worker/backfill.mjs --days 7 --step-hours 3
 *   node ml-worker/backfill.mjs --days 2 --step-hours 12 --limit 4 --dry-run
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeSolarAltitudeDeg,
  extractHourSnapshot,
  fetchIemMetarArchive,
  fetchOpenMeteoBatch,
  sampleSatelliteCloud
} from './lib/common.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

function argNum(args, flag, def) {
  const idx = args.indexOf(flag);
  if (idx < 0) return def;
  const val = Number(args[idx + 1]);
  return Number.isFinite(val) && val > 0 ? val : def;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const noMetar = args.includes('--no-metar');
  const days = Math.min(30, argNum(args, '--days', 14));
  const stepHours = Math.max(1, argNum(args, '--step-hours', 2));
  const limit = argNum(args, '--limit', Infinity);

  const sitesAll = JSON.parse(readFileSync(join(__dirname, 'sites.json'), 'utf8'));
  const sites = Number.isFinite(limit) ? sitesAll.slice(0, limit) : sitesAll;

  console.log(`Fetching ${days} past days of Open-Meteo for ${sites.length} sites...`);
  const forecasts = await fetchOpenMeteoBatch(sites, { pastDays: days, forecastDays: 1 });

  const endHourMs = Math.floor((Date.now() - 2 * 3600_000) / 3600_000) * 3600_000;
  const startHourMs = endHourMs - days * 24 * 3600_000;

  const metarArchive = noMetar
    ? new Map()
    : await fetchIemMetarArchive(
        sites.map((s) => s.metarIcao),
        new Date(startHourMs - 3600_000),
        new Date(endHourMs + 3600_000)
      );
  if (!noMetar) {
    console.log(`Loaded ${metarArchive.size} hourly historical METAR records from IEM.`);
  }

  const dataDir = join(__dirname, 'data');
  if (!dryRun) mkdirSync(dataDir, { recursive: true });

  const tileCache = new Map();
  const totalSteps = Math.floor((endHourMs - startHourMs) / (stepHours * 3600_000)) + 1;
  let stepIdx = 0;
  let totalWritten = 0;
  let satOkCount = 0;
  let metarOkCount = 0;

  for (let ts = startHourMs; ts <= endHourMs; ts += stepHours * 3600_000) {
    stepIdx++;
    const isoHour = new Date(ts).toISOString().slice(0, 13) + ':00:00Z';
    const hourKey = Math.round(ts / 3600_000);
    const dateShard = isoHour.slice(0, 10);
    const outPath = join(dataDir, `${dateShard}.jsonl`);

    const satResults = await Promise.all(sites.map((s) => sampleSatelliteCloud(s, isoHour, tileCache)));
    let stepSatOk = 0;
    let stepMetarOk = 0;

    for (let i = 0; i < sites.length; i++) {
      const site = sites[i];
      const hourly = forecasts[i]?.hourly;
      const snap = extractHourSnapshot(hourly, ts);
      const sat = satResults[i];
      if (!snap) continue;
      if (sat.available) {
        satOkCount++;
        stepSatOk++;
      }
      const metar = site.metarIcao ? metarArchive.get(`${site.metarIcao}:${hourKey}`) ?? null : null;
      if (metar) {
        metarOkCount++;
        stepMetarOk++;
      }

      const record = {
        source: 'backfill',
        capturedAtUtc: isoHour,
        siteId: site.id,
        lat: site.lat,
        lon: site.lon,
        terrain: site.terrain,
        sunAltDeg: computeSolarAltitudeDeg(site.lat, site.lon, ts),
        now: snap,
        leads: {},
        satellite: sat,
        metar
      };

      if (!dryRun) {
        appendFileSync(outPath, `${JSON.stringify(record)}\n`, 'utf8');
      }
      totalWritten++;
    }

    if (stepIdx % 10 === 0 || stepIdx === totalSteps) {
      console.log(`  [${stepIdx}/${totalSteps}] ${isoHour} (sat=${stepSatOk}, metar=${stepMetarOk})`);
    }

    // Keep cache bounded across many timestamps
    tileCache.clear();
  }

  console.log(
    `Backfill complete: ${totalWritten} records (${satOkCount} with GIBS IR truth, ${metarOkCount} with METAR truth)${
      dryRun ? ' [dry-run]' : ' -> ml-worker/data/YYYY-MM-DD.jsonl'
    }`
  );
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
