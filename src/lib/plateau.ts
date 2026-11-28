/**
 * MLIT PLATEAU building 3D Tiles (keyless, CORS `*`) → one merged, relightable mesh around the
 * observer.
 *
 * - Coverage comes from the bundled public/data/plateau-index.json (scripts/build-plateau-index.mjs),
 *   so the 10 MB PLATEAU catalog is never fetched at runtime.
 * - Tilesets are 3D Tiles 1.0, REPLACE-refined quadtrees of b3dm (Draco + CESIUM_RTC). We walk to
 *   the leaves intersecting the view radius, decode them with three's GLTFLoader/DRACOLoader
 *   (lazy chunk, self-hosted decoder in /draco/), and convert ECEF → local ENU → scene axes.
 * - Every building is snapped onto the observer's flat ground plate (y = -2) like OSM buildings,
 *   so PLATEAU's ellipsoidal heights / geoid offset can never make it float or sink.
 * - Original textures/materials are discarded: SkyCanvas relights the geometry with the same
 *   day / sunset / night shader (windows, moonlight, light pollution, aerial perspective, ACES).
 *
 * Anything that fails (offline, CORS change, outside coverage) resolves to `null` and the caller
 * keeps the OSM buildings — no exception reaches the UI.
 */
import type { BuildingKind } from './buildings';

export interface PlateauMeshData {
  positions: Float32Array; // scene xyz
  normals: Float32Array;
  uvs: Float32Array; // u = along-facade metres, v = metres above the building base
  roofs: Float32Array; // 0 wall, 1 flat roof, 2 pitched roof
  seeds: Float32Array;
  heights: Float32Array;
  kinds: Float32Array;
  index: Uint32Array;
  /** Per-vertex building footprint centre (x, z) so SkyCanvas can seat each building on the terrain */
  anchors: Float32Array;
  buildingCount: number;
  areaName: string;
  lod: number;
  /** Angular skyline (deg above the eye, 120 bins) for horizon-aware target searches */
  horizonDeg: Float32Array;
}

export type PlateauStatus =
  | { state: 'idle' }
  | { state: 'unavailable' }
  | { state: 'loading'; areaName: string; progress: number }
  | { state: 'ready'; areaName: string; buildingCount: number; lod: number }
  | { state: 'error'; message: string };

type IndexRow = [string, string, number, number, number, number, number];

interface TileNode {
  boundingVolume?: { region?: number[] };
  content?: { uri?: string; url?: string };
  children?: TileNode[];
  transform?: number[];
}

const DEG = Math.PI / 180;
const WGS84_A = 6378137;
const WGS84_E2 = 6.69437999014e-3;
const KIND_NUM: Record<BuildingKind, number> = { house: 0, apartments: 1, commercial: 2, industrial: 3 };

let indexPromise: Promise<IndexRow[]> | null = null;
const tilesetCache = new Map<string, Promise<TileNode | null>>();
const resultCache = new Map<string, PlateauMeshData | null>();

export function isInJapan(lat: number, lon: number): boolean {
  return lat > 24 && lat < 46.2 && lon > 122.9 && lon < 146.2;
}

function loadIndex(): Promise<IndexRow[]> {
  if (!indexPromise) {
    indexPromise = fetch('./data/plateau-index.json')
      .then((r) => (r.ok ? r.json() : { rows: [] }))
      .then((j: { rows?: IndexRow[] }) => j.rows ?? [])
      .catch(() => {
        indexPromise = null;
        return [];
      });
  }
  return indexPromise;
}

async function fetchWithTimeout(url: string, ms: number, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function loadTileset(url: string): Promise<TileNode | null> {
  let p = tilesetCache.get(url);
  if (!p) {
    p = fetchWithTimeout(url, 15000)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { root?: TileNode } | null) => j?.root ?? null)
      .catch(() => null);
    tilesetCache.set(url, p);
    p.then((v) => {
      if (!v) tilesetCache.delete(url);
    });
  }
  return p;
}

function regionHits(region: number[] | undefined, box: { w: number; s: number; e: number; n: number }): boolean {
  if (!region || region.length < 4) return true;
  return !(region[2] < box.w || region[0] > box.e || region[3] < box.s || region[1] > box.n);
}

