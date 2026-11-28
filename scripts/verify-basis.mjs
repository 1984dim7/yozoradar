#!/usr/bin/env node
/**
 * J2000 -> Horizontal basis sync check (shader/starfield invariant).
 * For several observers and times: det(basis) must be +1 and basis * raDecToEquatorialUnit(star)
 * must match azAltToVec3(equToHorizontal(star)) to < 1e-4 for Sirius, Vega, Polaris, Antares and
 * the Galactic Core, plus every constellation-line vertex (same eqToHorMat4 group as the stars).
 */
import { importTsGroup } from './ts-import.mjs';
import * as Astronomy from 'astronomy-engine';

const { astro, con } = await importTsGroup({ astro: 'src/lib/astronomy.ts', con: 'src/lib/constellations.ts' });
const { computeEquatorialToHorizontalBasis, raDecToEquatorialUnit, equToHorizontal, azAltToVec3 } = astro;

const TARGETS = [
  ['Sirius', 6.7525, -16.7161],
  ['Vega', 18.6156, 38.7837],
  ['Polaris', 2.5303, 89.2641],
  ['Antares', 16.4901, -26.432],
  ['Galactic Core', 17.7603, -28.9362]
];
const OBSERVERS = [
  ['Lake Yamanaka', 35.4148, 138.8758],
  ['Mauna Kea', 19.8207, -155.4681],
  ['Atacama', -23.0234, -67.7538],
  ['Lake Tekapo', -44.0047, 170.4771],
  ['Thingvellir', 64.2559, -21.1299]
];
const TIMES = ['2026-12-01T12:00:00Z', '2027-01-11T03:30:00Z', '2027-06-21T18:00:00Z'];

const det3 = (a, b, c) =>
  a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);
const apply = (B, v) => [0, 1, 2].map((i) => B.eX[i] * v[0] + B.eY[i] * v[1] + B.eZ[i] * v[2]);

let maxErr = 0;
let maxDetErr = 0;
let worst = '';
let checks = 0;
for (const [oname, lat, lon] of OBSERVERS) {
  for (const iso of TIMES) {
    const gmst = Astronomy.SiderealTime(Astronomy.MakeTime(new Date(iso)));
    const lst = (((gmst * 15 + lon) % 360) + 360) % 360;
    const B = computeEquatorialToHorizontalBasis(lat, lst);
    maxDetErr = Math.max(maxDetErr, Math.abs(det3(B.eX, B.eY, B.eZ) - 1));
    const pts = [...TARGETS];
    for (const c of con.CONSTELLATIONS) for (const [k, [ra, dec]] of Object.entries(c.stars)) pts.push([`${c.name}:${k}`, ra, dec]);
    for (const [name, ra, dec] of pts) {
      const viaBasis = apply(B, raDecToEquatorialUnit(ra, dec));
      const h = equToHorizontal(ra, dec, lat, lst);
      const direct = azAltToVec3(h.azimuthDeg, h.altitudeDeg);
      const err = Math.hypot(viaBasis[0] - direct[0], viaBasis[1] - direct[1], viaBasis[2] - direct[2]);
      checks++;
      if (err > maxErr) {
        maxErr = err;
        worst = `${name} @ ${oname} ${iso}`;
      }
    }
  }
}
for (const [name] of TARGETS) process.stdout.write(`${name} `);
console.log(`\nchecked ${checks} vectors · max |det-1| = ${maxDetErr.toExponential(2)} · max error = ${maxErr.toExponential(2)} (${worst})`);
if (maxDetErr > 1e-9 || maxErr >= 1e-4) {
  console.error('FAIL: J2000 basis out of sync');
  process.exit(1);
}
console.log('PASS: det = +1 and all vectors < 1e-4');
