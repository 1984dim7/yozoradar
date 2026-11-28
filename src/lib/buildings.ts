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

export async function fetchNearbyBuildings(
  lat: number,
  lon: number,
  radiusM = 550
): Promise<BuildingFetchResult> {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = buildingCache.get(key);
  if (cached) return cached;

  const query = `[out:json][timeout:8];way["building"](around:${radiusM},${lat.toFixed(5)},${lon.toFixed(5)});out body;>;out skel qt;`;

  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(8500)
    });
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
    const data = await res.json();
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
