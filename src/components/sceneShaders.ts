/**
 * Shared GLSL for the Yozoradar scene: noise, ACES, the analytic atmosphere used for aerial
 * perspective / sky ambient / reflection fallback, plus the 3D terrain and water shaders.
 *
 * Every opaque landscape shader goes: linear radiance -> aerial perspective toward the sky colour
 * in that direction -> human vision (Eye mode Purkinje shift) -> ACES. That is the same order the
 * sky dome uses, so ridges dissolve into exactly the horizon colour behind them.
 */

export const SHARED_NOISE_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm5(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 5; i++) {
      v += a * noise2(p);
      p = rot * p * 2.04 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = rot * p * 2.03 + vec2(13.7, 29.1);
      a *= 0.5;
    }
    return v;
  }

  float sampleLightGlow(float azNorm, float glowArr[72]) {
    float fIdx = azNorm * 72.0;
    int i0 = int(mod(floor(fIdx), 72.0));
    int i1 = int(mod(float(i0 + 1), 72.0));
    float frac = fract(fIdx);
    float g0 = 0.0;
    float g1 = 0.0;
    for (int i = 0; i < 72; i++) {
      if (i == i0) g0 = glowArr[i];
      if (i == i1) g1 = glowArr[i];
    }
    return mix(g0, g1, frac);
  }

  vec2 cloudWarp(vec2 uv, float morph) {
    vec2 p = uv * 0.48;
    vec2 a = vec2(morph * 0.34, -morph * 0.22);
    vec2 b = vec2(-morph * 0.26 + 5.2, morph * 0.31 + 1.7);
    float wx = (noise2(p + a) * 0.67 + noise2(p * 2.05 - a * 1.4 + vec2(3.1, 7.4)) * 0.33) - 0.5;
    float wy = (noise2(p + b) * 0.67 + noise2(p * 2.05 - b * 1.4 + vec2(8.3, 2.9)) * 0.33) - 0.5;
    return vec2(wx, wy);
  }

  float evalCloudLayerMaskDetail(
    vec2 proj,
    float cover,
    vec2 scale,
    vec2 drift,
    float morph,
    float warpAmt,
    float threshLow,
    float threshHigh,
    float soften
  ) {
    if (cover <= 0.02) return 0.0;
    vec2 uv = proj * scale + drift;
    vec2 warp = cloudWarp(uv, morph);
    float n = fbm5(uv + warp * warpAmt);
    float thresh = mix(threshHigh, threshLow, cover);
    return smoothstep(thresh, thresh + soften, n);
  }

  float evalCloudLayerMask(
    vec2 proj,
    float cover,
    vec2 scale,
    vec2 drift,
    float morph,
    float warpAmt,
    float threshLow,
    float threshHigh,
    float soften
  ) {
    if (cover <= 0.02) return 0.0;
    vec2 uv = proj * scale + drift;
    vec2 warp = cloudWarp(uv, morph);
    float n = fbm3(uv + warp * warpAmt);
    float thresh = mix(threshHigh, threshLow, cover);
    return smoothstep(thresh, thresh + soften, n);
  }

  vec3 acesTonemap(vec3 c) {
    vec3 x = max(c, vec3(0.0));
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }
`;

/**
 * Uniforms + functions shared by terrain, water, roads and buildings. The JS side shares the
 * same `{ value }` objects across materials, so one update per frame drives all of them.
 */
export const ATMOSPHERE_GLSL = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uMoonIllum;
  uniform float uSolarEclipseDarken;
  uniform float uBortle;
  uniform float uLightGlow[72];
  uniform float uHumidity;
  uniform float uExposureBoost;
  uniform float uCloudCover;
  uniform float uVisibilityM;
  uniform float uObsElevM;

  float atmoGlow(float azNorm) {
    float f = fract(azNorm) * 72.0;
    int i0 = int(floor(f)) % 72;
    int i1 = (i0 + 1) % 72;
    return mix(uLightGlow[i0], uLightGlow[i1], fract(f));
  }

  /** Analytic sky radiance (linear, before vision/tonemap) mirroring SKY_FRAGMENT_SHADER steps 1-4 */
  vec3 atmoSkyColor(vec3 dirIn) {
    vec3 dir = normalize(vec3(dirIn.x, max(dirIn.y, 0.002), dirIn.z));
    float alt = dir.y;
    float sunAlt = uSunDir.y;
    float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
    float horizonFactor = pow(1.0 - clamp(alt, 0.0, 1.0), 3.2);
    float airmass = 1.0 / max(0.09, alt + 0.025 * exp(-11.0 * alt));

    float eclipseSunScale = 1.0 - clamp(uSolarEclipseDarken, 0.0, 0.985);
    float dayWeight = smoothstep(-0.04, 0.25, sunAlt) * eclipseSunScale;
    float goldenWeight = exp(-pow((sunAlt - 0.015) / 0.11, 2.0)) * eclipseSunScale;
    float twilightWeight = exp(-pow((sunAlt + 0.11) / 0.11, 2.0));

    vec3 zenithCol = vec3(0.0035, 0.0055, 0.013);
    zenithCol = mix(zenithCol, vec3(0.035, 0.055, 0.145), twilightWeight);
    zenithCol = mix(zenithCol, vec3(0.09, 0.16, 0.38), goldenWeight);
    zenithCol = mix(zenithCol, vec3(0.08, 0.28, 0.66), dayWeight);

    vec3 horizonCol = vec3(0.011, 0.016, 0.030);
    horizonCol = mix(horizonCol, vec3(0.26, 0.19, 0.34), twilightWeight);
    horizonCol = mix(horizonCol, mix(vec3(0.75, 0.35, 0.22), vec3(1.0, 0.56, 0.18), pow(sunDot, 2.2)), goldenWeight);
    horizonCol = mix(horizonCol, vec3(0.46, 0.68, 0.90), dayWeight);

    if (uSolarEclipseDarken > 0.01) {
      float eDay = smoothstep(-0.04, 0.18, sunAlt) * uSolarEclipseDarken;
      zenithCol = mix(zenithCol, vec3(0.008, 0.015, 0.042), eDay * 0.92);
      horizonCol = mix(horizonCol, vec3(0.30, 0.17, 0.13), eDay * 0.85);
    }

    vec3 sky = mix(zenithCol, horizonCol, horizonFactor);

    float mieScatter = pow(sunDot, 6.0) * (0.35 + 0.95 * goldenWeight) * exp(-alt * 2.4) * eclipseSunScale;
    vec3 sunGlowColor = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.92, 0.78), clamp(sunAlt * 4.0 + 0.35, 0.0, 1.0));
    sky += sunGlowColor * mieScatter * smoothstep(-0.18, 0.05, sunAlt);

    float moonAbove = smoothstep(-0.03, 0.08, uMoonDir.y);
    float moonBrightness = pow(clamp(uMoonIllum, 0.0, 1.0), 2.35);
    float moonCos = clamp(dot(dir, normalize(uMoonDir)), -1.0, 1.0);
    float moonRho = acos(moonCos);
    float moonMie = exp(-moonRho * 4.2) * 0.26 + exp(-moonRho * 16.0) * 0.62;
    float moonRayleigh = (0.045 + 0.035 * moonCos * moonCos) * (0.45 + 0.22 * min(airmass, 4.0));
    float moonWash = (moonMie + moonRayleigh) * moonBrightness * moonAbove * (1.0 - dayWeight * 0.92);
    sky += mix(vec3(0.44, 0.58, 0.88), vec3(0.76, 0.84, 0.98), exp(-moonRho * 3.0)) * moonWash;

    // atan(0, 0) is undefined (NaN on some GPUs) for an exactly vertical direction
    vec2 hz = dot(dir.xz, dir.xz) < 1e-10 ? vec2(0.0, -1.0) : dir.xz;
    float az = atan(hz.x, -hz.y);
    float dirGlow = atmoGlow(az / 6.28318530718) * (1.0 - smoothstep(0.40, 0.98, alt));
    float bortleNorm = clamp((uBortle - 1.5) / 7.5, 0.0, 1.0);
    float domeReach = max(bortleNorm, clamp(dirGlow, 0.0, 1.0));
    float lpHeight = exp(-alt * mix(9.0, 3.4, domeReach));
    float horizonExt = mix(0.62, 1.0, smoothstep(0.0, 0.055, alt));
    float lpIntensity = (dirGlow * 0.62 + pow(bortleNorm, 1.55) * 0.24) * mix(0.28, 0.78, uExposureBoost) * horizonExt * (1.0 - dayWeight * 0.94);
    vec3 lpHorizonTint = mix(vec3(0.78, 0.56, 0.36), vec3(0.70, 0.54, 0.42), uHumidity * 0.5);
    vec3 lpUpperHaze = vec3(0.22, 0.24, 0.30);
    vec3 lpColor = mix(lpUpperHaze, lpHorizonTint, exp(-alt * 6.5));
    sky += lpColor * lpIntensity * lpHeight * (0.55 + 0.45 * (1.0 + uHumidity * 0.35));
    sky += mix(lpUpperHaze, lpHorizonTint, 0.25) * pow(bortleNorm, 1.8) * mix(0.045, 0.12, uExposureBoost) * (1.0 - dayWeight) * (0.85 + 0.3 * uHumidity);

    // Overcast: grey the dome toward the lit/unlit cloud base colour
    vec3 overcast = mix(vec3(0.020, 0.026, 0.044) + lpColor * lpIntensity * 0.35, vec3(0.56, 0.60, 0.66), dayWeight);
    sky = mix(sky, overcast, uCloudCover * 0.55);

    float mist = exp(-alt * 18.0) * (0.14 + uHumidity * 0.20);
    sky = mix(sky, horizonCol * (0.35 + 0.65 * dayWeight), mist * 0.52);
    return sky;
  }

  /** Eye-mode scotopic / mesopic Purkinje shift (identical to the sky dome's step 7) */
  vec3 applyHumanVision(vec3 c) {
    float dayW = smoothstep(-0.04, 0.25, uSunDir.y) * (1.0 - clamp(uSolarEclipseDarken, 0.0, 0.985));
    float photopicY = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float scotopicY = dot(c, vec3(0.06, 0.56, 0.38));
    vec3 scot = vec3(0.84, 0.93, 1.08) * scotopicY;
    float cone = smoothstep(0.008, 0.16, photopicY);
    return mix(c, mix(scot, c, cone), (1.0 - uExposureBoost) * (1.0 - dayW) * 0.72);
  }

  /**
   * Aerial perspective (Koschmieder extinction + in-scatter weight). Haze lives in the lowest
   * few km, so high peaks above the observer keep their contrast (Fuji's snow cap stays crisp).
   */
  float aerialFog(float distM, float elevM) {
    float vis = clamp(uVisibilityM, 3000.0, 60000.0);
    float L = max(vis, 18000.0) * mix(1.0, 0.62, uHumidity) * (1.0 + max(0.0, elevM - uObsElevM) / 1400.0);
    return 1.0 - exp(-distM / L);
  }

  /** Final display colour of a lit surface seen along dirFromEye at a real distance */
  vec3 finishSurface(vec3 lit, vec3 dirFromEye, float distM, float elevM) {
    float fog = aerialFog(distM, elevM);
    vec3 fogCol = atmoSkyColor(vec3(dirFromEye.x, 0.004 + max(dirFromEye.y, 0.0) * 0.6, dirFromEye.z));
    vec3 c = mix(lit, fogCol, fog);
    return acesTonemap(applyHumanVision(c));
  }
`;

