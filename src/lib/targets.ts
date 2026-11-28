import * as Astronomy from 'astronomy-engine';
import { BRIGHT_STARS, equToHorizontal, getTerrainAngleAtAzimuth } from './astronomy';
import { CONSTELLATIONS, constellationCentroid } from './constellations';
import { DEEP_SKY_OBJECTS, deepSkyFovDeg } from './deepSky';
import { METEOR_SHOWERS } from './meteors';
import type { TerrainProfile } from './types';

export type SkyTargetKind =
  'sun' | 'sunset' | 'sunrise' | 'moon' | 'planet' | 'galactic' | 'constellation' | 'star' | 'deepsky' | 'meteor';

export interface SkyTarget {
  id: string;
  name: string;
  kind: SkyTargetKind;
  /** Extra search aliases (Japanese names, common nicknames) */
  aliases: string[];
  raHours?: number;
  decDeg?: number;
  body?: Astronomy.Body;
  /** Suggested camera field of view when aiming */
  fovDeg: number;
}

export interface HorizontalPos {
  azimuthDeg: number;
  altitudeDeg: number;
}

export interface TargetEvent extends HorizontalPos {
  timestampMs: number;
  horizonDeg: number;
  sunAltitudeDeg: number;
}

const PLANETS: Array<{ name: string; body: Astronomy.Body; aliases: string[] }> = [
  { name: 'Mercury', body: Astronomy.Body.Mercury, aliases: ['水星'] },
  { name: 'Venus', body: Astronomy.Body.Venus, aliases: ['金星', 'morning star', 'evening star'] },
  { name: 'Mars', body: Astronomy.Body.Mars, aliases: ['火星'] },
  { name: 'Jupiter', body: Astronomy.Body.Jupiter, aliases: ['木星'] },
  { name: 'Saturn', body: Astronomy.Body.Saturn, aliases: ['土星'] }
];

const STAR_ALIASES: Record<string, string[]> = {
  Sirius: ['シリウス', 'dog star'],
  Vega: ['ベガ', '織姫', 'orihime'],
  Altair: ['アルタイル', '彦星', 'hikoboshi'],
  Deneb: ['デネブ'],
  Polaris: ['ポラリス', '北極星', 'north star'],
  Betelgeuse: ['ベテルギウス'],
  Rigel: ['リゲル'],
  Antares: ['アンタレス'],
  Arcturus: ['アークトゥルス'],
  Spica: ['スピカ'],
  Canopus: ['カノープス'],
  Aldebaran: ['アルデバラン'],
  Capella: ['カペラ'],
  Procyon: ['プロキオン'],
  Regulus: ['レグルス'],
  Fomalhaut: ['フォーマルハウト'],
  'Alnath (Pleione/Alcyone)': ['アルキオネ', 'alcyone']
};

