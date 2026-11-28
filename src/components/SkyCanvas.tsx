import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  BRIGHT_STARS,
  GALACTIC_BASIS_EQ,
  azAltToVec3,
  computeEquatorialToHorizontalBasis,
  equToHorizontal,
  galacticToEquatorialUnit,
  raDecToEquatorialUnit
} from '../lib/astronomy';
import type { BuildingFootprint, RoadSegment } from '../lib/buildings';
import { CONSTELLATIONS, constellationCentroid } from '../lib/constellations';
import type {
  CelestialSnapshot,
  HourlyWeather,
  LightPollutionEstimate,
  TerrainProfile
} from '../lib/types';

export interface CameraTarget {
  azimuthDeg: number;
  altitudeDeg: number;
  fovDeg?: number;
  nonce: number;
}

export interface TargetMarker {
  name: string;
  azimuthDeg: number;
  altitudeDeg: number;
}

interface SkyCanvasProps {
  lat: number;
  lon: number;
  weather: HourlyWeather;
  celestial: CelestialSnapshot;
  lightPollution: LightPollutionEstimate;
  terrain: TerrainProfile;
  buildings: BuildingFootprint[];
  roads?: RoadSegment[];
  showBuildings: boolean;
  showLabels: boolean;
  showConstellations: boolean;
  /** Cinema / recording mode: hides every projected label and HUD readout */
  cinema: boolean;
  /** Slow continuous azimuth pan for timelapse recordings */
  autoPan: boolean;
  targetMarker: TargetMarker | null;
  viewMode: 'eye' | 'photo';
  cameraTarget: CameraTarget | null;
  onViewChange?: (view: { azimuthDeg: number; altitudeDeg: number; fovDeg: number }) => void;
}

interface ProjectedLabel {
  id: string;
  name: string;
  kind: 'sun' | 'moon' | 'planet' | 'star' | 'galactic' | 'compass' | 'constellation' | 'target';
  x: number;
  y: number;
  sub?: string;
}

const SHARED_NOISE_GLSL = /* glsl */ `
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

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vWorldDir;

  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uMoonIllum;
  uniform mat3 uHorToEq;
  uniform vec3 uGalCoreEq;
  uniform vec3 uGalEastEq;
  uniform vec3 uGalPoleEq;
  uniform float uCloudLow;
  uniform float uCloudMid;
  uniform float uCloudHigh;
  uniform float uHumidity;
  uniform float uBortle;
  uniform float uLightGlow[72];
  uniform float uExposureBoost;
  uniform float uTime;

  ${SHARED_NOISE_GLSL}

  void main() {
    vec3 dir = normalize(vWorldDir);
    float alt = dir.y;
    float sunAlt = uSunDir.y;

    if (alt < -0.02) {
      gl_FragColor = vec4(0.012, 0.016, 0.03, 1.0);
      return;
    }

    float altClamped = max(0.002, alt);
    float horizonFactor = pow(1.0 - clamp(altClamped, 0.0, 1.0), 3.2);
    float airmass = 1.0 / max(0.09, altClamped + 0.025 * exp(-11.0 * altClamped));
    float sunDot = max(0.0, dot(dir, normalize(uSunDir)));

    // 1. Atmospheric base gradient across Day -> Sunset -> Twilight -> Night
    float dayWeight = smoothstep(-0.04, 0.25, sunAlt);
    float goldenWeight = exp(-pow((sunAlt - 0.015) / 0.11, 2.0));
    float twilightWeight = exp(-pow((sunAlt + 0.11) / 0.11, 2.0));

    vec3 nightZenith = vec3(0.0035, 0.0055, 0.013);
    vec3 nightHorizon = vec3(0.011, 0.016, 0.030);

    vec3 twilightZenith = vec3(0.035, 0.055, 0.145);
    vec3 twilightHorizon = vec3(0.26, 0.19, 0.34);

    vec3 sunsetZenith = vec3(0.09, 0.16, 0.38);
    vec3 sunsetHorizon = mix(vec3(0.75, 0.35, 0.22), vec3(1.0, 0.56, 0.18), pow(sunDot, 2.2));

    vec3 dayZenith = vec3(0.08, 0.28, 0.66);
    vec3 dayHorizon = vec3(0.46, 0.68, 0.90);

    vec3 zenithCol = nightZenith;
    zenithCol = mix(zenithCol, twilightZenith, twilightWeight);
    zenithCol = mix(zenithCol, sunsetZenith, goldenWeight);
    zenithCol = mix(zenithCol, dayZenith, dayWeight);

    vec3 horizonCol = nightHorizon;
    horizonCol = mix(horizonCol, twilightHorizon, twilightWeight);
    horizonCol = mix(horizonCol, sunsetHorizon, goldenWeight);
    horizonCol = mix(horizonCol, dayHorizon, dayWeight);

    vec3 sky = mix(zenithCol, horizonCol, horizonFactor);

    // 2. Solar glow & disk (Mie scatter + crimson horizon belt)
    float mieScatter = pow(sunDot, 6.0) * (0.35 + 0.95 * goldenWeight) * exp(-altClamped * 2.4);
    vec3 sunGlowColor = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.92, 0.78), clamp(sunAlt * 4.0 + 0.35, 0.0, 1.0));
    sky += sunGlowColor * mieScatter * smoothstep(-0.18, 0.05, sunAlt);

    if (sunAlt > -0.02) {
      float sunDisk = smoothstep(0.99945, 0.99982, dot(dir, normalize(uSunDir)));
      float sunCorona = pow(sunDot, 220.0) * 0.9;
      sky += sunGlowColor * (sunDisk * 4.5 + sunCorona) * smoothstep(-0.02, 0.02, alt);
    }

    // 3. Physically modeled Moonlight Scattering (non-linear opposition surge + Mie/Rayleigh)
    float moonAbove = smoothstep(-0.03, 0.08, uMoonDir.y);
    float moonBrightness = pow(clamp(uMoonIllum, 0.0, 1.0), 2.35);
    float moonCos = clamp(dot(dir, normalize(uMoonDir)), -1.0, 1.0);
    float moonRho = acos(moonCos); // angular separation in radians
    float moonMie = exp(-moonRho * 4.2) * 0.26 + exp(-moonRho * 16.0) * 0.62;
    float moonRayleigh = (0.045 + 0.035 * moonCos * moonCos) * (0.45 + 0.22 * min(airmass, 4.0));
    float moonWash = (moonMie + moonRayleigh) * moonBrightness * moonAbove * (1.0 - dayWeight * 0.92);
    vec3 moonTint = mix(vec3(0.44, 0.58, 0.88), vec3(0.76, 0.84, 0.98), exp(-moonRho * 3.0));
    sky += moonTint * moonWash;

    // 4. Directional Light Pollution Domes (physically tapered by Bortle & horizon extinction)
    float az = atan(dir.x, -dir.z);
    float azNorm = fract(az / 6.28318530718);
    float dirZenithFade = smoothstep(0.98, 0.40, altClamped);
    float dirGlow = sampleLightGlow(azNorm, uLightGlow) * dirZenithFade;
    float bortleNorm = clamp((uBortle - 1.5) / 7.5, 0.0, 1.0);
    float bortleCurve = pow(bortleNorm, 1.55);
    float domeReach = max(bortleNorm, clamp(dirGlow, 0.0, 1.0));
    float lpHeight = exp(-altClamped * mix(9.0, 3.4, domeReach));
    float horizonExt = mix(0.62, 1.0, smoothstep(0.0, 0.055, altClamped));
    float eyeLpScale = mix(0.28, 0.78, uExposureBoost);
    float lpIntensity = (dirGlow * 0.62 + bortleCurve * 0.24) * eyeLpScale * horizonExt * (1.0 - dayWeight * 0.94);
    vec3 lpHorizonTint = mix(vec3(0.78, 0.56, 0.36), vec3(0.70, 0.54, 0.42), uHumidity * 0.5);
    vec3 lpUpperHaze = vec3(0.22, 0.24, 0.30);
    vec3 lpColor = mix(lpUpperHaze, lpHorizonTint, exp(-altClamped * 6.5));

    // 5. Multi-scale Realistic Milky Way locked to exact J2000 Equatorial frame
    float nightDarkness = smoothstep(-0.10, -0.26, sunAlt);
    float bortleClear = clamp(1.0 - (uBortle - 1.0) / 7.2, 0.0, 1.0);
    // Moonlit sky and bright horizon light domes locally wash out the Milky Way
    float localMoonSuppression = 1.0 - clamp(moonWash * 4.2, 0.0, 0.92);
    float localLpSuppression = 1.0 - clamp(lpIntensity * lpHeight * 2.4, 0.0, 0.92);
    if (nightDarkness > 0.01 && bortleClear > 0.04 && localMoonSuppression > 0.04 && localLpSuppression > 0.04 && alt > 0.0) {
      vec3 eqDir = normalize(uHorToEq * dir);
      float gX = dot(eqDir, uGalCoreEq);
      float gY = dot(eqDir, uGalEastEq);
      float gZ = dot(eqDir, uGalPoleEq);

      float b = asin(clamp(gZ, -1.0, 1.0)); // galactic latitude (-PI/2..+PI/2)
      float l = atan(gY, gX);               // galactic longitude (-PI..+PI, 0 = Galactic Center)

      // Longitude variation: bright Sagittarius core (l=0), Scutum/Cygnus (l=25..85 deg), fainter anticenter
      float coreBulge = exp(-(l * l) / 0.28) * exp(-(b * b) / 0.035);
      float innerArm = exp(-(b * b) / 0.016) * (0.42 + 0.58 * cos(l * 0.5));
      float cygnusCloud = exp(-pow(l - 1.32, 2.0) / 0.22) * exp(-(b * b) / 0.018) * 0.55;
      float outerHalo = exp(-(b * b) / 0.065) * 0.22;

      // Domain-warped multi-octave star clouds & Great Rift dark dust lanes
      vec2 galUv = vec2(l * 2.8, b * 9.5);
      vec2 warp = vec2(fbm5(galUv * 0.7 + vec2(3.1, 7.4)), fbm5(galUv * 0.7 + vec2(11.2, 2.9)));
      float starClouds = fbm5(galUv * 1.45 + warp * 1.15);
      float fineClumps = fbm3(galUv * 3.8 - warp * 0.7);

      // Great Rift dust absorption centered near b ~ 0 deg in inner galaxy (-40..+90 deg)
      float riftBand = exp(-pow((b - (warp.y - 0.5) * 0.06) / 0.055, 2.0));
      float riftLonMask = smoothstep(2.1, 0.3, abs(l));
      float dustNoise = fbm5(galUv * vec2(1.9, 3.2) + warp * 1.5 + vec2(5.4, 8.8));
      float dustOpacity = smoothstep(0.38, 0.70, dustNoise) * riftBand * (0.45 + 0.55 * riftLonMask);

      float rawIntensity = (innerArm * (0.45 + 0.85 * starClouds) + coreBulge * (0.85 + 0.5 * fineClumps) + cygnusCloud * starClouds + outerHalo * starClouds);
      float mwBrightness = rawIntensity * (1.0 - 0.86 * dustOpacity);

      // Warm golden-ivory Galactic Core -> cooler silver-blue outer star clouds (rod-desaturated in Eye mode)
      vec3 coreColor = vec3(0.95, 0.78, 0.56);
      vec3 armColor = vec3(0.46, 0.58, 0.84);
      vec3 dustEdgeTint = vec3(0.72, 0.48, 0.36);
      vec3 mwCol = mix(armColor, coreColor, clamp(coreBulge * 1.2 + (1.0 - abs(l) / 3.14159) * 0.25, 0.0, 1.0));
      mwCol = mix(mwCol, dustEdgeTint, dustOpacity * 0.28);
      vec3 mwRod = vec3(dot(mwCol, vec3(0.25, 0.55, 0.20))) * vec3(0.90, 0.96, 1.06);
      mwCol = mix(mwRod, mwCol, mix(0.18, 1.0, uExposureBoost));

      float airmassFade = smoothstep(0.0, 0.14, alt) * exp(-0.12 * (airmass - 1.0));
      float modeGain = mix(0.18, 0.42, uExposureBoost);
      sky += mwCol * mwBrightness * modeGain * nightDarkness * bortleClear * localMoonSuppression * localLpSuppression * airmassFade;
    }

    // Apply Light Pollution Dome glow
    sky += lpColor * lpIntensity * lpHeight * (0.55 + 0.45 * (1.0 + uHumidity * 0.35));
    // Zenith skyglow: suburban/urban skies (Bortle 6-9) are washed grey-slate overhead
    float zenithGlow = pow(bortleNorm, 1.8) * mix(0.045, 0.12, uExposureBoost) * (1.0 - dayWeight) * (0.85 + 0.3 * uHumidity);
    sky += mix(lpUpperHaze, lpHorizonTint, 0.25) * zenithGlow;

    // 6. Three-Layer Procedural Clouds (High Cirrus, Mid Altocumulus, Low Stratus)
    if (alt > 0.004) {
      vec2 proj = dir.xz / (alt + 0.13);
      float sunsetLit = exp(-pow((sunAlt - 0.005) / 0.10, 2.0));
      float sunAlign = pow(sunDot, 1.8);
      vec3 cloudNightBase = vec3(0.022, 0.030, 0.052) + lpColor * lpIntensity * 0.32 + moonTint * moonWash * 0.45;
      vec3 cloudDayBase = vec3(0.88, 0.91, 0.96);
      vec3 cloudSunsetUnder = mix(vec3(0.92, 0.34, 0.24), vec3(1.0, 0.68, 0.26), sunAlign);

      if (uCloudHigh > 0.02) {
        vec2 uvH = proj * vec2(0.55, 1.35) + vec2(uTime * 0.004, uTime * 0.0015);
        float nH = fbm5(uvH * 1.4 + fbm3(uvH * 0.8));
        float threshH = mix(0.78, 0.24, uCloudHigh);
        float maskH = smoothstep(threshH, threshH + 0.26, nH) * smoothstep(0.0, 0.12, alt);
        vec3 colH = mix(cloudNightBase * 1.25, cloudDayBase, dayWeight);
        colH = mix(colH, cloudSunsetUnder * 1.12, sunsetLit * (0.45 + 0.55 * sunAlign));
        sky = mix(sky, colH, maskH * 0.55);
      }

      if (uCloudMid > 0.02) {
        vec2 uvM = proj * 0.95 + vec2(uTime * 0.008, -uTime * 0.003);
        float nM = fbm5(uvM * 1.25);
        float threshM = mix(0.76, 0.20, uCloudMid);
        float maskM = smoothstep(threshM, threshM + 0.22, nM) * smoothstep(0.0, 0.08, alt);
        vec3 colM = mix(cloudNightBase, cloudDayBase * 0.88, dayWeight);
        colM = mix(colM, cloudSunsetUnder * 0.92, sunsetLit * (0.4 + 0.6 * sunAlign));
        sky = mix(sky, colM, maskM * 0.78);
      }

      if (uCloudLow > 0.02) {
        vec2 uvL = proj * 1.35 + vec2(uTime * 0.013, uTime * 0.004);
        float nL = fbm5(uvL);
        float threshL = mix(0.74, 0.16, uCloudLow);
        float maskL = smoothstep(threshL, threshL + 0.20, nL) * smoothstep(0.0, 0.05, alt);
        vec3 colL = mix(cloudNightBase * 0.85, cloudDayBase * 0.68, dayWeight);
        colL = mix(colL, vec3(0.32, 0.16, 0.18), sunsetLit * 0.55);
        sky = mix(sky, colL, maskL * 0.92);
      }
    }

    // Soft atmospheric horizon mist
    float mist = exp(-altClamped * 18.0) * (0.14 + uHumidity * 0.20);
    sky = mix(sky, horizonCol * (0.35 + 0.65 * dayWeight), mist * 0.52);

    // 7. Human Scotopic / Mesopic Vision (Purkinje rod-cone shift in Eye mode)
    float photopicY = dot(sky, vec3(0.2126, 0.7152, 0.0722));
    float scotopicY = dot(sky, vec3(0.06, 0.56, 0.38));
    vec3 scotopicCol = vec3(0.84, 0.93, 1.08) * scotopicY;
    float coneFactor = smoothstep(0.008, 0.16, photopicY);
    float humanVisionStrength = (1.0 - uExposureBoost) * (1.0 - dayWeight);
    sky = mix(sky, mix(scotopicCol, sky, coneFactor), humanVisionStrength * 0.72);

    // ACES Filmic tone-mapping (preserves deep dark-adapted night blacks without lifted toe)
    sky = acesTonemap(sky);

    gl_FragColor = vec4(sky, 1.0);
  }
`;