/**
 * Free-move parallax for the depth-compressed far field. A vertex at real offset P_real is drawn at
 * P_real * s (s = scene radius / real distance). Shifting it by camOffset * (1 - s) makes
 * (P_scene' - cam) = s * (P_real - cam), i.e. EXACTLY the real direction seen from the moved eye.
 * Near-field geometry (s = 1) is untouched, so buildings and roads keep true 1:1 parallax.
 */
export const FAR_FIELD_SHIFT_GLSL = /* glsl */ `
  vec3 farFieldShift(vec3 worldPos, float s) {
    return worldPos + vec3(cameraPosition.x, cameraPosition.y, cameraPosition.z) * (1.0 - clamp(s, 0.0, 1.0));
  }
`;

/** Ground-map sampler (Canvas2D runtime texture, see groundMap.ts) shared by terrain and roads */
export const GROUND_MAP_GLSL = /* glsl */ `
  uniform sampler2D uGroundMap;
  uniform float uHasGroundMap;
  uniform float uGroundMapHalf;
  vec4 sampleGroundMap(vec2 rp) {
    vec2 uv = rp / (2.0 * uGroundMapHalf) + 0.5;
    if (uHasGroundMap < 0.5 || uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) return vec4(0.0);
    return texture2D(uGroundMap, uv);
  }
`;

