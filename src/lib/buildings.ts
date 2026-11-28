export interface BuildingFootprint {
  id: number;
  polygonLocalXZ: Array<[number, number]>; // [xEastMeters, zSouthMeters]
  heightM: number;
}

export interface BuildingFetchResult {
  buildings: BuildingFootprint[];
  source: 'overpass' | 'none';
}

const buildingCache = new Map<string, BuildingFetchResult>();
/** In-flight requests are shared so duplicate callers never hit the public Overpass API twice. */
const buildingInflight = new Map<string, Promise<BuildingFetchResult>>();
const DEG2RAD = Math.PI / 180;

interface OverpassNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}

interface OverpassWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}

function parseHeightMeters(tags?: Record<string, string>): number {
  if (!tags) return 10;
  if (tags.height) {
    const m = parseFloat(tags.height);
    if (!Number.isNaN(m) && m > 1 && m < 850) return m;
  }
  if (tags['building:levels']) {
    const levels = parseFloat(tags['building:levels']);
    if (!Number.isNaN(levels) && levels > 0 && levels < 200) {
      return Math.max(4, levels * 3.4);
    }
  }
  const bType = tags.building;
  if (bType === 'apartments' || bType === 'commercial' || bType === 'office') return 18;
  if (bType === 'tower' || bType === 'skyscraper') return 65;
  if (bType === 'house' || bType === 'residential') return 8.5;
  return 11;
}

/**
 * Angular skyline of nearby buildings (deg above the eye, 120 azimuth bins) for horizon-aware
 * target rise searches. Matches SkyCanvas geometry: eye at y=0, footprints extruded from y=-2.
 */
export function computeBuildingHorizon(buildings: BuildingFootprint[], bins = 120): Float32Array {
  const out = new Float32Array(bins);
  const EYE_ABOVE_BASE = 2;
  for (const b of buildings) {
    const rise = b.heightM - EYE_ABOVE_BASE;
    if (rise <= 0) continue;
    const pts = b.polygonLocalXZ;
    for (let i = 0; i < pts.length; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[(i + 1) % pts.length];
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 4));
      for (let s = 0; s <= steps; s++) {
        const x = x1 + ((x2 - x1) * s) / steps;
        const z = z1 + ((z2 - z1) * s) / steps;
        const dist = Math.hypot(x, z);
        if (dist < 1) continue;
        const az = ((Math.atan2(x, -z) * 180) / Math.PI + 360) % 360;
        const ang = (Math.atan2(rise, dist) * 180) / Math.PI;
        const idx = Math.floor((az / 360) * bins) % bins;
        if (ang > out[idx]) out[idx] = ang;
      }
    }
  }
  return out;
}

// Keyless, CORS-enabled Overpass endpoints. The public mirror is only contacted when the primary
// instance has not answered within HEDGE_DELAY_MS (hedged request — no doubled load in the normal case).
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];
const HEDGE_DELAY_MS = 4000;

async function fetchOverpassHedged(query: string): Promise<{ elements?: unknown[] }> {
  const body = `data=${encodeURIComponent(query)}`;
  const controllers: AbortController[] = [];
  let settled = false;
  let primaryFailed: () => void = () => {};
  const primaryFailure = new Promise<void>((resolve) => {
    primaryFailed = resolve;
  });
  const attempt = async (url: string, waitFor: Promise<unknown> | null, timeoutMs: number) => {
    if (waitFor) await waitFor;
    if (settled) throw new Error('Overpass hedge not needed');
    const ctrl = new AbortController();
    controllers.push(ctrl);
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body,
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      return (await res.json()) as { elements?: unknown[] };
    } finally {
      clearTimeout(timer);
    }
  };
  const primary = attempt(OVERPASS_ENDPOINTS[0], null, 12000).catch((e) => {
    primaryFailed();
    throw e;
  });
  // Mirror starts after HEDGE_DELAY_MS, or immediately if the primary errors out first
  const hedge = attempt(
    OVERPASS_ENDPOINTS[1],
    Promise.race([new Promise((r) => setTimeout(r, HEDGE_DELAY_MS)), primaryFailure]),
    22000
  );
  try {
    const data = await Promise.any([primary, hedge]);
    settled = true;
    return data;
  } finally {
    if (settled) controllers.forEach((c) => c.abort());
  }
}

