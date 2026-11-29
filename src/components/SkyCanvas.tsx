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
import type { BuildingFootprint, RoadSegment, WaterBody } from '../lib/buildings';
import type { PlateauMeshData } from '../lib/plateau';
import { buildLandscapeGeometry, groundHeightSampler, sceneRadius, snowAndTreeLine } from './landscape';
import {
  ATMOSPHERE_GLSL,
  FAR_FIELD_SHIFT_GLSL,
  ROAD_FRAGMENT_SHADER,
  ROAD_VERTEX_SHADER,
  SHARED_NOISE_GLSL,
  TERRAIN_FRAGMENT_SHADER,
  TERRAIN_VERTEX_SHADER,
  WATER_FRAGMENT_SHADER,
  WATER_VERTEX_SHADER
} from './sceneShaders';
import { MeteorLayer, buildDeepSkyGeometry, createDeepSkyMaterial, type MeteorSource } from './skyLayers';
import { GROUND_MAP_HALF_M, buildGroundMap } from './groundMap';
import { DEEP_SKY_MEMBER_STARS, DEEP_SKY_OBJECTS } from '../lib/deepSky';
import { SPORADIC_SPEED_KMS, SPORADIC_ZHR, activeShowers, hourlyRate, type ShowerActivity } from '../lib/meteors';
import { MILKY_WAY_URL, MILKY_WAY_UV_GLSL } from '../lib/milkyWay';
import { CONSTELLATIONS, constellationCentroid } from '../lib/constellations';
import type {
  CelestialSnapshot,
  HourlyWeather,
  LightPollutionEstimate,
  TerrainProfile,
  WeatherForecast
} from '../lib/types';
import { computeCloudAdvection } from '../lib/weather';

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
  forecast?: WeatherForecast | null;
  celestial: CelestialSnapshot;
  lightPollution: LightPollutionEstimate;
  terrain: TerrainProfile;
  buildings: BuildingFootprint[];
  roads?: RoadSegment[];
  /** OSM lakes / reservoirs / river areas for the 3D water surface */
  waterBodies?: WaterBody[];
  /** PLATEAU 3D Tiles mesh; when present it replaces the OSM building extrusions */
  plateau?: PlateauMeshData | null;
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
  /** Simulated meteors from the showers active at the timeline moment (+ sporadics) */
  showMeteors?: boolean;
  /** True when timeline timelapse is playing (boosts meteor rate proportionally) */
  playing?: boolean;
  /** Incremented when jumping to a meteor shower peak to trigger an immediate radiant burst */
  meteorBurstNonce?: number;
  /** Free-move nonce: each change smoothly returns the eye to the observation origin */
  resetPositionNonce?: number;
  onViewChange?: (view: { azimuthDeg: number; altitudeDeg: number; fovDeg: number }) => void;
}

/** Narrowest field of view (telescope-like framing for deep-sky objects) */
const MIN_FOV_DEG = 12;
const MAX_FOV_DEG = 102;
/** Free-move envelope: depth compression starts at 620 m, so stay well inside it */
const MOVE_RADIUS_M = 450;
const MOVE_SOFT_M = 390;
const EYE_HEIGHT_M = 1.7;
const MAX_HEIGHT_M = 450;

const MOVE_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'KeyE',
  'KeyQ'
]);

