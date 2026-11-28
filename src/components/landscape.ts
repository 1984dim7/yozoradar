import * as THREE from 'three';
import { pointInWater, type WaterBody } from '../lib/buildings';
import type { TerrainGrid } from '../lib/types';

/**
 * Scene-space layout of the real 3D landscape.
 *
 * The observer's eye sits at the origin. Up to SCENE_NEAR_M the scene is 1:1 metres (buildings,
 * roads and the flat ground plate live there). Beyond it real distance d is squeezed into
 * [SCENE_NEAR_M, SCENE_FAR_R] by a log curve while every vertex keeps its exact elevation angle
 * from the eye (y is scaled by the same factor as x/z). The view from the origin is therefore
 * angularly identical to the real 34 km landscape, with depth ordering preserved.
 */
export const SCENE_NEAR_M = 620;
export const SCENE_FAR_R = 1180;
const FAR_K = 900;
const GRID_MAX_M = 34000;
const LOG_DEN = Math.log(1 + (GRID_MAX_M - SCENE_NEAR_M) / FAR_K);
const EARTH_R = 6371000;

export function sceneRadius(d: number): number {
  if (d <= SCENE_NEAR_M) return d;
  return SCENE_NEAR_M + ((SCENE_FAR_R - SCENE_NEAR_M) * Math.log(1 + (d - SCENE_NEAR_M) / FAR_K)) / LOG_DEN;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Blend weight from the flat observer plate (0) to real relief (1). The plate is only fully flat
 * right around the camera (~15 m) and eases into the DEM by ~170 m so a hilltop / cliff observer
 * still sees the sea and valleys below. Buildings, roads and lamps are seated on exactly this
 * surface via groundHeightSampler(), so nothing floats or sinks.
 */
const reliefWeight = (d: number) => smooth(15, 170, d);
/** Water sits just under the ground plate so shorelines never z-fight with it */
const WATER_PLATE_DROP = 0.3;

export interface LandscapeGeometry {
  terrain: THREE.BufferGeometry;
  water: THREE.BufferGeometry | null;
  /** Scene y of the nearest large water surface (for the mirrored reflection probe) */
  waterProbeY: number;
  waterFraction: number;
}

function waterRel(level: number, obs: number, d: number): number {
  const w = reliefWeight(d);
  return w * Math.min(level - obs, -WATER_PLATE_DROP) + (1 - w) * -WATER_PLATE_DROP - 2 - (d * d) / (2 * EARTH_R);
}

/**
 * Resolve per-vertex water level (m ASL, NaN = land) from the DEM sea mask and OSM lakes.
 * Lake surface level = median DEM elevation of grid vertices inside the polygon.
 */
function resolveWaterLevels(grid: TerrainGrid, bodies: WaterBody[]): Float32Array {
  const { azimuths: az, rings, ringDistM, elevM, seaMask } = grid;
  const levels = new Float32Array(rings * az).fill(NaN);
  for (let i = 0; i < levels.length; i++) if (seaMask[i] > 0.5) levels[i] = 0;

  if (bodies.length) {
    const xs = new Float32Array(rings * az);
    const zs = new Float32Array(rings * az);
    for (let r = 0; r < rings; r++) {
      for (let a = 0; a < az; a++) {
        const t = (a / az) * Math.PI * 2;
        xs[r * az + a] = ringDistM[r] * Math.sin(t);
        zs[r * az + a] = -ringDistM[r] * Math.cos(t);
      }
    }
    for (const body of bodies) {
      const inside: number[] = [];
      for (let i = 0; i < levels.length; i++) {
        if (pointInWater(body, xs[i], zs[i])) inside.push(i);
      }
      if (inside.length === 0) continue;
      const el = inside.map((i) => elevM[i]).sort((p, q) => p - q);
      const level = el[Math.floor(el.length * 0.5)];
      for (const i of inside) {
        if (Number.isNaN(levels[i]) || level > levels[i]) levels[i] = level;
      }
    }
  }
  // Keep a tiny dry "pier" under the observer even when the coordinate sits on the water
  for (let r = 0; r < rings && ringDistM[r] < 15; r++) {
    for (let a = 0; a < az; a++) levels[r * az + a] = NaN;
  }
  return levels;
}

export function buildLandscapeGeometry(
  grid: TerrainGrid,
  bodies: WaterBody[],
  opts: { lowPower: boolean }
): LandscapeGeometry {
  const azStep = opts.lowPower ? 2 : 1;
  const az = Math.floor(grid.azimuths / azStep);
  const rings = grid.rings;
  const obs = grid.demObserverElevM;
  const levels = resolveWaterLevels(grid, bodies);
  const src = (r: number, a: number) => r * grid.azimuths + ((a * azStep) % grid.azimuths);

  // +1 outer skirt ring that closes the gap between the 34 km rim and the true sea horizon
  const totalRings = rings + 1;
  const vCount = totalRings * az;
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const real = new Float32Array(vCount * 4);
  const wet = new Float32Array(vCount);
  const horizonDip = Math.sqrt((2 * (obs + 2)) / EARTH_R);
  let waterVerts = 0;

  for (let r = 0; r < totalRings; r++) {
    const isSkirt = r === rings;
    const d = isSkirt ? grid.ringDistM[rings - 1] : grid.ringDistM[r];
    const sr = isSkirt ? SCENE_FAR_R + 6 : sceneRadius(d);
    const s = d > 0 ? sr / d : 1;
    const w = reliefWeight(d);
    const curv = (d * d) / (2 * EARTH_R);
    for (let a = 0; a < az; a++) {
      const t = (a / az) * Math.PI * 2;
      const sx = Math.sin(t);
      const cz = -Math.cos(t);
      const vi = r * az + a;
      if (isSkirt) {
        const edge = (r - 1) * az + a;
        const edgeAngle = pos[edge * 3 + 1] / sceneRadius(d);
        const ang = Math.max(edgeAngle, -horizonDip);
        pos[vi * 3] = sx * sr;
        pos[vi * 3 + 1] = ang * sr;
        pos[vi * 3 + 2] = cz * sr;
        nrm[vi * 3 + 1] = 1;
        real.set([sx * 80000, cz * 80000, 80000, real[edge * 4 + 3]], vi * 4);
        wet[vi] = wet[edge];
        continue;
      }
      const gi = src(r, a);
      const e = grid.elevM[gi];
      let rel = w * (e - obs) - 2 - curv;
      const lvl = levels[gi];
      const isWater = !Number.isNaN(lvl);
      if (isWater) {
        waterVerts++;
        // Push the lake/sea bed under the water surface so the shoreline is a clean intersection
        rel = Math.min(rel, waterRel(lvl, obs, d) - 1.4);
      }
      pos[vi * 3] = sx * d * s;
      pos[vi * 3 + 1] = rel * s;
      pos[vi * 3 + 2] = cz * d * s;
      // Flatten normals on the observer plate in step with the geometry
      const nx = grid.normals[gi * 3] * w;
      const ny = grid.normals[gi * 3 + 1] * w + (1 - w);
      const nz = grid.normals[gi * 3 + 2] * w;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nrm[vi * 3] = nx / nl;
      nrm[vi * 3 + 1] = ny / nl;
      nrm[vi * 3 + 2] = nz / nl;
      real[vi * 4] = sx * d;
      real[vi * 4 + 1] = cz * d;
      real[vi * 4 + 2] = d;
      real[vi * 4 + 3] = isWater ? lvl : e;
      wet[vi] = isWater ? 1 : 0;
    }
  }

  // Shore proximity (1-ring dilation) for beach tint
  const shore = new Float32Array(wet);
  for (let r = 1; r < rings - 1; r++) {
    for (let a = 0; a < az; a++) {
      const vi = r * az + a;
      if (wet[vi] > 0) continue;
      const nb =
        wet[(r - 1) * az + a] + wet[(r + 1) * az + a] + wet[r * az + ((a + 1) % az)] + wet[r * az + ((a + az - 1) % az)];
      if (nb > 0) shore[vi] = 0.45;
    }
  }

  const idx: number[] = [];
  for (let r = 0; r < totalRings - 1; r++) {
    for (let a = 0; a < az; a++) {
      const a1 = (a + 1) % az;
      const i00 = r * az + a;
      const i01 = r * az + a1;
      const i10 = (r + 1) * az + a;
      const i11 = (r + 1) * az + a1;
      // CCW seen from above (+y) with x = sin(az), z = -cos(az)
      idx.push(i00, i01, i10, i01, i11, i10);
    }
  }

  const terrain = new THREE.BufferGeometry();
  terrain.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  terrain.setAttribute('aNormal', new THREE.BufferAttribute(nrm, 3));
  terrain.setAttribute('aReal', new THREE.BufferAttribute(real, 4));
  terrain.setAttribute('aWater', new THREE.BufferAttribute(shore, 1));
  terrain.setIndex(idx);
  terrain.computeBoundingSphere();

  // --- Water surface: every grid cell touching water, at that body's level ---
  let water: THREE.BufferGeometry | null = null;
  let waterProbeY = -2 - WATER_PLATE_DROP;
  let nearestWaterD = Infinity;
  if (waterVerts > 0) {
    const wp: number[] = [];
    const wr: number[] = [];
    const wi: number[] = [];
    for (let r = 0; r < rings - 1; r++) {
      for (let a = 0; a < az; a++) {
        const a1 = (a + 1) % az;
        const corners: Array<[number, number]> = [
          [r, a],
          [r + 1, a],
          [r, a1],
          [r + 1, a1]
        ];
        let level = Infinity;
        for (const [cr, ca] of corners) {
          const l = levels[src(cr, ca)];
          if (!Number.isNaN(l) && l < level) level = l;
        }
        if (!Number.isFinite(level)) continue;
        const base = wp.length / 3;
        for (const [cr, ca] of corners) {
          const d = grid.ringDistM[cr];
          const s = d > 0 ? sceneRadius(d) / d : 1;
          const t = (ca / az) * Math.PI * 2;
          const rel = waterRel(level, obs, d);
          wp.push(Math.sin(t) * d * s, rel * s, -Math.cos(t) * d * s);
          wr.push(Math.sin(t) * d, -Math.cos(t) * d, d, level);
          if (d < nearestWaterD) {
            nearestWaterD = d;
            waterProbeY = rel * s;
          }
        }
        wi.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
      }
    }
    if (wi.length) {
      water = new THREE.BufferGeometry();
      water.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
      water.setAttribute('aReal', new THREE.Float32BufferAttribute(wr, 4));
      water.setIndex(wi);
      water.computeBoundingSphere();
    }
  }

  return {
    terrain,
    water,
    waterProbeY: Math.max(-60, Math.min(-2.2, waterProbeY)),
    waterFraction: waterVerts / (rings * az)
  };
}

/** Approximate seasonal snow line & tree line (m) from latitude and month. */
export function snowAndTreeLine(lat: number, timestampMs: number): { snowLineM: number; treeLineM: number } {
  const absLat = Math.abs(lat);
  const month = new Date(timestampMs).getUTCMonth(); // 0..11
  // Hemisphere-aware "winterness": 1 at mid-winter, 0 at mid-summer
  const phase = ((month + (lat >= 0 ? 0.5 : 6.5)) / 12) * Math.PI * 2;
  const winter = 0.5 + 0.5 * Math.cos(phase);
  const baseSnow = Math.max(250, 5200 - 72 * absLat);
  const snowLineM = baseSnow + (1 - winter) * 1200 - winter * 950;
  const treeLineM = Math.max(200, 4100 - 48 * absLat - Math.max(0, absLat - 45) * 30);
  return { snowLineM: Math.max(200, snowLineM), treeLineM };
}

/**
 * Scene-space ground height (y) under a local point (x East, z South; metres, d <= SCENE_NEAR_M)
 * on the same blended plate/relief surface the terrain mesh uses. Water cells report land height
 * so piers / bridges stay put.
 */
export function groundHeightSampler(grid: TerrainGrid | undefined): (x: number, z: number) => number {
  if (!grid) return () => -2;
  const { ringDistM, rings, azimuths: az, seaMask } = grid;
  const obs = grid.demObserverElevM;
  // Sea cells carry bathymetry: clamp them to the shoreline so bridges / piers stay at the surface
  const elevM = grid.elevM.map((e, i) => (seaMask[i] > 0.3 ? Math.max(e, 0.5) : e));
  return (x: number, z: number) => {
    const d = Math.hypot(x, z);
    if (d < 1e-3) return -2;
    let r = 0;
    while (r < rings - 2 && ringDistM[r + 1] < d) r++;
    const fr = Math.min(1, Math.max(0, (d - ringDistM[r]) / (ringDistM[r + 1] - ringDistM[r])));
    const azf = ((((Math.atan2(x, -z) / (Math.PI * 2)) % 1) + 1) % 1) * az;
    const a0 = Math.floor(azf) % az;
    const a1 = (a0 + 1) % az;
    const fa = azf - Math.floor(azf);
    const e0 = elevM[r * az + a0] * (1 - fa) + elevM[r * az + a1] * fa;
    const e1 = elevM[(r + 1) * az + a0] * (1 - fa) + elevM[(r + 1) * az + a1] * fa;
    const e = e0 * (1 - fr) + e1 * fr;
    const rel = reliefWeight(d) * (e - obs) - 2 - (d * d) / (2 * EARTH_R);
    return rel * (d > 0 ? sceneRadius(d) / d : 1);
  };
}
