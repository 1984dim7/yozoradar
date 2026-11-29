import * as THREE from 'three';
import { raDecToEquatorialUnit } from '../lib/astronomy';
import { DEEP_SKY_OBJECTS, surfaceBrightness, type DeepSkyType } from '../lib/deepSky';
import { SHARED_NOISE_GLSL } from './sceneShaders';

/**
 * Deep-sky objects (procedural, morphology-specific GLSL) and meteors (CPU-simulated ribbons).
 * Both use the same visibility law as the starfield: limiting magnitude from Bortle + extinction +
 * twilight + moon glare + light-pollution domes, and the sky dome's three procedural cloud layers.
 */

/** Uniform block shared with the star shader (the JS side passes the very same { value } objects). */
const SKY_VIS_GLSL = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uMoonIllum;
  uniform float uSolarEclipseDarken;
  uniform float uBortle;
  uniform float uLightGlow[72];
  uniform float uCloudLow;
  uniform float uCloudMid;
  uniform float uCloudHigh;
  uniform vec2 uCloudDriftLow;
  uniform vec2 uCloudDriftMid;
  uniform vec2 uCloudDriftHigh;
  uniform vec3 uCloudMorph;
  uniform float uExposureBoost;
  uniform float uTime;

  float skyLimitingMag(vec3 dir) {
    float alt = max(dir.y, 0.0);
    float airmass = 1.0 / max(0.09, alt + 0.025 * exp(-11.0 * alt));
    float baseLim = mix(6.8, 3.3, clamp((uBortle - 1.0) / 8.0, 0.0, 1.0));
    float extLoss = 0.22 * (airmass - 1.0);
    float sunAlt = uSunDir.y;
    float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
    float twilight = (smoothstep(-0.28, -0.02, sunAlt) * 7.5 + smoothstep(-0.02, 0.14, sunAlt) * 6.0) * (0.65 + 0.55 * pow(sunDot, 1.5)) * (1.0 - clamp(uSolarEclipseDarken, 0.0, 1.0) * 0.72);
    float moonAbove = smoothstep(-0.03, 0.08, uMoonDir.y);
    float moonRho = acos(clamp(dot(dir, normalize(uMoonDir)), -1.0, 1.0));
    float moonLoss = (exp(-moonRho * 4.5) * 3.6 + exp(-moonRho * 15.0) * 3.0 + 1.65 * (0.45 + 0.15 * min(airmass, 4.0))) *
      pow(clamp(uMoonIllum, 0.0, 1.0), 2.35) * moonAbove;
    float azNorm = fract(atan(dir.x, -dir.z) / 6.28318530718);
    float glow = sampleLightGlow(azNorm, uLightGlow);
    float lpLoss = glow * exp(-alt * 3.0) * 3.8 + max(0.0, glow - 0.35) * 1.15 * exp(-alt * 1.4);
    return baseLim - extLoss - twilight - moonLoss - lpLoss;
  }

  float skyCloudTransmittance(vec3 dir) {
    float alt = max(dir.y, 0.0);
    vec2 proj = dir.xz / (alt + 0.13);
    float h = evalCloudLayerMask(proj, uCloudHigh, vec2(0.77, 1.89), uCloudDriftHigh, uCloudMorph.z, 1.15, 0.24, 0.78, 0.26) * 0.55;
    float m = evalCloudLayerMask(proj, uCloudMid, vec2(1.1875, 1.1875), uCloudDriftMid, uCloudMorph.y, 0.85, 0.20, 0.76, 0.22) * 0.80;
    float l = evalCloudLayerMask(proj, uCloudLow, vec2(1.35, 1.35), uCloudDriftLow, uCloudMorph.x, 0.95, 0.16, 0.74, 0.20) * 0.95;
    return clamp((1.0 - h) * (1.0 - m) * (1.0 - l), 0.0, 1.0);
  }