const isTypingTarget = (el: Element | null): boolean =>
  !!el && ((el as HTMLElement).isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

interface ProjectedLabel {
  id: string;
  name: string;
  kind: 'sun' | 'moon' | 'planet' | 'star' | 'galactic' | 'compass' | 'constellation' | 'target' | 'deepsky' | 'radiant';
  x: number;
  y: number;
  sub?: string;
}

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
  uniform vec4 uSolarEclipse;
  uniform vec2 uSolarMoonOffset;
  uniform mat3 uHorToEq;
  uniform vec3 uGalCoreEq;
  uniform vec3 uGalEastEq;
  uniform vec3 uGalPoleEq;
  uniform float uCloudLow;
  uniform float uCloudMid;
  uniform float uCloudHigh;
  uniform vec2 uCloudDriftLow;
  uniform vec2 uCloudDriftMid;
  uniform vec2 uCloudDriftHigh;
  uniform vec3 uCloudMorph;
  uniform float uCloudVolumetric;
  uniform float uHumidity;
  uniform float uHaze;
  uniform float uBortle;
  uniform float uLightGlow[72];
  uniform float uExposureBoost;
  uniform float uTime;
  uniform sampler2D uMwTex;
  uniform float uMwMix;

  ${SHARED_NOISE_GLSL}
  ${MILKY_WAY_UV_GLSL}

  float hgPhase(float cosTheta, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.001), 1.5));
  }

  float cloudSample3D(
    vec2 proj,
    float s,
    float thickness,
    vec2 scale,
    vec2 drift,
    float morph,
    float warpAmt,
    float thresh,
    float soften
  ) {
    vec2 p = proj * (1.0 + s * thickness);
    vec2 uv = p * scale + drift + vec2(s * 0.14, -s * 0.11);
    vec2 warp = cloudWarp(uv, morph);
    float n = fbm3(uv + warp * warpAmt);
    // Fine wispy erosion near billowing cloud tops
    n -= 0.055 * (noise2(uv * 3.4 - vec2(morph * 0.45, -morph * 0.35)) - 0.5) * (0.4 + 0.6 * s);
    float heightEnv = smoothstep(0.0, 0.16, s) * smoothstep(1.0, 0.24, s);
    float localThresh = thresh + s * 0.14;
    return smoothstep(localThresh, localThresh + soften, n) * heightEnv;
  }

  vec4 marchCloudLayer(
    vec2 proj,
    float cover,
    vec2 scale,
    vec2 drift,
    float morph,
    float warpAmt,
    float threshLow,
    float threshHigh,
    float soften,
    float thickness,
    float densityScale,
    int steps,
    vec3 lightDir,
    vec3 directLightCol,
    vec3 ambientTop,
    vec3 ambientBottom,
    vec3 underglowCol,
    float phaseVal,
    float jitter
  ) {
    float thresh = mix(threshHigh, threshLow, cover);
    float invSteps = 1.0 / float(steps);
    float trans = 1.0;
    vec3 accum = vec3(0.0);
    vec2 lightHor = lightDir.xz / max(abs(lightDir.y) + 0.22, 0.22);
    float lightHorLen = length(lightHor);
    vec2 lightStep2D = lightHorLen > 0.001 ? (lightHor / lightHorLen) * min(lightHorLen, 2.2) * thickness * 0.32 : vec2(0.0);

    for (int i = 0; i < 8; i++) {
      if (i >= steps) break;
      float s = (float(i) + jitter) * invSteps;
      float d = cloudSample3D(proj, s, thickness, scale, drift, morph, warpAmt, thresh, soften);
      if (d > 0.004) {
        // 1-tap self-shadow toward Sun/Moon
        float sLight = min(0.98, s + 0.26);
        float dLight = cloudSample3D(proj + lightStep2D, sLight, thickness, scale, drift, morph, warpAmt, thresh, soften);
        float optLight = (d * 0.45 + dLight * 1.15) * densityScale;
        float directTrans = exp(-optLight * 1.65);
        float powder = 1.0 - 0.42 * exp(-optLight * 2.4);
        float scatter = directTrans * mix(0.65, 1.35, powder) * phaseVal;

        vec3 amb = mix(ambientBottom, ambientTop, smoothstep(0.0, 0.85, s));
        vec3 under = underglowCol * pow(1.0 - s, 1.6) * exp(-d * 0.6);
        vec3 stepCol = directLightCol * scatter + amb + under;

        float stepAlpha = clamp(1.0 - exp(-d * densityScale * invSteps * 4.4), 0.0, 1.0);
        accum += trans * stepAlpha * stepCol;
        trans *= (1.0 - stepAlpha);
        if (trans < 0.03) break;
      }
    }
    return vec4(accum, 1.0 - trans);
  }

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

    // 1. Atmospheric base gradient across Day -> Sunset -> Twilight -> Night (darkened during solar eclipses)
    float eclipseSunScale = 1.0 - clamp(uSolarEclipse.z, 0.0, 0.985);
    float dayWeight = smoothstep(-0.04, 0.25, sunAlt) * eclipseSunScale;
    float goldenWeight = exp(-pow((sunAlt - 0.015) / 0.11, 2.0)) * eclipseSunScale;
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

    if (uSolarEclipse.z > 0.01) {
      float eDay = smoothstep(-0.04, 0.18, sunAlt) * uSolarEclipse.z;
      zenithCol = mix(zenithCol, vec3(0.008, 0.015, 0.042), eDay * 0.92);
      horizonCol = mix(horizonCol, vec3(0.32, 0.18, 0.14), eDay * 0.85);
    }

    vec3 sky = mix(zenithCol, horizonCol, horizonFactor);

    // 2. Solar glow, disk, & solar eclipse (partial/annular/total corona + diamond ring)
    float mieScatter = pow(sunDot, 6.0) * (0.35 + 0.95 * goldenWeight) * exp(-altClamped * 2.4) * eclipseSunScale;
    vec3 sunGlowColor = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.92, 0.78), clamp(sunAlt * 4.0 + 0.35, 0.0, 1.0));
    sky += sunGlowColor * mieScatter * smoothstep(-0.18, 0.05, sunAlt);

    if (sunAlt > -0.02) {
      vec3 sunN = normalize(uSunDir);
      float altVis = smoothstep(-0.02, 0.02, alt);
      if (uSolarEclipse.x > 0.001) {
        vec3 wUp = abs(sunN.y) > 0.995 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
        vec3 sunRight = normalize(cross(sunN, wUp));
        vec3 sunUp = normalize(cross(sunRight, sunN));
        float visSunR = 0.024;
        vec2 sunLocal = vec2(dot(dir, sunRight), dot(dir, sunUp)) / visSunR;
        float rSun = length(sunLocal);
        float sunDisc = 1.0 - smoothstep(0.96, 1.04, rSun);
        vec2 moonLocal = sunLocal - uSolarMoonOffset;
        float rMoon = length(moonLocal);
        float moonR = max(uSolarEclipse.w, 0.85);
        float moonSil = 1.0 - smoothstep(moonR - 0.035, moonR + 0.035, rMoon);

        float exposedSun = sunDisc * (1.0 - moonSil);
        float sunCoronaBase = pow(sunDot, 220.0) * 0.9 * (1.0 - uSolarEclipse.x * 0.92);
        sky = mix(sky, vec3(0.005, 0.007, 0.014), moonSil * smoothstep(0.05, 0.65, uSolarEclipse.x) * altVis);
        sky += sunGlowColor * (exposedSun * 4.5 + sunCoronaBase) * altVis;

        // Pearl-white solar corona + ruby chromosphere rim near/during totality
        float coronaStrength = smoothstep(0.88, 1.0, uSolarEclipse.x) * (0.25 + 0.75 * uSolarEclipse.y);
        if (coronaStrength > 0.005 && rSun < 8.0) {
          float ang = atan(sunLocal.y, sunLocal.x);
          float streamer = 0.72 + 0.28 * cos(ang * 2.0 + 0.35) + 0.16 * sin(ang * 5.0 - 0.8) + 0.12 * fbm3(vec2(ang * 2.2, rSun * 0.45));
          float outerCorona = exp(-max(rSun - moonR, 0.0) * 0.78) * streamer * 0.75;
          float innerCorona = exp(-max(rSun - moonR, 0.0) * 3.8) * 1.65;
          vec3 coronaCol = mix(vec3(0.82, 0.88, 1.0), vec3(1.0, 0.96, 0.90), exp(-max(rSun - moonR, 0.0) * 2.2));
          float chromo = exp(-pow((rMoon - moonR - 0.03) / 0.055, 2.0)) * (0.65 + 0.35 * sin(ang * 7.0 + 1.2));
          vec3 chromoCol = vec3(1.0, 0.22, 0.38) * chromo * 0.85 * uSolarEclipse.y;
          sky += (coronaCol * (innerCorona + outerCorona) * coronaStrength + chromoCol) * (1.0 - moonSil * 0.95) * altVis;
        }

        // Diamond ring starburst around 92%-99.8% obscuration
        float diamondW = smoothstep(0.92, 0.985, uSolarEclipse.x) * (1.0 - smoothstep(0.992, 1.0, uSolarEclipse.x));
        if (diamondW > 0.005 && length(uSolarMoonOffset) > 0.001) {
          vec2 beadDir = -normalize(uSolarMoonOffset);
          vec2 dBead = sunLocal - beadDir * 0.98;
          float rBead = length(dBead);
          float beadCore = exp(-rBead * rBead * 28.0) * 5.2;
          float beadGlow = exp(-rBead * 2.8) * 1.2;
          sky += vec3(1.0, 0.95, 0.86) * (beadCore + beadGlow) * diamondW * altVis;
        }
      } else {
        float sunDisk = smoothstep(0.99945, 0.99982, dot(dir, sunN));
        float sunCorona = pow(sunDot, 220.0) * 0.9;
        sky += sunGlowColor * (sunDisk * 4.5 + sunCorona) * altVis;
      }
    }

    // 3. Physically modeled Moonlight Scattering (non-linear opposition surge + Mie/Rayleigh)
    float moonAbove = smoothstep(-0.03, 0.08, uMoonDir.y);
    float moonBrightness = pow(clamp(uMoonIllum, 0.0, 1.0), 2.35);
    float moonCos = clamp(dot(dir, normalize(uMoonDir)), -1.0, 1.0);
    float moonRho = acos(moonCos); // angular separation in radians
    float moonMie = exp(-moonRho * mix(4.2, 2.5, uHaze)) * (0.26 + uHaze * 0.34)
                  + exp(-moonRho * mix(16.0, 10.5, uHaze)) * (0.62 + uHaze * 0.25);
    float moonRayleigh = (0.045 + 0.035 * moonCos * moonCos) * (0.45 + 0.22 * min(airmass, 4.0));
    float moonWash = (moonMie + moonRayleigh) * moonBrightness * moonAbove * (1.0 - dayWeight * 0.92);
    vec3 moonTint = mix(vec3(0.44, 0.58, 0.88), vec3(0.76, 0.84, 0.98), exp(-moonRho * 3.0));
    sky += moonTint * moonWash;
    float haloCarrier = clamp(uCloudHigh * 0.78 + uHaze * 0.55, 0.0, 1.0);
    float ring22 = exp(-pow((moonRho - 0.384) / mix(0.032, 0.052, uHaze), 2.0));
    vec3 ring22Col = mix(vec3(0.95, 0.84, 0.72), vec3(0.76, 0.88, 1.0), smoothstep(0.355, 0.415, moonRho));
    float moonHaloRing = ring22 * haloCarrier * 0.085 * moonBrightness * moonAbove * (1.0 - dayWeight * 0.95);
    float moonAureole = exp(-moonRho * 7.5) * uHaze * 0.22 * moonBrightness * moonAbove * (1.0 - dayWeight * 0.94);
    sky += ring22Col * moonHaloRing + vec3(0.72, 0.78, 0.92) * moonAureole;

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
    float bortleEye = pow(clamp(1.0 - (uBortle - 1.0) / 5.4, 0.0, 1.0), 1.35);
    float bortlePhoto = pow(clamp(1.0 - (uBortle - 1.0) / 7.2, 0.0, 1.0), 1.15);
    float bortleClear = mix(bortleEye, bortlePhoto, uExposureBoost);
    // Moonlit sky and bright horizon light domes locally wash out the Milky Way
    float localMoonSuppression = 1.0 - clamp(moonWash * 4.2, 0.0, 0.92);
    float localLpSuppression = 1.0 - clamp(lpIntensity * lpHeight * 2.4, 0.0, 0.92);
    if (nightDarkness > 0.01 && bortleClear > 0.04 && localMoonSuppression > 0.04 && localLpSuppression > 0.04 && alt > 0.0) {
      vec3 eqDir = normalize(uHorToEq * dir);
      float airmassFade = smoothstep(0.0, 0.14, alt) * exp(-0.12 * (airmass - 1.0));
      float mwVisibility = nightDarkness * bortleClear * localMoonSuppression * localLpSuppression * airmassFade;

      // 5a. NASA SVS Deep Star Maps 2020 (Gaia/Hipparcos/Tycho) — cross-faded in once loaded
      vec3 mwMeasured = vec3(0.0);
      if (uMwMix > 0.001) {
        vec3 t = texture2D(uMwTex, milkyWayUv(eqDir)).rgb;
        vec3 lin = max(pow(t, vec3(2.2)) - vec3(0.0025), vec3(0.0)) * 1.45;
        float gL = atan(dot(eqDir, uGalEastEq), dot(eqDir, uGalCoreEq));
        float gB = asin(clamp(dot(eqDir, uGalPoleEq), -1.0, 1.0));
        float fineGrain = clamp(
          0.78 + 0.32 * noise2(vec2(gL * 95.0, gB * 95.0)) + 0.16 * noise2(vec2(gL * 240.0, gB * 240.0)),
          0.72,
          1.24
        );
        lin *= fineGrain;
        float L = dot(lin, vec3(0.2126, 0.7152, 0.0722));
        // Eye: rod vision — silvery blue-grey, slight contrast lift so the Great Rift reads naturally
        vec3 eyeCol = vec3(0.84, 0.90, 1.02) * pow(max(L, 0.0), 1.22) * 0.78;
        // Photo: long exposure — saturated, warm core, faint H-alpha where red exceeds green
        vec3 sat = max(mix(vec3(L), lin, 1.55), 0.0);
        float coreW = smoothstep(0.25, 1.0, L);
        sat *= mix(vec3(1.0), vec3(1.10, 0.97, 0.80), coreW);
        float ha = max(lin.r - lin.g * 0.92, 0.0);
        sat += vec3(1.25, 0.16, 0.30) * ha * 1.6;
        vec3 mwT = mix(eyeCol, sat, uExposureBoost);
        mwMeasured = mwT * mix(0.20, 0.46, uExposureBoost);
      }

      vec3 mwProcedural = vec3(0.0);
      if (uMwMix < 0.999) {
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

      float modeGain = mix(0.18, 0.42, uExposureBoost);
      mwProcedural = mwCol * mwBrightness * modeGain;
      }
      sky += mix(mwProcedural, mwMeasured, uMwMix) * mwVisibility;
    }

    // Apply Light Pollution Dome glow
    sky += lpColor * lpIntensity * lpHeight * (0.55 + 0.45 * (1.0 + uHumidity * 0.35));
    // Zenith skyglow: suburban/urban skies (Bortle 6-9) are washed grey-slate overhead
    float zenithGlow = pow(bortleNorm, 1.8) * mix(0.045, 0.12, uExposureBoost) * (1.0 - dayWeight) * (0.85 + 0.3 * uHumidity);
    sky += mix(lpUpperHaze, lpHorizonTint, 0.25) * zenithGlow;

    // 6. Three-Layer Clouds (High Cirrus + Lightweight Volumetric Mid Altocumulus & Low Stratus)
    if (alt > 0.004) {
      vec2 proj = dir.xz / (alt + 0.13);
      float sunsetLit = exp(-pow((sunAlt - 0.005) / 0.10, 2.0));
      float sunAlign = pow(sunDot, 1.8);
      vec3 cloudNightBase = vec3(0.022, 0.030, 0.052) + lpColor * lpIntensity * 0.32 + moonTint * moonWash * 0.45;
      vec3 cloudDayBase = vec3(0.88, 0.91, 0.96);
      vec3 cloudSunsetUnder = mix(vec3(0.92, 0.34, 0.24), vec3(1.0, 0.68, 0.26), sunAlign);

      // Dominant directional light (Sun during day/twilight, Moon at night) + dual-lobe HG phase
      float useSun = smoothstep(-0.14, -0.05, sunAlt);
      vec3 sunN = normalize(uSunDir);
      vec3 moonN = normalize(uMoonDir);
      vec3 cloudLightDir = normalize(mix(moonN, sunN, useSun));
      float lightCos = clamp(dot(dir, cloudLightDir), -1.0, 1.0);
      float silverPhase = clamp(0.65 * hgPhase(lightCos, 0.66) + 0.35 * hgPhase(lightCos, -0.22), 0.18, 2.8);
      float moonLightAmt = moonBrightness * moonAbove * (1.0 - dayWeight * 0.95);
      vec3 sunDirect = mix(vec3(1.02, 0.34, 0.16), vec3(1.18, 0.96, 0.82), smoothstep(-0.02, 0.22, sunAlt)) * eclipseSunScale;
      vec3 directCol = sunDirect * (dayWeight * 0.95 + sunsetLit * 1.25) + moonTint * moonLightAmt * 0.52;
      float nightW = 1.0 - dayWeight;
      vec3 ambTop = vec3(0.015, 0.022, 0.040) * nightW + vec3(0.13, 0.14, 0.26) * sunsetLit + vec3(0.50, 0.58, 0.70) * dayWeight + moonTint * moonWash * 0.28;
      vec3 ambBot = vec3(0.010, 0.015, 0.028) * nightW + vec3(0.16, 0.09, 0.13) * sunsetLit + vec3(0.28, 0.33, 0.42) * dayWeight + moonTint * moonWash * 0.22;
      // Interleaved gradient noise jitter removes slice banding in 6-7 step volumetric marches
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

      if (uCloudHigh > 0.02) {
        float maskH = evalCloudLayerMaskDetail(proj, uCloudHigh, vec2(0.77, 1.89), uCloudDriftHigh, uCloudMorph.z, 1.15, 0.24, 0.78, 0.26) * smoothstep(0.0, 0.12, alt);
        vec3 colH = mix(cloudNightBase * 1.25, cloudDayBase, dayWeight);
        colH = mix(colH, cloudSunsetUnder * 1.12, sunsetLit * (0.45 + 0.55 * sunAlign));
        colH += directCol * clamp(silverPhase - 0.35, 0.0, 1.4) * 0.18;
        sky = mix(sky, colH, maskH * 0.55);
      }

      if (uCloudMid > 0.02) {
        float hFadeM = smoothstep(0.0, 0.08, alt);
        if (uCloudVolumetric > 0.5) {
          vec3 midDirect = mix(directCol * 0.92, cloudSunsetUnder * 1.25, sunsetLit * 0.55);
          vec3 midUnder = lpColor * lpIntensity * 0.28 + cloudSunsetUnder * sunsetLit * 0.24;
          vec4 volM = marchCloudLayer(
            proj, uCloudMid, vec2(1.1875, 1.1875), uCloudDriftMid, uCloudMorph.y, 0.85,
            0.20, 0.76, 0.22, 0.22, 1.45, 6,
            cloudLightDir, midDirect, ambTop * 0.95, ambBot * 0.92, midUnder, silverPhase, jitter
          );
          float wM = 0.82 * hFadeM;
          sky = sky * (1.0 - volM.a * wM) + volM.rgb * wM;
        } else {
          float maskM = evalCloudLayerMaskDetail(proj, uCloudMid, vec2(1.1875, 1.1875), uCloudDriftMid, uCloudMorph.y, 0.85, 0.20, 0.76, 0.22) * hFadeM;
          vec3 colM = mix(cloudNightBase, cloudDayBase * 0.88, dayWeight);
          colM = mix(colM, cloudSunsetUnder * 0.92, sunsetLit * (0.4 + 0.6 * sunAlign));
          sky = mix(sky, colM, maskM * 0.78);
        }
      }

      if (uCloudLow > 0.02) {
        float hFadeL = smoothstep(0.0, 0.05, alt);
        if (uCloudVolumetric > 0.5) {
          vec3 lowDirect = mix(directCol * 0.76, vec3(0.86, 0.42, 0.26), sunsetLit * 0.50);
          vec3 lowUnder = lpColor * lpIntensity * 0.68 + vec3(0.28, 0.13, 0.15) * sunsetLit * 0.35;
          vec4 volL = marchCloudLayer(
            proj, uCloudLow, vec2(1.35, 1.35), uCloudDriftLow, uCloudMorph.x, 0.95,
            0.16, 0.74, 0.20, 0.34, 1.95, 7,
            cloudLightDir, lowDirect, ambTop * 0.82, ambBot * 0.76, lowUnder, silverPhase, jitter
          );
          float wL = 0.94 * hFadeL;
          sky = sky * (1.0 - volL.a * wL) + volL.rgb * wL;
        } else {
          float maskL = evalCloudLayerMaskDetail(proj, uCloudLow, vec2(1.35, 1.35), uCloudDriftLow, uCloudMorph.x, 0.95, 0.16, 0.74, 0.20) * hFadeL;
          vec3 colL = mix(cloudNightBase * 0.85, cloudDayBase * 0.68, dayWeight);
          colL = mix(colL, vec3(0.32, 0.16, 0.18), sunsetLit * 0.55);
          sky = mix(sky, colL, maskL * 0.92);
        }
      }
    }

    // Soft atmospheric horizon mist & humid summer-night haze
    float mist = exp(-altClamped * mix(18.0, 8.5, uHaze)) * (0.12 + uHumidity * 0.16 + uHaze * 0.26);
    vec3 nightHazeCol = vec3(0.030, 0.036, 0.052) + lpColor * lpIntensity * (0.52 + uHaze * 0.42) + moonTint * moonWash * 0.36;
    float twilightHaze = clamp(dayWeight + smoothstep(-0.12, 0.06, sunAlt) * 0.55, 0.0, 1.0);
    vec3 mistCol = mix(nightHazeCol, horizonCol * (0.45 + 0.55 * dayWeight), twilightHaze);
    sky = mix(sky, mistCol, clamp(mist * (0.48 + uHaze * 0.26), 0.0, 0.72));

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
  varying float vHalo;

  uniform float uPixelRatio;
  uniform float uTime;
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
  uniform float uScintillation;
  uniform float uHaze;

  ${SHARED_NOISE_GLSL}

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 dir = normalize(worldPos.xyz - cameraPosition);

    if (dir.y < 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vAlpha = 0.0;
      vHalo = 0.0;
      return;
    }

    vec4 mvPos = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPos;

    float alt = dir.y;
    float airmass = 1.0 / max(0.09, alt + 0.025 * exp(-11.0 * alt));

    // Base dark-sky limiting magnitude from Bortle class + Eye/Photo exposure
    float baseLimMag = mix(6.8, 3.3, clamp((uBortle - 1.0) / 8.0, 0.0, 1.0)) + uExposureBoost * 1.1;

    // 1. Atmospheric extinction near horizon
    float extLoss = (0.22 + uHaze * 0.18) * (airmass - 1.0);

    // 2. Directional solar twilight washout (western twilight washes out faster than east)
    float sunAlt = uSunDir.y;
    float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
    float twilightBase = (smoothstep(-0.28, -0.02, sunAlt) * 7.5 + smoothstep(-0.02, 0.14, sunAlt) * 6.0) * (1.0 - clamp(uSolarEclipseDarken, 0.0, 1.0) * 0.72);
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
    float blockH = evalCloudLayerMask(proj, uCloudHigh, vec2(0.77, 1.89), uCloudDriftHigh, uCloudMorph.z, 1.15, 0.24, 0.78, 0.26) * 0.55;
    float blockM = evalCloudLayerMask(proj, uCloudMid, vec2(1.1875, 1.1875), uCloudDriftMid, uCloudMorph.y, 0.85, 0.20, 0.76, 0.22) * 0.80;
    float blockL = evalCloudLayerMask(proj, uCloudLow, vec2(1.35, 1.35), uCloudDriftLow, uCloudMorph.x, 0.95, 0.16, 0.74, 0.20) * 0.95;
    float cloudTransmittance = clamp((1.0 - blockH) * (1.0 - blockM) * (1.0 - blockL), 0.0, 1.0);

    // Temperature, 300hPa jet-stream, and airmass-driven atmospheric scintillation (with chromatic dispersion)
    float airScint = pow(max(airmass - 0.85, 0.0), 1.15);
    float scintAmp = clamp((0.025 + airScint * 0.085) * uScintillation, 0.015, 0.48);
    float scintFreq = (3.0 + airmass * 0.55) * (0.75 + 0.45 * uScintillation);
    float scintWave = 0.62 * sin(uTime * scintFreq + aPhase)
                    + 0.38 * sin(uTime * (scintFreq * 1.73 + 1.1) + aPhase * 2.37);
    float twinkle = clamp(1.0 + scintAmp * scintWave, 0.45, 1.32);

    // Perceived brightness hierarchy + retinal cone color threshold (faint stars look silvery-white)
    float brightness = clamp((6.6 - aMag) / 8.0, 0.06, 1.40);
    float perceived = pow(brightness, 1.35);
    float coneColor = mix(smoothstep(3.2, 0.6, aMag), 1.0, uExposureBoost);
    float brightStar = smoothstep(2.6, -0.5, aMag);

    // Chromatic dispersion twinkling (red/green/blue phase-shifted flashes on bright/low stars)
    float dispAmp = clamp((airmass - 1.15) * 0.14 * uScintillation, 0.0, 0.42) * brightStar;
    vec3 dispTint = vec3(
      1.0 + dispAmp * sin(uTime * (scintFreq * 1.35) + aPhase),
      1.0 + dispAmp * 0.55 * sin(uTime * (scintFreq * 1.42) + aPhase + 2.094),
      1.0 + dispAmp * 1.15 * sin(uTime * (scintFreq * 1.49) + aPhase + 4.188)
    );

    vColor = clamp(mix(vec3(0.90, 0.94, 1.0), aColor, coneColor) * dispTint, vec3(0.0), vec3(1.5));
    vHalo = clamp(uHaze * brightStar * (0.65 + 0.35 * min(airmass * 0.5, 1.5)), 0.0, 1.0);
    vAlpha = clamp(visFromMag * cloudTransmittance * twinkle * (0.36 + 0.64 * perceived), 0.0, 1.0);

    float size = mix(1.05, 6.2, pow(brightness, 1.65)) * (1.0 + vHalo * 0.55) * uPixelRatio;
    gl_PointSize = vAlpha < 0.02 ? 0.0 : clamp(size, 1.0, 14.5);
  }
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHalo;

  void main() {
    if (vAlpha <= 0.015) discard;
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;
    float core = exp(-d * d * 34.0);
    float halo = exp(-d * d * mix(8.0, 4.2, vHalo)) * (0.28 + vHalo * 0.32);
    gl_FragColor = vec4(vColor, (core + halo) * vAlpha);
  }
