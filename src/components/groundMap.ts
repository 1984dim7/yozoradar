import * as THREE from 'three';
import type { BuildingFootprint, RoadSegment } from '../lib/buildings';
import type { PlateauMeshData } from '../lib/plateau';

/**
 * Runtime Canvas2D "ground map" around the observer (no images shipped):
 *   R = blurred building footprints  -> contact ambient occlusion at the foot of every wall
 *   G = paved surface (roads + a margin) -> urban paving vs. soil / grass on the terrain plate
 *   B = sharp building footprint     -> paving under / right next to buildings
 * Covers +/- GROUND_MAP_HALF_M around the origin; sampled by the terrain and road shaders.
 */
export const GROUND_MAP_HALF_M = 640;

export function buildGroundMap(
  buildings: BuildingFootprint[],
  roads: RoadSegment[],
  plateau: PlateauMeshData | null,
  lowPower: boolean
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (buildings.length === 0 && roads.length === 0 && !plateau) return null;
  const size = lowPower ? 512 : 1024;
  const scale = size / (2 * GROUND_MAP_HALF_M);
  const toPx = (x: number, z: number): [number, number] => [(x + GROUND_MAP_HALF_M) * scale, (z + GROUND_MAP_HALF_M) * scale];

  const footprints = document.createElement('canvas');
  footprints.width = footprints.height = size;
  const fctx = footprints.getContext('2d');
  if (!fctx) return null;
  fctx.fillStyle = '#000';
  fctx.fillRect(0, 0, size, size);
  fctx.fillStyle = '#fff';
  fctx.beginPath();
  if (plateau) {
    // Roof triangles projected onto the ground are exactly the footprints
    const { positions, roofs, index } = plateau;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i];
      if (roofs[a] < 0.5) continue;
      const b = index[i + 1];
      const c = index[i + 2];
      const [ax, ay] = toPx(positions[a * 3], positions[a * 3 + 2]);
      const [bx, by] = toPx(positions[b * 3], positions[b * 3 + 2]);
      const [cx, cy] = toPx(positions[c * 3], positions[c * 3 + 2]);
      fctx.moveTo(ax, ay);
      fctx.lineTo(bx, by);
      fctx.lineTo(cx, cy);
      fctx.closePath();
    }
  } else {
    for (const bld of buildings) {
      const pts = bld.polygonLocalXZ;
      if (pts.length < 3) continue;
      const [x0, y0] = toPx(pts[0][0], pts[0][1]);
      fctx.moveTo(x0, y0);
      for (let i = 1; i < pts.length; i++) {
        const [x, y] = toPx(pts[i][0], pts[i][1]);
        fctx.lineTo(x, y);
      }
      fctx.closePath();
    }
  }
  fctx.fill('nonzero');

  const out = document.createElement('canvas');
  out.width = out.height = size;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);

  // R: soft footprint halo (~3-4 m) for contact AO
  ctx.globalCompositeOperation = 'lighter';
  ctx.filter = `blur(${Math.max(1, 3.2 * scale)}px)`;
  const red = document.createElement('canvas');
  red.width = red.height = size;
  const rctx = red.getContext('2d');
  if (rctx) {
    rctx.drawImage(footprints, 0, 0);
    rctx.globalCompositeOperation = 'source-in';
    rctx.fillStyle = '#f00';
    rctx.fillRect(0, 0, size, size);
    ctx.drawImage(red, 0, 0);
  }

  // G: roads plus a pavement margin, slightly blurred
  ctx.filter = `blur(${Math.max(0.6, 1.2 * scale)}px)`;
  ctx.strokeStyle = '#0f0';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const r of roads) {
    if (r.pointsXZ.length < 2) continue;
    ctx.lineWidth = (r.widthM + (r.isMajor ? 5 : 2.5)) * scale;
    ctx.beginPath();
    const [x0, y0] = toPx(r.pointsXZ[0][0], r.pointsXZ[0][1]);
    ctx.moveTo(x0, y0);
    for (let i = 1; i < r.pointsXZ.length; i++) {
      const [x, y] = toPx(r.pointsXZ[i][0], r.pointsXZ[i][1]);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // B: sharp footprints grown by ~1.5 m (aprons / plazas around buildings)
  ctx.filter = `blur(${Math.max(0.6, 1.5 * scale)}px)`;
  const blue = document.createElement('canvas');
  blue.width = blue.height = size;
  const bctx = blue.getContext('2d');
  if (bctx) {
    bctx.drawImage(footprints, 0, 0);
    bctx.globalCompositeOperation = 'source-in';
    bctx.fillStyle = '#00f';
    bctx.fillRect(0, 0, size, size);
    ctx.drawImage(blue, 0, 0);
  }
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}