/** Collect leaf b3dm URLs whose bounding region intersects the box (REPLACE refinement). */
async function collectLeaves(
  node: TileNode,
  baseUrl: string,
  box: { w: number; s: number; e: number; n: number },
  out: Array<{ url: string; region?: number[] }>,
  depth = 0
): Promise<void> {
  if (!regionHits(node.boundingVolume?.region, box) || depth > 24) return;
  const kids = (node.children ?? []).filter((c) => regionHits(c.boundingVolume?.region, box));
  const uri = node.content?.uri ?? node.content?.url;
  if (kids.length === 0 || (node.children ?? []).length === 0) {
    if (!uri) return;
    const url = new URL(uri, baseUrl).toString();
    if (url.endsWith('.json')) {
      const ext = await loadTileset(url);
      if (ext) await collectLeaves(ext, url, box, out, depth + 1);
    } else if (/\.(b3dm|glb)(\?|$)/i.test(url)) {
      out.push({ url, region: node.boundingVolume?.region });
    }
    return;
  }
  for (const c of kids) await collectLeaves(c, baseUrl, box, out, depth + 1);
}

function ecefFromGeodetic(latRad: number, lonRad: number, h: number): [number, number, number] {
  const sinLat = Math.sin(latRad);
  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  return [
    (N + h) * Math.cos(latRad) * Math.cos(lonRad),
    (N + h) * Math.cos(latRad) * Math.sin(lonRad),
    (N * (1 - WGS84_E2) + h) * sinLat
  ];
}

function classifyUsage(usage: string, heightM: number): BuildingKind {
  if (/共同住宅|集合住宅|寄宿/.test(usage)) return 'apartments';
  if (/住宅|併用住宅/.test(usage)) return heightM >= 12 ? 'apartments' : 'house';
  if (/工場|倉庫|運輸|作業|農林|供給処理/.test(usage)) return 'industrial';
  if (/業務|商業|宿泊|文教|医療|官公庁|厚生|娯楽|遊技|商社|事務所|店舗/.test(usage) || heightM >= 26) return 'commercial';
  if (heightM >= 10.5) return 'apartments';
  return 'house';
}

interface ParsedTile {
  glb: ArrayBuffer;
  rtc: [number, number, number];
  batch: Record<string, unknown[]>;
}

function parseB3dm(buf: ArrayBuffer): ParsedTile | null {
  const dv = new DataView(buf);
  const td = new TextDecoder();
  const magic = td.decode(new Uint8Array(buf, 0, 4));
  let glbStart = 0;
  let rtc: [number, number, number] = [0, 0, 0];
  let batch: Record<string, unknown[]> = {};
  if (magic === 'b3dm') {
    const ftJson = dv.getUint32(12, true);
    const ftBin = dv.getUint32(16, true);
    const btJson = dv.getUint32(20, true);
    const btBin = dv.getUint32(24, true);
    let o = 28;
    try {
      const ft = JSON.parse(td.decode(new Uint8Array(buf, o, ftJson)).trim() || '{}');
      if (Array.isArray(ft.RTC_CENTER)) rtc = ft.RTC_CENTER as [number, number, number];
    } catch {
      // ignore malformed feature table
    }
    o += ftJson + ftBin;
    if (btJson > 0) {
      try {
        batch = JSON.parse(td.decode(new Uint8Array(buf, o, btJson)).trim() || '{}');
      } catch {
        batch = {};
      }
    }
    o += btJson + btBin;
    glbStart = o;
  } else if (magic !== 'glTF') {
    return null;
  }
  const glb = buf.slice(glbStart);
  // CESIUM_RTC lives in the glTF JSON chunk
  try {
    const gdv = new DataView(glb);
    const jsonLen = gdv.getUint32(12, true);
    const gj = JSON.parse(td.decode(new Uint8Array(glb, 20, jsonLen)));
    const c = gj?.extensions?.CESIUM_RTC?.center;
    if (Array.isArray(c) && c.length === 3) rtc = [rtc[0] + c[0], rtc[1] + c[1], rtc[2] + c[2]];
  } catch {
    // not fatal
  }
  return { glb, rtc, batch };
}