`;

const CONSTELLATION_VERTEX_SHADER = /* glsl */ `
  uniform float uOpacity;
  varying float vAlpha;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 dir = normalize(worldPos.xyz - cameraPosition);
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

const BUILDING_VERTEX_SHADER = /* glsl */ `
  attribute vec2 aUv;
  attribute float aRoof;
  attribute float aSeed;
  attribute float aHeight;
  attribute float aKind;
  #ifdef FAR_SKYLINE
  attribute float aDistScale;
  #endif
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  varying float vRoof;
  varying float vSeed;
  varying float vHeight;
  varying float vKind;
  varying float vDistScale;
  ${FAR_FIELD_SHIFT_GLSL}
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    #ifdef FAR_SKYLINE
    wp.xyz = farFieldShift(wp.xyz, 1.0 / max(aDistScale, 1.0));
    #endif
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vUv = aUv;
    vRoof = aRoof;
    vSeed = aSeed;
    vHeight = aHeight;
    vKind = aKind;
    #ifdef FAR_SKYLINE
    vDistScale = aDistScale;
    #else
    vDistScale = 1.0;
    #endif
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BUILDING_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uBaseColor;
  uniform vec3 uFogColor;
  uniform vec3 uRimColor;
  uniform float uNight;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  varying float vRoof;
  varying float vSeed;
  varying float vHeight;
  varying float vKind;
  varying float vDistScale;

  ${SHARED_NOISE_GLSL}
  ${ATMOSPHERE_GLSL}

  float bhash(vec2 p) {
    p = fract(p * vec2(233.34, 851.73));
    p += dot(p, p + 23.45);
    return fract(p.x * p.y);
  }

  void main() {
    vec3 n = normalize(vNormal);
    vec3 toEye = vWorldPos - cameraPosition;
    float dist = length(toEye) * vDistScale;
    vec3 viewDir = normalize(toEye);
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

      // Sub-pixel window grids alias into a checkerboard: converge to the average glazing ratio
      pane = mix(pane, vKind > 1.5 && vKind < 2.5 ? 0.45 : 0.3, smoothstep(200.0, 620.0, dist));

      float isGroundFloor = 1.0 - step(floorH, vUv.y);
      float belowRoof = step(vUv.y, vHeight - 0.85) * step(1.2, vUv.y + isGroundFloor * 1.2);
      pane *= belowRoof;

      float rnd = bhash(cell + vec2(vSeed * 0.137, vSeed * 0.071));
      // Offices light up whole floors (late shifts / cleaning crews), homes room by room
      if (vKind > 1.5 && vKind < 2.5) {
        float floorRnd = bhash(vec2(cell.y, vSeed * 0.31));
        rnd = mix(rnd, floorRnd, 0.62);
      }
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

      // Unlit glass mirrors the actual sky (sunset fire on curtain walls, dark sky at night)
      vec3 rdir = reflect(viewDir, n);
      float glassF = 0.06 + 0.94 * pow(1.0 - clamp(dot(-viewDir, n), 0.0, 1.0), 5.0);
      float glassAmt = vKind > 1.5 && vKind < 2.5 ? 0.85 : 0.5;
      vec3 skyRefl = atmoSkyColor(vec3(rdir.x, abs(rdir.y), rdir.z));
      vec3 glassCol = mix(uFogColor * 0.65 + uRimColor * 0.18, skyRefl * 0.9, 0.35 + 0.65 * glassF);
      col = mix(col, glassCol, clamp(pane * (1.0 - lit) * (0.42 * glassAmt + 0.3 * glassF), 0.0, 0.95));
      col += winCol * lit * curtain * interiorGrad * uNight * (0.10 + 0.34 * windowFade);
      col += winCol * litFrac * 0.025 * (1.0 - windowFade) * uNight;

      // Restrained street-level sodium bounce on lower facade
      float bounce = exp(-vUv.y / 6.5) * uNight * (0.015 + 0.030 * clamp((uBortle - 3.0) / 6.0, 0.0, 1.0));
      col += vec3(0.88, 0.56, 0.30) * bounce * groundAo;

      // Roof-edge rim catching the sky
      float rim = smoothstep(vHeight - 0.7, vHeight - 0.04, vUv.y);
      col += uRimColor * rim * 0.38;
    }

    // Photo mode lifts the dark-adapted facades, then low urban haze + shared aerial perspective
    col *= mix(1.0, 1.55, uExposureBoost * uNight);
    col = mix(col, uFogColor, smoothstep(70.0, 620.0, dist) * 0.26);
    gl_FragColor = vec4(finishSurface(col, viewDir, dist, uObsElevM + max(vWorldPos.y + 2.0, 0.0) * vDistScale), 1.0);
  }
`;

function bvToRgb(bv: number): [number, number, number] {
  if (bv < 0.0) return [0.72, 0.84, 1.0];
  if (bv < 0.4) return [0.92, 0.95, 1.0];
  if (bv < 0.8) return [1.0, 0.95, 0.84];
  if (bv < 1.3) return [1.0, 0.82, 0.62];
  return [1.0, 0.66, 0.48];
}

const CATALOG_STARS = [...BRIGHT_STARS, ...DEEP_SKY_MEMBER_STARS];