/**
 * Shared ground irradiance (sun + sky hemisphere + moon + light-pollution spill), used by the terrain
 * and the road surfaces so asphalt, paving and soil sit in exactly the same light.
 */
export const GROUND_LIGHT_GLSL = /* glsl */ `
  uniform float uNight;
  vec3 groundIrradiance(vec3 n, vec3 eyeDir, float elev, float spill) {
    vec3 L = normalize(uSunDir);
    // Peaks see the sun after it has set for the valley: dip of the local horizon ~ sqrt(2h/R)
    float peakDip = sqrt(2.0 * max(elev - uObsElevM, 0.0) / 6371000.0);
    float sunAltLocal = L.y + peakDip;
    float sunVis = smoothstep(-0.03, 0.025, sunAltLocal);
    float golden = 1.0 - smoothstep(0.0, 0.30, sunAltLocal);
    vec3 sunCol = mix(vec3(1.0, 0.93, 0.84), vec3(1.0, 0.36, 0.17), golden);
    sunCol = mix(sunCol, vec3(1.0, 0.30, 0.34), (1.0 - smoothstep(-0.02, 0.012, sunAltLocal)) * 0.6); // alpenglow
    float sunI = mix(1.15, 3.0, smoothstep(0.02, 0.5, sunAltLocal)) * sunVis * (1.0 - 0.72 * uCloudCover) * (1.0 - clamp(uSolarEclipseDarken, 0.0, 0.985));
    float ndl = dot(n, L);
    float diffuse = mix(max(ndl, 0.0), max((ndl + 0.18) / 1.18, 0.0), 0.22);
    vec3 direct = sunCol * sunI * diffuse;
    // Hemispheric sky ambient (zenith side + bright horizon side)
    vec3 skyAmb = atmoSkyColor(normalize(vec3(n.x * 0.6, 1.0, n.z * 0.6))) * 0.55
      + atmoSkyColor(vec3(eyeDir.x + n.x, 0.06, eyeDir.z + n.z)) * 0.45;
    vec3 ambient = skyAmb * (0.50 + 0.42 * n.y) * 0.95;
    vec3 M = normalize(uMoonDir);
    float moonVis = smoothstep(-0.02, 0.10, M.y) * pow(clamp(uMoonIllum, 0.0, 1.0), 2.0) * (1.0 - 0.7 * uCloudCover);
    vec3 moonLight = vec3(0.44, 0.52, 0.72) * 0.11 * moonVis * max(dot(n, M), 0.0);
    vec3 lpSpill = vec3(0.020, 0.015, 0.010) * clamp((uBortle - 2.0) / 7.0, 0.0, 1.0) * uNight * (0.35 + 0.65 * spill);
    return direct + ambient + moonLight + lpSpill;
  }
`;