`;

// ---------------------------------------------------------------------------------------------
// Deep-sky objects
// ---------------------------------------------------------------------------------------------

const DSO_TYPE_ID: Record<DeepSkyType, number> = {
  spiral: 0,
  elliptical: 1,
  irregular: 2,
  emission: 3,
  reflection: 4,
  globular: 5,
  open: 6,
  planetary: 7
};

/** Quad half-size in units of the displayed semi-major axis (room for halos / outer arms) */
const DSO_EXTENT = 1.35;
/** Smallest displayed semi-major axis (deg): tiny planetaries stay findable at wide FOV */
const DSO_MIN_SEMI_DEG = 0.2;
export const DSO_RADIUS = 668;

const DSO_VERTEX_SHADER = /* glsl */ `
  attribute vec2 aLocal;
  attribute vec3 aCenter;
  attribute vec4 aParams; // type, seed, axis ratio, variant
  attribute vec4 aPhot;   // mag, surface brightness (mag/arcmin^2), true semi-major (deg), display scale
  uniform float uZoomGain;
  varying vec2 vLocal;
  varying vec4 vParams;
  varying float vAmp;

  ${SHARED_NOISE_GLSL}
  ${SKY_VIS_GLSL}

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 cdir = normalize(mat3(modelMatrix) * aCenter);
    vLocal = aLocal;
    vParams = aParams;
    if (cdir.y < -0.04) {
      vAmp = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    gl_Position = projectionMatrix * viewMatrix * wp;
    float lim = skyLimitingMag(cdir) + uExposureBoost * 2.4 + uZoomGain;
    // Detection needs both enough integrated light and a disk brighter than the sky background
    float vMag = smoothstep(-0.6, 2.0, lim + 0.6 - aPhot.x);
    float vSb = smoothstep(-0.8, 2.0, lim + 7.6 - aPhot.y);
    float horizon = smoothstep(-0.01, 0.06, cdir.y);
    float sbGain = clamp(pow(10.0, 0.4 * (13.6 - aPhot.y)), 0.35, 2.6);
    float inflate = mix(1.0, 1.0 / aPhot.w, 0.5);
    vAmp = vMag * vSb * horizon * sbGain * inflate * skyCloudTransmittance(cdir);
  }