const STAR_VERTEX_SHADER = /* glsl */ `
  attribute float aMag;
  attribute vec3 aColor;
  attribute float aPhase;

  varying vec3 vColor;
  varying float vAlpha;

  uniform float uPixelRatio;
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uMoonIllum;
  uniform float uBortle;
  uniform float uLightGlow[72];
  uniform float uCloudLow;
  uniform float uCloudMid;
  uniform float uCloudHigh;
  uniform float uExposureBoost;

  ${SHARED_NOISE_GLSL}

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 dir = normalize(worldPos.xyz);

    if (dir.y < 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vAlpha = 0.0;
      return;
    }

    vec4 mvPos = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPos;

    float alt = dir.y;
    float airmass = 1.0 / max(0.09, alt + 0.025 * exp(-11.0 * alt));

    // Base dark-sky limiting magnitude from Bortle class + Eye/Photo exposure
    float baseLimMag = mix(6.8, 3.3, clamp((uBortle - 1.0) / 8.0, 0.0, 1.0)) + uExposureBoost * 1.1;

    // 1. Atmospheric extinction near horizon
    float extLoss = 0.22 * (airmass - 1.0);

    // 2. Directional solar twilight washout (western twilight washes out faster than east)
    float sunAlt = uSunDir.y;
    float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
    float twilightBase = smoothstep(-0.28, -0.02, sunAlt) * 7.5 + smoothstep(-0.02, 0.14, sunAlt) * 6.0;
    float twilightDirLoss = twilightBase * (0.65 + 0.55 * pow(sunDot, 1.5));

    // 3. Physical Lunar Interference (near-moon glare + dome-wide moonlight scatter)
    float moonAbove = smoothstep(-0.03, 0.08, uMoonDir.y);
    float moonBrightness = pow(clamp(uMoonIllum, 0.0, 1.0), 2.35);
    float moonCos = clamp(dot(dir, normalize(uMoonDir)), -1.0, 1.0);
    float moonRho = acos(moonCos);
    float moonGlareMagLoss =
      (exp(-moonRho * 4.5) * 3.6 + exp(-moonRho * 15.0) * 3.0 + 1.65 * (0.45 + 0.15 * min(airmass, 4.0))) *
      moonBrightness *
      moonAbove;

    // 4. Directional Light Pollution Dome loss near horizon (washes out stars in lower 0-30 deg toward cities)
    float az = atan(dir.x, -dir.z);
    float azNorm = fract(az / 6.28318530718);
    float dirGlow = sampleLightGlow(azNorm, uLightGlow);
    float lpDomeLoss = dirGlow * exp(-alt * 3.0) * 3.8 + max(0.0, dirGlow - 0.35) * 1.15 * exp(-alt * 1.4);

    float localLimMag = baseLimMag - extLoss - twilightDirLoss - moonGlareMagLoss - lpDomeLoss;

    // Smooth magnitude visibility curve around localLimMag
    float magMargin = localLimMag - aMag;
    float visFromMag = smoothstep(-0.4, 2.2, magMargin);

    // 5. Local 3-Layer Procedural Cloud Occlusion (matching Sky Dome cloud positions)
    vec2 proj = dir.xz / (alt + 0.13);
    float blockH = evalCloudLayerMask(proj, uCloudHigh, 1.4 * 0.95, vec2(uTime * 0.004, uTime * 0.0015), 0.24, 0.78, 0.26) * 0.55;
    float blockM = evalCloudLayerMask(proj, uCloudMid, 0.95 * 1.25, vec2(uTime * 0.008, -uTime * 0.003), 0.20, 0.76, 0.22) * 0.80;
    float blockL = evalCloudLayerMask(proj, uCloudLow, 1.35, vec2(uTime * 0.013, uTime * 0.004), 0.16, 0.74, 0.20) * 0.95;
    float cloudTransmittance = clamp((1.0 - blockH) * (1.0 - blockM) * (1.0 - blockL), 0.0, 1.0);

    // Airmass-dependent atmospheric scintillation (calm near zenith, stronger near horizon)
    float scintAmp = clamp((airmass - 1.0) * 0.065, 0.015, 0.24);
    float twinkle = 1.0 - scintAmp * (0.5 - 0.5 * sin(uTime * (2.4 + airmass * 0.4) + aPhase));

    // Perceived brightness hierarchy + retinal cone color threshold (faint stars look silvery-white)
    float brightness = clamp((6.6 - aMag) / 8.0, 0.06, 1.40);
    float perceived = pow(brightness, 1.35);
    float coneColor = mix(smoothstep(3.2, 0.6, aMag), 1.0, uExposureBoost);

    vColor = mix(vec3(0.90, 0.94, 1.0), aColor, coneColor);
    vAlpha = clamp(visFromMag * cloudTransmittance * twinkle * (0.36 + 0.64 * perceived), 0.0, 1.0);

    float size = mix(1.05, 6.2, pow(brightness, 1.65)) * uPixelRatio;
    gl_PointSize = vAlpha < 0.02 ? 0.0 : clamp(size, 1.0, 11.5);
  }
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.015) discard;
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;
    float core = exp(-d * d * 34.0);
    float halo = exp(-d * d * 8.0) * 0.28;
    gl_FragColor = vec4(vColor, (core + halo) * vAlpha);
  }
`;