export const TERRAIN_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aNormal;
  attribute vec4 aReal; // real xEast, zSouth, distance (m), elevation (m)
  attribute float aWater;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec4 vReal;
  varying float vWater;
  ${FAR_FIELD_SHIFT_GLSL}
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float s = aReal.z > 1.0 ? length(position.xz) / aReal.z : 1.0;
    wp.xyz = farFieldShift(wp.xyz, s);
    vWorldPos = wp.xyz;
    vNormal = aNormal;
    vReal = aReal;
    vWater = aWater;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const TERRAIN_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform float uHasBuildings;
  uniform float uSnowLineM;
  uniform float uTreeLineM;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec4 vReal;
  varying float vWater;

  ${SHARED_NOISE_GLSL}
  ${ATMOSPHERE_GLSL}
  ${GROUND_LIGHT_GLSL}
  ${GROUND_MAP_GLSL}

  /**
   * Close-range ground (walkable plate): concrete paving with joints in town, grass / soil / pebbles
   * in nature. Every high-frequency term fades with the pixel footprint fp (m) so nothing shimmers;
   * the faded value is the term's mean, so the far plate keeps the same average colour.
   */
  vec3 nearGround(vec2 rp, float fp, float paved, inout vec3 n) {
    float lod1 = 1.0 - smoothstep(0.08, 0.5, fp);   // decimetre detail
    float lod2 = 1.0 - smoothstep(0.015, 0.07, fp); // centimetre detail

    // --- Paving: 0.9 m concrete slabs, grout joints, per-slab tint, grit, stains ---
    vec2 su = rp / 0.9;
    vec2 cell = floor(su);
    vec2 f = fract(su);
    vec2 aa = fwidth(su) + 1e-4;
    float jw = 0.02;
    float slab = smoothstep(jw - aa.x, jw + aa.x, f.x) * smoothstep(jw - aa.x, jw + aa.x, 1.0 - f.x)
      * smoothstep(jw - aa.y, jw + aa.y, f.y) * smoothstep(jw - aa.y, jw + aa.y, 1.0 - f.y);
    float jointFade = 1.0 - smoothstep(0.03, 0.14, fp);
    float joint = mix(jw * 4.0, 1.0 - slab, jointFade);
    float slabTint = mix(1.0, 0.9 + 0.2 * hash21(cell), jointFade);
    float grit = mix(0.5, noise2(rp * 13.0), lod2);
    float stain = fbm3(rp * 0.21 + 7.3);
    vec3 concrete = vec3(0.050, 0.050, 0.048) * slabTint * (0.86 + 0.28 * grit) * (0.85 + 0.3 * stain) * (1.0 - 0.42 * joint);

    // --- Nature: grass / soil patches, blades, pebbles ---
    // Rotated fbm (no value-noise lattice) for patches, tufts and blade speckle
    float soilMask = smoothstep(0.46, 0.66, fbm3(rp * 0.11 + 3.1) + (mix(0.5, fbm3(rp * 1.1 + 7.7), lod1) - 0.5) * 0.35);
    float tufts = mix(0.5, fbm3(rp * 5.3 + 1.9), lod1);
    float blades = mix(0.5, fbm3(rp * 37.0 + 4.4), lod2);
    vec3 grass = vec3(0.025, 0.040, 0.018) * (0.78 + 0.44 * tufts) * (0.86 + 0.28 * blades) * (0.85 + 0.3 * fbm3(rp * 0.6));
    grass = mix(grass, vec3(0.040, 0.040, 0.022), smoothstep(0.55, 0.8, fbm3(rp * 0.37 + 2.0)) * 0.5); // dry straw
    vec3 soil = vec3(0.046, 0.037, 0.028) * (0.82 + 0.36 * mix(0.5, fbm3(rp * 4.1 + 5.5), lod1));
    // Sparse gravel: irregular sizes, soil-toned, mostly where the soil shows through
    vec2 pg = rp / 0.19;
    vec2 pid = floor(pg);
    vec2 pf = fract(pg) - 0.5;
    vec2 poff = vec2(hash21(pid + 5.1), hash21(pid + 9.3)) - 0.5;
    vec2 pd = pf - poff * 0.5;
    float psize = mix(0.10, 0.26, hash21(pid + 3.3));
    float pr = length(pd * vec2(1.0, mix(0.7, 1.3, hash21(pid + 8.8))));
    float peb = step(mix(0.97, 0.86, soilMask), hash21(pid)) * (1.0 - smoothstep(psize * 0.7, psize, pr)) * lod2;
    vec3 natural = mix(grass, soil, soilMask);
    vec3 stone = mix(vec3(0.060, 0.056, 0.050), vec3(0.075, 0.072, 0.066), hash21(pid + 2.0));
    natural = mix(natural, stone, peb * 0.85);

    #ifndef LOW_POWER
    // Micro relief: soil clods / grass tufts and pebble domes tilt the normal (lit by sun, moon, sky)
    float e = 0.06;
    float h0 = noise2(rp * 4.3) * 0.6 + noise2(rp * 15.0) * 0.4;
    float hx = noise2((rp + vec2(e, 0.0)) * 4.3) * 0.6 + noise2((rp + vec2(e, 0.0)) * 15.0) * 0.4;
    float hz = noise2((rp + vec2(0.0, e)) * 4.3) * 0.6 + noise2((rp + vec2(0.0, e)) * 15.0) * 0.4;
    vec2 grad = vec2(hx - h0, hz - h0) / e;
    float bumpAmt = mix(0.055, 0.012, paved) * lod1;
    vec2 pebN = pd / max(psize, 0.05) * peb * 0.35;
    n = normalize(n + vec3(-(grad.x * bumpAmt + pebN.x), 0.0, -(grad.y * bumpAmt + pebN.y)));
    #endif

    return mix(natural, concrete, paved);
  }

  void main() {
    vec3 n = normalize(vNormal);
    vec2 rp = vReal.xy;
    float elev = vReal.w;
    vec3 toEye = vWorldPos - cameraPosition;
    vec3 eyeDir = normalize(toEye);
    // Real-world distance from the (possibly moved) eye: scene metres near, true metres far
    vec3 relReal = vec3(rp.x - cameraPosition.x, (elev - uObsElevM) - cameraPosition.y, rp.y - cameraPosition.z);
    float dist = max(mix(length(toEye), length(relReal), smoothstep(400.0, 900.0, vReal.z)), 0.5);
    float slope = 1.0 - n.y;
    // Approximate metres per screen pixel, used to fade detail before it aliases
    float pxM = max(dist, 1.0) * 0.0018;

    float nLarge = fbm3(rp * 0.0009);
    float nMid = mix(noise2(rp * 0.011), 0.5, smoothstep(12.0, 45.0, pxM));
    float nFine = mix(noise2(rp * 0.085), 0.5, smoothstep(1.5, 6.0, pxM));

    // --- Natural albedo zones (linear) ---
    float alpine = smoothstep(uTreeLineM - 220.0, uTreeLineM + 160.0, elev + (nLarge - 0.5) * 320.0);
    float steep = smoothstep(0.28, 0.58, slope + (nMid - 0.5) * 0.12);
    vec3 forest = vec3(0.020, 0.033, 0.019) * (0.78 + 0.44 * nLarge) * (0.9 + 0.2 * nFine);
    vec3 meadow = vec3(0.058, 0.066, 0.034) * (0.85 + 0.3 * nMid);
    vec3 rock = mix(vec3(0.074, 0.066, 0.058), vec3(0.062, 0.044, 0.038), nLarge); // incl. volcanic scoria
    vec3 alb = mix(forest, meadow, (1.0 - smoothstep(0.0, 0.05, slope)) * 0.55 * (1.0 - alpine));
    alb = mix(alb, rock, max(steep * 0.75, alpine));

    // Distant lowland cities: grey built-up plains where the light-pollution map says so
    float azNorm = fract(atan(eyeDir.x, -eyeDir.z) / 6.28318530718);
    float lpAz = atmoGlow(azNorm);
    float bortleN = clamp((uBortle - 3.0) / 6.0, 0.0, 1.0);
    float lowland = (1.0 - smoothstep(uObsElevM + 60.0, uObsElevM + 520.0, elev)) * (1.0 - smoothstep(0.015, 0.07, slope));
    float urban = clamp(lpAz * 1.25 + bortleN * 0.55, 0.0, 1.0) * lowland * smoothstep(500.0, 2500.0, vReal.z);
    alb = mix(alb, vec3(0.060, 0.060, 0.064) * (0.85 + 0.3 * nMid), urban * 0.85);

    // Snow: seasonal snowline, broken by noise, sliding off very steep faces
    float snowLine = uSnowLineM + (nLarge - 0.5) * 300.0 + (nMid - 0.5) * 90.0;
    float snow = smoothstep(snowLine - 70.0, snowLine + 140.0, elev) * (1.0 - smoothstep(0.42, 0.70, slope));
    alb = mix(alb, vec3(0.78, 0.81, 0.86), snow);

    // Shoreline beach / mud flats
    alb = mix(alb, vec3(0.10, 0.092, 0.078), smoothstep(0.12, 0.5, vWater) * (1.0 - snow));

    // Near-field ground plate (OSM & PLATEAU buildings stand on it): paving / grass / soil detail
    float nearW = 1.0 - smoothstep(380.0, 1100.0, vReal.z);
    float urbanBlend = clamp(max(uHasBuildings, (uBortle - 3.5) / 5.5), 0.0, 1.0);
    float ao = 1.0;
    vec3 streetFill = vec3(0.0);
    if (nearW > 0.001) {
      vec4 gm = sampleGroundMap(rp);
      float cityness = clamp((uBortle - 4.5) / 3.5, 0.0, 1.0) * uHasBuildings;
      float paved = clamp(max(gm.g, gm.b * 0.9) + cityness * 0.55, 0.0, 1.0);
      float fp = max(length(fwidth(rp)), 1e-3);
      vec3 nDetail = n;
      vec3 albNear = nearGround(rp, fp, paved, nDetail);
      // Contact shadow at the foot of buildings + mild street-canyon sky occlusion
      ao = 1.0 - 0.62 * smoothstep(0.06, 0.75, gm.r) - 0.12 * cityness * smoothstep(0.0, 0.3, gm.r);
      // Street lamps / shop fronts spill onto sidewalks and plazas next to roads at night
      float lampPower = clamp((uBortle - 2.0) / 5.5, 0.18, 1.0) * uNight;
      // Street lamps fall off away from the kerb: strongest on the pavement margin, faint on plazas
      float kerbSide = smoothstep(0.15, 0.85, gm.g);
      streetFill = vec3(1.0, 0.80, 0.62) * (0.75 * kerbSide + 0.18 * gm.b + 0.10 * cityness) * lampPower * nearW
        * (1.0 - smoothstep(250.0, 600.0, dist));
      float wNear = nearW * (1.0 - smoothstep(0.2, 0.6, vWater));
      alb = mix(alb, albNear * mix(1.0, 1.08, urbanBlend), wNear);
      n = normalize(mix(n, nDetail, wNear * (1.0 - smoothstep(60.0, 220.0, dist))));
    }

    // --- Lighting ---
    vec3 irr = groundIrradiance(n, eyeDir, elev, max(urban, nearW * urbanBlend));
    // Scene exposure: the sky dome is authored in display-referred units, so albedos above
    // (kept in a compact range) are scaled to read like a photo exposed for the sky.
    float photoGain = mix(1.0, 2.6, uExposureBoost * uNight);
    alb = mix(alb * 4.2, min(alb * 4.2, vec3(0.86)), snow);
    vec3 lit = alb * (irr * ao + streetFill) * photoGain;

    // Distant city lights: hashed lamp cells, averaged once they shrink below a pixel
    float cityMask = urban * uNight * smoothstep(0.25, 0.75, lpAz + bortleN * 0.4);
    vec3 emission = vec3(0.0);
    if (cityMask > 0.002) {
      vec2 cellUv = rp / 55.0;
      vec2 cell = floor(cellUv);
      float h = hash21(cell);
      vec2 f = fract(cellUv) - 0.5;
      float lamp = step(0.62, h) * exp(-dot(f, f) * 22.0);
      float resolved = 1.0 - smoothstep(10.0, 40.0, pxM);
      float lampAvg = 0.38 * 0.12;
      float lampI = mix(lampAvg, lamp, resolved);
      vec3 lampCol = mix(vec3(1.0, 0.62, 0.30), vec3(0.92, 0.90, 1.0), step(0.86, h));
      emission = lampCol * lampI * cityMask * mix(0.55, 1.1, uExposureBoost) * 0.22;
    }

    float fog = aerialFog(dist, elev);
    vec3 fogCol = atmoSkyColor(vec3(eyeDir.x, 0.004 + max(eyeDir.y, 0.0) * 0.6, eyeDir.z));
    vec3 c = mix(lit, fogCol, fog) + emission * (1.0 - fog * 0.6);
    gl_FragColor = vec4(acesTonemap(applyHumanVision(c)), 1.0);
  }
