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

  float evalCloudLayerMask(vec2 proj, float cover, float scale, vec2 drift, float threshLow, float threshHigh, float soften) {
    if (cover <= 0.02) return 0.0;
    vec2 uv = proj * scale + drift;
    float n = fbm3(uv);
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

    float dayWeight = smoothstep(-0.04, 0.25, sunAlt);
    float goldenWeight = exp(-pow((sunAlt - 0.015) / 0.11, 2.0));
    float twilightWeight = exp(-pow((sunAlt + 0.11) / 0.11, 2.0));

    vec3 zenithCol = vec3(0.0035, 0.0055, 0.013);
    zenithCol = mix(zenithCol, vec3(0.035, 0.055, 0.145), twilightWeight);
    zenithCol = mix(zenithCol, vec3(0.09, 0.16, 0.38), goldenWeight);
    zenithCol = mix(zenithCol, vec3(0.08, 0.28, 0.66), dayWeight);

    vec3 horizonCol = vec3(0.011, 0.016, 0.030);
    horizonCol = mix(horizonCol, vec3(0.26, 0.19, 0.34), twilightWeight);
    horizonCol = mix(horizonCol, mix(vec3(0.75, 0.35, 0.22), vec3(1.0, 0.56, 0.18), pow(sunDot, 2.2)), goldenWeight);
    horizonCol = mix(horizonCol, vec3(0.46, 0.68, 0.90), dayWeight);

    vec3 sky = mix(zenithCol, horizonCol, horizonFactor);

    float mieScatter = pow(sunDot, 6.0) * (0.35 + 0.95 * goldenWeight) * exp(-alt * 2.4);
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
    float dayW = smoothstep(-0.04, 0.25, uSunDir.y);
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

export const TERRAIN_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aNormal;
  attribute vec4 aReal; // real xEast, zSouth, distance (m), elevation (m)
  attribute float aWater;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec4 vReal;
  varying float vWater;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = aNormal;
    vReal = aReal;
    vWater = aWater;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const TERRAIN_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform float uNight;
  uniform float uHasBuildings;
  uniform float uSnowLineM;
  uniform float uTreeLineM;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec4 vReal;
  varying float vWater;

  ${SHARED_NOISE_GLSL}
  ${ATMOSPHERE_GLSL}

  void main() {
    vec3 n = normalize(vNormal);
    vec2 rp = vReal.xy;
    float dist = vReal.z;
    float elev = vReal.w;
    vec3 eyeDir = normalize(vWorldPos);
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
    float urban = clamp(lpAz * 1.25 + bortleN * 0.55, 0.0, 1.0) * lowland * smoothstep(500.0, 2500.0, dist);
    alb = mix(alb, vec3(0.060, 0.060, 0.064) * (0.85 + 0.3 * nMid), urban * 0.85);

    // Snow: seasonal snowline, broken by noise, sliding off very steep faces
    float snowLine = uSnowLineM + (nLarge - 0.5) * 300.0 + (nMid - 0.5) * 90.0;
    float snow = smoothstep(snowLine - 70.0, snowLine + 140.0, elev) * (1.0 - smoothstep(0.42, 0.70, slope));
    alb = mix(alb, vec3(0.78, 0.81, 0.86), snow);

    // Shoreline beach / mud flats
    alb = mix(alb, vec3(0.10, 0.092, 0.078), smoothstep(0.12, 0.5, vWater) * (1.0 - snow));

    // Near-field urban / rural ground plate (OSM & PLATEAU buildings stand on it)
    float nearW = 1.0 - smoothstep(380.0, 1100.0, dist);
    float urbanBlend = clamp(max(uHasBuildings, (uBortle - 3.5) / 5.5), 0.0, 1.0);
    float micro = 0.80 + 0.26 * fbm3(rp * 0.075) + 0.12 * mix(noise2(rp * 0.45), 0.5, smoothstep(0.4, 1.6, pxM));
    vec3 albNear = mix(vec3(0.034, 0.046, 0.026), vec3(0.046, 0.048, 0.053), urbanBlend) * micro;
    alb = mix(alb, albNear, nearW * (1.0 - smoothstep(0.2, 0.6, vWater)));

    // --- Lighting ---
    vec3 L = normalize(uSunDir);
    // Peaks see the sun after it has set for the valley: dip of the local horizon ~ sqrt(2h/R)
    float peakDip = sqrt(2.0 * max(elev - uObsElevM, 0.0) / 6371000.0);
    float sunAltLocal = L.y + peakDip;
    float sunVis = smoothstep(-0.03, 0.025, sunAltLocal);
    float golden = 1.0 - smoothstep(0.0, 0.30, sunAltLocal);
    vec3 sunCol = mix(vec3(1.0, 0.93, 0.84), vec3(1.0, 0.36, 0.17), golden);
    sunCol = mix(sunCol, vec3(1.0, 0.30, 0.34), (1.0 - smoothstep(-0.02, 0.012, sunAltLocal)) * 0.6); // alpenglow pink
    float sunI = mix(1.15, 3.0, smoothstep(0.02, 0.5, sunAltLocal)) * sunVis * (1.0 - 0.72 * uCloudCover);
    float ndl = dot(n, L);
    float diffuse = mix(max(ndl, 0.0), max((ndl + 0.18) / 1.18, 0.0), 0.22);
    vec3 direct = sunCol * sunI * diffuse;

    // Hemispheric sky ambient with valley occlusion (concave/steep faces see less sky)
    // (zenith-side + bright horizon-side sky, cos-weighted average of the visible hemisphere)
    vec3 skyAmb = atmoSkyColor(normalize(vec3(n.x * 0.6, 1.0, n.z * 0.6))) * 0.55
      + atmoSkyColor(vec3(eyeDir.x + n.x, 0.06, eyeDir.z + n.z)) * 0.45;
    vec3 ambient = skyAmb * (0.50 + 0.42 * n.y) * 0.95;

    // Moonlight (blue-shifted) + skyglow spill
    vec3 M = normalize(uMoonDir);
    float moonVis = smoothstep(-0.02, 0.10, M.y) * pow(clamp(uMoonIllum, 0.0, 1.0), 2.0) * (1.0 - 0.7 * uCloudCover);
    vec3 moonLight = vec3(0.44, 0.52, 0.72) * 0.11 * moonVis * max(dot(n, M), 0.0);
    vec3 lpSpill = vec3(0.020, 0.015, 0.010) * clamp((uBortle - 2.0) / 7.0, 0.0, 1.0) * uNight * (0.35 + 0.65 * max(urban, nearW * urbanBlend));

    // Scene exposure: the sky dome is authored in display-referred units, so albedos above
    // (kept in a compact range) are scaled to read like a photo exposed for the sky.
    float photoGain = mix(1.0, 2.6, uExposureBoost * uNight);
    alb = mix(alb * 4.2, min(alb * 4.2, vec3(0.86)), snow);
    vec3 lit = alb * (direct + ambient + moonLight + lpSpill) * photoGain;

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

export const WATER_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aReal; // real xEast, zSouth, distance (m), water level (m)
  varying vec3 vWorldPos;
  varying vec4 vReal;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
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
    float dist = vReal.z;
    float level = vReal.w;
    vec3 V = normalize(vWorldPos - cameraPosition);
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
    float dayW = smoothstep(-0.04, 0.25, uSunDir.y);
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
      float sunE = mix(2.2, 5.5, smoothstep(0.0, 0.4, Ls.y)) * smoothstep(-0.02, 0.015, Ls.y) * (1.0 - 0.85 * uCloudCover);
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