const CONSTELLATION_VERTEX_SHADER = /* glsl */ `
  uniform float uOpacity;
  varying float vAlpha;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 dir = normalize(worldPos.xyz);
    vAlpha = uOpacity * smoothstep(-0.01, 0.07, dir.y);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const CONSTELLATION_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    if (vAlpha < 0.01) discard;
    gl_FragColor = vec4(uColor, vAlpha);
  }
`;

const GROUND_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GROUND_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uFogColor;
  uniform vec3 uMoonDir;
  uniform float uMoonIllum;
  uniform float uNight;
  uniform float uBortle;
  uniform float uHasBuildings;
  varying vec3 vWorldPos;

  ${SHARED_NOISE_GLSL}

  void main() {
    float dist = length(vWorldPos.xz);
    float g1 = fbm3(vWorldPos.xz * 0.075);
    float g2 = fbm3(vWorldPos.xz * 0.45);
    float micro = 0.80 + 0.26 * g1 + 0.12 * g2;

    float urbanBlend = clamp(max(uHasBuildings, (uBortle - 3.5) / 5.5), 0.0, 1.0);
    vec3 ruralNight = vec3(0.005, 0.007, 0.006);
    vec3 urbanNight = vec3(0.009, 0.011, 0.015);
    vec3 ruralDay = vec3(0.055, 0.075, 0.042);
    vec3 urbanDay = vec3(0.075, 0.078, 0.085);

    vec3 baseNight = mix(ruralNight, urbanNight, urbanBlend);
    vec3 baseDay = mix(ruralDay, urbanDay, urbanBlend);
    vec3 col = mix(baseDay, baseNight, uNight) * micro;

    // Subtle moonlight & urban skyglow spill onto the ground plane
    float moonAbove = smoothstep(-0.02, 0.12, uMoonDir.y);
    float moonLight = pow(clamp(uMoonIllum, 0.0, 1.0), 2.2) * moonAbove * 0.020 * uNight;
    float skySpill = clamp((uBortle - 2.0) / 7.0, 0.0, 1.0) * 0.012 * uNight;
    col += vec3(0.012, 0.016, 0.026) * moonLight + vec3(0.016, 0.014, 0.012) * skySpill;

    float fog = smoothstep(50.0, 560.0, dist);
    col = mix(col, uFogColor, fog * 0.88);
    gl_FragColor = vec4(acesTonemap(col), 1.0);
  }
`;

const ROAD_VERTEX_SHADER = /* glsl */ `
  attribute vec2 aUv;
  attribute float aMajor;
  varying vec3 vWorldPos;
  varying vec2 vUv;
  varying float vMajor;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vUv = aUv;
    vMajor = aMajor;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ROAD_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uFogColor;
  uniform float uNight;
  uniform float uBortle;
  varying vec3 vWorldPos;
  varying vec2 vUv;
  varying float vMajor;

  ${SHARED_NOISE_GLSL}

  void main() {
    float dist = length(vWorldPos.xz);
    float grain = 0.88 + 0.24 * noise2(vWorldPos.xz * 0.6);

    // Dark asphalt center + slightly lighter concrete curb edges
    float edgeMask = smoothstep(0.0, 0.11, vUv.y) * smoothstep(1.0, 0.89, vUv.y);
    vec3 asphalt = mix(vec3(0.068, 0.072, 0.080), vec3(0.0055, 0.0065, 0.0095), uNight) * grain;
    vec3 curb = mix(vec3(0.11, 0.115, 0.125), vec3(0.012, 0.013, 0.017), uNight);
    vec3 col = mix(curb, asphalt, edgeMask);

    // Subtle dashed lane divider on major roads
    float centerDist = abs(vUv.y - 0.5);
    float dash = step(0.58, fract(vUv.x / 11.0));
    float centerLine = step(centerDist, 0.026) * dash * vMajor;
    col = mix(col, mix(vec3(0.28, 0.28, 0.24), vec3(0.028, 0.028, 0.025), uNight), centerLine * 0.55);

    // Periodic streetlight pools along real streets at night
    float lampSpacing = mix(38.0, 28.0, vMajor);
    float phase = abs(fract(vUv.x / lampSpacing) - 0.5) * 2.0;
    float lateral = 1.0 - smoothstep(0.1, 0.95, abs(vUv.y - 0.5) * 2.0);
    float pool = exp(-phase * phase * 4.5) * (0.45 + 0.55 * lateral);
    float lampPower = clamp((uBortle - 2.0) / 5.5, 0.18, 1.0) * uNight;
    float distFade = 1.0 - smoothstep(120.0, 460.0, dist);
    vec3 lampTint = mix(vec3(0.95, 0.68, 0.36), vec3(0.86, 0.88, 0.98), vMajor * 0.55);
    col += lampTint * pool * lampPower * distFade * (0.045 + 0.045 * vMajor);

    float fog = smoothstep(55.0, 560.0, dist);
    col = mix(col, uFogColor, fog * 0.88);
    gl_FragColor = vec4(acesTonemap(col), 1.0);
  }
`;

const TERRAIN_VERTEX_SHADER = /* glsl */ `
  attribute float aElevFrac;
  varying vec3 vWorldPos;
  varying float vElevFrac;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vElevFrac = aElevFrac;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const TERRAIN_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uBaseColor;
  uniform vec3 uFogColor;
  uniform float uNight;
  varying vec3 vWorldPos;
  varying float vElevFrac;

  ${SHARED_NOISE_GLSL}

  void main() {
    // Subtle atmospheric haze pooling in valleys near the horizon while keeping the ridge crest crisp
    float ridgeMist = (1.0 - smoothstep(0.15, 0.92, vElevFrac)) * mix(0.45, 0.18, uNight);
    vec3 col = mix(uBaseColor, uFogColor * mix(0.85, 0.42, uNight), ridgeMist);
    gl_FragColor = vec4(acesTonemap(col), 1.0);
  }