`;

export const ROAD_VERTEX_SHADER = /* glsl */ `
  attribute vec2 aUv;      // x = metres along the street, y = 0..1 across (0 = left of travel)
  attribute float aMajor;
  attribute float aWidth;  // carriageway width (m)
  attribute vec2 aTangent; // unit travel direction (scene xz)
  attribute vec2 aIx;      // along-distance of the previous / next junction
  varying vec3 vWorldPos;
  varying vec2 vUv;
  varying float vMajor;
  varying float vWidth;
  varying vec2 vTangent;
  varying vec2 vIx;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vUv = aUv;
    vMajor = aMajor;
    vWidth = aWidth;
    vTangent = aTangent;
    vIx = aIx;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/**
 * Asphalt with aggregate micro-bump (band-limited), roughness / wetness variation reflecting the
 * sky, the moon and the actual street lamps (GGX-like Beckmann lobes), Japanese-style road paint
 * (centre / lane / edge lines, crosswalks and stop lines at junctions), and kerbed tiled sidewalks.
 */
export const ROAD_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uFogColor;
  uniform float uWet;
  varying vec3 vWorldPos;
  varying vec2 vUv;
  varying float vMajor;
  varying float vWidth;
  varying vec2 vTangent;
  varying vec2 vIx;

  ${SHARED_NOISE_GLSL}
  ${ATMOSPHERE_GLSL}
  ${GROUND_LIGHT_GLSL}
  ${GROUND_MAP_GLSL}

  float bandAA(float x, float a, float b, float aa) {
    return smoothstep(a - aa, a + aa, x) * (1.0 - smoothstep(b - aa, b + aa, x));
  }

  float beckmann(float nDotH, float m) {
    float c2 = max(nDotH * nDotH, 1e-4);
    float m2 = m * m;
    return exp(-(1.0 - c2) / (c2 * m2)) / (3.14159265 * m2 * c2 * c2);
  }

  void main() {
    vec3 toEye = vWorldPos - cameraPosition;
    float dist = length(toEye);
    vec3 viewDir = toEye / max(dist, 1e-3);
    vec2 xz = vWorldPos.xz;
    float fp = max(length(fwidth(xz)), 1e-3);       // metres per pixel on the road surface
    float lodFine = 1.0 - smoothstep(0.012, 0.05, fp);
    float lodMid = 1.0 - smoothstep(0.05, 0.25, fp);

    float W = vWidth;
    float along = vUv.x;
    float across = (vUv.y - 0.5) * W;                // signed metres from the centre line
    float awAcross = fwidth(across) + 1e-4;
    float awAlong = fwidth(along) + 1e-4;
    float edgeIn = W * 0.5 - abs(across);            // metres in from the kerb line

    // Sidewalks on wide streets (kerb + tiles), narrow lanes are paved edge-to-edge
    float walkW = W >= 9.0 ? 1.8 : (W >= 6.5 ? 1.1 : 0.0);
    float isWalk = walkW > 0.0 ? 1.0 - smoothstep(walkW - awAcross, walkW + awAcross, edgeIn) : 0.0;
    float kerb = walkW > 0.0 ? bandAA(edgeIn, walkW - 0.16, walkW, awAcross) : 0.0;
    float gutter = walkW > 0.0 ? bandAA(edgeIn, walkW, walkW + 0.35, awAcross) : bandAA(edgeIn, 0.0, 0.3, awAcross);

    // --- Asphalt: aggregate speckle, repair patches, tyre polish in the wheel tracks ---
    float g1 = mix(0.5, noise2(xz * 9.0), lodMid);
    float g2 = mix(0.5, noise2(xz * 37.0), lodFine);
    float patches = smoothstep(0.58, 0.66, fbm3(xz * 0.07 + 11.0));
    float lanePos = fract((across + W) / max(W * 0.5, 2.5));
    float wheelTrack = exp(-pow((lanePos - 0.28) / 0.08, 2.0)) + exp(-pow((lanePos - 0.72) / 0.08, 2.0));
    vec3 asphalt = vec3(0.020, 0.021, 0.023) * (0.80 + 0.25 * g1 + 0.18 * g2) * mix(1.0, 1.22, patches) * (1.0 - 0.08 * wheelTrack);

    // --- Sidewalk tiles (30 cm interlocking) and granite kerb ---
    vec2 tu = vec2(along, across) / 0.3;
    vec2 tf = fract(tu);
    vec2 taa = vec2(awAlong, awAcross) / 0.3;
    float tile = smoothstep(0.04 - taa.x, 0.04 + taa.x, tf.x) * smoothstep(0.04 - taa.y, 0.04 + taa.y, tf.y);
    float tileFade = 1.0 - smoothstep(0.02, 0.09, fp);
    float tileTint = mix(1.0, 0.9 + 0.2 * hash21(floor(tu)), tileFade);
    vec3 walk = vec3(0.046, 0.044, 0.042) * tileTint * mix(0.94, 0.62 + 0.38 * tile, tileFade) * (0.9 + 0.2 * g1);
    vec3 kerbC = vec3(0.068, 0.067, 0.064) * (0.9 + 0.2 * g2);
    vec3 alb = mix(asphalt, walk, isWalk);
    alb = mix(alb, kerbC, kerb);
    alb *= 1.0 - 0.35 * gutter * (1.0 - isWalk); // gutter shadow below the kerb step

    // --- Road paint (worn) ---
    float nearPrev = along - vIx.x;
    float nearNext = vIx.y - along;
    float nearIx = min(nearPrev, nearNext);
    float marks = smoothstep(W * 0.5 + 1.0, W * 0.5 + 2.0, nearIx);
    float carriage = W * 0.5 - walkW;
    float paint = 0.0;
    if (W >= 5.5) {
      float centre = 1.0 - smoothstep(0.075 - awAcross, 0.075 + awAcross, abs(across));
      float dashed = vMajor > 0.5 ? 1.0 : step(0.5, fract(along / 10.0));
      paint = max(paint, centre * dashed * marks);
      if (W >= 12.0) {
        float laneLine = 1.0 - smoothstep(0.06 - awAcross, 0.06 + awAcross, abs(abs(across) - W * 0.25));
        paint = max(paint, laneLine * step(0.5, fract(along / 10.0)) * marks);
      }
    }
    if (W >= 4.0) {
      float edgeLine = bandAA(carriage - abs(across), 0.22, 0.37, awAcross);
      paint = max(paint, edgeLine * marks * (1.0 - isWalk));
    }
    if (W >= 6.0 || vMajor > 0.5) {
      // Zebra crossing 2-6 m beyond the junction mouth, stop line further back on the inbound half
      float zone = bandAA(nearIx, W * 0.5 + 2.0, W * 0.5 + 6.0, awAlong);
      float stripes = bandAA(fract((across + W) / 0.9), 0.0, 0.5, awAcross / 0.9);
      paint = max(paint, zone * stripes * (1.0 - isWalk) * step(abs(across), carriage - 0.3));
      float stopBand = bandAA(nearIx, W * 0.5 + 7.0, W * 0.5 + 7.45, awAlong);
      // Left-hand traffic: approaching the next junction you drive on the left half (across < 0)
      float inbound = nearNext < nearPrev ? step(across, 0.0) : step(0.0, across);
      paint = max(paint, stopBand * inbound * (1.0 - isWalk) * step(abs(across), carriage - 0.2));
    }
    float wear = mix(0.75, 0.55 + 0.45 * smoothstep(0.25, 0.7, noise2(xz * 3.1 + 4.0)), lodMid);
    paint *= wear;
    alb = mix(alb, vec3(0.24, 0.24, 0.225), paint);

    // --- Wetness / roughness ---
    float puddle = smoothstep(0.60, 0.74, fbm3(xz * 0.11 + 3.7)) * (1.0 - isWalk);
    float wet = clamp(uWet * (0.55 + 0.45 * puddle) + puddle * uWet * 0.6, 0.0, 1.0);
    float rough = mix(mix(0.42, 0.30, wheelTrack * (1.0 - isWalk)), 0.06, wet) * (0.9 + 0.2 * g2);
    rough = mix(rough, 0.55, isWalk * (1.0 - wet));
    alb *= mix(1.0, 0.62, wet * (1.0 - paint * 0.5)); // wet surfaces darken

    // Micro-bump from the aggregate (near only, flattened by water films)
    vec3 n = vec3(0.0, 1.0, 0.0);
    #ifndef LOW_POWER
    float e = 0.02;
    float h0 = noise2(xz * 23.0);
    float hx = noise2((xz + vec2(e, 0.0)) * 23.0);
    float hz = noise2((xz + vec2(0.0, e)) * 23.0);
    float bump = 0.012 * lodFine * (1.0 - wet);
    n = normalize(vec3(-(hx - h0) / e * bump, 1.0, -(hz - h0) / e * bump));
    #endif

    // Kerb step reads as a lit lip: tilt the normal across the kerb face
    vec2 sideN = vec2(-vTangent.y, vTangent.x) * sign(across + 1e-4);
    n = normalize(n + vec3(sideN.x, 0.0, sideN.y) * kerb * 0.9);

    // --- Lighting: shared ground irradiance + street lamps (diffuse pools + specular) ---
    vec4 gm = sampleGroundMap(xz);
    float ao = 1.0 - 0.45 * smoothstep(0.08, 0.75, gm.r);
    vec3 irr = groundIrradiance(n, viewDir, uObsElevM, 1.0);

    float spacing = mix(38.0, 28.0, vMajor);
    float lampH = mix(5.8, 8.5, vMajor);
    float lampPower = clamp((uBortle - 2.0) / 5.5, 0.18, 1.0) * uNight;
    vec3 lampTint = mix(vec3(1.0, 0.70, 0.42), vec3(0.86, 0.89, 1.0), vMajor * 0.55);
    vec3 lampDiffuse = vec3(0.0);
    vec3 lampSpec = vec3(0.0);
    vec3 nrmV = -viewDir;
    float nDotV = max(dot(n, nrmV), 0.02);
    float F0 = 0.04;
    if (lampPower > 0.001) {
      float k0 = floor((along - spacing * 0.5) / spacing);
      vec2 normal2 = vec2(-vTangent.y, vTangent.x);
      for (int i = 0; i < 2; i++) {
        float k = k0 + float(i);
        float lampAlong = spacing * 0.5 + k * spacing;
        float sgn = vMajor > 0.5 ? (mod(k, 2.0) < 0.5 ? 1.0 : -1.0) : 1.0;
        float lampAcross = (W * 0.5 + 0.4) * 0.55 * sgn;
        vec2 dxz = vTangent * (lampAlong - along) + normal2 * (lampAcross - across);
        vec3 toL = vec3(dxz.x, lampH, dxz.y);
        float d2 = dot(toL, toL);
        vec3 Lv = toL * inversesqrt(d2);
        float E = lampH * lampH / d2 * max(dot(n, Lv), 0.0) * (lampH / sqrt(d2)); // ~cos^3 law, unit at the foot
        lampDiffuse += lampTint * E;
        vec3 H = normalize(Lv + nrmV);
        float D = beckmann(max(dot(n, H), 0.0), max(rough, 0.05));
        float F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, nrmV), 0.0), 5.0);
        lampSpec += lampTint * D * F * max(dot(n, Lv), 0.0) / (4.0 * nDotV) * (lampH * lampH / d2);
      }
    }
    float distFade = 1.0 - smoothstep(180.0, 520.0, dist);
    // Street lighting is ~10^4 x the natural night sky: it has to clear the ACES toe to read as lit asphalt
    vec3 lit = alb * 4.2 * (irr * ao + lampDiffuse * lampPower * 8.0 * distFade);

    // Reflections: sky / city glow (env) + moon glint, weighted by roughness & Fresnel
    vec3 R = reflect(viewDir, n);
    float Fv = F0 + (1.0 - F0) * pow(1.0 - nDotV, 5.0);
    vec3 env = atmoSkyColor(vec3(R.x, max(abs(R.y), 0.02), R.z));
    float gloss = pow(1.0 - clamp(rough, 0.0, 1.0), 2.0);
    vec3 spec = env * Fv * gloss * mix(0.35, 1.0, wet);
    vec3 Mv = normalize(uMoonDir);
    if (Mv.y > -0.01 && uMoonIllum > 0.02) {
      vec3 H = normalize(Mv + nrmV);
      float D = beckmann(max(dot(n, H), 0.0), max(rough, 0.04));
      spec += vec3(0.9, 0.93, 1.0) * 0.06 * pow(uMoonIllum, 1.5) * D * Fv * max(dot(n, Mv), 0.0) / (4.0 * nDotV)
        * smoothstep(-0.01, 0.05, Mv.y) * (1.0 - 0.8 * uCloudCover) * uNight;
    }
    spec += lampSpec * lampPower * 0.35 * distFade * mix(0.5, 1.4, wet);

    // Photo mode lifts the dark-adapted street, then haze + shared aerial perspective
    float photoGain = mix(1.0, 2.0, uExposureBoost * uNight);
    vec3 col = (lit + spec) * photoGain;
    col = mix(col, uFogColor, smoothstep(90.0, 620.0, dist) * 0.22);
    gl_FragColor = vec4(finishSurface(col, viewDir, dist, uObsElevM), 1.0);
  }
