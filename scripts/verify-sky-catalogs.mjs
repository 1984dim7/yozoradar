#!/usr/bin/env node
/**
 * Deep-sky + meteor-shower catalogue sanity (known-answer checks that catch typos in coordinates):
 *  - 30-40 DSOs, unique ids, valid ranges, minor <= major
 *  - textbook separations: M31-M33 14.8 deg, M81-M82 0.62 deg, LMC-SMC 20.7 deg, Pleiades members
 *    within 1 deg of M45, theta1 Ori C within 5' of M42
 *  - Find: "M31", "アンドロメダ銀河", "すばる", "ペルセウス座流星群" resolve to the right targets
 *  - meteor showers: 12-15 streams; solar longitude J2000 at the 2000 March equinox ~0; Perseids,
 *    Geminids, Quadrantids, Leonids active with the right strength on their 2026/27 peak dates
 */
import { importTsGroup } from './ts-import.mjs';

const { astro, dso, met, tgt } = await importTsGroup({
  astro: 'src/lib/astronomy.ts',
  dso: 'src/lib/deepSky.ts',
  met: 'src/lib/meteors.ts',
  tgt: 'src/lib/targets.ts'
});
const errors = [];
const check = (ok, msg) => {
  if (!ok) errors.push(msg);
};
const sep = (a, b) => {
  const u = astro.raDecToEquatorialUnit(a.raHours, a.decDeg);
  const v = astro.raDecToEquatorialUnit(b.raHours, b.decDeg);
  return (Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])) * 180) / Math.PI;
};

// --- Deep sky ---
const D = dso.DEEP_SKY_OBJECTS;
const byId = Object.fromEntries(D.map((o) => [o.id, o]));
check(D.length >= 30 && D.length <= 40, `expected 30-40 deep-sky objects, got ${D.length}`);
check(new Set(D.map((o) => o.id)).size === D.length, 'duplicate deep-sky ids');
for (const o of D) {
  check(o.raHours >= 0 && o.raHours < 24 && Math.abs(o.decDeg) <= 90, `${o.id}: RA/Dec out of range`);
  check(o.minorArcmin <= o.majorArcmin && o.majorArcmin > 0, `${o.id}: axes`);
  check(o.mag > -1 && o.mag < 12, `${o.id}: magnitude`);
}
const known = [
  ['m31', 'm33', 14.8, 0.3],
  ['m81', 'm82', 0.62, 0.05],
  ['lmc', 'smc', 20.7, 0.6],
  ['m8', 'm20', 1.39, 0.08],
  ['m13', 'm92', 9.5, 0.3]
];
for (const [a, b, want, tol] of known) {
  const got = sep(byId[a], byId[b]);
  check(Math.abs(got - want) <= tol, `${a}-${b} separation ${got.toFixed(2)} deg, expected ${want} ± ${tol}`);
}
const members = dso.DEEP_SKY_MEMBER_STARS;
for (const s of members.slice(0, 8)) check(sep(s, byId.m45) < 1.0, `${s.name} not within 1 deg of M45`);
const theta1C = members.find((s) => s.name === 'θ1 Ori C');
check(sep(theta1C, byId.m42) < 5 / 60, 'θ1 Ori C not within 5 arcmin of M42');
console.log(`deep sky: ${D.length} objects, ${members.length} member stars, ${known.length} separations OK`);

// --- Find ---
const finds = [
  ['M31', 'dso-m31'],
  ['アンドロメダ銀河', 'dso-m31'],
  ['すばる', 'dso-m45'],
  ['M42', 'dso-m42'],
  ['オメガ星団', 'dso-omegacen'],
  ['ペルセウス座流星群', 'meteor-per'],
  ['Geminids', 'meteor-gem']
];
for (const [q, id] of finds) {
  const hit = tgt.resolveTarget(q);
  check(hit?.id === id, `Find "${q}" -> ${hit?.id ?? 'nothing'} (expected ${id})`);
}

// --- Meteor showers ---
const M = met.METEOR_SHOWERS;
check(M.length >= 12 && M.length <= 15, `expected 12-15 showers, got ${M.length}`);
const lam2000 = met.solarLongitudeJ2000(Date.parse('2000-03-20T07:35:00Z'));
check(Math.min(lam2000, 360 - lam2000) < 0.1, `solar longitude at the 2000 equinox = ${lam2000.toFixed(3)}`);
const at = (iso) => met.activeShowers(Date.parse(iso));
const zhrOf = (iso, code) => at(iso).find((a) => a.shower.code === code)?.zhrNow ?? 0;
const cases = [
  ['2026-08-12T20:00:00Z', 'PER', 70],
  ['2026-12-14T08:00:00Z', 'GEM', 110],
  ['2027-01-04T02:00:00Z', 'QUA', 40],
  ['2026-11-17T12:00:00Z', 'LEO', 8],
  ['2026-10-21T12:00:00Z', 'ORI', 14],
  ['2027-04-22T18:00:00Z', 'LYR', 12]
];
for (const [iso, code, min] of cases) {
  const z = zhrOf(iso, code);
  check(z >= min, `${code} ZHR ${z.toFixed(1)} on ${iso} (expected >= ${min})`);
}
check(zhrOf('2026-06-15T00:00:00Z', 'PER') === 0, 'Perseids must be inactive mid-June');
const gemPeak = new Date(met.nextPeakMs(M.find((s) => s.code === 'GEM'), Date.parse('2026-11-01T00:00:00Z')));
check(gemPeak.getUTCMonth() === 11 && gemPeak.getUTCDate() >= 13 && gemPeak.getUTCDate() <= 15, `Geminid peak ${gemPeak.toISOString()}`);
console.log(`meteors: ${M.length} showers · λ☉(J2000, 2000 equinox) = ${lam2000.toFixed(3)}° · Geminids peak ${gemPeak.toISOString().slice(0, 16)}Z`);

if (errors.length) {
  for (const e of errors) console.error('FAIL:', e);
  process.exit(1);
}
console.log('PASS: deep-sky catalogue, Find aliases and meteor-shower calendar');