`;

const BUILDING_VERTEX_SHADER = /* glsl */ `
  attribute vec2 aUv;
  attribute float aRoof;
  attribute float aSeed;
  attribute float aHeight;
  attribute float aKind;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  varying float vRoof;
  varying float vSeed;
  varying float vHeight;
  varying float vKind;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vUv = aUv;
    vRoof = aRoof;
    vSeed = aSeed;
    vHeight = aHeight;
    vKind = aKind;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BUILDING_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uBaseColor;
  uniform vec3 uFogColor;
  uniform vec3 uRimColor;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uMoonIllum;
  uniform float uNight;
  uniform float uBortle;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  varying float vRoof;
  varying float vSeed;
  varying float vHeight;
  varying float vKind;

  ${SHARED_NOISE_GLSL}

  float bhash(vec2 p) {
    p = fract(p * vec2(233.34, 851.73));
    p += dot(p, p + 23.45);
    return fract(p.x * p.y);
  }

  void main() {
    vec3 n = normalize(vNormal);
    float dist = length(vWorldPos.xz);
    float seedVar = bhash(vec2(vSeed, 1.7));

    // Archetype material tint: 0=house, 1=apartments, 2=commercial, 3=industrial
    vec3 archTint = vec3(1.0);
    if (vKind < 0.5) archTint = mix(vec3(1.06, 0.96, 0.88), vec3(0.88, 0.84, 0.80), seedVar);
    else if (vKind < 1.5) archTint = mix(vec3(0.92, 0.94, 0.98), vec3(1.02, 0.98, 0.94), seedVar);
    else if (vKind < 2.5) archTint = mix(vec3(0.84, 0.90, 1.02), vec3(0.95, 0.96, 1.00), seedVar);
    else archTint = vec3(0.76, 0.80, 0.86);

    // Directional sky/sun/moon shading so volumes read clearly instead of flat boxes
    vec2 sunH = normalize(uSunDir.xz + vec2(1e-4));
    vec2 moonH = normalize(uMoonDir.xz + vec2(1e-4));
    float sunFacing = 0.72 + 0.28 * max(0.0, dot(normalize(n.xz + vec2(1e-4)), sunH));
    float moonAbove = smoothstep(-0.02, 0.12, uMoonDir.y);
    float moonFacing = 1.0 + 0.25 * max(0.0, dot(normalize(n.xz + vec2(1e-4)), moonH)) * moonAbove * uMoonIllum;
    float faceShade = mix(sunFacing, 0.84 * moonFacing, uNight);

    vec3 col = uBaseColor * archTint * faceShade;

    if (vRoof > 0.5) {
      // Roofs: flat (1.x), pitched tiles (2.x), rooftop mechanical box (3.x)
      if (vRoof > 2.5) {
        col *= 0.72;
      } else if (vRoof > 1.5) {
        float slopeShade = 0.88 + 0.24 * max(0.0, n.y);
        col *= vec3(0.92, 0.86, 0.84) * slopeShade;
      } else {
        col *= 1.06;
        // Subtle red aviation obstruction beacon on tall towers at night
        if (vHeight >= 45.0 && uNight > 0.2) {
          float beacon = smoothstep(0.96, 1.0, bhash(floor(vWorldPos.xz * 0.25) + vSeed));
          col += vec3(0.85, 0.08, 0.06) * beacon * uNight * 0.35;
        }
      }
    } else {
      // Ground-contact AO anchors buildings firmly onto the road/ground plane
      float groundAo = mix(0.42, 1.0, smoothstep(0.0, 2.8, vUv.y));
      col *= groundAo;

      // Archetype-specific architectural bays & floor heights
      float bayW = vKind < 0.5 ? 2.6 : (vKind < 1.5 ? 3.2 : (vKind < 2.5 ? 2.2 : 4.2));
      float floorH = vKind < 0.5 ? 3.0 : (vKind < 1.5 ? 3.1 : (vKind < 2.5 ? 3.6 : 4.5));

      vec2 gridUv = vec2(vUv.x / bayW, vUv.y / floorH);
      vec2 cell = floor(gridUv);
      vec2 f = fract(gridUv);
      vec2 fw = fwidth(gridUv) * 1.4;

      // Subtle architectural spandrel / slab band between floors
      float slab = 1.0 - smoothstep(0.0, 0.10, f.y);
      col *= (1.0 - slab * 0.24);

      float pane = 0.0;
      float balconyShadow = 1.0;

      if (vKind < 0.5) {
        // Detached houses: modest rectangular windows with dark frames
        pane =
          smoothstep(0.26 - fw.x, 0.26 + fw.x, f.x) * (1.0 - smoothstep(0.74 - fw.x, 0.74 + fw.x, f.x)) *
          smoothstep(0.36 - fw.y, 0.36 + fw.y, f.y) * (1.0 - smoothstep(0.76 - fw.y, 0.76 + fw.y, f.y));
      } else if (vKind < 1.5) {
        // Apartments: sliding balcony doors + vertical center mullion + lower balcony parapet
        float outer =
          smoothstep(0.16 - fw.x, 0.16 + fw.x, f.x) * (1.0 - smoothstep(0.84 - fw.x, 0.84 + fw.x, f.x)) *
          smoothstep(0.38 - fw.y, 0.38 + fw.y, f.y) * (1.0 - smoothstep(0.86 - fw.y, 0.86 + fw.y, f.y));
        float mullion = 1.0 - smoothstep(0.0, 0.035 + fw.x, abs(f.x - 0.5));
        pane = outer * (1.0 - mullion * 0.85);
        balconyShadow = mix(0.68, 1.0, smoothstep(0.12, 0.38, f.y));
        col *= balconyShadow;
      } else if (vKind < 2.5) {
        // Commercial curtain wall: tall narrow bays with thin dark mullions
        pane =
          smoothstep(0.11 - fw.x, 0.11 + fw.x, f.x) * (1.0 - smoothstep(0.89 - fw.x, 0.89 + fw.x, f.x)) *
          smoothstep(0.24 - fw.y, 0.24 + fw.y, f.y) * (1.0 - smoothstep(0.88 - fw.y, 0.88 + fw.y, f.y));
      } else {
        // Industrial: high narrow clerestory strip
        pane =
          smoothstep(0.15 - fw.x, 0.15 + fw.x, f.x) * (1.0 - smoothstep(0.85 - fw.x, 0.85 + fw.x, f.x)) *
          smoothstep(0.68 - fw.y, 0.68 + fw.y, f.y) * (1.0 - smoothstep(0.88 - fw.y, 0.88 + fw.y, f.y));
      }

      float isGroundFloor = 1.0 - step(floorH, vUv.y);
      float belowRoof = step(vUv.y, vHeight - 0.85) * step(1.2, vUv.y + isGroundFloor * 1.2);
      pane *= belowRoof;

      float rnd = bhash(cell + vec2(vSeed * 0.137, vSeed * 0.071));
      float baseOcc = vKind < 0.5 ? 0.16 : (vKind < 1.5 ? 0.22 : (vKind < 2.5 ? 0.28 : 0.08));
      float litFrac = uNight * (baseOcc + 0.12 * clamp((uBortle - 3.0) / 6.0, 0.0, 1.0));
      if (vKind > 1.5 && vKind < 2.5 && isGroundFloor > 0.5) {
        litFrac = max(litFrac, uNight * 0.52); // lit ground-floor shops
      }
      float lit = step(1.0 - litFrac, rnd) * pane;

      // Color temperature by building type (2700K warm home -> 4500K office)
      float tempRnd = bhash(cell * 1.7 + vSeed);
      vec3 homeWarm = mix(vec3(1.0, 0.70, 0.40), vec3(0.96, 0.84, 0.66), tempRnd);
      vec3 officeCool = mix(vec3(0.84, 0.90, 1.0), vec3(1.0, 0.86, 0.68), step(0.75, tempRnd));
      vec3 winCol = vKind < 1.5 ? homeWarm : officeCool;
      if (vKind > 1.5 && vKind < 2.5 && isGroundFloor > 0.5) winCol = vec3(1.0, 0.82, 0.58);

      // Curtain / blind occlusion variation inside lit rooms
      float curtain = 0.45 + 0.55 * bhash(cell + 3.1);
      float interiorGrad = 0.65 + 0.35 * f.y;
      float windowFade = 1.0 - smoothstep(140.0, 460.0, dist);

      // Unlit glass reflects sky/horizon subtly
      col = mix(col, uFogColor * 0.65 + uRimColor * 0.18, pane * (1.0 - lit) * 0.42);
      col += winCol * lit * curtain * interiorGrad * uNight * (0.10 + 0.34 * windowFade);
      col += winCol * litFrac * 0.025 * (1.0 - windowFade) * uNight;

      // Restrained street-level sodium bounce on lower facade
      float bounce = exp(-vUv.y / 6.5) * uNight * (0.015 + 0.030 * clamp((uBortle - 3.0) / 6.0, 0.0, 1.0));
      col += vec3(0.88, 0.56, 0.30) * bounce * groundAo;

      // Roof-edge rim catching the sky
      float rim = smoothstep(vHeight - 0.7, vHeight - 0.04, vUv.y);
      col += uRimColor * rim * 0.38;
    }

    // Aerial perspective fog into unified horizon color + ACES tone mapping
    float fog = smoothstep(45.0, 560.0, dist);
    col = mix(col, uFogColor, fog * 0.78);
    gl_FragColor = vec4(acesTonemap(col), 1.0);
  }