`;

export const WATER_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aReal; // real xEast, zSouth, distance (m), water level (m)
  varying vec3 vWorldPos;
  varying vec4 vReal;
  ${FAR_FIELD_SHIFT_GLSL}
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float s = aReal.z > 1.0 ? length(position.xz) / aReal.z : 1.0;
    wp.xyz = farFieldShift(wp.xyz, s);
    vWorldPos = wp.xyz;
    vReal = aReal;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const WATER_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform samplerCube uEnvMap;
  uniform float uHasEnv;
  uniform float uTime;
  uniform float uWind;      // 0..1 normalized wind speed
  uniform vec2 uWindDir;    // unit, direction waves travel (scene xz)
  uniform float uNight;
  uniform float uEnvMaxLod;
  varying vec3 vWorldPos;
  varying vec4 vReal;

  ${SHARED_NOISE_GLSL}
  ${ATMOSPHERE_GLSL}

  const float WL[6] = float[6](13.0, 7.7, 4.6, 2.7, 1.55, 0.85);
  const float WA[6] = float[6](0.0, 0.62, -0.55, 1.15, -1.05, 0.33);
  const float WP[6] = float[6](0.0, 1.7, 4.1, 2.3, 5.6, 3.3);

  vec2 rot2(vec2 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
  }

  // Analytic slope (dh/dx, dh/dz) of a deep-water sine spectrum, band-limited per pixel
  vec2 waveSlope(vec2 p, float t, float pxM, out float unresolved) {
    vec2 g = vec2(0.0);
    unresolved = 0.0;
    float lenScale = mix(0.55, 1.7, uWind);
    // RMS slope ~0.8 * steep: glassy (~0.01) on a calm lake, choppy (~0.13) in a fresh breeze
    float steep = mix(0.012, 0.17, pow(uWind, 0.8));
    for (int i = 0; i < 6; i++) {
      float L = WL[i] * lenScale;
      float k = 6.2831853 / L;
      float w = sqrt(9.81 * k);
      vec2 d = rot2(uWindDir, WA[i]);
      float slopeAmp = steep / (1.0 + float(i) * 0.35);
      float fade = 1.0 - smoothstep(L * 0.12, L * 0.5, pxM);
      float ph = dot(d, p) * k - w * t + WP[i];
      g += d * slopeAmp * cos(ph) * fade * 0.5;
      unresolved += slopeAmp * (1.0 - fade);
    }
    // Wind-driven capillary ripples (noise gradient)
    float rFade = 1.0 - smoothstep(0.08, 0.5, pxM);
    if (rFade > 0.01) {
      vec2 q = p * 2.4 + uWindDir * t * 0.8;
      float e = 0.07;
      float c0 = noise2(q);
      vec2 rg = vec2(noise2(q + vec2(e, 0.0)) - c0, noise2(q + vec2(0.0, e)) - c0) / e;
      g += rg * 0.018 * mix(0.12, 1.0, uWind) * rFade;
    }
    unresolved += mix(0.03, 0.08, uWind) * (1.0 - rFade);
    return g;
  }

  float beckmannD(float nDotH, float m) {
    float c2 = max(nDotH * nDotH, 1e-4);
    float t2 = (1.0 - c2) / c2;
    float m2 = m * m;
    return exp(-t2 / m2) / (3.14159265 * m2 * c2 * c2);
  }

  float schlick(float c) {
    return 0.02 + 0.98 * pow(1.0 - clamp(c, 0.0, 1.0), 5.0);
  }

  void main() {
    vec2 rp = vReal.xy;
    float level = vReal.w;
    vec3 V = normalize(vWorldPos - cameraPosition);
    vec3 relReal = vec3(rp.x - cameraPosition.x, (level - uObsElevM) - cameraPosition.y, rp.y - cameraPosition.z);
    float dist = max(mix(length(vWorldPos - cameraPosition), length(relReal), smoothstep(400.0, 900.0, vReal.z)), 0.5);
    float pxM = max(dist, 1.0) * 0.0018 / max(abs(V.y), 0.03) * 0.35;

    float unresolved;
    vec2 g = waveSlope(rp, uTime, pxM, unresolved);
    vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
    float rough = clamp(0.006 + mix(0.004, 0.05, uWind) + unresolved * 0.22, 0.008, 0.32);

    float nDotV = max(dot(N, -V), 0.02);
    float F = schlick(nDotV);
    vec3 R = reflect(V, N);
    R.y = abs(R.y) * 0.96 + 0.004;

    // Sky / mountains / city reflection from the live cube capture (display-space colours)
    vec3 env;
    if (uHasEnv > 0.5) {
      float lod = clamp(log2(1.0 + rough * 48.0), 0.0, uEnvMaxLod);
      env = textureLod(uEnvMap, R, lod).rgb;
    } else {
      env = acesTonemap(applyHumanVision(atmoSkyColor(R)));
    }

    // Water body: dark, slightly teal by day, sunset-tinted subsurface scatter, near-black at night
    float eclipseScale = 1.0 - clamp(uSolarEclipseDarken, 0.0, 0.985);
    float dayW = smoothstep(-0.04, 0.25, uSunDir.y) * eclipseScale;
    vec3 skyAmb = atmoSkyColor(vec3(0.0, 1.0, 0.0));
    vec3 deep = vec3(0.010, 0.034, 0.042) * (0.25 + 0.75 * dayW) + skyAmb * vec3(0.05, 0.08, 0.09);
    deep += vec3(0.02, 0.012, 0.006) * clamp((uBortle - 3.0) / 6.0, 0.0, 1.0) * uNight;
    vec3 body = deep * (1.0 - F);

    // Sun glitter path (sunset / day)
    vec3 Ls = normalize(uSunDir);
    vec3 spec = vec3(0.0);
    if (Ls.y > -0.02) {
      vec3 H = normalize(Ls - V);
      // The solar disk is 0.0093 rad wide and low-sun glitter is anisotropic: never sharper than that
      float D = beckmannD(max(dot(N, H), 0.0), max(rough, 0.03));
      float golden = 1.0 - smoothstep(0.0, 0.32, Ls.y);
      vec3 sunCol = mix(vec3(1.0, 0.92, 0.80), vec3(1.0, 0.45, 0.16), golden);
      float sunE = mix(2.2, 5.5, smoothstep(0.0, 0.4, Ls.y)) * smoothstep(-0.02, 0.015, Ls.y) * (1.0 - 0.85 * uCloudCover) * eclipseScale;
      spec += sunCol * sunE * D * schlick(dot(H, -V)) * max(dot(N, Ls), 0.0) / (4.0 * nDotV);
    }
    // Moon road
    vec3 Lm = normalize(uMoonDir);
    if (Lm.y > -0.01 && uMoonIllum > 0.02) {
      vec3 H = normalize(Lm - V);
      float D = beckmannD(max(dot(N, H), 0.0), max(rough * 0.92, 0.026));
      float moonE = 0.085 * pow(uMoonIllum, 1.5) * smoothstep(-0.01, 0.03, Lm.y) * (1.0 - 0.8 * uCloudCover) * mix(1.0, 1.8, uExposureBoost);
      vec3 moonCol = mix(vec3(1.0, 0.78, 0.52), vec3(0.90, 0.93, 1.0), smoothstep(0.02, 0.25, Lm.y));
      spec += moonCol * moonE * D * schlick(dot(H, -V)) * max(dot(N, Lm), 0.0) / (4.0 * nDotV) * (1.0 - dayW);
    }

    // Distance haze toward the horizon colour behind the water
    float fog = aerialFog(dist, level) * 0.85;
    vec3 fogCol = acesTonemap(applyHumanVision(atmoSkyColor(vec3(V.x, 0.004, V.z))));

    vec3 col = acesTonemap(applyHumanVision(body)) + env * F;
    col = mix(col, fogCol, fog);
    vec3 specD = acesTonemap(applyHumanVision(spec));
    col += specD * (1.0 - fog * 0.7);
    gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
  }
`;
