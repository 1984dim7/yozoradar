#!/usr/bin/env node
/** Prints modelled Bortle / SQM for reference sites using the bundled VIIRS grid. Run: node scripts/verify-light-grid.mjs */
import { readFileSync } from 'node:fs';
import { importTsGroup } from './ts-import.mjs';

const { lg, lp } = await importTsGroup({ lg: 'src/lib/lightGrid.ts', lp: 'src/lib/lightPollution.ts' });
const grid = lg.buildLightGrid(await lg.decodeGrayPng(readFileSync('public/data/viirs_lights_0p1.png').buffer));

// [name, lat, lon, elevation m, expected Bortle range] — expectations from published SQM / dark-sky park data
const SITES = [
  ['Tokyo Shibuya', 35.658, 139.7016, 40, [9, 9]],
  ['Manhattan', 40.758, -73.9855, 10, [9, 9]],
  ['London Westminster', 51.5, -0.13, 10, [8, 9]],
  ['Hachioji (Tokyo suburb)', 35.666, 139.316, 150, [7, 9]],
  ['Kofu city', 35.662, 138.568, 260, [6, 8]],
  ['Matsumoto city', 36.238, 137.972, 590, [6, 7]],
  ['Hilo town', 19.72, -155.08, 20, [4, 6]],
  ['Flagstaff', 35.198, -111.651, 2100, [4, 6]],
  ['Lake Yamanaka (Fuji)', 35.4148, 138.8758, 990, [4, 5]],
  ['Thingvellir', 64.2559, -21.1299, 100, [3, 4]],
  ['Norikura', 36.1243, 137.5546, 2700, [2, 4]],
  ['Rural Kansas', 38.6, -99.6, 600, [2, 3]],
  ['Grand Canyon S Rim', 36.0544, -112.1401, 2150, [2, 3]],
  ['Lake Tekapo', -44.0047, 170.4771, 710, [1, 3]],
  ['Mauna Kea', 19.8207, -155.4681, 4200, [1, 2]],
  ['Atacama ALMA', -23.0234, -67.7538, 5000, [1, 1]],
  ['Namib Desert', -24.7, 15.3, 500, [1, 1]],
  ['Mid-Pacific', 0, -150, 0, [1, 1]]
];

let pass = 0;
for (const [name, lat, lon, elev, [lo, hi]] of SITES) {
  const sg = lg.computeGridSkyglow(grid, lat, lon, elev);
  lg.setLoadedLightGrid(grid);
  const est = lp.estimateLightPollution(lat, lon, undefined, elev);
  lg.setLoadedLightGrid(null);
  const old = lp.estimateLightPollution(lat, lon, undefined, elev);
  const ok = est.bortle >= lo && est.bortle <= hi;
  if (ok) pass++;
  const peak = Math.max(...est.azimuthGlow).toFixed(2);
  const oldPeak = Math.max(...old.azimuthGlow).toFixed(2);
  console.log(
    `${ok ? 'OK ' : 'XX '}${name.padEnd(24)} ratio=${sg.artificialRatio.toFixed(2).padStart(7)}  SQM=${est.zenithMpsas.toFixed(2)}  Bortle ${est.bortle} (exp ${lo}-${hi}, city-model ${old.bortle})  peakGlow=${peak} (city-model ${oldPeak})  domes=${est.domes.slice(0, 2).map((d) => `${d.cityName}@${Math.round(d.azimuthDeg)}°/${d.distanceKm}km`).join(', ')}`
  );
}
console.log(`${pass}/${SITES.length} sites within expected Bortle range`);
if (pass < SITES.length - 2) process.exit(1);