export async function fetchNearbyBuildings(
  lat: number,
  lon: number,
  radiusM = 550
): Promise<BuildingFetchResult> {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = buildingCache.get(key);
  if (cached) return cached;
  const inflight = buildingInflight.get(key);
  if (inflight) return inflight;
  const request = fetchNearbyBuildingsUncached(lat, lon, radiusM, key);
  buildingInflight.set(key, request);
  try {
    return await request;
  } finally {
    buildingInflight.delete(key);
  }
}

async function fetchNearbyBuildingsUncached(
  lat: number,
  lon: number,
  radiusM: number,
  key: string
): Promise<BuildingFetchResult> {

  const query = `[out:json][timeout:8];way["building"](around:${radiusM},${lat.toFixed(5)},${lon.toFixed(5)});out body;>;out skel qt;`;

  try {
    const data = await fetchOverpassHedged(query);
    const elements = (data.elements ?? []) as Array<OverpassNode | OverpassWay>;

    const nodeMap = new Map<number, { lat: number; lon: number }>();
    const ways: OverpassWay[] = [];

    for (const el of elements) {
      if (el.type === 'node') {
        nodeMap.set(el.id, { lat: el.lat, lon: el.lon });
      } else if (el.type === 'way' && Array.isArray(el.nodes) && el.nodes.length >= 3) {
        ways.push(el);
      }
    }

    const metersPerDegLon = 111320 * Math.cos(lat * DEG2RAD);
    const metersPerDegLat = 110540;

    const candidates: Array<{ fp: BuildingFootprint; dist2: number }> = [];

    for (const way of ways) {
      const polygonLocalXZ: Array<[number, number]> = [];
      let sumX = 0;
      let sumZ = 0;
      let valid = true;

      // Drop closing duplicate node if present
      const nodeIds =
        way.nodes.length > 3 && way.nodes[0] === way.nodes[way.nodes.length - 1]
          ? way.nodes.slice(0, -1)
          : way.nodes;

      for (const nid of nodeIds) {
        const nd = nodeMap.get(nid);
        if (!nd) {
          valid = false;
          break;
        }
        const x = (nd.lon - lon) * metersPerDegLon;
        const z = -(nd.lat - lat) * metersPerDegLat;
        polygonLocalXZ.push([x, z]);
        sumX += x;
        sumZ += z;
      }

      if (!valid || polygonLocalXZ.length < 3) continue;

      const cx = sumX / polygonLocalXZ.length;
      const cz = sumZ / polygonLocalXZ.length;
      const dist2 = cx * cx + cz * cz;

      // Skip buildings right on top of the camera origin (< 8m)
      if (dist2 < 64) continue;

      const heightM = parseHeightMeters(way.tags);
      candidates.push({
        fp: { id: way.id, polygonLocalXZ, heightM },
        dist2
      });
    }

    // Prioritize taller / closer prominent structures and cap at 180 for smooth 60fps
    candidates.sort((a, b) => {
      const scoreA = a.fp.heightM / Math.sqrt(a.dist2);
      const scoreB = b.fp.heightM / Math.sqrt(b.dist2);
      return scoreB - scoreA;
    });

    const buildings = candidates.slice(0, 180).map((c) => c.fp);
    const result: BuildingFetchResult = {
      buildings,
      source: buildings.length > 0 ? 'overpass' : 'none'
    };
    buildingCache.set(key, result);
    return result;
  } catch {
    return { buildings: [], source: 'none' };
  }
}
