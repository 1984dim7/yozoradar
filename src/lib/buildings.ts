export type BuildingKind = 'house' | 'apartments' | 'commercial' | 'industrial';

export interface BuildingFootprint {
  id: number;
  polygonLocalXZ: Array<[number, number]>; // [xEastMeters, zSouthMeters]
  heightM: number;
  kind: BuildingKind;
  roofShape: 'flat' | 'pitched';
  levels: number;
}

export interface RoadSegment {
  id: number;
  pointsXZ: Array<[number, number]>;
  widthM: number;
  isMajor: boolean;
}

export interface BuildingFetchResult {
  buildings: BuildingFootprint[];
  roads: RoadSegment[];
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

function classifyBuilding(
  tags: Record<string, string> | undefined,
  heightM: number,
  polygonLen: number
): { kind: BuildingKind; roofShape: 'flat' | 'pitched'; levels: number } {
  const bType = (tags?.building ?? '').toLowerCase();
  let kind: BuildingKind = 'house';
  if (
    /^(commercial|office|retail|hotel|public|school|university|hospital|train_station|supermarket)$/.test(bType) ||
    heightM >= 26
  ) {
    kind = 'commercial';
  } else if (/^(industrial|warehouse|factory|garage|garages)$/.test(bType)) {
    kind = 'industrial';
  } else if (/^(apartments|dormitory)$/.test(bType) || (heightM >= 10.5 && heightM < 26)) {
    kind = 'apartments';
  }

  const tagRoof = (tags?.['roof:shape'] ?? '').toLowerCase();
  const pitchedByTag = /^(gabled|hipped|pyramidal|pitched)$/.test(tagRoof);
  const roofShape: 'flat' | 'pitched' =
    pitchedByTag || (kind === 'house' && heightM <= 10.5 && polygonLen >= 3 && polygonLen <= 8)
      ? 'pitched'
      : 'flat';

  const parsedLevels = tags?.['building:levels'] ? parseFloat(tags['building:levels']) : NaN;
  const floorHeight = kind === 'commercial' ? 3.7 : kind === 'house' ? 3.1 : 3.2;
  const levels =
    !Number.isNaN(parsedLevels) && parsedLevels > 0 && parsedLevels < 200
      ? Math.round(parsedLevels)
      : Math.max(1, Math.round(heightM / floorHeight));

  return { kind, roofShape, levels };
}

function classifyRoad(highway: string): { widthM: number; isMajor: boolean } {
  switch (highway) {
    case 'motorway':
    case 'trunk':
      return { widthM: 13, isMajor: true };
    case 'primary':
      return { widthM: 10, isMajor: true };
    case 'secondary':
      return { widthM: 8.5, isMajor: true };
    case 'tertiary':
      return { widthM: 7, isMajor: true };
    default:
      return { widthM: 5.2, isMajor: false };
  }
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
  const primary = attempt(OVERPASS_ENDPOINTS[0], null, 20000).catch((e) => {
    primaryFailed();
    throw e;
  });
  // Mirror starts after HEDGE_DELAY_MS, or immediately if the primary errors out first
  const hedge = attempt(
    OVERPASS_ENDPOINTS[1],
    Promise.race([new Promise((r) => setTimeout(r, HEDGE_DELAY_MS)), primaryFailure]),
    30000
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
  const roadRadius = Math.min(radiusM, 420);
  const query = `[out:json][timeout:10];(way["building"](around:${radiusM},${lat.toFixed(5)},${lon.toFixed(5)});way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified)$"](around:${roadRadius},${lat.toFixed(5)},${lon.toFixed(5)}););out body;>;out skel qt;`;

  try {
    const data = await fetchOverpassHedged(query);
    const elements = (data.elements ?? []) as Array<OverpassNode | OverpassWay>;

    const nodeMap = new Map<number, { lat: number; lon: number }>();
    const buildingWays: OverpassWay[] = [];
    const roadWays: OverpassWay[] = [];

    for (const el of elements) {
      if (el.type === 'node') {
        nodeMap.set(el.id, { lat: el.lat, lon: el.lon });
      } else if (el.type === 'way' && Array.isArray(el.nodes) && el.nodes.length >= 2) {
        if (el.tags?.building && el.nodes.length >= 3) {
          buildingWays.push(el);
        } else if (el.tags?.highway) {
          roadWays.push(el);
        }
      }
    }

    const metersPerDegLon = 111320 * Math.cos(lat * DEG2RAD);
    const metersPerDegLat = 110540;

    const candidates: Array<{ fp: BuildingFootprint; dist2: number }> = [];

    for (const way of buildingWays) {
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

      // Skip buildings right on top of the camera origin (< 8m) or whose footprint contains it
      if (dist2 < 64) continue;
      let inside = false;
      for (let i = 0, j = polygonLocalXZ.length - 1; i < polygonLocalXZ.length; j = i++) {
        const [xi, zi] = polygonLocalXZ[i];
        const [xj, zj] = polygonLocalXZ[j];
        if (zi > 0 !== zj > 0 && 0 < ((xj - xi) * (0 - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) continue;

      const heightM = parseHeightMeters(way.tags);
      const { kind, roofShape, levels } = classifyBuilding(way.tags, heightM, polygonLocalXZ.length);
      candidates.push({
        fp: { id: way.id, polygonLocalXZ, heightM, kind, roofShape, levels },
        dist2
      });
    }

    // Prioritize taller / closer prominent structures and cap at 260 for smooth 60fps
    candidates.sort((a, b) => {
      const scoreA = a.fp.heightM / Math.sqrt(a.dist2);
      const scoreB = b.fp.heightM / Math.sqrt(b.dist2);
      return scoreB - scoreA;
    });

    const roadCandidates: Array<{ seg: RoadSegment; minDist2: number }> = [];
    for (const way of roadWays) {
      const pointsXZ: Array<[number, number]> = [];
      let minDist2 = Infinity;
      let valid = true;
      for (const nid of way.nodes) {
        const nd = nodeMap.get(nid);
        if (!nd) {
          valid = false;
          break;
        }
        const x = (nd.lon - lon) * metersPerDegLon;
        const z = -(nd.lat - lat) * metersPerDegLat;
        pointsXZ.push([x, z]);
        const d2 = x * x + z * z;
        if (d2 < minDist2) minDist2 = d2;
      }
      if (!valid || pointsXZ.length < 2) continue;
      const { widthM, isMajor } = classifyRoad(way.tags?.highway ?? 'residential');
      roadCandidates.push({
        seg: { id: way.id, pointsXZ, widthM, isMajor },
        minDist2
      });
    }
    roadCandidates.sort((a, b) => a.minDist2 - b.minDist2);

    const buildings = candidates.slice(0, 260).map((c) => c.fp);
    const roads = roadCandidates.slice(0, 220).map((c) => c.seg);
    const result: BuildingFetchResult = {
      buildings,
      roads,
      source: buildings.length > 0 || roads.length > 0 ? 'overpass' : 'none'
    };
    buildingCache.set(key, result);
    return result;
  } catch {
    return { buildings: [], roads: [], source: 'none' };
  }
}

// ---------------------------------------------------------------------------------------------
// Inland water (lakes, reservoirs, ponds, river areas) for the 3D water surface.
// The ocean comes from the DEM (terrain.ts); OSM supplies what the DEM cannot tell apart.
// ---------------------------------------------------------------------------------------------

export interface WaterBody {
  id: number;
  /** Closed or partial rings in local metres [xEast, zSouth]; even-odd fill over all rings */
  rings: Array<Array<[number, number]>>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  areaM2: number;
}

export interface WaterFetchResult {
  bodies: WaterBody[];
  source: 'overpass' | 'none';
}

interface OverpassGeomPoint {
  lat: number;
  lon: number;
}

interface OverpassGeomElement {
  type: 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<OverpassGeomPoint | null>;
  members?: Array<{ type: string; role?: string; geometry?: Array<OverpassGeomPoint | null> }>;
}

const waterCache = new Map<string, WaterFetchResult>();
const waterInflight = new Map<string, Promise<WaterFetchResult>>();

/** Even-odd point-in-polygon over every ring of a water body (rings may be unjoined segments). */
export function pointInWater(body: WaterBody, x: number, z: number): boolean {
  if (x < body.minX || x > body.maxX || z < body.minZ || z > body.maxZ) return false;
  let inside = false;
  for (const ring of body.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
  }
  return inside;
}

export async function fetchNearbyWater(lat: number, lon: number, radiusM = 6000): Promise<WaterFetchResult> {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = waterCache.get(key);
  if (cached) return cached;
  const inflight = waterInflight.get(key);
  if (inflight) return inflight;
  const request = fetchNearbyWaterUncached(lat, lon, radiusM).then((res) => {
    if (res.source === 'overpass') waterCache.set(key, res);
    return res;
  });
  waterInflight.set(key, request);
  try {
    return await request;
  } finally {
    waterInflight.delete(key);
  }
}

async function fetchNearbyWaterUncached(lat: number, lon: number, radiusM: number): Promise<WaterFetchResult> {
  const c = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const query = `[out:json][timeout:12];(way["natural"="water"](around:${radiusM},${c});relation["natural"="water"](around:${radiusM},${c});way["landuse"="reservoir"](around:${radiusM},${c}););out geom qt;`;
  try {
    const data = await fetchOverpassHedged(query);
    const elements = (data.elements ?? []) as OverpassGeomElement[];
    const metersPerDegLon = 111320 * Math.cos(lat * DEG2RAD);
    const metersPerDegLat = 110540;
    const toLocal = (pts: Array<OverpassGeomPoint | null> | undefined): Array<[number, number]> =>
      (pts ?? [])
        .filter((p): p is OverpassGeomPoint => !!p)
        .map((p) => [(p.lon - lon) * metersPerDegLon, -(p.lat - lat) * metersPerDegLat]);

    const bodies: WaterBody[] = [];
    for (const el of elements) {
      const rings: Array<Array<[number, number]>> = [];
      if (el.type === 'way') {
        const ring = toLocal(el.geometry);
        if (ring.length >= 4) rings.push(ring);
      } else if (el.type === 'relation') {
        for (const m of el.members ?? []) {
          if (m.type !== 'way' || (m.role !== 'outer' && m.role !== 'inner' && m.role !== '')) continue;
          const ring = toLocal(m.geometry);
          if (ring.length >= 2) rings.push(ring);
        }
      }
      if (rings.length === 0) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const ring of rings) {
        for (const [x, z] of ring) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
      let areaM2 = (maxX - minX) * (maxZ - minZ);
      if (el.type === 'way') {
        let s = 0;
        const ring = rings[0];
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
        areaM2 = Math.abs(s) * 0.5;
      }
      // Ignore garden ponds / fountains: they would only flicker between grid vertices
      if (areaM2 < 1500) continue;
      bodies.push({ id: el.id, rings, minX, maxX, minZ, maxZ, areaM2 });
    }
    bodies.sort((a, b) => b.areaM2 - a.areaM2);
    return { bodies: bodies.slice(0, 60), source: 'overpass' };
  } catch {
    return { bodies: [], source: 'none' };
  }
}