function buildStarfieldGeometry(bgCount = 5600): THREE.BufferGeometry {
  const galacticCount = Math.round(bgCount * 0.55);
  const total = CATALOG_STARS.length + bgCount;
  const positions = new Float32Array(total * 3);
  const mags = new Float32Array(total);
  const colors = new Float32Array(total * 3);
  const phases = new Float32Array(total);

  const R = 680;

  // Named catalog stars in exact J2000 Equatorial right-handed frame
  CATALOG_STARS.forEach((s, i) => {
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
    const idx = CATALOG_STARS.length + j;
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

const BUILDING_KIND_NUM: Record<BuildingFootprint['kind'], number> = {
  house: 0,
  apartments: 1,
  commercial: 2,
  industrial: 3
};

function buildBuildingsGeometry(buildings: BuildingFootprint[], ground: GroundFn = FLAT_GROUND): THREE.BufferGeometry {
  if (buildings.length === 0) {
    return new THREE.BufferGeometry();
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const roofs: number[] = [];
  const seeds: number[] = [];
  const heights: number[] = [];
  const kinds: number[] = [];

  for (const b of buildings) {
    const pts = b.polygonLocalXZ;
    const n = pts.length;
    if (n < 3) continue;
    // Seat on the lowest footprint corner (uphill walls simply continue into the slope)
    let baseY = Infinity;
    for (const [px, pz] of pts) baseY = Math.min(baseY, ground(px, pz));
    baseY -= 0.15;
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

function buildRoadsGeometry(roads: RoadSegment[], ground: GroundFn = FLAT_GROUND): THREE.BufferGeometry {
  if (roads.length === 0) {
    return new THREE.BufferGeometry();
  }

  // Junctions: OSM ways share their node coordinates where they meet
  const nodeKey = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
  const nodeUse = new Map<string, number>();
  for (const r of roads) {
    const seen = new Set<string>();
    for (const [x, z] of r.pointsXZ) {
      const k = nodeKey(x, z);
      if (seen.has(k)) continue;
      seen.add(k);
      nodeUse.set(k, (nodeUse.get(k) ?? 0) + 1);
    }
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const majors: number[] = [];
  const widths: number[] = [];
  const tangents: number[] = [];
  const ixs: number[] = [];
  // Ribbons drape over the blended terrain: segments are split every ~12 m and lifted 12 cm
  const ROAD_LIFT = 0.12;
  const MAX_PIECE = 12;
  const FAR = 1e5;

  for (const r of roads) {
    const pts = r.pointsXZ;
    if (pts.length < 2) continue;
    const halfW = r.widthM * 0.5;
    const major = r.isMajor ? 1 : 0;

    // Along-distance of every polyline point (same skip rule as the lamp placement) + junction list
    const ptU: number[] = [0];
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      ptU.push(ptU[i] + (len < 0.5 ? 0 : len));
    }
    const junctions = pts
      .map(([x, z], i) => ((nodeUse.get(nodeKey(x, z)) ?? 0) >= 2 ? ptU[i] : NaN))
      .filter((u) => !Number.isNaN(u));
    const prevIx = (u: number) => {
      let best = -FAR;
      for (const j of junctions) if (j <= u + 1e-3 && j > best) best = j;
      return best;
    };
    const nextIx = (u: number) => {
      let best = FAR;
      for (const j of junctions) if (j >= u - 1e-3 && j < best) best = j;
      return best;
    };

    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.5) continue;
      const tx = dx / segLen;
      const tz = dz / segLen;
      const nx = -tz * halfW;
      const nz = tx * halfW;
      const ixP = prevIx(ptU[i]);
      const ixN = nextIx(ptU[i + 1]);
      const push = (x: number, z: number, u: number, v: number) => {
        positions.push(x, ground(x, z) + ROAD_LIFT, z);
        uvs.push(u, v);
        majors.push(major);
        widths.push(r.widthM);
        tangents.push(tx, tz);
        ixs.push(ixP, ixN);
      };
      const pieces = Math.max(1, Math.ceil(segLen / MAX_PIECE));
      for (let k = 0; k < pieces; k++) {
        const t1 = k / pieces;
        const t2 = (k + 1) / pieces;
        const ax = x1 + dx * t1;
        const az = z1 + dz * t1;
        const bx = x1 + dx * t2;
        const bz = z1 + dz * t2;
        const u1 = ptU[i] + segLen * t1;
        const u2 = ptU[i] + segLen * t2;
        push(ax - nx, az - nz, u1, 0);
        push(ax + nx, az + nz, u1, 1);
        push(bx + nx, bz + nz, u2, 1);

        push(ax - nx, az - nz, u1, 0);
        push(bx + nx, bz + nz, u2, 1);
        push(bx - nx, bz - nz, u2, 0);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aUv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMajor', new THREE.Float32BufferAttribute(majors, 1));
  geo.setAttribute('aWidth', new THREE.Float32BufferAttribute(widths, 1));
  geo.setAttribute('aTangent', new THREE.Float32BufferAttribute(tangents, 2));
  geo.setAttribute('aIx', new THREE.Float32BufferAttribute(ixs, 2));
  return geo;
}

/** PLATEAU merged mesh -> the same attribute layout as OSM buildings (shared relighting shader) */
type GroundFn = (x: number, z: number) => number;
const FLAT_GROUND: GroundFn = () => -2;

function buildPlateauGeometry(data: PlateauMeshData, ground: GroundFn = FLAT_GROUND): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  // Seat every building (base snapped to -2 by the loader) on the blended terrain surface
  const pos = new Float32Array(data.positions);
  for (let i = 0, n = pos.length / 3; i < n; i++) {
    pos[i * 3 + 1] += ground(data.anchors[i * 2], data.anchors[i * 2 + 1]) + 2;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geo.setAttribute('aUv', new THREE.BufferAttribute(data.uvs, 2));
  geo.setAttribute('aRoof', new THREE.BufferAttribute(data.roofs, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(data.seeds, 1));
  geo.setAttribute('aHeight', new THREE.BufferAttribute(data.heights, 1));
  geo.setAttribute('aKind', new THREE.BufferAttribute(data.kinds, 1));
  geo.setIndex(new THREE.BufferAttribute(data.index, 1));
  geo.computeBoundingSphere();
  return geo;
}

const STREET_LAMP_VERTEX_SHADER = /* glsl */ `
  attribute float aMajor;
  attribute float aPhase;
  uniform float uNight;
  uniform float uPixelRatio;
  uniform float uExposureBoost;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = length(mv.xyz);
    float flick = 0.94 + 0.06 * step(0.985, fract(sin(aPhase * 91.7) * 43758.5)) ;
    vAlpha = uNight * (1.0 - smoothstep(260.0, 560.0, dist)) * flick * mix(0.75, 1.0, uExposureBoost);
    vColor = mix(vec3(1.0, 0.70, 0.40), vec3(0.88, 0.92, 1.0), aMajor * step(0.45, fract(aPhase * 7.31)));
    gl_PointSize = vAlpha < 0.01 ? 0.0 : clamp((mix(140.0, 190.0, aMajor) / max(dist, 1.0)) * uPixelRatio, 1.2, 18.0);
  }
`;

const STREET_LAMP_FRAGMENT_SHADER = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d2 = dot(c, c) * 4.0;
    if (d2 > 1.0) discard;
    float core = exp(-d2 * 18.0);
    float halo = exp(-d2 * 4.0) * 0.22;
    gl_FragColor = vec4(vColor * (core * 1.25 + halo) * vAlpha, 1.0);
  }
`;

/** Street-lamp heads placed exactly where the road shader paints its light pools */
function buildStreetLampGeometry(roads: RoadSegment[], ground: GroundFn = FLAT_GROUND): THREE.BufferGeometry {
  const pos: number[] = [];
  const majors: number[] = [];
  const phases: number[] = [];
  for (const r of roads) {
    const pts = r.pointsXZ;
    if (pts.length < 2) continue;
    const spacing = r.isMajor ? 28 : 38;
    const lampH = r.isMajor ? 8.5 : 5.8;
    const side = r.widthM * 0.5 + 0.4;
    let along = 0;
    let nextLamp = spacing * 0.5;
    let k = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 0.5) continue;
      while (nextLamp <= along + len) {
        const t = (nextLamp - along) / len;
        const nx = -(z2 - z1) / len;
        const nz = (x2 - x1) / len;
        const sgn = r.isMajor ? (k % 2 === 0 ? 1 : -1) : 1;
        const x = x1 + (x2 - x1) * t + nx * side * sgn * 0.55;
        const z = z1 + (z2 - z1) * t + nz * side * sgn * 0.55;
        if (Math.hypot(x, z) > 6) {
          pos.push(x, ground(x, z) + 2 + lampH - 2, z);
          majors.push(r.isMajor ? 1 : 0);
          phases.push((r.id % 997) * 0.37 + k * 1.618);
        }
        nextLamp += spacing;
        k++;
      }
      along += len;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aMajor', new THREE.Float32BufferAttribute(majors, 1));
  geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
  return geo;
}

/**
 * Procedural distant city skyline (0.65 - 6 km): block-scale extrusions on flat lowland where the
 * VIIRS light-pollution map says the city continues past the 550 m OSM/PLATEAU radius. Placed on
 * the real terrain in compressed scene space with exact angular size, lit by the building shader.
 */
function buildFarSkylineGeometry(
  terrain: TerrainProfile,
  glow72: ArrayLike<number>,
  bortle: number,
  waterBodies: WaterBody[],
  lowPower: boolean
): THREE.BufferGeometry {
  const grid = terrain.grid;
  const geo = new THREE.BufferGeometry();
  // Only where the observer itself stands in a real city (VIIRS Bortle >= 6); the azimuthal glow
  // alone can come from a metropolis 80 km away and must not sprout towers next to a lake.
  // Needs the real DEM: without the sea mask the flat fallback would sprout blocks on the ocean
  if (!grid || bortle < 6 || terrain.source !== 'aws-terrarium') return geo;
  const maxD = lowPower ? 3600 : 6200;
  const maxBoxes = lowPower ? 1200 : 3400;
  const obs = grid.demObserverElevM;
  const bortleN = Math.min(1, Math.max(0, (bortle - 5.5) / 3.5));
  let seed = 9187;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const roofs: number[] = [];
  const seeds: number[] = [];
  const heights: number[] = [];
  const kinds: number[] = [];
  const scales: number[] = [];
  let boxes = 0;
  const az = grid.azimuths;
  for (let r = 0; r < grid.rings - 1 && boxes < maxBoxes; r++) {
    const d0 = grid.ringDistM[r];
    const d1 = grid.ringDistM[r + 1];
    if (d0 < 640 || d0 > maxD) continue;
    for (let a = 0; a < az && boxes < maxBoxes; a++) {
      const gi = r * az + a;
      if (grid.seaMask[gi] > 0.2 || grid.normals[gi * 3 + 1] < 0.965) continue;
      const e = grid.elevM[gi];
      if (e > obs + 140 || e < obs - 220) continue;
      const g = glow72[Math.floor((a / az) * 72) % 72] ?? 0;
      const density = Math.min(1, bortleN * (0.55 + 0.5 * Math.min(1, g))) * (1 - Math.min(1, (d0 - 640) / (maxD * 1.25)));
      if (density < 0.12) continue;
      const cellW = (2 * Math.PI * ((d0 + d1) / 2)) / az;
      const lotM = 34 + d0 * 0.006;
      const count = Math.min(5, Math.floor(((d1 - d0) * cellW) / (lotM * lotM) * density * 0.42 + rnd()));
      // One street-grid orientation per neighbourhood keeps the blocks coherent
      const gridAng = ((Math.floor(a / 6) * 7919 + Math.floor(r / 3) * 104729) % 360) * (Math.PI / 180);
      for (let k = 0; k < count && boxes < maxBoxes; k++) {
        const d = d0 + (d1 - d0) * rnd();
        const t = ((a + rnd()) / az) * Math.PI * 2;
        const cx = Math.sin(t) * d;
        const cz = -Math.cos(t) * d;
        if (waterBodies.some((b) => cx >= b.minX && cx <= b.maxX && cz >= b.minZ && cz <= b.maxZ)) continue;
        const wM = lotM * (0.42 + 0.38 * rnd());
        const dM = lotM * (0.42 + 0.38 * rnd());
        const median = 8 + 20 * bortleN + 10 * density;
        let hM = median * Math.exp((rnd() - 0.5) * 1.1);
        // Occasional high-rise only in genuinely metropolitan skies (Bortle 8.5+)
        if (bortle >= 8.5 && rnd() < 0.02 * density) hM = 60 + rnd() * 120;
        const s = sceneRadius(d) / d;
        const rel = (e - obs) - 2 - (d * d) / (2 * 6371000);
        const baseY = (rel - 1.5) * s;
        const topY = (rel + hM) * s;
        const ca = Math.cos(gridAng);
        const sa = Math.sin(gridAng);
        const corner = (ux: number, uz: number): [number, number] => [
          (cx + ux * ca - uz * sa) * s,
          (cz + ux * sa + uz * ca) * s
        ];
        const c4 = [corner(-wM / 2, -dM / 2), corner(wM / 2, -dM / 2), corner(wM / 2, dM / 2), corner(-wM / 2, dM / 2)];
        const kind = hM >= 26 ? 2 : hM >= 10.5 ? 1 : 0;
        const sd = (boxes * 7.13) % 9973 + 0.5;
        const push = (x: number, y: number, z: number, n: [number, number, number], u: number, v: number, roof: number) => {
          pos.push(x, y, z);
          nrm.push(n[0], n[1], n[2]);
          uv.push(u, v);
          roofs.push(roof);
          seeds.push(sd);
          heights.push(hM);
          kinds.push(kind);
          scales.push(1 / s);
        };
        let perim = 0;
        for (let i = 0; i < 4; i++) {
          const [x1, z1] = c4[i];
          const [x2, z2] = c4[(i + 1) % 4];
          const lenReal = Math.hypot(x2 - x1, z2 - z1) / s;
          const ex = x2 - x1;
          const ez = z2 - z1;
          const el = Math.hypot(ex, ez) || 1;
          // outward normal of a CCW-from-above footprint in scene xz
          let n: [number, number, number] = [ez / el, 0, -ex / el];
          const mx = (x1 + x2) / 2 - cx * s;
          const mz = (z1 + z2) / 2 - cz * s;
          if (n[0] * mx + n[2] * mz < 0) n = [-n[0], 0, -n[2]];
          const u1 = perim;
          const u2 = perim + lenReal;
          perim = u2;
          push(x1, baseY, z1, n, u1, -1.5, 0);
          push(x2, baseY, z2, n, u2, -1.5, 0);
          push(x2, topY, z2, n, u2, hM, 0);
          push(x1, baseY, z1, n, u1, -1.5, 0);
          push(x2, topY, z2, n, u2, hM, 0);
          push(x1, topY, z1, n, u1, hM, 0);
        }
        const up: [number, number, number] = [0, 1, 0];
        push(c4[0][0], topY, c4[0][1], up, 0, hM, 1);
        push(c4[1][0], topY, c4[1][1], up, 0, hM, 1);
        push(c4[2][0], topY, c4[2][1], up, 0, hM, 1);
        push(c4[0][0], topY, c4[0][1], up, 0, hM, 1);
        push(c4[2][0], topY, c4[2][1], up, 0, hM, 1);
        push(c4[3][0], topY, c4[3][1], up, 0, hM, 1);
        boxes++;
      }
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aRoof', new THREE.Float32BufferAttribute(roofs, 1));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geo.setAttribute('aDistScale', new THREE.Float32BufferAttribute(scales, 1));
  return geo;
}

const EMPTY_WATER: WaterBody[] = [];

export const SkyCanvas: React.FC<SkyCanvasProps> = ({
  lat,
  weather,
  forecast = null,
  celestial,
  lightPollution,
  terrain,
  buildings,
  roads = [],
  waterBodies = EMPTY_WATER,
  plateau = null,
  showBuildings,
  showLabels,
  showConstellations,
  cinema,
  autoPan,
  targetMarker,
  viewMode,
  cameraTarget,
  showMeteors = true,
  playing = false,
  meteorBurstNonce = 0,
  resetPositionNonce = 0,
  onViewChange
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [hudView, setHudView] = useState({ azimuthDeg: 180, altitudeDeg: 18, fovDeg: 68 });
  const [hudMove, setHudMove] = useState<{ distM: number; bearing: string; heightM: number } | null>(null);
  const lowPowerRef = useRef<boolean | null>(null);
  if (lowPowerRef.current === null) lowPowerRef.current = detectLowPowerDevice();
  /** Canvas2D ground map (building contact AO, paved areas) shared by terrain and road shaders */
  const groundMapUniforms = useRef({
    uGroundMap: { value: null as THREE.Texture | null },
    uHasGroundMap: { value: 0 },
    uGroundMapHalf: { value: GROUND_MAP_HALF_M }
  }).current;
  const groundFnRef = useRef<GroundFn>(groundHeightSampler(terrain.grid));
  const moveRef = useRef({
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    keys: new Set<string>(),
    returning: false
  });

  const propsRef = useRef({
    lat,
    weather,
    forecast,
    celestial,
    lightPollution,
    terrain,
    showLabels,
    showConstellations,
    cinema,
    autoPan,
    targetMarker,
    viewMode,
    showMeteors,
    playing,
    meteorBurstNonce,
    onViewChange
  });
  propsRef.current = {
    lat,
    weather,
    forecast,
    celestial,
    lightPollution,
    terrain,
    showLabels,
    showConstellations,
    cinema,
    autoPan,
    targetMarker,
    viewMode,
    showMeteors,
    playing,
    meteorBurstNonce,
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

  const buildingsMeshRef = useRef<THREE.Mesh | null>(null);
  const roadsMeshRef = useRef<THREE.Mesh | null>(null);
  const lampsRef = useRef<THREE.Points | null>(null);
  const plateauMeshRef = useRef<THREE.Mesh | null>(null);
  /** Rebuilds terrain + water + far skyline meshes (installed by the scene setup effect) */
  const rebuildLandscapeRef = useRef<(() => void) | null>(null);
  const landscapeInputsRef = useRef({ terrain, waterBodies, lightPollution, plateauActive: false });
  const usePlateau = showBuildings && !!plateau;
  landscapeInputsRef.current = { terrain, waterBodies, lightPollution, plateauActive: usePlateau };
  const hasBuildingsRef = useRef<number>(buildings.length > 0 ? 1 : 0);
  hasBuildingsRef.current = showBuildings && (buildings.length > 0 || !!plateau) ? 1 : 0;

  useEffect(() => {
    if (!cameraTarget) return;
    const st = camStateRef.current;
    st.targetAzDeg = cameraTarget.azimuthDeg;
    st.targetAltDeg = Math.max(-6, Math.min(86, cameraTarget.altitudeDeg));
    if (cameraTarget.fovDeg) {
      st.targetFovDeg = Math.max(MIN_FOV_DEG, Math.min(MAX_FOV_DEG, cameraTarget.fovDeg));
    }
  }, [cameraTarget]);

  // New place: the walkable ground changes, so snap the eye back to the observation origin
  useEffect(() => {
    groundFnRef.current = groundHeightSampler(terrain.grid);
    const mv = moveRef.current;
    mv.pos.set(0, 0, 0);
    mv.vel.set(0, 0, 0);
    mv.returning = false;
  }, [terrain]);

  useEffect(() => {
    if (resetPositionNonce > 0) moveRef.current.returning = true;
  }, [resetPositionNonce]);

  useEffect(() => {
    const tex = showBuildings ? buildGroundMap(buildings, roads, usePlateau ? plateau : null, !!lowPowerRef.current) : null;
    const old = groundMapUniforms.uGroundMap.value;
    groundMapUniforms.uGroundMap.value = tex;
    groundMapUniforms.uHasGroundMap.value = tex ? 1 : 0;
    old?.dispose();
  }, [buildings, roads, plateau, usePlateau, showBuildings, groundMapUniforms]);

  useEffect(() => {
    rebuildLandscapeRef.current?.();
  }, [terrain, waterBodies, lightPollution.bortle, lightPollution.azimuthGlow]);

  useEffect(() => {
    const mesh = buildingsMeshRef.current;
    if (!mesh) return;
    const oldGeo = mesh.geometry;
    mesh.geometry = buildBuildingsGeometry(buildings, groundHeightSampler(terrain.grid));
    mesh.visible = showBuildings && buildings.length > 0 && !usePlateau;
    oldGeo.dispose();
  }, [buildings, showBuildings, usePlateau, terrain]);

  useEffect(() => {
    const mesh = plateauMeshRef.current;
    if (!mesh) return;
    const oldGeo = mesh.geometry;
    mesh.geometry = plateau ? buildPlateauGeometry(plateau, groundHeightSampler(terrain.grid)) : new THREE.BufferGeometry();
    mesh.visible = usePlateau;
    oldGeo.dispose();
  }, [plateau, usePlateau, terrain]);

  useEffect(() => {
    const ground = groundHeightSampler(terrain.grid);
    const mesh = roadsMeshRef.current;
    if (mesh) {
      const oldGeo = mesh.geometry;
      mesh.geometry = buildRoadsGeometry(roads, ground);
      mesh.visible = showBuildings && roads.length > 0;
      oldGeo.dispose();
    }
    const lamps = lampsRef.current;
    if (lamps) {
      const oldGeo = lamps.geometry;
      lamps.geometry = buildStreetLampGeometry(roads, ground);
      lamps.visible = showBuildings && roads.length > 0;
      oldGeo.dispose();
    }
  }, [roads, showBuildings, terrain]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      68,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.5,
      2400
    );

    const lowPower = !!lowPowerRef.current;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2);
    const renderer = new THREE.WebGLRenderer({
      antialias: !lowPower,
      powerPreference: lowPower ? 'default' : 'high-performance'
    });
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);

    const sharedLightGlow = new Array(72).fill(0);

    // Shared wind-advected cloud motion uniforms (Sky Dome, Stars, DSOs, and Meteors stay 1:1 synced)
    const sharedCloudMotion = {
      uCloudDriftLow: { value: new THREE.Vector2(0, 0) },
      uCloudDriftMid: { value: new THREE.Vector2(0, 0) },
      uCloudDriftHigh: { value: new THREE.Vector2(0, 0) },
      uCloudMorph: { value: new THREE.Vector3(0, 0, 0) }
    };

    // 1. Sky Dome
    const skyUniforms = {
      uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
      uMoonDir: { value: new THREE.Vector3(0, 0.5, 1) },
      uMoonIllum: { value: 0.5 },
      uSolarEclipse: { value: new THREE.Vector4(0, 0, 0, 1) },
      uSolarMoonOffset: { value: new THREE.Vector2(10, 10) },
      uHorToEq: { value: new THREE.Matrix3() },
      uGalCoreEq: { value: new THREE.Vector3(...GALACTIC_BASIS_EQ.core) },
      uGalEastEq: { value: new THREE.Vector3(...GALACTIC_BASIS_EQ.east) },
      uGalPoleEq: { value: new THREE.Vector3(...GALACTIC_BASIS_EQ.pole) },
      uCloudLow: { value: 0.1 },
      uCloudMid: { value: 0.2 },
      uCloudHigh: { value: 0.3 },
      ...sharedCloudMotion,
      uCloudVolumetric: { value: lowPower ? 0.0 : 1.0 },
      uHumidity: { value: 0.5 },
      uHaze: { value: 0.25 },
      uBortle: { value: 4.0 },
      uLightGlow: { value: sharedLightGlow },
      uExposureBoost: { value: 0.0 },
      uTime: { value: 0 },
      uMwTex: { value: null as THREE.Texture | null },
      uMwMix: { value: 0 }
    };

    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false
    });
    // Celestial layers are drawn first (negative renderOrder, opaque queue, no depth writes) and
    // every landscape surface simply paints over them. This lets the 3D terrain extend beyond the
    // 750 m dome / 680 m star sphere without being hidden behind them.
    const skyDome = new THREE.Mesh(
      lowPower ? new THREE.SphereGeometry(750, 48, 32) : new THREE.SphereGeometry(750, 64, 48),
      skyMat
    );
    skyDome.renderOrder = -10;
    scene.add(skyDome);

    // 2. Starfield
    const starUniforms = {
      uPixelRatio: { value: pixelRatio },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
      uMoonDir: { value: new THREE.Vector3(0, 0.5, 1) },
      uMoonIllum: { value: 0.5 },
      uSolarEclipseDarken: { value: 0.0 },
      uBortle: { value: 4.0 },
      uLightGlow: { value: sharedLightGlow },
      uCloudLow: { value: 0.1 },
      uCloudMid: { value: 0.2 },
      uCloudHigh: { value: 0.3 },
      ...sharedCloudMotion,
      uExposureBoost: { value: 0.0 },
      uScintillation: { value: 0.65 },
      uHaze: { value: 0.25 }
    };
    const starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      uniforms: starUniforms,
      transparent: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const starGeo = buildStarfieldGeometry(lowPower ? 3400 : 5600);
    const starPoints = new THREE.Points(starGeo, starMat);
    starPoints.renderOrder = -9;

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
      transparent: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const constellationGeo = buildConstellationGeometry();
    const constellationLines = new THREE.LineSegments(constellationGeo, constellationMat);
    constellationLines.renderOrder = -8;
    celestialGroup.add(constellationLines);

    // Deep-sky objects: J2000 quads in the same celestial group, sharing the stars' visibility uniforms
    const skyVisUniforms = {
      uSunDir: starUniforms.uSunDir,
      uMoonDir: starUniforms.uMoonDir,
      uMoonIllum: starUniforms.uMoonIllum,
      uSolarEclipseDarken: starUniforms.uSolarEclipseDarken,
      uBortle: starUniforms.uBortle,
      uLightGlow: starUniforms.uLightGlow,
      uCloudLow: starUniforms.uCloudLow,
      uCloudMid: starUniforms.uCloudMid,
      uCloudHigh: starUniforms.uCloudHigh,
      ...sharedCloudMotion,
      uExposureBoost: starUniforms.uExposureBoost,
      uTime: starUniforms.uTime
    };
    const dsoGeo = buildDeepSkyGeometry();
    const { material: dsoMat, zoomGain: dsoZoomGain } = createDeepSkyMaterial(skyVisUniforms);
    const dsoMesh = new THREE.Mesh(dsoGeo, dsoMat);
    dsoMesh.renderOrder = -9.5;
    dsoMesh.frustumCulled = false;
    celestialGroup.add(dsoMesh);
    scene.add(celestialGroup);

    const meteorLayer = new MeteorLayer(skyVisUniforms);
    scene.add(meteorLayer.mesh);
    let meteorSources: MeteorSource[] = [];
    let meteorActivity: ShowerActivity[] = [];
    let meteorSourcesAtMs = Number.NEGATIVE_INFINITY;
    let meteorSourcesFrame = -1;
    let lastBurstNonce = propsRef.current.meteorBurstNonce;

    // NASA SVS Milky Way map: lazy, never blocks first paint; procedural Milky Way until it fades in
    let mwFade = -1;
    let mwTexture: THREE.Texture | null = null;
    let disposed = false;
    const loadMilkyWay = () => {
      if (disposed || renderer.capabilities.maxTextureSize < 4096) return;
      new THREE.TextureLoader().load(
        MILKY_WAY_URL,
        (tex) => {
          if (disposed) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.NoColorSpace;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          // No mip chain: the RA seam (u wraps 1 -> 0) would otherwise pick the smallest mip there
          tex.generateMipmaps = false;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.anisotropy = 1;
          mwTexture = tex;
          skyUniforms.uMwTex.value = tex;
          mwFade = 0;
        },
        undefined,
        () => {
          // Map not bundled (or offline): keep the procedural Milky Way
        }
      );
    };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const mwTimer = window.setTimeout(() => (idle ? idle(loadMilkyWay, { timeout: 2500 }) : loadMilkyWay()), 900);

    // 3. Moon Sprite (with Penumbral / Umbral Blood-Moon Lunar Eclipse shading)
    const moonMat = new THREE.ShaderMaterial({
      transparent: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      depthWrite: false,
      uniforms: {
        uPhaseAngle: { value: 180 },
        uOpacity: { value: 1 },
        uLunarShadow: { value: new THREE.Vector4(10, 10, 2.65, 4.65) },
        uLunarEclipse: { value: new THREE.Vector2(0, 0) }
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
        uniform vec4 uLunarShadow;
        uniform vec2 uLunarEclipse;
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

          // Earth's penumbra & copper-red Danjon umbra during lunar eclipses
          if (uLunarShadow.z > 0.1 && (uLunarEclipse.x > 0.001 || length(uLunarShadow.xy) < uLunarShadow.w + 1.05)) {
            float dSh = length(p - uLunarShadow.xy);
            float penMask = 1.0 - smoothstep(uLunarShadow.z * 0.95, uLunarShadow.w, dSh);
            float umbMask = 1.0 - smoothstep(uLunarShadow.z - 0.14, uLunarShadow.z + 0.12, dSh);
            col *= mix(vec3(1.0), vec3(0.76, 0.66, 0.58), penMask * 0.65);
            float coreDepth = clamp(1.0 - dSh / max(uLunarShadow.z, 0.1), 0.0, 1.0);
            vec3 bloodCol = mix(vec3(0.76, 0.26, 0.08), vec3(0.28, 0.055, 0.022), pow(coreDepth, 0.75)) * (0.72 + 0.28 * mare);
            float ozoneBand = exp(-pow((dSh - uLunarShadow.z) / 0.11, 2.0));
            col = mix(col, bloodCol, umbMask * lit);
            col += vec3(0.06, 0.14, 0.20) * ozoneBand * lit * 0.45;
          }

          float edge = smoothstep(1.0, 0.88, r2);
          gl_FragColor = vec4(col, edge * uOpacity);
        }
      `
    });
    const moonMesh = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), moonMat);
    moonMesh.renderOrder = -7;
    scene.add(moonMesh);

    // 4. Shared atmosphere uniforms (aerial perspective, sky ambient, Eye/Photo vision)
    const atmoUniforms = {
      uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
      uMoonDir: { value: new THREE.Vector3(0, 0.5, 1) },
      uMoonIllum: { value: 0.5 },
      uSolarEclipseDarken: { value: 0.0 },
      uBortle: { value: 4 },
      uLightGlow: { value: sharedLightGlow },
      uHumidity: { value: 0.5 },
      uExposureBoost: { value: 0 },
      uCloudCover: { value: 0 },
      uVisibilityM: { value: 24000 },
      uObsElevM: { value: 0 }
    };
    const fogColorU = { value: new THREE.Color(0.015, 0.02, 0.035) };
    const nightU = { value: 0 };

    // 4a. Real 3D polar terrain mesh (DEM, 34 km, curvature, sun/moon relief shading)
    const terrainUniforms = {
      ...atmoUniforms,
      ...groundMapUniforms,
      uNight: nightU,
      uHasBuildings: { value: 0 },
      uSnowLineM: { value: 2600 },
      uTreeLineM: { value: 2400 }
    };
    const lowPowerDefines: Record<string, number> = lowPower ? { LOW_POWER: 1 } : {};
    const terrainMat = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERTEX_SHADER,
      fragmentShader: TERRAIN_FRAGMENT_SHADER,
      uniforms: terrainUniforms,
      defines: lowPowerDefines
    });
    const terrainMesh = new THREE.Mesh(new THREE.BufferGeometry(), terrainMat);
    terrainMesh.frustumCulled = false;
    scene.add(terrainMesh);

    // 4b. Sea / lake surface with a live mirrored reflection probe
    const envSize = lowPower ? 128 : 256;
    const envRT = new THREE.WebGLCubeRenderTarget(envSize, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter
    });
    const envCam = new THREE.CubeCamera(0.5, 2400, envRT);
    scene.add(envCam);
    let envFace = 0;
    let envReady = false;
    const waterUniforms = {
      ...atmoUniforms,
      uEnvMap: { value: envRT.texture },
      uHasEnv: { value: 0 },
      uTime: { value: 0 },
      uWind: { value: 0.2 },
      uWindDir: { value: new THREE.Vector2(0.8, 0.6) },
      uNight: nightU,
      uEnvMaxLod: { value: Math.log2(envSize) - 1 }
    };
    const waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms: waterUniforms,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2
    });
    const waterMesh = new THREE.Mesh(new THREE.BufferGeometry(), waterMat);
    waterMesh.frustumCulled = false;
    waterMesh.visible = false;
    scene.add(waterMesh);
    let waterProbeY = -2.3;

    // 4c. Real OSM Roads & Streetlight Pools
    const roadUniforms = {
      ...atmoUniforms,
      ...groundMapUniforms,
      uFogColor: fogColorU,
      uNight: nightU,
      uWet: { value: 0 }
    };
    const roadsMat = new THREE.ShaderMaterial({
      vertexShader: ROAD_VERTEX_SHADER,
      fragmentShader: ROAD_FRAGMENT_SHADER,
      uniforms: roadUniforms,
      defines: lowPowerDefines,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    const initialGround = groundHeightSampler(landscapeInputsRef.current.terrain.grid);
    const roadsMesh = new THREE.Mesh(buildRoadsGeometry(roads, initialGround), roadsMat);
    roadsMesh.visible = showBuildings && roads.length > 0;
    roadsMeshRef.current = roadsMesh;
    scene.add(roadsMesh);

    const lampUniforms = {
      uNight: nightU,
      uPixelRatio: { value: pixelRatio },
      uExposureBoost: atmoUniforms.uExposureBoost
    };
    const lampMat = new THREE.ShaderMaterial({
      vertexShader: STREET_LAMP_VERTEX_SHADER,
      fragmentShader: STREET_LAMP_FRAGMENT_SHADER,
      uniforms: lampUniforms,
      transparent: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const lampPoints = new THREE.Points(buildStreetLampGeometry(roads, initialGround), lampMat);
    lampPoints.renderOrder = 5;
    lampPoints.visible = showBuildings && roads.length > 0;
    lampsRef.current = lampPoints;
    scene.add(lampPoints);

    // 5. 3D Building & Structure Silhouettes (OSM / PLATEAU / far skyline share one relighting shader)
    const buildingUniforms = {
      ...atmoUniforms,
      uBaseColor: { value: new THREE.Color(0.018, 0.022, 0.032) },
      uFogColor: fogColorU,
      uRimColor: { value: new THREE.Color(0.04, 0.06, 0.11) },
      uNight: nightU
    };
    const buildingsMat = new THREE.ShaderMaterial({
      vertexShader: BUILDING_VERTEX_SHADER,
      fragmentShader: BUILDING_FRAGMENT_SHADER,
      uniforms: buildingUniforms,
      side: THREE.DoubleSide
    });
    const buildingsMesh = new THREE.Mesh(buildBuildingsGeometry(buildings, initialGround), buildingsMat);
    buildingsMesh.visible = showBuildings && buildings.length > 0 && !landscapeInputsRef.current.plateauActive;
    buildingsMeshRef.current = buildingsMesh;
    scene.add(buildingsMesh);

    const plateauMesh = new THREE.Mesh(
      plateau ? buildPlateauGeometry(plateau, initialGround) : new THREE.BufferGeometry(),
      buildingsMat
    );
    plateauMesh.visible = landscapeInputsRef.current.plateauActive;
    plateauMeshRef.current = plateauMesh;
    scene.add(plateauMesh);

    const skylineMat = new THREE.ShaderMaterial({
      vertexShader: BUILDING_VERTEX_SHADER,
      fragmentShader: BUILDING_FRAGMENT_SHADER,
      uniforms: buildingUniforms,
      defines: { FAR_SKYLINE: 1 }
    });
    const skylineMesh = new THREE.Mesh(new THREE.BufferGeometry(), skylineMat);
    skylineMesh.frustumCulled = false;
    scene.add(skylineMesh);

    const rebuildLandscape = () => {
      const { terrain: terr, waterBodies: wb, lightPollution: lp } = landscapeInputsRef.current;
      const grid = terr.grid;
      if (!grid) return;
      const land = buildLandscapeGeometry(grid, wb, { lowPower });
      terrainMesh.geometry.dispose();
      terrainMesh.geometry = land.terrain;
      waterMesh.geometry.dispose();
      waterMesh.geometry = land.water ?? new THREE.BufferGeometry();
      waterMesh.visible = !!land.water;
      waterProbeY = land.waterProbeY;
      envReady = false;
      waterUniforms.uHasEnv.value = 0;
      atmoUniforms.uObsElevM.value = grid.demObserverElevM;
      skylineMesh.geometry.dispose();
      skylineMesh.geometry = buildFarSkylineGeometry(terr, lp.azimuthGlow, lp.bortle, wb, lowPower);
    };
    rebuildLandscapeRef.current = rebuildLandscape;
    rebuildLandscape();
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__yozoradarScene = {
        scene,
        terrainMesh,
        waterMesh,
        skylineMesh,
        plateauMesh,
        buildingsMesh,
        camState: camStateRef.current,
        move: moveRef.current,
        propsRef,
        meteorLayer,
        get meteorActivity() {
          return meteorActivity;
        },
        /** Preview: launch n meteors from the strongest active shower (or sporadics) */
        spawnMeteors(n = 5) {
          const src = meteorSources.find((m) => m.radiant) ?? { radiant: null, hourlyRate: 1, speedKms: SPORADIC_SPEED_KMS, r: 3 };
          const t = (performance.now() - startMs) * 0.001;
          let ok = 0;
          for (let i = 0; i < n; i++) if (meteorLayer.spawn(src, t, 5.5)) ok++;
          return ok;
        }
      };
    }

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
        st.targetFovDeg = Math.max(MIN_FOV_DEG, Math.min(MAX_FOV_DEG, pinchStartFov * ratio));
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
      // Multiplicative zoom: equally responsive at 100 deg and at telescope-like 12 deg
      st.targetFovDeg = Math.max(MIN_FOV_DEG, Math.min(MAX_FOV_DEG, st.targetFovDeg * Math.exp(e.deltaY * 0.0011)));
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    // Free move (Minecraft-style): WASD / arrows walk, Space / E rise, Shift / Q sink, R returns home
    const onMoveKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target as Element | null) || isTypingTarget(document.activeElement)) return;
      const mv = moveRef.current;
      if (MOVE_CODES.has(e.code)) {
        mv.keys.add(e.code);
        mv.returning = false;
        // Keep Space / arrows from scrolling the page or "clicking" a focused button
        if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      } else if (e.code === 'KeyR' && !e.repeat) {
        mv.returning = true;
        mv.keys.clear();
      }
    };
    const onMoveKeyUp = (e: KeyboardEvent) => {
      moveRef.current.keys.delete(e.code);
      if (e.code === 'Space') e.preventDefault();
    };
    const clearMoveKeys = () => moveRef.current.keys.clear();
    window.addEventListener('keydown', onMoveKeyDown);
    window.addEventListener('keyup', onMoveKeyUp);
    window.addEventListener('blur', clearMoveKeys);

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
      const p = vec.clone().add(camera.position).project(camera);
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
        forecast: curForecast,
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

      // --- Free move ---
      const mv = moveRef.current;
      const groundAt = groundFnRef.current;
      if (mv.returning) {
        mv.vel.set(0, 0, 0);
        mv.pos.multiplyScalar(Math.exp(-dt * 3.2));
        if (mv.pos.lengthSq() < 0.0025) {
          mv.pos.set(0, 0, 0);
          mv.returning = false;
        }
      } else {
        const k = mv.keys;
        const fwdIn = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
        const rightIn = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
        const upIn =
          (k.has('Space') || k.has('KeyE') ? 1 : 0) - (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyQ') ? 1 : 0);
        const azR = THREE.MathUtils.degToRad(st.azDeg);
        const heightAbove = Math.max(0, mv.pos.y - groundAt(mv.pos.x, mv.pos.z));
        const speedH = 7 + heightAbove * 0.3;
        const speedV = 6 + heightAbove * 0.22;
        const inLen = Math.hypot(fwdIn, rightIn) || 1;
        const tvx = ((Math.sin(azR) * fwdIn + Math.cos(azR) * rightIn) / inLen) * speedH;
        const tvz = ((-Math.cos(azR) * fwdIn + Math.sin(azR) * rightIn) / inLen) * speedH;
        const a = 1 - Math.exp(-dt * 6);
        mv.vel.x += (tvx - mv.vel.x) * a;
        mv.vel.z += (tvz - mv.vel.z) * a;
        mv.vel.y += (upIn * speedV - mv.vel.y) * a;
        // Soft horizontal envelope: outward motion eases to a stop near the 450 m edge
        const r = Math.hypot(mv.pos.x, mv.pos.z);
        if (r > MOVE_SOFT_M) {
          const ox = mv.pos.x / r;
          const oz = mv.pos.z / r;
          const vOut = mv.vel.x * ox + mv.vel.z * oz;
          if (vOut > 0) {
            const brake = THREE.MathUtils.smoothstep(r, MOVE_SOFT_M, MOVE_RADIUS_M);
            mv.vel.x -= ox * vOut * brake;
            mv.vel.z -= oz * vOut * brake;
          }
        }
        mv.pos.addScaledVector(mv.vel, dt);
        const r2 = Math.hypot(mv.pos.x, mv.pos.z);
        if (r2 > MOVE_RADIUS_M) {
          mv.pos.x *= MOVE_RADIUS_M / r2;
          mv.pos.z *= MOVE_RADIUS_M / r2;
        }
      }
      if (mv.pos.x !== 0 || mv.pos.z !== 0 || mv.pos.y !== 0) {
        const g = groundAt(mv.pos.x, mv.pos.z);
        // Never below eye height over the local ground (the origin keeps its classic 2 m eye)
        const floorY = Math.hypot(mv.pos.x, mv.pos.z) < 0.5 ? Math.min(0, g + EYE_HEIGHT_M) : g + EYE_HEIGHT_M;
        if (mv.pos.y < floorY) {
          mv.pos.y = floorY;
          if (mv.vel.y < 0) mv.vel.y = 0;
        }
        if (mv.pos.y > g + MAX_HEIGHT_M) {
          mv.pos.y = g + MAX_HEIGHT_M;
          if (mv.vel.y > 0) mv.vel.y = 0;
        }
      }
      camera.position.copy(mv.pos);
      // Sky dome, stars / DSOs, moon and meteors are at infinity: they travel with the eye
      skyDome.position.copy(mv.pos);
      celestialGroup.position.copy(mv.pos);
      meteorLayer.mesh.position.copy(mv.pos);

      const [lx, ly, lz] = azAltToVec3(st.azDeg, st.altDeg);
      camera.lookAt(mv.pos.x + lx * 100, mv.pos.y + ly * 100, mv.pos.z + lz * 100);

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

      // Wind-driven cloud advection (cumulative forecast wind + live real-time drift) & morph phase
      const cloudAdv = computeCloudAdvection(curForecast, curW, curCel.timestampMs, elapsed);
      sharedCloudMotion.uCloudDriftLow.value.set(cloudAdv.driftLow[0], cloudAdv.driftLow[1]);
      sharedCloudMotion.uCloudDriftMid.value.set(cloudAdv.driftMid[0], cloudAdv.driftMid[1]);
      sharedCloudMotion.uCloudDriftHigh.value.set(cloudAdv.driftHigh[0], cloudAdv.driftHigh[1]);
      sharedCloudMotion.uCloudMorph.value.set(cloudAdv.morph[0], cloudAdv.morph[1], cloudAdv.morph[2]);
      waterUniforms.uWindDir.value.set(cloudAdv.surfaceWindDirXZ[0], cloudAdv.surfaceWindDirXZ[1]);

      // Solar & Lunar eclipse uniforms (effective moonlight dims during lunar eclipse; daytime sky darkens during solar eclipse)
      const solarEc = curCel.eclipse?.solar;
      const lunarEc = curCel.eclipse?.lunar;
      const solarDarken = solarEc?.active ? solarEc.skyDarkening : 0;
      const effectiveMoonIllum = curCel.moon.illumination * (lunarEc?.active ? lunarEc.moonLightFactor : 1);

      // Update shared uniforms for both Sky Dome & Starfield
      skyUniforms.uSunDir.value.set(sx, sy, sz);
      skyUniforms.uMoonDir.value.set(mx, my, mz);
      skyUniforms.uMoonIllum.value = effectiveMoonIllum;
      skyUniforms.uSolarEclipse.value.set(
        solarEc?.active ? solarEc.obscuration : 0,
        solarEc?.active ? solarEc.totality : 0,
        solarDarken,
        solarEc?.active ? solarEc.moonRadiusRatio : 1
      );
      skyUniforms.uSolarMoonOffset.value.set(
        solarEc?.active ? solarEc.moonOffsetX : 10,
        solarEc?.active ? solarEc.moonOffsetY : 10
      );
      const jetKmh = curW.windHighSpeedKmh ?? Math.max(35, curW.windSpeedKmh * 4.2);
      const jetFactor = THREE.MathUtils.clamp((jetKmh - 25) / 115, 0, 1);
      const coldCrisp = THREE.MathUtils.clamp((18 - curW.temperatureC) / 24, 0, 1);
      const surfWindFactor = THREE.MathUtils.clamp(curW.windSpeedKmh / 35, 0, 1);
      const scintStrength = THREE.MathUtils.clamp(
        0.22 + jetFactor * 0.85 + coldCrisp * 0.38 + surfWindFactor * 0.2,
        0.15,
        1.65
      );
      const humNorm = THREE.MathUtils.clamp(curW.humidity / 100, 0, 1);
      const warmFactor = THREE.MathUtils.clamp((curW.temperatureC - 10) / 20, 0, 1);
      const visLoss = THREE.MathUtils.clamp(1 - curW.visibilityMeters / 24000, 0, 1);
      const hazeStrength = THREE.MathUtils.clamp(
        Math.pow(humNorm, 1.6) * (0.45 + 0.55 * warmFactor) + visLoss * 0.45,
        0,
        1
      );

      skyUniforms.uCloudLow.value = curW.cloudLow / 100;
      skyUniforms.uCloudMid.value = curW.cloudMid / 100;
      skyUniforms.uCloudHigh.value = curW.cloudHigh / 100;
      skyUniforms.uHumidity.value = curW.humidity / 100;
      skyUniforms.uHaze.value = hazeStrength;
      skyUniforms.uBortle.value = curLP.bortle;
      skyUniforms.uExposureBoost.value = exposureBoost;
      skyUniforms.uTime.value = elapsed;

      starUniforms.uSunDir.value.set(sx, sy, sz);
      starUniforms.uMoonDir.value.set(mx, my, mz);
      starUniforms.uMoonIllum.value = effectiveMoonIllum;
      starUniforms.uSolarEclipseDarken.value = solarDarken;
      starUniforms.uCloudLow.value = curW.cloudLow / 100;
      starUniforms.uCloudMid.value = curW.cloudMid / 100;
      starUniforms.uCloudHigh.value = curW.cloudHigh / 100;
      starUniforms.uBortle.value = curLP.bortle;
      starUniforms.uExposureBoost.value = exposureBoost;
      starUniforms.uScintillation.value = scintStrength;
      starUniforms.uHaze.value = hazeStrength;
      starUniforms.uTime.value = elapsed;

      for (let i = 0; i < 72; i++) {
        sharedLightGlow[i] = curLP.azimuthGlow[i] ?? 0;
      }

      // Moon billboard (hidden when Sun-Moon separation < 3 deg during solar eclipse so it never collides with sky dome silhouette)
      const cloudBlock = Math.min(1, (curW.cloudLow * 0.95 + curW.cloudMid * 0.65 + curW.cloudHigh * 0.3) / 100);
      const sunMoonDot = sx * mx + sy * my + sz * mz;
      const hideMoonForSolarEclipse = Boolean(solarEc?.active) || sunMoonDot > 0.9985;
      moonMesh.position.set(mv.pos.x + mx * 640, mv.pos.y + my * 640, mv.pos.z + mz * 640);
      moonMesh.lookAt(mv.pos);
      moonMesh.visible = curCel.moon.altitudeDeg > -2 && !hideMoonForSolarEclipse;
      moonMat.uniforms.uPhaseAngle.value = curCel.moon.phaseAngleDeg;
      moonMat.uniforms.uOpacity.value =
        (1 - cloudBlock * 0.72) * THREE.MathUtils.smoothstep(curCel.moon.altitudeDeg, -2, 4);
      moonMat.uniforms.uLunarShadow.value.set(
        lunarEc?.active ? lunarEc.shadowOffsetX : 10,
        lunarEc?.active ? lunarEc.shadowOffsetY : 10,
        lunarEc?.active ? lunarEc.umbraRadiusRatio : 2.65,
        lunarEc?.active ? lunarEc.penumbraRadiusRatio : 4.65
      );
      moonMat.uniforms.uLunarEclipse.value.set(
        lunarEc?.active ? lunarEc.umbralObscuration : 0,
        lunarEc?.active ? lunarEc.totality : 0
      );

      const eclipseLightScale = 1 - solarDarken * 0.92;
      const ambientTint = THREE.MathUtils.clamp((curCel.sun.altitudeDeg + 10) / 25, 0, 1) * eclipseLightScale;
      const nightness = THREE.MathUtils.clamp(Math.max((2 - curCel.sun.altitudeDeg) / 10, solarDarken * 0.85), 0, 1);
      const lpTint = Math.min(1, (curLP.bortle - 1) / 8);
      const dayFog = THREE.MathUtils.clamp((curCel.sun.altitudeDeg + 2) / 14, 0, 1) * eclipseLightScale;
      const twilightFog = Math.max(Math.exp(-Math.pow((curCel.sun.altitudeDeg + 3) / 6, 2)) * eclipseLightScale, solarDarken * 0.55);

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
      // Shared atmosphere state for terrain / water / roads / buildings
      atmoUniforms.uSunDir.value.set(sx, sy, sz);
      atmoUniforms.uMoonDir.value.set(mx, my, mz);
      atmoUniforms.uMoonIllum.value = effectiveMoonIllum;
      atmoUniforms.uSolarEclipseDarken.value = solarDarken;
      atmoUniforms.uBortle.value = curLP.bortle;
      atmoUniforms.uHumidity.value = curW.humidity / 100;
      atmoUniforms.uExposureBoost.value = exposureBoost;
      atmoUniforms.uCloudCover.value = cloudBlock * 0.9;
      atmoUniforms.uVisibilityM.value = curW.visibilityMeters > 0 ? curW.visibilityMeters : 24000;
      nightU.value = nightness;
      terrainUniforms.uHasBuildings.value = hasBuildingsRef.current;
      if (frameCount % 120 === 0) {
        const lines = snowAndTreeLine(curLat, curCel.timestampMs);
        terrainUniforms.uSnowLineM.value = lines.snowLineM;
        terrainUniforms.uTreeLineM.value = lines.treeLineM;
      }
      waterUniforms.uTime.value = elapsed;
      waterUniforms.uWind.value = THREE.MathUtils.clamp(curW.windSpeedKmh / 38, 0, 1);

      // Mirrored reflection probe: the cube camera sits at the eye's mirror image below the
      // nearest water surface, so lakes reflect the real sky, ridgelines, moon and city lights.
      if (waterMesh.visible) {
        const facesPerFrame = lowPower ? 1 : 2;
        envCam.position.set(mv.pos.x, 2 * waterProbeY - mv.pos.y, mv.pos.z);
        envCam.updateMatrixWorld(true);
        skyDome.position.copy(envCam.position);
        celestialGroup.position.copy(envCam.position);
        moonMesh.position.set(envCam.position.x + mx * 640, envCam.position.y + my * 640, envCam.position.z + mz * 640);
        meteorLayer.mesh.position.copy(envCam.position);
        if (envCam.coordinateSystem !== renderer.coordinateSystem) {
          envCam.coordinateSystem = renderer.coordinateSystem;
          envCam.updateCoordinateSystem();
        }
        const prevTarget = renderer.getRenderTarget();
        const prevPixelRatio = starUniforms.uPixelRatio.value;
        const prevCloudVol = skyUniforms.uCloudVolumetric.value;
        starUniforms.uPixelRatio.value = 0.45;
        lampUniforms.uPixelRatio.value = 0.45;
        skyUniforms.uCloudVolumetric.value = 0.0;
        waterMesh.visible = false;
        for (let f = 0; f < facesPerFrame; f++) {
          const last = envFace === 5;
          envRT.texture.generateMipmaps = last;
          renderer.setRenderTarget(envRT, envFace);
          renderer.render(scene, envCam.children[envFace] as THREE.Camera);
          if (last) {
            envReady = true;
            waterUniforms.uHasEnv.value = 1;
          }
          envFace = (envFace + 1) % 6;
        }
        waterMesh.visible = true;
        envRT.texture.generateMipmaps = true;
        skyDome.position.copy(mv.pos);
        celestialGroup.position.copy(mv.pos);
        moonMesh.position.set(mv.pos.x + mx * 640, mv.pos.y + my * 640, mv.pos.z + mz * 640);
        meteorLayer.mesh.position.copy(mv.pos);
        skyUniforms.uCloudVolumetric.value = prevCloudVol;
        starUniforms.uPixelRatio.value = prevPixelRatio;
        lampUniforms.uPixelRatio.value = pixelRatio;
        renderer.setRenderTarget(prevTarget);
        if (!envReady) waterUniforms.uHasEnv.value = 0;
      }

      // Milky Way map cross-fade (~1.6 s) once the lazy texture has arrived
      if (mwFade >= 0 && mwFade < 1) {
        mwFade = Math.min(1, mwFade + dt / 1.6);
        skyUniforms.uMwMix.value = mwFade * mwFade * (3 - 2 * mwFade);
      }
      // Narrow FOV = more aperture / magnification feel: deep-sky detection gains up to ~1.6 mag
      dsoZoomGain.value = THREE.MathUtils.clamp((60 - st.fovDeg) / 40, 0, 1) * 1.6;
      roadUniforms.uWet.value = THREE.MathUtils.clamp((curW.humidity - 82) / 16, 0, 1) * 0.7 + cloudBlock * 0.15;

      // Meteor showers active at the timeline moment (re-evaluated when the clock moves)
      const burstTriggered = propsRef.current.meteorBurstNonce !== lastBurstNonce;
      if (burstTriggered || Math.abs(curCel.timestampMs - meteorSourcesAtMs) > 60_000 || frameCount - meteorSourcesFrame > 600) {
        meteorSourcesAtMs = curCel.timestampMs;
        meteorSourcesFrame = frameCount;
        meteorActivity = activeShowers(curCel.timestampMs);
      }
      const moonPenalty = curCel.moon.altitudeDeg > 0 ? 1.6 * Math.pow(effectiveMoonIllum, 1.5) : 0;
      const meteorLM = Math.max(2.5, curLP.limitingMagnitude - moonPenalty + (curViewMode === 'photo' ? 0.8 : 0));
      if (burstTriggered || frameCount % 30 === 0 || meteorSources.length === 0) {
        meteorSources = meteorActivity
          .filter((a) => a.zhrNow >= 1)
          .map((a) => {
            const hor = equToHorizontal(a.raDeg / 15, a.decDeg, curLat, curCel.lstDeg);
            return {
              radiant: new THREE.Vector3(...azAltToVec3(hor.azimuthDeg, hor.altitudeDeg)),
              hourlyRate: hourlyRate(a.zhrNow, hor.altitudeDeg, meteorLM, a.shower.r),
              speedKms: a.shower.speedKms,
              r: a.shower.r
            };
          });
        meteorSources.push({
          radiant: null,
          hourlyRate: SPORADIC_ZHR / Math.pow(3, Math.max(0, 6.5 - meteorLM)),
          speedKms: SPORADIC_SPEED_KMS,
          r: 3
        });
      }
      if (burstTriggered) {
        lastBurstNonce = propsRef.current.meteorBurstNonce;
        if (propsRef.current.showMeteors) {
          meteorLayer.spawnBurst(meteorSources, elapsed, meteorLM, 3);
        }
      }
      meteorLayer.update({
        nowSec: elapsed,
        dt,
        sources: meteorSources,
        limitingMag: meteorLM,
        darkness: THREE.MathUtils.clamp((-curCel.sun.altitudeDeg - 4) / 10, 0, 1),
        fovDeg: st.fovDeg,
        enabled: propsRef.current.showMeteors,
        timeScale: propsRef.current.playing ? 6 : 1
      });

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
        const offM = Math.hypot(mv.pos.x, mv.pos.z);
        const heightM = mv.pos.y - groundAt(mv.pos.x, mv.pos.z);
        if (offM > 1 || Math.abs(mv.pos.y) > 0.5) {
          const brg = ((Math.atan2(mv.pos.x, -mv.pos.z) * 180) / Math.PI + 360) % 360;
          const bearing = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(brg / 45) % 8];
          setHudMove((prev) => {
            const next = { distM: Math.round(offM), bearing, heightM: Math.round(heightM) };
            return prev && prev.distM === next.distM && prev.heightM === next.heightM && prev.bearing === next.bearing ? prev : next;
          });
        } else {
          setHudMove((prev) => (prev ? null : prev));
        }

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

        const sunDark = Math.max(
          THREE.MathUtils.smoothstep(-curCel.sun.altitudeDeg, 3.0, 15.5),
          solarDarken * 0.65
        );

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
            if (sc) {
              const solarSub = solarEc?.active
                ? solarEc.totality > 0.95
                  ? 'Totality'
                  : solarEc.annular
                    ? `Annular ${Math.round(solarEc.obscuration * 100)}%`
                    : `Eclipse ${Math.round(solarEc.obscuration * 100)}%`
                : undefined;
              nextLabels.push({ id: 'sun', name: 'Sun', kind: 'sun', sub: solarSub, x: sc.x, y: sc.y });
            }
          }
          if (curCel.moon.altitudeDeg > -2 && !hideMoonForSolarEclipse) {
            const sc = projectToScreen(new THREE.Vector3(mx, my, mz).multiplyScalar(300), w, h);
            if (sc) {
              const lunarSub = lunarEc?.active
                ? lunarEc.totality > 0.95
                  ? 'Blood Moon'
                  : lunarEc.umbralObscuration > 0.01
                    ? `Umbra ${Math.round(lunarEc.umbralObscuration * 100)}%`
                    : 'Penumbra'
                : `${Math.round(curCel.moon.illumination * 100)}%`;
              nextLabels.push({
                id: 'moon',
                name: 'Moon',
                kind: 'moon',
                sub: lunarSub,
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
          // Deep-sky objects: bright ones at any zoom, fainter ones once zoomed in like a finder scope
          if (sunDark > 0.6) {
            const magCut = (curViewMode === 'photo' ? 7.5 : 6.0) + THREE.MathUtils.clamp((60 - st.fovDeg) / 40, 0, 1) * 2.5;
            for (const o of DEEP_SKY_OBJECTS) {
              if (o.mag > magCut) continue;
              const hor = equToHorizontal(o.raHours, o.decDeg, curLat, curCel.lstDeg);
              if (hor.altitudeDeg < 6) continue;
              const sc = projectToScreen(
                new THREE.Vector3(...azAltToVec3(hor.azimuthDeg, hor.altitudeDeg)).multiplyScalar(300),
                w,
                h
              );
              if (sc) {
                const short = o.designations[0].startsWith('M') ? o.designations[0] : o.name;
                nextLabels.push({ id: `dso-${o.id}`, name: short, kind: 'deepsky', x: sc.x, y: sc.y });
              }
            }
          }
          // Active meteor-shower radiants (ZHR >= 5 right now)
          if (sunDark > 0.45 && propsRef.current.showMeteors) {
            for (const a of meteorActivity) {
              if (a.zhrNow < 5) continue;
              const hor = equToHorizontal(a.raDeg / 15, a.decDeg, curLat, curCel.lstDeg);
              if (hor.altitudeDeg < 0) continue;
              const sc = projectToScreen(
                new THREE.Vector3(...azAltToVec3(hor.azimuthDeg, hor.altitudeDeg)).multiplyScalar(300),
                w,
                h
              );
              if (sc) {
                nextLabels.push({
                  id: `rad-${a.shower.code}`,
                  name: a.shower.name,
                  kind: 'radiant',
                  sub: `ZHR ${Math.round(a.zhrNow)}`,
                  x: sc.x,
                  y: sc.y
                });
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
      window.removeEventListener('keydown', onMoveKeyDown);
      window.removeEventListener('keyup', onMoveKeyUp);
      window.removeEventListener('blur', clearMoveKeys);
      disposed = true;
      window.clearTimeout(mwTimer);
      mwTexture?.dispose();
      dsoMat.dispose();
      dsoGeo.dispose();
      meteorLayer.dispose();
      // Render targets must be released while the renderer's GL state still exists
      envRT.dispose();
      renderer.dispose();
      skyMat.dispose();
      starMat.dispose();
      starGeo.dispose();
      constellationMat.dispose();
      constellationGeo.dispose();
      moonMat.dispose();
      roadsMat.dispose();
      roadsMesh.geometry.dispose();
      lampMat.dispose();
      lampPoints.geometry.dispose();
      terrainMat.dispose();
      terrainMesh.geometry.dispose();
      waterMat.dispose();
      waterMesh.geometry.dispose();
      buildingsMat.dispose();
      buildingsMesh.geometry.dispose();
      plateauMesh.geometry.dispose();
      skylineMat.dispose();
      skylineMesh.geometry.dispose();
      rebuildLandscapeRef.current = null;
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

          if (lbl.kind === 'deepsky') {
            return (
              <div
                key={lbl.id}
                style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, 70%)` }}
                className="absolute top-0 left-0 text-[10px] tracking-wide text-violet-200/70 whitespace-nowrap"
              >
                {lbl.name}
              </div>
            );
          }

          if (lbl.kind === 'radiant') {
            return (
              <div
                key={lbl.id}
                style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -50%)` }}
                className="absolute top-0 left-0 flex flex-col items-center"
              >
                <div className="w-5 h-5 rounded-full border border-dashed border-amber-200/60" />
                <div className="mt-0.5 text-[10px] text-amber-100/75 whitespace-nowrap">
                  {lbl.name}
                  {lbl.sub && <span className="ml-1 font-mono-num opacity-70">{lbl.sub}</span>}
                </div>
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
          {hudMove && (
            <>
              <span className="text-slate-600">•</span>
              <span className="text-emerald-200/90">
                {hudMove.distM > 0 ? `${hudMove.distM}m ${hudMove.bearing}` : 'ORIGIN'} · ALT +{Math.max(0, hudMove.heightM)}m
              </span>
              <kbd className="text-[10px] text-slate-400" title="Return to the observation point">
                R
              </kbd>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