`;

function bvToRgb(bv: number): [number, number, number] {
  if (bv < 0.0) return [0.72, 0.84, 1.0];
  if (bv < 0.4) return [0.92, 0.95, 1.0];
  if (bv < 0.8) return [1.0, 0.95, 0.84];
  if (bv < 1.3) return [1.0, 0.82, 0.62];
  return [1.0, 0.66, 0.48];
}

function buildStarfieldGeometry(bgCount = 5600): THREE.BufferGeometry {
  const galacticCount = Math.round(bgCount * 0.55);
  const total = BRIGHT_STARS.length + bgCount;
  const positions = new Float32Array(total * 3);
  const mags = new Float32Array(total);
  const colors = new Float32Array(total * 3);
  const phases = new Float32Array(total);

  const R = 680;

  // Named catalog stars in exact J2000 Equatorial right-handed frame
  BRIGHT_STARS.forEach((s, i) => {
    const [x, y, z] = raDecToEquatorialUnit(s.raHours, s.decDeg);
    positions[i * 3] = x * R;
    positions[i * 3 + 1] = y * R;
    positions[i * 3 + 2] = z * R;
    mags[i] = s.mag;
    const rgb = bvToRgb(s.bv);
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
    phases[i] = i * 1.37;
  });

  // Deterministic PRNG for realistic field + dense Galactic star clouds
  let seed = 42197;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const randGauss = () => {
    const u1 = Math.max(1e-6, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  for (let j = 0; j < bgCount; j++) {
    const idx = BRIGHT_STARS.length + j;
    let eq: [number, number, number];
    let mag: number;
    let bv: number;

    if (j < galacticCount) {
      // Cluster along Galactic plane, denser near Galactic Center (l ~ 0 deg)
      const nearCore = rand() < 0.42;
      const lDeg = nearCore ? randGauss() * 28 : rand() * 360 - 180;
      const bDeg = Math.max(-40, Math.min(40, randGauss() * (nearCore ? 6.5 : 8.5)));
      eq = galacticToEquatorialUnit(lDeg, bDeg);
      mag = 3.5 + Math.pow(rand(), 0.55) * 3.1;
      bv = nearCore ? 0.3 + rand() * 1.1 : -0.1 + rand() * 1.3;
    } else {
      const raHours = rand() * 24;
      const decDeg = (Math.asin(rand() * 2 - 1) * 180) / Math.PI;
      eq = raDecToEquatorialUnit(raHours, decDeg);
      mag = 2.9 + Math.pow(rand(), 0.68) * 3.4;
      bv = -0.2 + rand() * 1.6;
    }

    positions[idx * 3] = eq[0] * R;
    positions[idx * 3 + 1] = eq[1] * R;
    positions[idx * 3 + 2] = eq[2] * R;
    mags[idx] = mag;
    const rgb = bvToRgb(bv);
    colors[idx * 3] = rgb[0];
    colors[idx * 3 + 1] = rgb[1];
    colors[idx * 3 + 2] = rgb[2];
    phases[idx] = rand() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aMag', new THREE.BufferAttribute(mags, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  return geo;
}

function buildConstellationGeometry(): THREE.BufferGeometry {
  const R = 668;
  const positions: number[] = [];
  for (const c of CONSTELLATIONS) {
    for (const [a, b] of c.lines) {
      const sa = c.stars[a];
      const sb = c.stars[b];
      if (!sa || !sb) continue;
      const pa = raDecToEquatorialUnit(sa[0], sa[1]);
      const pb = raDecToEquatorialUnit(sb[0], sb[1]);
      positions.push(pa[0] * R, pa[1] * R, pa[2] * R, pb[0] * R, pb[1] * R, pb[2] * R);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

const CONSTELLATION_CENTROIDS = CONSTELLATIONS.map((c) => ({ id: c.id, name: c.name, ...constellationCentroid(c) }));

function detectLowPowerDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const cores = navigator.hardwareConcurrency ?? 8;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  return coarse || cores <= 4 || mem <= 4;
}

function buildTerrainGeometry(terrain: TerrainProfile): THREE.BufferGeometry {
  const bins = terrain.horizonAnglesRad.length || 120;
  const radius = 600;
  const bottomY = -100;
  const positions: number[] = [];
  const elevFracs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= bins; i++) {
    const binIdx = i % bins;
    const az = (binIdx / bins) * Math.PI * 2;
    const elevAngle = terrain.horizonAnglesRad[binIdx] ?? 0;
    const topY = Math.tan(Math.max(0, elevAngle)) * radius;

    const x = radius * Math.sin(az);
    const z = -radius * Math.cos(az);

    positions.push(x, topY, z);
    elevFracs.push(1.0);
    positions.push(x, bottomY, z);
    elevFracs.push(0.0);
  }

  for (let i = 0; i < bins; i++) {
    const topA = i * 2;
    const botA = i * 2 + 1;
    const topB = (i + 1) * 2;
    const botB = (i + 1) * 2 + 1;

    indices.push(topA, botA, topB);
    indices.push(topB, botA, botB);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aElevFrac', new THREE.Float32BufferAttribute(elevFracs, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const BUILDING_KIND_NUM: Record<BuildingFootprint['kind'], number> = {
  house: 0,
  apartments: 1,
  commercial: 2,
  industrial: 3
};

function buildBuildingsGeometry(buildings: BuildingFootprint[]): THREE.BufferGeometry {
  if (buildings.length === 0) {
    return new THREE.BufferGeometry();
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const roofs: number[] = [];
  const seeds: number[] = [];
  const heights: number[] = [];
  const kinds: number[] = [];
  const baseY = -2.0;

  for (const b of buildings) {
    const pts = b.polygonLocalXZ;
    const n = pts.length;
    if (n < 3) continue;
    const topY = baseY + b.heightM;
    const h = b.heightM;
    const seed = (b.id % 9973) + 0.5;
    const kindNum = BUILDING_KIND_NUM[b.kind] ?? 0;
    let perim = 0;

    let sumX = 0;
    let sumZ = 0;
    for (const [px, pz] of pts) {
      sumX += px;
      sumZ += pz;
    }
    const cx = sumX / n;
    const cz = sumZ / n;

    const push = (x: number, y: number, z: number, u: number, v: number, roof: number) => {
      positions.push(x, y, z);
      uvs.push(u, v);
      roofs.push(roof);
      seeds.push(seed);
      heights.push(h);
      kinds.push(kindNum);
    };

    // Facade walls
    for (let i = 0; i < n; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[(i + 1) % n];
      const len = Math.hypot(x2 - x1, z2 - z1);
      const u1 = perim;
      const u2 = perim + len;
      perim = u2;
      push(x1, baseY, z1, u1, 0, 0);
      push(x2, baseY, z2, u2, 0, 0);
      push(x2, topY, z2, u2, h, 0);
      push(x1, baseY, z1, u1, 0, 0);
      push(x2, topY, z2, u2, h, 0);
      push(x1, topY, z1, u1, h, 0);
    }

    if (b.roofShape === 'pitched') {
      // Hipped/pitched residential roof peaking at centroid
      const peakY = topY + Math.min(2.4, Math.max(1.2, h * 0.22));
      for (let i = 0; i < n; i++) {
        const [x1, z1] = pts[i];
        const [x2, z2] = pts[(i + 1) % n];
        push(x1, topY, z1, 0, h, 2);
        push(x2, topY, z2, 0, h, 2);
        push(cx, peakY, cz, 0, peakY - baseY, 2);
      }
    } else {
      // Flat roof slab
      const [x0, z0] = pts[0];
      for (let i = 1; i < n - 1; i++) {
        const [xa, za] = pts[i];
        const [xb, zb] = pts[i + 1];
        push(x0, topY, z0, 0, h, 1);
        push(xa, topY, za, 0, h, 1);
        push(xb, topY, zb, 0, h, 1);
      }

      // Rooftop mechanical / elevator penthouse on taller flat-roof buildings
      if (h >= 11 && n <= 12) {
        const shrink = 0.32;
        const mechH = 2.0 + ((b.id % 17) / 17) * 1.8;
        const mechTopY = topY + mechH;
        const mPts = pts.map(([px, pz]): [number, number] => [
          cx + (px - cx) * shrink,
          cz + (pz - cz) * shrink
        ]);
        for (let i = 0; i < n; i++) {
          const [x1, z1] = mPts[i];
          const [x2, z2] = mPts[(i + 1) % n];
          push(x1, topY, z1, 0, h, 3);
          push(x2, topY, z2, 0, h, 3);
          push(x2, mechTopY, z2, 0, h + mechH, 3);
          push(x1, topY, z1, 0, h, 3);
          push(x2, mechTopY, z2, 0, h + mechH, 3);
          push(x1, mechTopY, z1, 0, h + mechH, 3);
        }
        const [mx0, mz0] = mPts[0];
        for (let i = 1; i < n - 1; i++) {
          const [mxa, mza] = mPts[i];
          const [mxb, mzb] = mPts[i + 1];
          push(mx0, mechTopY, mz0, 0, h + mechH, 3);
          push(mxa, mechTopY, mza, 0, h + mechH, 3);
          push(mxb, mechTopY, mzb, 0, h + mechH, 3);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aUv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aRoof', new THREE.Float32BufferAttribute(roofs, 1));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geo.computeVertexNormals();
  return geo;
}

function buildRoadsGeometry(roads: RoadSegment[]): THREE.BufferGeometry {
  if (roads.length === 0) {
    return new THREE.BufferGeometry();
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const majors: number[] = [];
  const roadY = -1.94;

  for (const r of roads) {
    const pts = r.pointsXZ;
    if (pts.length < 2) continue;
    const halfW = r.widthM * 0.5;
    const major = r.isMajor ? 1 : 0;
    let distAlong = 0;

    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.5) continue;

      const nx = (-dz / segLen) * halfW;
      const nz = (dx / segLen) * halfW;
      const u1 = distAlong;
      const u2 = distAlong + segLen;
      distAlong = u2;

      const push = (x: number, z: number, u: number, v: number) => {
        positions.push(x, roadY, z);
        uvs.push(u, v);
        majors.push(major);
      };

      push(x1 - nx, z1 - nz, u1, 0);
      push(x1 + nx, z1 + nz, u1, 1);
      push(x2 + nx, z2 + nz, u2, 1);

      push(x1 - nx, z1 - nz, u1, 0);
      push(x2 + nx, z2 + nz, u2, 1);
      push(x2 - nx, z2 - nz, u2, 0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aUv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMajor', new THREE.Float32BufferAttribute(majors, 1));
  return geo;
}

export const SkyCanvas: React.FC<SkyCanvasProps> = ({
  lat,
  weather,
  celestial,
  lightPollution,
  terrain,
  buildings,
  roads = [],
  showBuildings,
  showLabels,
  showConstellations,
  cinema,
  autoPan,
  targetMarker,
  viewMode,
  cameraTarget,
  onViewChange
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [hudView, setHudView] = useState({ azimuthDeg: 180, altitudeDeg: 18, fovDeg: 68 });

  const propsRef = useRef({
    lat,
    weather,
    celestial,
    lightPollution,
    terrain,
    showLabels,
    showConstellations,
    cinema,
    autoPan,
    targetMarker,
    viewMode,
    onViewChange
  });
  propsRef.current = {
    lat,
    weather,
    celestial,
    lightPollution,
    terrain,
    showLabels,
    showConstellations,
    cinema,
    autoPan,
    targetMarker,
    viewMode,
    onViewChange
  };

  const camStateRef = useRef({
    azDeg: 215,
    altDeg: 18,
    fovDeg: 68,
    targetAzDeg: 215,
    targetAltDeg: 18,
    targetFovDeg: 68,
    dragging: false,
    lastX: 0,
    lastY: 0
  });

  const terrainMeshRef = useRef<THREE.Mesh | null>(null);
  const buildingsMeshRef = useRef<THREE.Mesh | null>(null);
  const roadsMeshRef = useRef<THREE.Mesh | null>(null);
  const hasBuildingsRef = useRef<number>(buildings.length > 0 ? 1 : 0);
  hasBuildingsRef.current = showBuildings && buildings.length > 0 ? 1 : 0;

  useEffect(() => {
    if (!cameraTarget) return;
    const st = camStateRef.current;
    st.targetAzDeg = cameraTarget.azimuthDeg;
    st.targetAltDeg = Math.max(-6, Math.min(86, cameraTarget.altitudeDeg));
    if (cameraTarget.fovDeg) {
      st.targetFovDeg = Math.max(35, Math.min(102, cameraTarget.fovDeg));
    }
  }, [cameraTarget]);

  useEffect(() => {
    const mesh = terrainMeshRef.current;
    if (!mesh) return;
    const oldGeo = mesh.geometry;
    mesh.geometry = buildTerrainGeometry(terrain);
    oldGeo.dispose();
  }, [terrain]);

  useEffect(() => {
    const mesh = buildingsMeshRef.current;
    if (!mesh) return;
    const oldGeo = mesh.geometry;
    mesh.geometry = buildBuildingsGeometry(buildings);
    mesh.visible = showBuildings && buildings.length > 0;
    oldGeo.dispose();
  }, [buildings, showBuildings]);

  useEffect(() => {
    const mesh = roadsMeshRef.current;
    if (!mesh) return;
    const oldGeo = mesh.geometry;
    mesh.geometry = buildRoadsGeometry(roads);
    mesh.visible = showBuildings && roads.length > 0;
    oldGeo.dispose();
  }, [roads, showBuildings]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      68,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.5,
      1600
    );

    const lowPower = detectLowPowerDevice();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2);
    const renderer = new THREE.WebGLRenderer({
      antialias: !lowPower,
      powerPreference: lowPower ? 'default' : 'high-performance'
    });
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);

    const sharedLightGlow = new Array(72).fill(0);

    // 1. Sky Dome
    const skyUniforms = {
      uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
      uMoonDir: { value: new THREE.Vector3(0, 0.5, 1) },
      uMoonIllum: { value: 0.5 },
      uHorToEq: { value: new THREE.Matrix3() },
      uGalCoreEq: { value: new THREE.Vector3(...GALACTIC_BASIS_EQ.core) },
      uGalEastEq: { value: new THREE.Vector3(...GALACTIC_BASIS_EQ.east) },
      uGalPoleEq: { value: new THREE.Vector3(...GALACTIC_BASIS_EQ.pole) },
      uCloudLow: { value: 0.1 },
      uCloudMid: { value: 0.2 },
      uCloudHigh: { value: 0.3 },
      uHumidity: { value: 0.5 },
      uBortle: { value: 4.0 },
      uLightGlow: { value: sharedLightGlow },
      uExposureBoost: { value: 0.0 },
      uTime: { value: 0 }
    };

    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false
    });
    const skyDome = new THREE.Mesh(
      lowPower ? new THREE.SphereGeometry(750, 48, 32) : new THREE.SphereGeometry(750, 64, 48),
      skyMat
    );
    scene.add(skyDome);

    // 2. Starfield
    const starUniforms = {
      uPixelRatio: { value: pixelRatio },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
      uMoonDir: { value: new THREE.Vector3(0, 0.5, 1) },
      uMoonIllum: { value: 0.5 },
      uBortle: { value: 4.0 },
      uLightGlow: { value: sharedLightGlow },
      uCloudLow: { value: 0.1 },
      uCloudMid: { value: 0.2 },
      uCloudHigh: { value: 0.3 },
      uExposureBoost: { value: 0.0 }
    };
    const starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      uniforms: starUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const starGeo = buildStarfieldGeometry(lowPower ? 3400 : 5600);
    const starPoints = new THREE.Points(starGeo, starMat);

    // Stars + constellation figures share ONE J2000 celestial group rotated by eqToHorMat4
    const celestialGroup = new THREE.Group();
    celestialGroup.add(starPoints);

    const constellationMat = new THREE.ShaderMaterial({
      vertexShader: CONSTELLATION_VERTEX_SHADER,
      fragmentShader: CONSTELLATION_FRAGMENT_SHADER,
      uniforms: {
        uOpacity: { value: 0 },
        uColor: { value: new THREE.Color(0.55, 0.78, 1.0) }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const constellationGeo = buildConstellationGeometry();
    const constellationLines = new THREE.LineSegments(constellationGeo, constellationMat);
    celestialGroup.add(constellationLines);
    scene.add(celestialGroup);

    // 3. Moon Sprite
    const moonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uPhaseAngle: { value: 180 },
        uOpacity: { value: 1 }
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uPhaseAngle;
        uniform float uOpacity;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float z = sqrt(1.0 - r2);
          vec3 n = vec3(p.x, p.y, z);
          float rad = radians(uPhaseAngle);
          vec3 sun = normalize(vec3(sin(rad), 0.08, -cos(rad)));
          float lit = smoothstep(-0.08, 0.14, dot(n, sun));
          float mare = 0.85 + 0.15 * sin(p.x * 7.0 + p.y * 5.0) * cos(p.y * 9.0 - p.x * 3.0);
          vec3 col = mix(vec3(0.06, 0.08, 0.13), vec3(0.96, 0.94, 0.88) * mare, lit);
          float edge = smoothstep(1.0, 0.88, r2);
          gl_FragColor = vec4(col, edge * uOpacity);
        }
      `
    });
    const moonMesh = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), moonMat);
    scene.add(moonMesh);

    // 4. Continuous Ground Plane (eliminates empty void beneath buildings/horizon)
    const groundUniforms = {
      uFogColor: { value: new THREE.Color(0.015, 0.02, 0.035) },
      uMoonDir: { value: new THREE.Vector3(0, 0.5, 1) },
      uMoonIllum: { value: 0.5 },
      uNight: { value: 0 },
      uBortle: { value: 4 },
      uHasBuildings: { value: 0 }
    };
    const groundMat = new THREE.ShaderMaterial({
      vertexShader: GROUND_VERTEX_SHADER,
      fragmentShader: GROUND_FRAGMENT_SHADER,
      uniforms: groundUniforms
    });
    const groundGeo = new THREE.CircleGeometry(605, 72);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.y = -2.0;
    scene.add(groundMesh);

    // 4b. Real OSM Roads & Streetlight Pools
    const roadUniforms = {
      uFogColor: { value: new THREE.Color(0.015, 0.02, 0.035) },
      uNight: { value: 0 },
      uBortle: { value: 4 }
    };
    const roadsMat = new THREE.ShaderMaterial({
      vertexShader: ROAD_VERTEX_SHADER,
      fragmentShader: ROAD_FRAGMENT_SHADER,
      uniforms: roadUniforms,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    const roadsMesh = new THREE.Mesh(buildRoadsGeometry(roads), roadsMat);
    roadsMesh.visible = showBuildings && roads.length > 0;
    roadsMeshRef.current = roadsMesh;
    scene.add(roadsMesh);

    // 4c. Terrain Horizon Ring (shaded ridge + valley mist)
    const terrainUniforms = {
      uBaseColor: { value: new THREE.Color(0.008, 0.012, 0.022) },
      uFogColor: { value: new THREE.Color(0.015, 0.02, 0.035) },
      uNight: { value: 0 }
    };
    const terrainMat = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERTEX_SHADER,
      fragmentShader: TERRAIN_FRAGMENT_SHADER,
      uniforms: terrainUniforms,
      side: THREE.DoubleSide
    });
    const terrainMesh = new THREE.Mesh(buildTerrainGeometry(propsRef.current.terrain), terrainMat);
    terrainMeshRef.current = terrainMesh;
    scene.add(terrainMesh);

    // 5. 3D Building & Structure Silhouettes (architectural archetypes, pitched/mech roofs, AO, ACES)
    const buildingUniforms = {
      uBaseColor: { value: new THREE.Color(0.018, 0.022, 0.032) },
      uFogColor: { value: new THREE.Color(0.015, 0.02, 0.035) },
      uRimColor: { value: new THREE.Color(0.04, 0.06, 0.11) },
      uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
      uMoonDir: { value: new THREE.Vector3(0, 0.5, 1) },
      uMoonIllum: { value: 0.5 },
      uNight: { value: 0 },
      uBortle: { value: 4 }
    };
    const buildingsMat = new THREE.ShaderMaterial({
      vertexShader: BUILDING_VERTEX_SHADER,
      fragmentShader: BUILDING_FRAGMENT_SHADER,
      uniforms: buildingUniforms,
      side: THREE.DoubleSide
    });
    const buildingsMesh = new THREE.Mesh(buildBuildingsGeometry(buildings), buildingsMat);
    buildingsMesh.visible = showBuildings && buildings.length > 0;
    buildingsMeshRef.current = buildingsMesh;
    scene.add(buildingsMesh);

    // Pointer / wheel handlers
    const dom = renderer.domElement;
    dom.style.touchAction = 'none';
    const activePointers = new Map<number, { x: number; y: number }>();
    let pinchStartDist = 0;
    let pinchStartFov = 68;
    const pinchDistance = () => {
      const pts = [...activePointers.values()];
      return pts.length >= 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    };
    const onPointerDown = (e: PointerEvent) => {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const st = camStateRef.current;
      if (activePointers.size === 2) {
        st.dragging = false;
        pinchStartDist = pinchDistance();
        pinchStartFov = st.targetFovDeg;
      } else {
        st.dragging = true;
        st.lastX = e.clientX;
        st.lastY = e.clientY;
      }
      dom.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      const st = camStateRef.current;
      if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size >= 2 && pinchStartDist > 0) {
        const ratio = pinchStartDist / Math.max(1, pinchDistance());
        st.targetFovDeg = Math.max(35, Math.min(102, pinchStartFov * ratio));
        return;
      }
      if (!st.dragging) return;
      const dx = e.clientX - st.lastX;
      const dy = e.clientY - st.lastY;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
      const sensitivity = st.fovDeg / 380;
      st.targetAzDeg -= dx * sensitivity;
      st.targetAltDeg = Math.max(-6, Math.min(86, st.targetAltDeg + dy * sensitivity));
    };
    const onPointerUp = (e: PointerEvent) => {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) pinchStartDist = 0;
      camStateRef.current.dragging = false;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const st = camStateRef.current;
      st.targetFovDeg = Math.max(35, Math.min(102, st.targetFovDeg + e.deltaY * 0.04));
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let frameCount = 0;
    const startMs = performance.now();
    let lastFrameMs = startMs;
    const eqToHorMat4 = new THREE.Matrix4();
    const eqToHorMat3 = new THREE.Matrix3();

    const projectToScreen = (vec: THREE.Vector3, w: number, h: number): { x: number; y: number } | null => {
      const p = vec.clone().project(camera);
      if (p.z > 1 || p.z < -1) return null;
      const x = (p.x * 0.5 + 0.5) * w;
      const y = (-p.y * 0.5 + 0.5) * h;
      if (x < -40 || x > w + 40 || y < -20 || y > h + 20) return null;
      return { x, y };
    };

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const nowMs = performance.now();
      const elapsed = (nowMs - startMs) * 0.001;
      const dt = Math.min(0.1, (nowMs - lastFrameMs) * 0.001);
      lastFrameMs = nowMs;
      const {
        lat: curLat,
        weather: curW,
        celestial: curCel,
        lightPollution: curLP,
        showLabels: curShowLabels,
        showConstellations: curShowConst,
        cinema: curCinema,
        autoPan: curAutoPan,
        targetMarker: curTarget,
        viewMode: curViewMode
      } = propsRef.current;

      const st = camStateRef.current;
      if (curAutoPan && !st.dragging) {
        // ~4 deg/s: a full 360 deg pan in 90 s — smooth for 60 fps screen recordings
        st.targetAzDeg += dt * 4;
      }
      const dAz = ((st.targetAzDeg - st.azDeg + 540) % 360) - 180;
      st.azDeg = ((st.azDeg + dAz * 0.16) % 360 + 360) % 360;
      st.altDeg += (st.targetAltDeg - st.altDeg) * 0.16;
      st.fovDeg += (st.targetFovDeg - st.fovDeg) * 0.16;

      if (Math.abs(camera.fov - st.fovDeg) > 0.02) {
        camera.fov = st.fovDeg;
        camera.updateProjectionMatrix();
      }

      const [lx, ly, lz] = azAltToVec3(st.azDeg, st.altDeg);
      camera.lookAt(lx * 100, ly * 100, lz * 100);

      // Sun & Moon vectors
      const [sx, sy, sz] = azAltToVec3(curCel.sun.azimuthDeg, curCel.sun.altitudeDeg);
      const [mx, my, mz] = azAltToVec3(curCel.moon.azimuthDeg, curCel.moon.altitudeDeg);
      const [gx, gy, gz] = azAltToVec3(curCel.galacticCore.azimuthDeg, curCel.galacticCore.altitudeDeg);

      // Exact proper rotation from J2000 Equatorial -> Horizontal world space (det = +1)
      const basis = computeEquatorialToHorizontalBasis(curLat, curCel.lstDeg);
      eqToHorMat4.makeBasis(
        new THREE.Vector3(...basis.eX),
        new THREE.Vector3(...basis.eY),
        new THREE.Vector3(...basis.eZ)
      );
      celestialGroup.setRotationFromMatrix(eqToHorMat4);

      // Exact inverse (transpose of orthogonal 3x3) transforms world ray -> J2000 Equatorial for Milky Way
      eqToHorMat3.setFromMatrix4(eqToHorMat4).transpose();
      skyUniforms.uHorToEq.value.copy(eqToHorMat3);

      const exposureBoost = curViewMode === 'photo' ? 1.0 : 0.0;

      // Update shared uniforms for both Sky Dome & Starfield
      skyUniforms.uSunDir.value.set(sx, sy, sz);
      skyUniforms.uMoonDir.value.set(mx, my, mz);
      skyUniforms.uMoonIllum.value = curCel.moon.illumination;
      skyUniforms.uCloudLow.value = curW.cloudLow / 100;
      skyUniforms.uCloudMid.value = curW.cloudMid / 100;
      skyUniforms.uCloudHigh.value = curW.cloudHigh / 100;
      skyUniforms.uHumidity.value = curW.humidity / 100;
      skyUniforms.uBortle.value = curLP.bortle;
      skyUniforms.uExposureBoost.value = exposureBoost;
      skyUniforms.uTime.value = elapsed;

      starUniforms.uSunDir.value.set(sx, sy, sz);
      starUniforms.uMoonDir.value.set(mx, my, mz);
      starUniforms.uMoonIllum.value = curCel.moon.illumination;
      starUniforms.uCloudLow.value = curW.cloudLow / 100;
      starUniforms.uCloudMid.value = curW.cloudMid / 100;
      starUniforms.uCloudHigh.value = curW.cloudHigh / 100;
      starUniforms.uBortle.value = curLP.bortle;
      starUniforms.uExposureBoost.value = exposureBoost;
      starUniforms.uTime.value = elapsed;

      for (let i = 0; i < 72; i++) {
        sharedLightGlow[i] = curLP.azimuthGlow[i] ?? 0;
      }

      // Moon billboard
      const cloudBlock = Math.min(1, (curW.cloudLow * 0.95 + curW.cloudMid * 0.65 + curW.cloudHigh * 0.3) / 100);
      moonMesh.position.set(mx * 640, my * 640, mz * 640);
      moonMesh.lookAt(0, 0, 0);
      moonMesh.visible = curCel.moon.altitudeDeg > -2;
      moonMat.uniforms.uPhaseAngle.value = curCel.moon.phaseAngleDeg;
      moonMat.uniforms.uOpacity.value =
        (1 - cloudBlock * 0.72) * THREE.MathUtils.smoothstep(curCel.moon.altitudeDeg, -2, 4);

      const ambientTint = THREE.MathUtils.clamp((curCel.sun.altitudeDeg + 10) / 25, 0, 1);
      const nightness = THREE.MathUtils.clamp((2 - curCel.sun.altitudeDeg) / 10, 0, 1);
      const lpTint = Math.min(1, (curLP.bortle - 1) / 8);
      const dayFog = THREE.MathUtils.clamp((curCel.sun.altitudeDeg + 2) / 14, 0, 1);
      const twilightFog = Math.exp(-Math.pow((curCel.sun.altitudeDeg + 3) / 6, 2));

      terrainUniforms.uBaseColor.value.setRGB(
        0.004 + ambientTint * 0.045,
        0.006 + ambientTint * 0.058,
        0.011 + ambientTint * 0.088
      );
      buildingUniforms.uBaseColor.value.setRGB(
        0.014 + lpTint * 0.008 * nightness + ambientTint * 0.085,
        0.016 + lpTint * 0.007 * nightness + ambientTint * 0.092,
        0.024 + lpTint * 0.006 * nightness + ambientTint * 0.115
      );
      buildingUniforms.uFogColor.value.setRGB(
        0.010 + lpTint * 0.052 * nightness + twilightFog * 0.16 + dayFog * 0.36,
        0.014 + lpTint * 0.040 * nightness + twilightFog * 0.11 + dayFog * 0.50,
        0.026 + lpTint * 0.036 * nightness + twilightFog * 0.18 + dayFog * 0.66
      );
      buildingUniforms.uRimColor.value.setRGB(
        0.035 + lpTint * 0.03 * nightness + twilightFog * 0.22 + dayFog * 0.12,
        0.048 + lpTint * 0.025 * nightness + twilightFog * 0.12 + dayFog * 0.14,
        0.085 + lpTint * 0.02 * nightness + twilightFog * 0.10 + dayFog * 0.16
      );
      buildingUniforms.uSunDir.value.set(sx, sy, sz);
      buildingUniforms.uMoonDir.value.set(mx, my, mz);
      buildingUniforms.uMoonIllum.value = curCel.moon.illumination;
      buildingUniforms.uNight.value = nightness;
      buildingUniforms.uBortle.value = curLP.bortle;

      groundUniforms.uFogColor.value.copy(buildingUniforms.uFogColor.value);
      groundUniforms.uMoonDir.value.set(mx, my, mz);
      groundUniforms.uMoonIllum.value = curCel.moon.illumination;
      groundUniforms.uNight.value = nightness;
      groundUniforms.uBortle.value = curLP.bortle;
      groundUniforms.uHasBuildings.value = hasBuildingsRef.current;

      roadUniforms.uFogColor.value.copy(buildingUniforms.uFogColor.value);
      roadUniforms.uNight.value = nightness;
      roadUniforms.uBortle.value = curLP.bortle;

      terrainUniforms.uFogColor.value.copy(buildingUniforms.uFogColor.value);
      terrainUniforms.uNight.value = nightness;

      // Constellation figures fade in with astronomical darkness (brighter in Photo mode)
      const constDark = THREE.MathUtils.clamp((-curCel.sun.altitudeDeg - 3) / 9, 0, 1);
      constellationLines.visible = curShowConst;
      constellationMat.uniforms.uOpacity.value = constDark * (curViewMode === 'photo' ? 0.42 : 0.3);

      renderer.render(scene, camera);

      // Update projected labels every 3 frames
      frameCount++;
      if (frameCount % 3 === 0) {
        const w = container.clientWidth;
        const h = container.clientHeight;
        setHudView({
          azimuthDeg: Math.round(st.azDeg),
          altitudeDeg: Math.round(st.altDeg),
          fovDeg: Math.round(st.fovDeg)
        });
        propsRef.current.onViewChange?.({
          azimuthDeg: Math.round(st.azDeg),
          altitudeDeg: Math.round(st.altDeg),
          fovDeg: Math.round(st.fovDeg)
        });

        const nextLabels: ProjectedLabel[] = [];
        if (curCinema) {
          setLabels(nextLabels);
          return;
        }
        const compassPoints = [
          { name: 'N', az: 0 },
          { name: 'NE', az: 45 },
          { name: 'E', az: 90 },
          { name: 'SE', az: 135 },
          { name: 'S', az: 180 },
          { name: 'SW', az: 225 },
          { name: 'W', az: 270 },
          { name: 'NW', az: 315 }
        ];
        for (const cp of compassPoints) {
          const pos = new THREE.Vector3(...azAltToVec3(cp.az, 1.5)).multiplyScalar(300);
          const sc = projectToScreen(pos, w, h);
          if (sc) nextLabels.push({ id: `cmp-${cp.name}`, name: cp.name, kind: 'compass', x: sc.x, y: sc.y });
        }

        const sunDark = THREE.MathUtils.smoothstep(-curCel.sun.altitudeDeg, 3.0, 15.5);

        if (curShowConst && sunDark > 0.3) {
          for (const cc of CONSTELLATION_CENTROIDS) {
            const hor = equToHorizontal(cc.raHours, cc.decDeg, curLat, curCel.lstDeg);
            if (hor.altitudeDeg < 4) continue;
            const sc = projectToScreen(
              new THREE.Vector3(...azAltToVec3(hor.azimuthDeg, hor.altitudeDeg)).multiplyScalar(300),
              w,
              h
            );
            if (sc) nextLabels.push({ id: `con-${cc.id}`, name: cc.name, kind: 'constellation', x: sc.x, y: sc.y });
          }
        }

        if (curTarget && curTarget.altitudeDeg > -8) {
          const sc = projectToScreen(
            new THREE.Vector3(...azAltToVec3(curTarget.azimuthDeg, curTarget.altitudeDeg)).multiplyScalar(300),
            w,
            h
          );
          if (sc) {
            nextLabels.push({
              id: 'target',
              name: curTarget.name,
              kind: 'target',
              sub: `${Math.round(curTarget.altitudeDeg)}°`,
              x: sc.x,
              y: sc.y
            });
          }
        }

        if (curShowLabels) {
          if (curCel.sun.altitudeDeg > -6) {
            const sc = projectToScreen(new THREE.Vector3(sx, sy, sz).multiplyScalar(300), w, h);
            if (sc) nextLabels.push({ id: 'sun', name: 'Sun', kind: 'sun', x: sc.x, y: sc.y });
          }
          if (curCel.moon.altitudeDeg > -2) {
            const sc = projectToScreen(new THREE.Vector3(mx, my, mz).multiplyScalar(300), w, h);
            if (sc) {
              nextLabels.push({
                id: 'moon',
                name: 'Moon',
                kind: 'moon',
                sub: `${Math.round(curCel.moon.illumination * 100)}%`,
                x: sc.x,
                y: sc.y
              });
            }
          }
          if (curCel.galacticCore.altitudeDeg > 2 && sunDark > 0.4) {
            const sc = projectToScreen(new THREE.Vector3(gx, gy, gz).multiplyScalar(300), w, h);
            if (sc) {
              nextLabels.push({ id: 'gc', name: 'Galactic Core', kind: 'galactic', x: sc.x, y: sc.y });
            }
          }
          for (const pl of curCel.planets) {
            if (pl.altitudeDeg > 2 && sunDark > 0.15) {
              const sc = projectToScreen(
                new THREE.Vector3(...azAltToVec3(pl.azimuthDeg, pl.altitudeDeg)).multiplyScalar(300),
                w,
                h
              );
              if (sc) nextLabels.push({ id: `pl-${pl.name}`, name: pl.name, kind: 'planet', x: sc.x, y: sc.y });
            }
          }
          if (sunDark > 0.55) {
            for (const star of BRIGHT_STARS.slice(0, 18)) {
              const hor = equToHorizontal(star.raHours, star.decDeg, curLat, curCel.lstDeg);
              if (hor.altitudeDeg > 5) {
                const sc = projectToScreen(
                  new THREE.Vector3(...azAltToVec3(hor.azimuthDeg, hor.altitudeDeg)).multiplyScalar(300),
                  w,
                  h
                );
                if (sc) nextLabels.push({ id: `st-${star.name}`, name: star.name, kind: 'star', x: sc.x, y: sc.y });
              }
            }
          }
        }
        setLabels(nextLabels);
      }
    };

    tick();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      renderer.dispose();
      skyMat.dispose();
      starMat.dispose();
      starGeo.dispose();
      constellationMat.dispose();
      constellationGeo.dispose();
      moonMat.dispose();
      groundMat.dispose();
      groundGeo.dispose();
      roadsMat.dispose();
      roadsMesh.geometry.dispose();
      terrainMat.dispose();
      terrainMesh.geometry.dispose();
      buildingsMat.dispose();
      buildingsMesh.geometry.dispose();
      if (dom.parentNode === container) {
        container.removeChild(dom);
      }
    };
  }, []);

  return (
    <div className="relative w-full h-full overflow-hidden cursor-grab active:cursor-grabbing">
      <div ref={mountRef} className="w-full h-full" />

      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        {labels.map((lbl) => {
          if (lbl.kind === 'compass') {
            const isCardinal = lbl.name.length === 1;
            return (
              <div
                key={lbl.id}
                style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -50%)` }}
                className={`absolute top-0 left-0 font-mono-num tracking-widest ${
                  isCardinal
                    ? 'text-[11px] font-semibold text-cyan-200/85 bg-[#060912]/55 px-1.5 py-0.5 rounded border border-cyan-400/25'
                    : 'text-[10px] text-slate-300/55'
                }`}
              >
                {lbl.name}
              </div>
            );
          }

          if (lbl.kind === 'constellation') {
            return (
              <div
                key={lbl.id}
                style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -50%)` }}
                className="absolute top-0 left-0 text-[10px] italic tracking-wide text-sky-200/55 whitespace-nowrap"
              >
                {lbl.name}
              </div>
            );
          }

          if (lbl.kind === 'target') {
            return (
              <div
                key={lbl.id}
                style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -50%)` }}
                className="absolute top-0 left-0 flex flex-col items-center"
              >
                <div className="w-11 h-11 rounded-full border border-cyan-300/80 shadow-[0_0_14px_rgba(103,232,249,0.45)] obs-reticle" />
                <div className="mt-1 px-1.5 py-0.5 rounded-full bg-[#060912]/75 border border-cyan-300/45 text-[10px] font-medium text-cyan-100 whitespace-nowrap">
                  {lbl.name}
                  {lbl.sub && <span className="ml-1 font-mono-num opacity-75">{lbl.sub}</span>}
                </div>
              </div>
            );
          }

          const colorClass =
            lbl.kind === 'sun'
              ? 'text-amber-300 border-amber-400/40'
              : lbl.kind === 'moon'
                ? 'text-slate-100 border-slate-300/35'
                : lbl.kind === 'galactic'
                  ? 'text-indigo-200 border-indigo-400/40'
                  : lbl.kind === 'planet'
                    ? 'text-emerald-300 border-emerald-400/35'
                    : 'text-sky-200/80 border-sky-300/20';

          return (
            <div
              key={lbl.id}
              style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -135%)` }}
              className={`absolute top-0 left-0 flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[#060912]/65 border backdrop-blur-sm ${colorClass}`}
            >
              <span>{lbl.name}</span>
              {lbl.sub && <span className="font-mono-num opacity-75">{lbl.sub}</span>}
            </div>
          );
        })}

        <div
          className={`absolute bottom-[var(--hud-bottom,118px)] left-1/2 -translate-x-1/2 hidden md:flex items-center gap-3 px-3 py-1 rounded-full obs-glass text-[11px] font-mono-num text-slate-300/85 transition-opacity duration-500 ${
            cinema ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <span>AZ {hudView.azimuthDeg}°</span>
          <span className="text-slate-600">•</span>
          <span>ALT {hudView.altitudeDeg}°</span>
          <span className="text-slate-600">•</span>
          <span>FOV {hudView.fovDeg}°</span>
        </div>
      </div>
    </div>
  );
};