type GLTFLoaderT = import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader;
let loaderPromise: Promise<GLTFLoaderT> | null = null;
function getLoader(): Promise<GLTFLoaderT> {
  if (!loaderPromise) {
    loaderPromise = Promise.all([
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('three/examples/jsm/loaders/DRACOLoader.js')
    ]).then(([{ GLTFLoader }, { DRACOLoader }]) => {
      const draco = new DRACOLoader();
      draco.setDecoderPath('./draco/');
      draco.setWorkerLimit(2);
      const loader = new GLTFLoader();
      loader.setDRACOLoader(draco);
      return loader;
    });
  }
  return loaderPromise;
}

export async function loadPlateauBuildings(
  lat: number,
  lon: number,
  opts: { radiusM: number; maxVertices: number; signal?: AbortSignal; onProgress?: (s: PlateauStatus) => void }
): Promise<PlateauMeshData | null> {
  if (!isInJapan(lat, lon)) return null;
  const key = `${lat.toFixed(4)},${lon.toFixed(4)},${opts.radiusM}`;
  if (resultCache.has(key)) return resultCache.get(key) ?? null;

  const rows = await loadIndex();
  const R = opts.radiusM;
  const dLat = (R / 6371000) / DEG;
  const dLon = dLat / Math.cos(lat * DEG);
  const hits = rows.filter((r) => !(r[4] < lon - dLon || r[2] > lon + dLon || r[5] < lat - dLat || r[3] > lat + dLat));
  if (hits.length === 0) {
    resultCache.set(key, null);
    return null;
  }
  const areaName = hits[0][0];
  const lod = Math.max(...hits.map((h) => h[6]));
  opts.onProgress?.({ state: 'loading', areaName, progress: 0 });

  const box = { w: (lon - dLon) * DEG, e: (lon + dLon) * DEG, s: (lat - dLat) * DEG, n: (lat + dLat) * DEG };
  const leaves: Array<{ url: string; region?: number[] }> = [];
  for (const h of hits) {
    const root = await loadTileset(h[1]);
    if (opts.signal?.aborted) return null;
    if (root) await collectLeaves(root, h[1], box, leaves);
  }
  if (leaves.length === 0) return null;

  // Nearest tiles first so the vertex budget is spent where it is seen
  const centerDist = (rg?: number[]) => {
    if (!rg) return 0;
    const cLat = (rg[1] + rg[3]) / 2 / DEG;
    const cLon = (rg[0] + rg[2]) / 2 / DEG;
    return Math.hypot((cLat - lat) * 110540, (cLon - lon) * 111320 * Math.cos(lat * DEG));
  };
  leaves.sort((a, b) => centerDist(a.region) - centerDist(b.region));

  const loader = await getLoader();
  const THREE = await import('three');

  // ECEF -> ENU rotation at the observer
  const phi = lat * DEG;
  const lam = lon * DEG;
  const [ox, oy, oz] = ecefFromGeodetic(phi, lam, 0);
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const sl = Math.sin(lam);
  const cl = Math.cos(lam);
  const toScene = (X: number, Y: number, Z: number, out: number[]) => {
    const dx = X - ox;
    const dy = Y - oy;
    const dz = Z - oz;
    const e = -sl * dx + cl * dy;
    const n = -sp * cl * dx - sp * sl * dy + cp * dz;
    const u = cp * cl * dx + cp * sl * dy + sp * dz;
    out[0] = e;
    out[1] = u;
    out[2] = -n;
  };
  const rotScene = (X: number, Y: number, Z: number, out: number[]) => {
    const e = -sl * X + cl * Y;
    const n = -sp * cl * X - sp * sl * Y + cp * Z;
    const u = cp * cl * X + cp * sl * Y + sp * Z;
    out[0] = e;
    out[1] = u;
    out[2] = -n;
  };

  const P: number[] = [];
  const Nn: number[] = [];
  const UV: number[] = [];
  const ROOF: number[] = [];
  const SEED: number[] = [];
  const HGT: number[] = [];
  const KIND: number[] = [];
  const ANCH: number[] = [];
  const IDX: number[] = [];
  const horizonDeg = new Float32Array(120);
  let buildingCount = 0;
  let done = 0;
  let budgetHit = false;

  const processTile = async (leafUrl: string) => {
    if (budgetHit || opts.signal?.aborted) return;
    let res: Response;
    try {
      res = await fetchWithTimeout(leafUrl, 20000, opts.signal);
    } catch {
      return;
    }
    if (!res.ok) return;
    const parsed = parseB3dm(await res.arrayBuffer());
    if (!parsed) return;
    let gltf: { scene: import('three').Object3D };
    try {
      gltf = (await loader.parseAsync(parsed.glb, '')) as unknown as { scene: import('three').Object3D };
    } catch {
      return;
    }
    if (budgetHit || opts.signal?.aborted) return;
    gltf.scene.updateMatrixWorld(true);
    const usage = (parsed.batch['bldg:usage'] ?? []) as unknown[];
    const measured = (parsed.batch['bldg:measuredHeight'] ?? []) as unknown[];
    const gmlIds = (parsed.batch['gml_id'] ?? []) as unknown[];

    const meshes: import('three').Mesh[] = [];
    gltf.scene.traverse((o) => {
      if ((o as import('three').Mesh).isMesh) meshes.push(o as import('three').Mesh);
    });
    const tmp = [0, 0, 0];
    const v = new THREE.Vector3();
    const nv = new THREE.Vector3();
    // Pass 1 — transform every primitive and gather per-building stats over the WHOLE tile
    // (LOD2 walls and roofs can be separate primitives; snapping them independently would
    // drop roofs to the ground or leave slabs floating).
    const minY = new Map<number, number>();
    const maxY = new Map<number, number>();
    const cx = new Map<number, number>();
    const cz = new Map<number, number>();
    const cn = new Map<number, number>();
    const bbox = new Map<number, [number, number, number, number]>();
    interface Prim {
      geo: import('three').BufferGeometry;
      sx: Float64Array;
      sy: Float64Array;
      sz: Float64Array;
      batch: Int32Array;
      nm: import('three').Matrix3;
    }
    const prims: Prim[] = [];
    for (const mesh of meshes) {
      const geo = mesh.geometry as import('three').BufferGeometry;
      const pa = geo.getAttribute('position');
      if (!pa) continue;
      const ba = geo.getAttribute('_batchid');
      const count = pa.count;
      const sx = new Float64Array(count);
      const sy = new Float64Array(count);
      const sz = new Float64Array(count);
      const batch = new Int32Array(count);
      for (let i = 0; i < count; i++) {
        v.fromBufferAttribute(pa, i).applyMatrix4(mesh.matrixWorld);
        // glTF y-up -> 3D Tiles z-up, then RTC offset into ECEF
        toScene(v.x + parsed.rtc[0], -v.z + parsed.rtc[1], v.y + parsed.rtc[2], tmp);
        sx[i] = tmp[0];
        sy[i] = tmp[1];
        sz[i] = tmp[2];
        const b = ba ? Math.round(ba.getX(i)) : 0;
        batch[i] = b;
        const bb = bbox.get(b) ?? [Infinity, -Infinity, Infinity, -Infinity];
        bb[0] = Math.min(bb[0], sx[i]);
        bb[1] = Math.max(bb[1], sx[i]);
        bb[2] = Math.min(bb[2], sz[i]);
        bb[3] = Math.max(bb[3], sz[i]);
        bbox.set(b, bb);
        minY.set(b, Math.min(minY.get(b) ?? Infinity, sy[i]));
        maxY.set(b, Math.max(maxY.get(b) ?? -Infinity, sy[i]));
        cx.set(b, (cx.get(b) ?? 0) + sx[i]);
        cz.set(b, (cz.get(b) ?? 0) + sz[i]);
        cn.set(b, (cn.get(b) ?? 0) + 1);
      }
      prims.push({ geo, sx, sy, sz, batch, nm: new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld) });
    }
    const keep = new Map<number, boolean>();
    for (const [b, c] of cn) {
      const dist = Math.hypot((cx.get(b) ?? 0) / c, (cz.get(b) ?? 0) / c);
      // Inside the radius, and not the building the observer is standing in / on
      const bb = bbox.get(b);
      // (with a 20 m margin: towers are often split into podium / shaft / crown features, and a
      // crown left behind would hang in the sky above the observer)
      const containsEye = !!bb && bb[0] < 20 && bb[1] > -20 && bb[2] < 20 && bb[3] > -20;
      const ok = dist <= R && dist > 6 && !containsEye;
      keep.set(b, ok);
      if (ok) buildingCount++;
    }

    // Pass 2 — emit kept buildings
    for (const { geo, sx, sy, sz, batch, nm } of prims) {
      const na = geo.getAttribute('normal');
      const count = sx.length;
      const batchOf = (i: number) => batch[i];
      const remap = new Int32Array(count).fill(-1);
      const base = P.length / 3;
      let added = 0;
      for (let i = 0; i < count; i++) {
        const b = batchOf(i);
        if (!keep.get(b)) continue;
        const y0 = minY.get(b) ?? sy[i];
        const h = Math.max(1, (maxY.get(b) ?? y0) - y0);
        const y = -2 + (sy[i] - y0);
        let nx = 0;
        let ny = 1;
        let nz = 0;
        if (na) {
          nv.fromBufferAttribute(na, i).applyMatrix3(nm);
          rotScene(nv.x, -nv.z, nv.y, tmp);
          const l = Math.hypot(tmp[0], tmp[1], tmp[2]) || 1;
          nx = tmp[0] / l;
          ny = tmp[1] / l;
          nz = tmp[2] / l;
        }
        const hl = Math.hypot(nx, nz);
        const u = hl > 1e-3 ? sx[i] * (-nz / hl) + sz[i] * (nx / hl) : 0;
        const roof = ny > 0.92 ? 1 : ny > 0.32 ? 2 : 0;
        const mh = Number(measured[b]);
        const heightM = Number.isFinite(mh) && mh > 0 ? mh : h;
        const kind = classifyUsage(String(usage[b] ?? ''), heightM);
        const seedSrc = String(gmlIds[b] ?? `${b}`);
        let hash = 0;
        for (let k = 0; k < seedSrc.length; k++) hash = (hash * 31 + seedSrc.charCodeAt(k)) % 9973;
        remap[i] = base + added++;
        P.push(sx[i], y, sz[i]);
        Nn.push(nx, ny, nz);
        UV.push(u, y + 2);
        ROOF.push(roof);
        SEED.push(hash + 0.5);
        HGT.push(h);
        KIND.push(KIND_NUM[kind]);
        ANCH.push((cx.get(b) ?? 0) / (cn.get(b) ?? 1), (cz.get(b) ?? 0) / (cn.get(b) ?? 1));
        if (y > 0.5) {
          const dist = Math.hypot(sx[i], sz[i]);
          if (dist > 1) {
            const az = ((Math.atan2(sx[i], -sz[i]) * 180) / Math.PI + 360) % 360;
            const bin = Math.floor((az / 360) * 120) % 120;
            const ang = (Math.atan2(y, dist) * 180) / Math.PI;
            if (ang > horizonDeg[bin]) horizonDeg[bin] = ang;
          }
        }
      }
      const index = geo.getIndex();
      const triCount = index ? index.count : count;
      for (let t = 0; t + 2 < triCount; t += 3) {
        const a = index ? index.getX(t) : t;
        const b2 = index ? index.getX(t + 1) : t + 1;
        const c = index ? index.getX(t + 2) : t + 2;
        if (remap[a] < 0 || remap[b2] < 0 || remap[c] < 0) continue;
        IDX.push(remap[a], remap[b2], remap[c]);
      }
      geo.dispose();
      if (P.length / 3 > opts.maxVertices) {
        budgetHit = true;
        break;
      }
    }
  };

  // Small worker pool: Draco decoding runs off-thread, network stays polite (4 parallel)
  let next = 0;
  const worker = async () => {
    while (next < leaves.length && !budgetHit && !opts.signal?.aborted) {
      const leaf = leaves[next++];
      await processTile(leaf.url);
      done++;
      opts.onProgress?.({ state: 'loading', areaName, progress: done / leaves.length });
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (opts.signal?.aborted) return null;
  if (IDX.length === 0) {
    resultCache.set(key, null);
    return null;
  }

  const data: PlateauMeshData = {
    positions: new Float32Array(P),
    normals: new Float32Array(Nn),
    uvs: new Float32Array(UV),
    roofs: new Float32Array(ROOF),
    seeds: new Float32Array(SEED),
    heights: new Float32Array(HGT),
    kinds: new Float32Array(KIND),
    index: new Uint32Array(IDX),
    anchors: new Float32Array(ANCH),
    buildingCount,
    areaName,
    lod,
    horizonDeg
  };
  resultCache.set(key, data);
  return data;
}