`;

const DSO_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform float uExposureBoost;
  varying vec2 vLocal;
  varying vec4 vParams;
  varying float vAmp;

  ${SHARED_NOISE_GLSL}

  mat2 rot2d(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat2(c, -s, s, c);
  }

  /** Hashed point stars: resolved >= ~3 px per cell, averaged below that (no shimmer) */
  float starField(vec2 q, float cell, float density, float seed, float px) {
    vec2 g = q / cell;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = hash21(id + seed * 17.0);
    vec2 off = vec2(hash21(id + seed + 3.1), hash21(id + seed + 7.7)) - 0.5;
    float pxCell = px / cell;
    float rad = max(pxCell * 0.9, 0.05);
    vec2 dv = f - off * 0.7;
    float br = 0.35 + 0.65 * hash21(id + seed + 11.3);
    float s = step(1.0 - density, h) * br * exp(-dot(dv, dv) / (rad * rad));
    float resolve = 1.0 - smoothstep(0.12, 0.35, pxCell);
    return mix(density * 0.08, s, resolve);
  }

  void main() {
    if (vAmp < 0.004) discard;
    float type = vParams.x;
    float seed = vParams.y;
    float ratio = vParams.z;
    float variant = vParams.w;
    vec2 q = vLocal;
    float px = max(fwidth(q.x), 1e-5);
    // 1 when the object spans >= ~50 px (structure resolved), 0 when it is a small smudge
    float detail = 1.0 - smoothstep(0.02, 0.08, px);
    vec3 col = vec3(0.0);

    if (type < 0.5) {
      // --- Spiral: inclined disk, bulge, logarithmic arms, dust lanes, HII knots ---
      vec2 p = vec2(q.x, q.y / max(ratio, 0.1));
      float r = length(p);
      float th = atan(p.y, p.x);
      float bulge = exp(-r * r / 0.010) * 1.3 + exp(-r / 0.09) * 0.55;
      float disk = (exp(-r / 0.42) * 1.25 + 0.12) * (1.0 - smoothstep(0.80, 1.22, r));
      float armPhase = 2.0 * (th - log(max(r, 0.015)) / 0.30) + seed * 6.2832;
      float arm = pow(0.5 + 0.5 * cos(armPhase), 2.2);
      float dustArm = pow(0.5 + 0.5 * cos(armPhase - 0.75), 7.0) * smoothstep(0.06, 0.22, r);
      float clump = mix(0.5, fbm3(p * 9.0 + seed * 13.0), detail);
      float armI = disk * mix(0.55, 1.35, arm * mix(0.4, 1.0, detail)) * (0.7 + 0.6 * clump);
      armI *= 1.0 - 0.55 * dustArm * detail;
      float laneW = 0.028 + 0.06 * ratio;
      float lane = exp(-pow((q.y + 0.18 * ratio) / laneW, 2.0)) * (1.0 - smoothstep(0.2, 1.05, abs(q.x)));
      float laneAmt = (variant > 0.5 ? 0.85 : 0.55) * (1.0 - smoothstep(0.3, 0.75, ratio));
      // Photographic tone curve: keeps the faint outer disk visible next to the bright bulge
      float I = pow(max((bulge + armI) * (1.0 - laneAmt * lane), 0.0), 0.62);
      col = mix(vec3(0.66, 0.78, 1.0), vec3(1.0, 0.86, 0.66), clamp(bulge * 0.9, 0.0, 1.0)) * I;
      float knots = smoothstep(0.78, 0.92, noise2(p * 26.0 + seed * 7.0)) * arm * disk * detail;
      col += vec3(1.0, 0.30, 0.48) * knots * 0.9 * uExposureBoost;
    } else if (type < 1.5) {
      // --- Elliptical (Centaurus A: dust lane across the minor axis) ---
      vec2 p = vec2(q.x, q.y / max(ratio, 0.2));
      float r = length(p);
      float I = exp(-r * r / 0.02) * 0.9 + exp(-r / 0.16) * 0.8;
      if (variant > 0.5) {
        float lanePos = q.y * 0.94 + q.x * 0.34;
        float lane = exp(-pow(lanePos / (0.07 + 0.03 * fbm3(q * 8.0 + seed)), 2.0)) * (1.0 - smoothstep(0.25, 0.8, abs(q.x - q.y * 0.3)));
        I *= 1.0 - 0.85 * lane * mix(0.6, 1.0, detail);
      }
      col = vec3(1.0, 0.90, 0.76) * I;
    } else if (type < 2.5) {
      // --- Irregular: Magellanic Clouds (bar + clumpy star clouds) / M82 (edge-on starburst) ---
      vec2 p = vec2(q.x, q.y / max(ratio, 0.2));
      float r = length(p);
      if (variant > 0.5) {
        float disk = exp(-pow(q.x / 0.75, 2.0) - pow(q.y / (0.22 * ratio + 0.05), 2.0));
        float mott = mix(0.5, fbm5(q * vec2(6.0, 14.0) + seed * 9.0), detail);
        float I = disk * (0.5 + mott) * (1.0 - 0.5 * smoothstep(0.55, 0.75, fbm3(q * vec2(9.0, 20.0) + seed)) * detail);
        col = vec3(0.92, 0.88, 0.82) * I;
        float wind = exp(-pow(q.x / 0.22, 2.0)) * exp(-abs(q.y) / 0.45) * smoothstep(0.03, 0.12, abs(q.y)) *
          (0.5 + 0.8 * fbm3(q * vec2(10.0, 4.0) + seed * 3.0));
        col += vec3(1.0, 0.22, 0.32) * wind * 0.9 * uExposureBoost;
      } else {
        float bar = exp(-pow(q.x / 0.5, 2.0) - pow((q.y - 0.05 * q.x) / 0.12, 2.0));
        float clouds = mix(0.5, fbm5(p * 3.2 + seed * 5.0), detail * 0.85 + 0.15);
        float env = exp(-r * r * 2.3);
        float I = env * (0.25 + 0.95 * clouds * clouds) + bar * 0.65;
        col = mix(vec3(0.72, 0.80, 1.0), vec3(1.0, 0.92, 0.80), bar) * I;
        vec2 kq = q - vec2(0.30, 0.12);
        float knot = exp(-dot(kq, kq) / 0.004);
        float hii = smoothstep(0.80, 0.93, noise2(p * 14.0 + seed * 3.0)) * env * detail;
        col += vec3(1.0, 0.30, 0.45) * (knot * 1.6 + hii * 0.7) * mix(0.25, 1.0, uExposureBoost);
        col += vec3(0.9, 0.92, 1.0) * starField(q, 0.035, env * 0.55, seed, px) * 0.8;
      }
    } else if (type < 3.5) {
      // --- Emission nebula: domain-warped filamentary gas, dust, H-alpha / OIII colours ---
      vec2 p = vec2(q.x, q.y / max(ratio, 0.35));
      float r = length(p);
      vec2 w = vec2(fbm5(p * 1.9 + seed * 3.1), fbm5(p * 1.9 + seed * 3.1 + 5.2)) - 0.5;
      float n = mix(0.5, fbm5(p * 2.6 + w * 1.8 + seed * 7.0), mix(0.35, 1.0, detail));
      float ridge = 1.0 - abs(2.0 * fbm3(p * 5.0 + w * 2.2 + seed) - 1.0);
      float fil = pow(ridge, 5.0) * detail;
      float env;
      if (variant > 2.5) {
        float shell = exp(-pow((r - 0.72 - (n - 0.5) * 0.25) / 0.07, 2.0));
        env = shell * 1.2 + exp(-r * r * 3.0) * 0.12;
        fil *= 1.6;
      } else if (variant > 1.5) {
        env = exp(-r * r * 2.6);
      } else if (variant > 0.5) {
        env = exp(-pow((r - 0.55) / 0.28, 2.0)) * (1.0 - 0.85 * exp(-r * r / 0.05));
      } else {
        env = exp(-r * r * 2.0);
      }
      float dust = smoothstep(0.52, 0.74, fbm5(p * 3.6 + seed * 11.0 + w)) * detail;
      float I = env * (0.30 + 1.1 * n * n + 0.8 * fil) * (1.0 - 0.65 * dust);
      if (variant > 1.5 && variant < 2.5) {
        float ang = atan(p.y, p.x);
        float lanes = pow(abs(cos(1.5 * (ang + 0.4))), 18.0) * smoothstep(0.05, 0.2, r) * (1.0 - smoothstep(0.55, 0.8, r));
        I *= 1.0 - 0.8 * lanes;
        vec2 lp = q - vec2(0.0, 0.85);
        col += vec3(0.38, 0.55, 1.0) * exp(-dot(lp, lp) * 4.5) * (0.6 + 0.5 * n) * 0.8;
      }
      float inner = exp(-r * r * 7.0);
      vec3 photoC = mix(vec3(1.0, 0.28, 0.42), vec3(0.42, 0.86, 0.92), inner * 0.75 * smoothstep(0.4, 0.8, n));
      if (variant > 2.5) photoC = mix(vec3(1.0, 0.32, 0.36), vec3(0.35, 0.75, 1.0), smoothstep(0.35, 0.75, fbm3(p * 4.0 + seed)));
      vec3 eyeC = vec3(0.64, 0.82, 0.74);
      col += mix(eyeC, photoC, uExposureBoost) * I;
      col += vec3(1.0, 0.95, 0.9) * exp(-r * r * 90.0) * 0.6 * step(variant, 0.5);
    } else if (type < 4.5) {
      // --- Reflection nebula: striated blue veil (Pleiades / Merope) ---
      vec2 p = rot2d(seed * 3.0) * q;
      float r = length(q);
      float streak = fbm5(p * vec2(1.6, 7.5) + seed * 5.0);
      float wisps = mix(0.5, streak, detail * 0.8 + 0.2);
      float I = exp(-r * r * 1.7) * (0.2 + 1.5 * wisps * wisps * wisps);
      col = mix(vec3(0.70, 0.80, 1.0), vec3(0.38, 0.56, 1.0), uExposureBoost) * I;
    } else if (type < 5.5) {
      // --- Globular cluster: King profile + resolved micro-stars when zoomed ---
      float r = length(q);
      float rc = 0.10;
      float king = max(1.0 / (1.0 + r * r / (rc * rc)) - 1.0 / (1.0 + 1.0 / (rc * rc)), 0.0);
      float halo = exp(-r * r * 3.0) * 0.15;
      float dens = clamp(king * 1.4 + halo, 0.0, 1.0);
      float resolved = starField(q, 0.028, dens, seed, px) + starField(q * 1.7, 0.028, dens * 0.7, seed + 4.0, px * 1.7) * 0.7;
      float I = (king * 1.1 + halo) * mix(1.0, 0.55, detail) + resolved * 1.1;
      col = mix(vec3(0.92, 0.94, 1.0), vec3(1.0, 0.90, 0.74), uExposureBoost) * I;
    } else if (type < 6.5) {
      // --- Open cluster (and the Double Cluster) ---
      float r = length(q);
      float dens;
      if (variant > 0.5) {
        vec2 a = q - vec2(-0.48, 0.0);
        vec2 b = q - vec2(0.48, 0.0);
        dens = exp(-dot(a, a) * 14.0) + exp(-dot(b, b) * 14.0);
      } else {
        dens = exp(-r * r * 2.2);
      }
      float s1 = starField(q, 0.075, dens * 0.55, seed, px) * 1.6;
      float s2 = starField(q * 1.9, 0.075, dens * 0.6, seed + 9.0, px * 1.9) * 0.8;
      col = vec3(0.84, 0.90, 1.0) * (s1 + s2 + dens * 0.05);
    } else {
      // --- Planetary nebula: ring (M57) / bipolar (M27) / helix (NGC 7293) ---
      vec2 p = vec2(q.x, q.y / max(ratio, 0.4));
      float r = length(p);
      float th = atan(p.y, p.x);
      float I;
      float inner;
      if (variant > 1.5) {
        float ring = exp(-pow((r - 0.55 - 0.05 * sin(th * 3.0 + seed)) / 0.20, 2.0));
        float fil = mix(0.6, fbm3(vec2(th * 6.0, r * 14.0) + seed), detail);
        I = ring * (0.55 + 0.8 * fil) + exp(-r * r * 6.0) * 0.25;
        inner = exp(-r * r * 5.0);
      } else if (variant > 0.5) {
        float lobes = exp(-r * r * 2.4) * (0.35 + pow(abs(cos(th)), 1.6));
        I = lobes * (0.8 + 0.4 * mix(0.5, fbm3(p * 6.0 + seed), detail)) + exp(-pow((r - 0.85) / 0.15, 2.0)) * 0.25;
        inner = exp(-r * r * 3.5);
      } else {
        float ring = exp(-pow((r - 0.62) / 0.17, 2.0));
        I = ring * (0.85 + 0.3 * mix(0.5, noise2(vec2(th * 4.0, r * 10.0) + seed), detail)) + exp(-r * r * 4.0) * 0.22;
        inner = exp(-r * r * 5.5);
      }
      vec3 photoC = mix(vec3(1.0, 0.36, 0.38), vec3(0.32, 0.92, 0.86), inner);
      col = mix(vec3(0.68, 0.88, 0.84), photoC, uExposureBoost) * I;
      col += vec3(0.85, 0.9, 1.0) * exp(-r * r * 700.0) * 0.6 * detail;
    }

    float edge = 1.0 - smoothstep(0.82, 1.0, max(abs(vLocal.x), abs(vLocal.y)) / ${DSO_EXTENT.toFixed(2)});
    // Eye mode: rods see faint nebulae nearly colourless (silver / faint green-grey)
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(0.86, 0.93, 1.05) * lum, col, mix(0.28, 1.0, uExposureBoost));
    gl_FragColor = vec4(col * vAmp * edge * mix(0.26, 0.38, uExposureBoost), 1.0);
  }
`;

function hashSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export function buildDeepSkyGeometry(): THREE.BufferGeometry {
  const n = DEEP_SKY_OBJECTS.length;
  const pos = new Float32Array(n * 4 * 3);
  const local = new Float32Array(n * 4 * 2);
  const center = new Float32Array(n * 4 * 3);
  const params = new Float32Array(n * 4 * 4);
  const phot = new Float32Array(n * 4 * 4);
  const index: number[] = [];
  const corners: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
  ];
  DEEP_SKY_OBJECTS.forEach((o, k) => {
    const d = new THREE.Vector3(...raDecToEquatorialUnit(o.raHours, o.decDeg));
    const ra = o.raHours * 15 * (Math.PI / 180);
    const east = new THREE.Vector3(-Math.sin(ra), Math.cos(ra), 0).normalize();
    const north = new THREE.Vector3().crossVectors(d, east).normalize();
    const pa = (o.paDeg * Math.PI) / 180;
    const A = north.clone().multiplyScalar(Math.cos(pa)).addScaledVector(east, Math.sin(pa));
    const B = new THREE.Vector3().crossVectors(A, d).normalize();
    const semi = o.majorArcmin / 120;
    const disp = Math.max(semi, DSO_MIN_SEMI_DEG);
    const half = Math.tan((disp * DSO_EXTENT * Math.PI) / 180);
    const ratio = Math.min(1, o.minorArcmin / o.majorArcmin);
    const sb = surfaceBrightness(o);
    corners.forEach(([cx, cy], c) => {
      const vi = k * 4 + c;
      const p = d.clone().addScaledVector(A, half * cx).addScaledVector(B, half * cy).multiplyScalar(DSO_RADIUS);
      pos.set([p.x, p.y, p.z], vi * 3);
      local.set([cx * DSO_EXTENT, cy * DSO_EXTENT], vi * 2);
      center.set([d.x, d.y, d.z], vi * 3);
      params.set([DSO_TYPE_ID[o.type], hashSeed(o.id), ratio, o.variant ?? 0], vi * 4);
      phot.set([o.mag, sb, semi, disp / semi], vi * 4);
    });
    const b = k * 4;
    index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aLocal', new THREE.BufferAttribute(local, 2));
  geo.setAttribute('aCenter', new THREE.BufferAttribute(center, 3));
  geo.setAttribute('aParams', new THREE.BufferAttribute(params, 4));
  geo.setAttribute('aPhot', new THREE.BufferAttribute(phot, 4));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

type UniformMap = Record<string, THREE.IUniform>;

export function createDeepSkyMaterial(skyUniforms: UniformMap): {
  material: THREE.ShaderMaterial;
  zoomGain: THREE.IUniform<number>;
} {
  const zoomGain = { value: 0 };
  const material = new THREE.ShaderMaterial({
    vertexShader: DSO_VERTEX_SHADER,
    fragmentShader: DSO_FRAGMENT_SHADER,
    uniforms: { ...skyUniforms, uZoomGain: zoomGain },
    transparent: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  return { material, zoomGain };
}

// ---------------------------------------------------------------------------------------------
// Meteors
// ---------------------------------------------------------------------------------------------

const METEOR_VERTEX_SHADER = /* glsl */ `
  attribute float aAlong;
  attribute float aSide;
  attribute vec4 aMeteor; // alpha, speed colour (0 slow .. 1 fast), head extension, brightness
  varying float vAlong;
  varying float vSide;
  varying vec4 vMeteor;
  varying float vCloud;

  ${SHARED_NOISE_GLSL}
  ${SKY_VIS_GLSL}

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 dir = normalize(wp.xyz - cameraPosition);
    vAlong = aAlong;
    vSide = aSide;
    vMeteor = aMeteor;
    vCloud = skyCloudTransmittance(dir) * smoothstep(-0.01, 0.04, dir.y);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const METEOR_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform float uExposureBoost;
  varying float vAlong;
  varying float vSide;
  varying vec4 vMeteor;
  varying float vCloud;

  void main() {
    float a = vMeteor.x * vCloud;
    if (a < 0.003) discard;
    float e = max(vMeteor.z, 0.01);
    float across = abs(vSide);
    float core = exp(-across * across * 7.0);
    float tailT = clamp(vAlong, 0.0, 1.0);
    float trail = pow(tailT, 1.8) * step(vAlong, 1.0);
    float head = exp(-pow((vAlong - 1.0) / e, 2.0) * 1.2) * exp(-across * across * 2.5);
    // Head: metal-vapour emission (Na/Fe yellow for slow, Mg/O green-blue for fast meteors)
    vec3 headCol = mix(vec3(1.0, 0.88, 0.66), vec3(0.70, 1.0, 0.84), vMeteor.y);
    vec3 ionCol = mix(vec3(0.84, 0.92, 1.0), headCol, 0.5);
    // Wake cools from orange to deep red
    vec3 tailCol = mix(vec3(0.95, 0.22, 0.08), vec3(1.0, 0.60, 0.24), tailT);
    vec3 col = mix(tailCol, ionCol, smoothstep(0.55, 0.98, tailT)) * trail * core + mix(vec3(1.0), headCol, 0.35) * head * 1.4;
    // Faint meteors look colourless to the dark-adapted eye; bright ones keep their colour
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(lum) * vec3(0.9, 0.95, 1.05), col, mix(clamp(vMeteor.w, 0.25, 1.0), 1.0, uExposureBoost));
    gl_FragColor = vec4(col * a, 1.0);
  }
`;

export interface MeteorSource {
  /** Horizontal unit vector of the radiant (scene frame); null for sporadics */
  radiant: THREE.Vector3 | null;
  /** Observed hourly rate right now */
  hourlyRate: number;
  speedKms: number;
  r: number;
}

export interface MeteorFrame {
  nowSec: number;
  dt: number;
  sources: MeteorSource[];
  limitingMag: number;
  /** 0 (daylight) .. 1 (dark night) */
  darkness: number;
  fovDeg: number;
  enabled: boolean;
  /** Multiplier for spawn rate during timelapse playback (1 in real-time) */
  timeScale?: number;
}

interface Meteor {
  active: boolean;
  start: THREE.Vector3;
  end: THREE.Vector3;
  t0: number;
  dur: number;
  trainDur: number;
  fireball: boolean;
  bright: number;
  speed: number;
  trail: number;
}

const METEOR_R = 600;
const MAX_METEORS = 36;

export class MeteorLayer {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly pos: Float32Array;
  private readonly along: Float32Array;
  private readonly side: Float32Array;
  private readonly meta: Float32Array;
  private readonly pool: Meteor[];
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpW = new THREE.Vector3();
  private readonly tmpD = new THREE.Vector3();
  private readonly tmpH = new THREE.Vector3();

  constructor(skyUniforms: UniformMap) {
    this.pos = new Float32Array(MAX_METEORS * 4 * 3);
    this.along = new Float32Array(MAX_METEORS * 4);
    this.side = new Float32Array(MAX_METEORS * 4);
    this.meta = new Float32Array(MAX_METEORS * 4 * 4);
    const index: number[] = [];
    for (let i = 0; i < MAX_METEORS; i++) {
      const b = i * 4;
      index.push(b, b + 1, b + 2, b, b + 2, b + 3);
      this.along.set([0, 0, 1, 1], b);
      this.side.set([-1, 1, 1, -1], b);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlong', new THREE.BufferAttribute(this.along, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSide', new THREE.BufferAttribute(this.side, 1));
    geo.setAttribute('aMeteor', new THREE.BufferAttribute(this.meta, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(index);
    this.material = new THREE.ShaderMaterial({
      vertexShader: METEOR_VERTEX_SHADER,
      fragmentShader: METEOR_FRAGMENT_SHADER,
      uniforms: { ...skyUniforms },
      transparent: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -6;
    this.pool = Array.from({ length: MAX_METEORS }, () => ({
      active: false,
      start: new THREE.Vector3(),
      end: new THREE.Vector3(),
      t0: 0,
      dur: 0.5,
      trainDur: 0.28,
      fireball: false,
      bright: 0,
      speed: 0.5,
      trail: 0.4
    }));
  }

  /** Number of meteors currently on the sky (dev / telemetry) */
  get activeCount(): number {
    return this.pool.filter((m) => m.active).length;
  }

  /** Spawn one meteor from a source now (also used by shower-peak jumps & dev preview) */
  spawn(src: MeteorSource, nowSec: number, limitingMag: number, forceFireball = false): boolean {
    const slot = this.pool.find((m) => !m.active);
    if (!slot) return false;
    const P = this.tmpA;
    let D = 0;
    let ok = false;
    for (let tries = 0; tries < 10 && !ok; tries++) {
      // Uniform in solid angle between 10 and 85 deg altitude
      const z = Math.sin((10 * Math.PI) / 180) + Math.random() * (Math.sin((85 * Math.PI) / 180) - Math.sin((10 * Math.PI) / 180));
      const az = Math.random() * Math.PI * 2;
      const c = Math.sqrt(1 - z * z);
      P.set(c * Math.sin(az), z, -c * Math.cos(az));
      if (!src.radiant) {
        D = (Math.PI / 180) * (25 + Math.random() * 70);
        ok = true;
      } else {
        D = Math.acos(THREE.MathUtils.clamp(P.dot(src.radiant), -1, 1));
        ok = D > (4 * Math.PI) / 180 && D < (110 * Math.PI) / 180;
      }
    }
    if (!ok) return false;
    // Direction of flight: along the great circle away from the radiant (random for sporadics)
    const t = this.tmpB;
    if (src.radiant) {
      t.copy(P).multiplyScalar(P.dot(src.radiant)).sub(src.radiant).normalize();
    } else {
      t.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
      t.addScaledVector(P, -t.dot(P)).normalize();
    }
    // Perspective: paths far from the radiant look long, those near it are foreshortened stubs
    const sinD = Math.sin(D);
    const lenDeg = Math.max(2.5, (9 + Math.random() * 24) * Math.pow(sinD, 0.85));
    const L = (lenDeg * Math.PI) / 180;
    slot.start.copy(P);
    slot.end.copy(P).multiplyScalar(Math.cos(L)).addScaledVector(t, Math.sin(L)).normalize();
    // Angular speed ~ V / 100 km slant range, foreshortened by sin(D)
    const angSpeed = src.speedKms * 0.57 * Math.max(0.25, sinD);
    slot.dur = THREE.MathUtils.clamp(lenDeg / angSpeed, 0.3, 0.9);
    // Brightness from the population index: N(<m) ~ r^m, with rare bolides / fireballs
    let mag = Math.max(-4.5, limitingMag + Math.log(Math.max(1e-4, Math.random())) / Math.log(Math.max(1.6, src.r)));
    if (forceFireball) mag = Math.min(mag, -3.2 - Math.random() * 1.2);
    const fireball = mag <= -2.2;
    slot.fireball = fireball;
    slot.trainDur = fireball ? 1.5 + Math.random() * 1.1 : 0.28;
    slot.bright = THREE.MathUtils.clamp((limitingMag + 0.5 - mag) / 3.5, 0.08, fireball ? 2.3 : 1.6);
    slot.speed = THREE.MathUtils.clamp((src.speedKms - 20) / 50, 0, 1);
    slot.trail = fireball ? 0.58 + 0.22 * Math.min(1, slot.bright * 0.5) : 0.35 + 0.25 * Math.min(1, slot.bright);
    slot.t0 = nowSec;
    slot.active = true;
    return true;
  }

  /** Immediate staggered burst from the strongest active shower when jumping to a shower peak */
  spawnBurst(sources: MeteorSource[], nowSec: number, limitingMag: number, count = 3): void {
    const primary = sources.find((s) => s.radiant && s.hourlyRate > 0) ?? sources[0];
    if (!primary) return;
    for (let i = 0; i < count; i++) {
      this.spawn(primary, nowSec + i * 0.28, limitingMag, i === 0);
    }
  }

  update(frame: MeteorFrame): void {
    const { nowSec, dt, sources, limitingMag, darkness, fovDeg, enabled, timeScale = 1 } = frame;
    if (enabled && darkness > 0.02) {
      let total = 0;
      for (const s of sources) total += s.hourlyRate;
      const lambda = (total / 3600) * dt * Math.max(1, timeScale);
      if (lambda > 0) {
        const attempts = Math.min(3, Math.max(1, Math.ceil(lambda)));
        const pEach = 1 - Math.exp(-lambda / attempts);
        for (let a = 0; a < attempts; a++) {
          if (Math.random() < pEach) {
            let pick = Math.random() * total;
            for (const s of sources) {
              pick -= s.hourlyRate;
              if (pick <= 0) {
                this.spawn(s, nowSec, limitingMag);
                break;
              }
            }
          }
        }
      }
    }

    const widthRad = ((0.09 * fovDeg) / 68) * (Math.PI / 180);
    for (let i = 0; i < MAX_METEORS; i++) {
      const m = this.pool[i];
      const b = i * 4;
      if (!m.active || nowSec < m.t0) {
        this.meta[b * 4] = this.meta[b * 4 + 4] = this.meta[b * 4 + 8] = this.meta[b * 4 + 12] = 0;
        continue;
      }
      const p = (nowSec - m.t0) / m.dur;
      const after = Math.max(0, nowSec - (m.t0 + m.dur));
      if (after > m.trainDur || !enabled) {
        m.active = false;
        this.meta[b * 4] = this.meta[b * 4 + 4] = this.meta[b * 4 + 8] = this.meta[b * 4 + 12] = 0;
        continue;
      }
      const headF = Math.min(1, p);
      const tailRetract = m.fireball ? after * 0.22 : after * 1.8;
      const tailF = Math.min(headF, Math.max(0, headF - m.trail) + tailRetract);
      const angle = m.start.angleTo(m.end);
      const H = this.tmpA.copy(m.start).applyAxisAngle(this.axisOf(m), angle * headF).multiplyScalar(METEOR_R);
      const T = this.tmpB.copy(m.start).applyAxisAngle(this.axisOf(m), angle * tailF).multiplyScalar(METEOR_R);
      const dirv = this.tmpD.copy(H).sub(T);
      const len = Math.max(1e-3, dirv.length());
      dirv.divideScalar(len);
      const widthBoost = m.fireball ? 1.35 : 1.0;
      const w = METEOR_R * Math.tan(widthRad * (0.6 + 0.8 * Math.min(1.4, m.bright)) * widthBoost);
      const Wv = this.tmpW.crossVectors(H, dirv).normalize().multiplyScalar(w);
      const headExt = w * (m.fireball ? 2.8 : 2.2);
      const Hx = this.tmpH.copy(H).addScaledVector(dirv, headExt);
      const e = headExt / len;
      this.pos.set([T.x - Wv.x, T.y - Wv.y, T.z - Wv.z], b * 3);
      this.pos.set([T.x + Wv.x, T.y + Wv.y, T.z + Wv.z], (b + 1) * 3);
      this.pos.set([Hx.x + Wv.x, Hx.y + Wv.y, Hx.z + Wv.z], (b + 2) * 3);
      this.pos.set([Hx.x - Wv.x, Hx.y - Wv.y, Hx.z - Wv.z], (b + 3) * 3);
      this.along[b + 2] = this.along[b + 3] = 1 + e;
      // Light curve: quick rise, terminal flare for bright fireballs, then persistent ionized train
      const afterFrac = after / m.trainDur;
      const life =
        p < 1
          ? Math.pow(Math.sin(Math.PI * Math.min(1, p * 0.92 + 0.08)), 0.55) *
            (1 + (m.fireball ? 1.1 : 0.6) * m.bright * Math.exp(-Math.pow((p - 0.84) / 0.08, 2)))
          : (m.fireball ? 0.52 : 0.35) * Math.pow(Math.max(0, 1 - afterFrac), m.fireball ? 1.55 : 1.0);
      const alpha = life * m.bright * darkness;
      for (let k = 0; k < 4; k++) this.meta.set([alpha, m.speed, e, m.bright], (b + k) * 4);
    }
    const geo = this.mesh.geometry;
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('aAlong') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('aMeteor') as THREE.BufferAttribute).needsUpdate = true;
  }

  private readonly axis = new THREE.Vector3();
  private axisOf(m: Meteor): THREE.Vector3 {
    return this.axis.crossVectors(m.start, m.end).normalize();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