export const SKY_TARGETS: SkyTarget[] = [
  {
    id: 'sunset',
    name: 'Sunset',
    kind: 'sunset',
    aliases: ['夕日', '日没', '夕焼け', 'golden hour'],
    fovDeg: 62
  },
  { id: 'sunrise', name: 'Sunrise', kind: 'sunrise', aliases: ['日の出', '朝日', 'dawn'], fovDeg: 62 },
  { id: 'sun', name: 'Sun', kind: 'sun', aliases: ['太陽'], body: Astronomy.Body.Sun, fovDeg: 58 },
  { id: 'moon', name: 'Moon', kind: 'moon', aliases: ['月', 'luna'], body: Astronomy.Body.Moon, fovDeg: 45 },
  {
    id: 'milky-way-core',
    name: 'Milky Way Core',
    kind: 'galactic',
    aliases: ['天の川', '銀河中心', 'galactic center', 'galactic core', 'milky way', 'sagittarius a'],
    raHours: 17.7603,
    decDeg: -28.9362,
    fovDeg: 78
  },
  ...PLANETS.map((p) => ({
    id: p.name.toLowerCase(),
    name: p.name,
    kind: 'planet' as const,
    aliases: p.aliases,
    body: p.body,
    fovDeg: 50
  })),
  ...CONSTELLATIONS.map((c) => {
    const cen = constellationCentroid(c);
    return {
      id: `con-${c.id}`,
      name: c.name,
      kind: 'constellation' as const,
      aliases: [c.nameJa, c.id],
      raHours: cen.raHours,
      decDeg: cen.decDeg,
      fovDeg: 64
    };
  }),
  ...DEEP_SKY_OBJECTS.map((o) => ({
    id: `dso-${o.id}`,
    name: o.name,
    kind: 'deepsky' as const,
    aliases: [o.nameJa, ...o.designations, o.designations[0].replace(/\s+/g, '')],
    raHours: o.raHours,
    decDeg: o.decDeg,
    fovDeg: deepSkyFovDeg(o)
  })),
  ...METEOR_SHOWERS.map((m) => ({
    id: `meteor-${m.code.toLowerCase()}`,
    name: `${m.name} radiant`,
    kind: 'meteor' as const,
    aliases: [m.nameJa, m.name, m.code, '流星群', 'meteor shower'],
    raHours: m.raDeg / 15,
    decDeg: m.decDeg,
    fovDeg: 90
  })),
  ...BRIGHT_STARS.filter((s, i) => i < 60 || s.name in STAR_ALIASES).map((s) => ({
    id: `star-${s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: s.name.startsWith('Alnath (') ? 'Alcyone' : s.name,
    kind: 'star' as const,
    aliases: STAR_ALIASES[s.name] ?? [],
    raHours: s.raHours,
    decDeg: s.decDeg,
    fovDeg: 48
  }))
];

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9぀-ヿ一-鿿]+/g, ' ')
    .trim();
}

/** Ranked fuzzy search over names + aliases (prefix > word-prefix > substring). */
export function searchTargets(query: string, limit = 8): SkyTarget[] {
  const q = normalize(query);
  if (!q) return SKY_TARGETS.slice(0, limit);
  const scored: Array<{ t: SkyTarget; score: number }> = [];
  for (const t of SKY_TARGETS) {
    let best = 0;
    for (const label of [t.name, ...t.aliases]) {
      const n = normalize(label);
      if (!n) continue;
      if (n === q) best = Math.max(best, 100);
      else if (n.startsWith(q)) best = Math.max(best, 80);
      else if (n.split(' ').some((w) => w.startsWith(q))) best = Math.max(best, 60);
      else if (n.includes(q)) best = Math.max(best, 40);
    }
    if (best > 0) {
      const kindBoost = t.kind === 'star' ? 0 : 5;
      scored.push({ t, score: best + kindBoost });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.t);
}

export function resolveTarget(query: string): SkyTarget | null {
  return searchTargets(query, 1)[0] ?? null;
}

export function getTargetById(id: string): SkyTarget | null {
  return SKY_TARGETS.find((t) => t.id === id) ?? null;
}

function lstDegAt(lon: number, ms: number): number {
  const gmstHours = Astronomy.SiderealTime(Astronomy.MakeTime(new Date(ms)));
  return (((gmstHours * 15 + lon) % 360) + 360) % 360;
}

function bodyHorizontal(
  body: Astronomy.Body,
  lat: number,
  lon: number,
  elevM: number,
  ms: number
): HorizontalPos {
  const observer = new Astronomy.Observer(lat, lon, Math.max(0, elevM));
  const time = Astronomy.MakeTime(new Date(ms));
  const eq = Astronomy.Equator(body, time, observer, true, true);
  const hor = Astronomy.Horizon(time, observer, eq.ra, eq.dec, 'normal');
  return { azimuthDeg: hor.azimuth, altitudeDeg: hor.altitude };
}

/** Horizontal position of any target. Sunset/Sunrise resolve to the Sun itself. */
export function targetHorizontal(
  t: SkyTarget,
  lat: number,
  lon: number,
  elevM: number,
  ms: number
): HorizontalPos {
  if (t.kind === 'sunset' || t.kind === 'sunrise')
    return bodyHorizontal(Astronomy.Body.Sun, lat, lon, elevM, ms);
  if (t.body !== undefined) return bodyHorizontal(t.body, lat, lon, elevM, ms);
  return equToHorizontal(t.raHours ?? 0, t.decDeg ?? 0, lat, lstDegAt(lon, ms));
}

export type HorizonFn = (azimuthDeg: number) => number;

/** Local skyline: max of DEM terrain ridge and (optionally) 3D building silhouette, in degrees. */
export function makeHorizonFn(
  terrain: TerrainProfile | null,
  buildingHorizonDeg?: Float32Array | null
): HorizonFn {
  return (az: number) => {
    const t = getTerrainAngleAtAzimuth(terrain, az);
    if (!buildingHorizonDeg || buildingHorizonDeg.length === 0) return Math.max(0, t);
    const bins = buildingHorizonDeg.length;
    const idx = Math.floor(((((az % 360) + 360) % 360) / 360) * bins) % bins;
    return Math.max(0, t, buildingHorizonDeg[idx] ?? 0);
  };
}

interface SearchOpts {
  maxHours?: number;
  stepMinutes?: number;
  /** Require astronomical darkness (sun below -12 deg) — for stars, planets & the Milky Way */
  requireDark?: boolean;
  /** Clearance above the local skyline */
  marginDeg?: number;
}

function refineCrossing(f: (ms: number) => number, loMs: number, hiMs: number): number {
  // f(lo) <= 0 < f(hi) — bisection to ~1 minute
  let lo = loMs;
  let hi = hiMs;
  for (let i = 0; i < 12 && hi - lo > 60_000; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Next moment (after startMs) the target clears the local terrain/building skyline.
 * With requireDark, the Sun must also be below -12 deg. Returns null if it never happens in the window.
 */
export function findNextVisible(
  t: SkyTarget,
  lat: number,
  lon: number,
  elevM: number,
  startMs: number,
  horizon: HorizonFn,
  opts: SearchOpts = {}
): TargetEvent | null {
  const maxHours = opts.maxHours ?? 72;
  const step = (opts.stepMinutes ?? 10) * 60_000;
  const margin = opts.marginDeg ?? 1;
  const sun = getTargetById('sun') as SkyTarget;

  const clearance = (ms: number): number => {
    const p = targetHorizontal(t, lat, lon, elevM, ms);
    let c = p.altitudeDeg - (horizon(p.azimuthDeg) + margin);
    if (opts.requireDark) {
      const s = targetHorizontal(sun, lat, lon, elevM, ms);
      c = Math.min(c, -12 - s.altitudeDeg);
    }
    return c;
  };

  let prevMs = startMs;
  let prev = clearance(startMs);
  if (prev > 0) {
    // Already visible — report "now"
    return eventAt(t, lat, lon, elevM, startMs, horizon);
  }
  for (let ms = startMs + step; ms <= startMs + maxHours * 3600_000; ms += step) {
    const c = clearance(ms);
    if (c > 0 && prev <= 0) {
      const hit = refineCrossing(clearance, prevMs, ms);
      return eventAt(t, lat, lon, elevM, hit, horizon);
    }
    prev = c;
    prevMs = ms;
  }
  return null;
}

/** Next sunset (or sunrise) against the real local skyline — mountains make the Sun set early. */
export function findNextSunEvent(
  kind: 'sunset' | 'sunrise',
  lat: number,
  lon: number,
  elevM: number,
  startMs: number,
  horizon: HorizonFn,
  maxHours = 72
): TargetEvent | null {
  const sun = getTargetById('sun') as SkyTarget;
  const step = 5 * 60_000;
  const above = (ms: number) => {
    const p = targetHorizontal(sun, lat, lon, elevM, ms);
    return p.altitudeDeg - horizon(p.azimuthDeg);
  };
  let prevMs = startMs;
  let prev = above(startMs);
  for (let ms = startMs + step; ms <= startMs + maxHours * 3600_000; ms += step) {
    const a = above(ms);
    const crossed = kind === 'sunset' ? prev > 0 && a <= 0 : prev <= 0 && a > 0;
    if (crossed) {
      const hit =
        kind === 'sunset' ? refineCrossing((m) => -above(m), prevMs, ms) : refineCrossing(above, prevMs, ms);
      // Aim slightly before sunset / after sunrise for the glow
      const viewMs = kind === 'sunset' ? hit - 8 * 60_000 : hit + 8 * 60_000;
      return eventAt(sun, lat, lon, elevM, viewMs, horizon);
    }
    prev = a;
    prevMs = ms;
  }
  return null;
}

function eventAt(
  t: SkyTarget,
  lat: number,
  lon: number,
  elevM: number,
  ms: number,
  horizon: HorizonFn
): TargetEvent {
  const p = targetHorizontal(t, lat, lon, elevM, ms);
  const s = bodyHorizontal(Astronomy.Body.Sun, lat, lon, elevM, ms);
  return {
    timestampMs: Math.round(ms),
    azimuthDeg: p.azimuthDeg,
    altitudeDeg: p.altitudeDeg,
    horizonDeg: horizon(p.azimuthDeg),
    sunAltitudeDeg: s.altitudeDeg
  };
}

/** Whether a target needs darkness to be seen (everything except Sun/Moon/sunset/sunrise). */
export function targetNeedsDark(t: SkyTarget): boolean {
  return t.kind !== 'sun' && t.kind !== 'moon' && t.kind !== 'sunset' && t.kind !== 'sunrise';
}
