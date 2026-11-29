import * as Astronomy from 'astronomy-engine';

const DEG2RAD = Math.PI / 180;

const SUN_RADIUS_KM = 695_700;
const MOON_RADIUS_KM = 1_737.4;
const EARTH_RADIUS_KM = 6_378.137;
const KM_PER_AU = Astronomy.KM_PER_AU;

export interface SolarEclipseState {
  active: boolean;
  /** Fraction (0..1) of the Sun's apparent disk area covered by the Moon */
  obscuration: number;
  /** 0..1 totality factor (1 when Moon fully covers Sun) */
  totality: number;
  /** True when Moon is entirely inside the Sun's disk (ring of fire) */
  annular: boolean;
  /** Non-linear perceptual sky darkening (0..1) for shaders & terrain */
  skyDarkening: number;
  /** Moon center offset relative to Sun center in Sun-radii units (+X = right/east, +Y = up) */
  moonOffsetX: number;
  moonOffsetY: number;
  /** Apparent angular radius ratio: R_moon / R_sun (~0.93..1.07) */
  moonRadiusRatio: number;
  /** Apparent angular radius of the Sun in radians */
  sunAngularRadiusRad: number;
}

export interface LunarEclipseState {
  active: boolean;
  /** Fraction (0..1) of Moon disk inside Earth's penumbra */
  penumbralFraction: number;
  /** Fraction (0..1) of Moon disk inside Earth's umbra */
  umbralObscuration: number;
  /** 0..1 totality factor (1 when entire Moon is inside Earth's umbra) */
  totality: number;
  /** Earth shadow center offset relative to Moon center in Moon-radii units (+X = right, +Y = up) */
  shadowOffsetX: number;
  shadowOffsetY: number;
  /** Earth's umbra angular radius divided by Moon's angular radius (~2.55..2.75) */
  umbraRadiusRatio: number;
  /** Earth's penumbra angular radius divided by Moon's angular radius (~4.5..4.8) */
  penumbraRadiusRatio: number;
  /** Multiplier (0.012..1.0) applied to moonlight sky wash & ground illumination */
  moonLightFactor: number;
}

export interface EclipseState {
  solar: SolarEclipseState;
  lunar: LunarEclipseState;
}

export interface UpcomingEclipse {
  id: string;
  type: 'solar' | 'lunar';
  kind: 'penumbral' | 'partial' | 'annular' | 'total';
  peakMs: number;
  obscuration: number; // 0..1
  azimuthDeg: number;
  altitudeDeg: number;
  labelJa: string;
  labelEn: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Fraction (0..1) of circle A (radius rA) overlapped by circle B (radius rB) at center distance d */
function circleOverlapFraction(rA: number, rB: number, d: number): number {
  if (d >= rA + rB) return 0;
  if (d <= Math.abs(rA - rB)) {
    return rB >= rA ? 1 : (rB * rB) / (rA * rA);
  }
  const rA2 = rA * rA;
  const rB2 = rB * rB;
  const d2 = d * d;
  const alpha = Math.acos(clamp((d2 + rA2 - rB2) / (2 * d * rA), -1, 1));
  const beta = Math.acos(clamp((d2 + rB2 - rA2) / (2 * d * rB), -1, 1));
  const area =
    rA2 * alpha +
    rB2 * beta -
    0.5 * Math.sqrt(Math.max(0, (-d + rA + rB) * (d + rA - rB) * (d - rA + rB) * (d + rA + rB)));
  return clamp(area / (Math.PI * rA2), 0, 1);
}

/** Unit vector in Three.js horizontal frame (+X = East, +Y = Up, -Z = North) */
function horToSceneVec(azDeg: number, altDeg: number): [number, number, number] {
  const az = azDeg * DEG2RAD;
  const alt = altDeg * DEG2RAD;
  const c = Math.cos(alt);
  return [c * Math.sin(az), Math.sin(alt), -c * Math.cos(az)];
}

function cross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function dot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Build local screen-aligned tangent basis (right, up) perpendicular to look direction `dir` */
function tangentBasis(dir: [number, number, number]): {
  right: [number, number, number];
  up: [number, number, number];
} {
  const worldUp: [number, number, number] = Math.abs(dir[1]) > 0.995 ? [0, 0, -1] : [0, 1, 0];
  const right = normalize(cross(dir, worldUp));
  const up = normalize(cross(right, dir));
  return { right, up };
}

const INACTIVE_SOLAR: SolarEclipseState = {
  active: false,
  obscuration: 0,
  totality: 0,
  annular: false,
  skyDarkening: 0,
  moonOffsetX: 10,
  moonOffsetY: 10,
  moonRadiusRatio: 1,
  sunAngularRadiusRad: 0.00465
};

const INACTIVE_LUNAR: LunarEclipseState = {
  active: false,
  penumbralFraction: 0,
  umbralObscuration: 0,
  totality: 0,
  shadowOffsetX: 10,
  shadowOffsetY: 10,
  umbraRadiusRatio: 2.65,
  penumbraRadiusRatio: 4.65,
  moonLightFactor: 1
};

/**
 * Compute instantaneous topocentric Solar Eclipse and geocentric-shadow Lunar Eclipse state
 * at the given observer location and timestamp.
 */
export function computeEclipseState(
  lat: number,
  lon: number,
  elevationM: number,
  timestampMs: number
): EclipseState {
  const time = Astronomy.MakeTime(new Date(timestampMs));
  const observer = new Astronomy.Observer(lat, lon, Math.max(0, elevationM));

  // Topocentric equatorial & horizontal coordinates (unrefracted for exact angular separation)
  const sunEq = Astronomy.Equator(Astronomy.Body.Sun, time, observer, true, true);
  const moonEq = Astronomy.Equator(Astronomy.Body.Moon, time, observer, true, true);
  const sunHor = Astronomy.Horizon(time, observer, sunEq.ra, sunEq.dec);
  const moonHor = Astronomy.Horizon(time, observer, moonEq.ra, moonEq.dec);

  const sunVec = horToSceneVec(sunHor.azimuth, sunHor.altitude);
  const moonVec = horToSceneVec(moonHor.azimuth, moonHor.altitude);

  const sunDistKm = sunEq.dist * KM_PER_AU;
  const moonDistKm = moonEq.dist * KM_PER_AU;
  const sunAngRad = Math.asin(clamp(SUN_RADIUS_KM / sunDistKm, 0.001, 0.02));
  const moonAngRad = Math.asin(clamp(MOON_RADIUS_KM / moonDistKm, 0.001, 0.02));

  // --- 1. Solar Eclipse (topocentric) ---
  let solar: SolarEclipseState = INACTIVE_SOLAR;
  const cosSepSM = clamp(dot(sunVec, moonVec), -1, 1);
  const sepSM = Math.acos(cosSepSM);

  if (sepSM < sunAngRad + moonAngRad) {
    const obscuration = circleOverlapFraction(sunAngRad, moonAngRad, sepSM);
    const moonRadiusRatio = moonAngRad / sunAngRad;
    const isTotalContact = moonAngRad >= sunAngRad && sepSM <= moonAngRad - sunAngRad;
    const annular = moonAngRad < sunAngRad && sepSM + moonAngRad <= sunAngRad;
    const totality = isTotalContact
      ? 1
      : moonAngRad >= sunAngRad
        ? smoothstep(0.985, 1.0, obscuration)
        : 0;

    // Human-perceived sky darkening: subtle until ~80%, plunges dramatically 90% -> 100%
    const rawDark = Math.pow(obscuration, 3.4) * 0.62 + smoothstep(0.92, 1.0, obscuration) * 0.36;
    const skyDarkening = annular ? Math.min(0.84, rawDark) : Math.min(0.985, rawDark + totality * 0.04);

    const { right, up } = tangentBasis(sunVec);
    const moonOffsetX = dot(moonVec, right) / sunAngRad;
    const moonOffsetY = dot(moonVec, up) / sunAngRad;

    solar = {
      active: true,
      obscuration,
      totality,
      annular,
      skyDarkening,
      moonOffsetX,
      moonOffsetY,
      moonRadiusRatio,
      sunAngularRadiusRad: sunAngRad
    };
  }

  // --- 2. Lunar Eclipse (Earth shadow at Moon's distance) ---
  let lunar: LunarEclipseState = INACTIVE_LUNAR;
  // Fast pre-check: Moon must be near opposition (> 175 deg from Sun)
  if (cosSepSM < -0.996) {
    const sunGeo = Astronomy.GeoVector(Astronomy.Body.Sun, time, true);
    const moonGeo = Astronomy.GeoVector(Astronomy.Body.Moon, time, true);
    const sunGeoDistKm = sunGeo.Length() * KM_PER_AU;
    const moonGeoDistKm = moonGeo.Length() * KM_PER_AU;

    const sunGeoUnit: [number, number, number] = [
      sunGeo.x / sunGeo.Length(),
      sunGeo.y / sunGeo.Length(),
      sunGeo.z / sunGeo.Length()
    ];
    const moonGeoUnit: [number, number, number] = [
      moonGeo.x / moonGeo.Length(),
      moonGeo.y / moonGeo.Length(),
      moonGeo.z / moonGeo.Length()
    ];

    // Antisolar direction in J2000 EQJ
    const antiSunEqj = new Astronomy.Vector(-sunGeoUnit[0], -sunGeoUnit[1], -sunGeoUnit[2], time);
    const sepAnti = Math.acos(clamp(dot([-sunGeoUnit[0], -sunGeoUnit[1], -sunGeoUnit[2]], moonGeoUnit), -1, 1));

    // Earth's umbral & penumbral angular radii at Moon's distance (with 1.02 atmospheric enlargement per IAU/Danjon)
    const earthPi = Math.asin(EARTH_RADIUS_KM / moonGeoDistKm); // lunar horizontal parallax
    const sunPi = Math.asin(EARTH_RADIUS_KM / sunGeoDistKm); // solar parallax
    const sunGeoAngRad = Math.asin(SUN_RADIUS_KM / sunGeoDistKm);
    const moonGeoAngRad = Math.asin(MOON_RADIUS_KM / moonGeoDistKm);
    const umbraRad = Math.max(0.001, (earthPi + sunPi - sunGeoAngRad) * 1.02);
    const penumbraRad = (earthPi + sunPi + sunGeoAngRad) * 1.02;

    if (sepAnti < penumbraRad + moonGeoAngRad) {
      const penumbralFraction = circleOverlapFraction(moonGeoAngRad, penumbraRad, sepAnti);
      const umbralObscuration = circleOverlapFraction(moonGeoAngRad, umbraRad, sepAnti);
      const totality =
        sepAnti + moonGeoAngRad <= umbraRad
          ? 1
          : smoothstep(0.96, 1.0, umbralObscuration);

      // Rotate geocentric Moon and Antisolar directions into observer's Horizontal frame (x=N, y=W, z=Up)
      const rotEqjHor = Astronomy.Rotation_EQJ_HOR(time, observer);
      const antiHorVec = Astronomy.RotateVector(rotEqjHor, antiSunEqj);
      const moonGeoHorVec = Astronomy.RotateVector(
        rotEqjHor,
        new Astronomy.Vector(moonGeoUnit[0], moonGeoUnit[1], moonGeoUnit[2], time)
      );

      // Convert Astronomy HOR (x=N, y=W, z=Up) -> Three.js scene (+X=E, +Y=Up, -Z=N)
      const antiScene = normalize([-antiHorVec.y, antiHorVec.z, -antiHorVec.x]);
      const moonGeoScene = normalize([-moonGeoHorVec.y, moonGeoHorVec.z, -moonGeoHorVec.x]);

      const { right, up } = tangentBasis(moonGeoScene);
      const shadowOffsetX = dot(antiScene, right) / moonGeoAngRad;
      const shadowOffsetY = dot(antiScene, up) / moonGeoAngRad;

      // Moonlight dims subtly in penumbra and drops drastically in umbra (totality ~1.5% residual red glow)
      const penDim = 1 - 0.35 * penumbralFraction;
      const umbDim = 1 - 0.985 * Math.pow(umbralObscuration, 0.85);
      const moonLightFactor = clamp(Math.min(penDim, umbDim), 0.012, 1);

      lunar = {
        active: true,
        penumbralFraction,
        umbralObscuration,
        totality,
        shadowOffsetX,
        shadowOffsetY,
        umbraRadiusRatio: umbraRad / moonGeoAngRad,
        penumbraRadiusRatio: penumbraRad / moonGeoAngRad,
        moonLightFactor
      };
    }
  }

  return { solar, lunar };
}

function solarKindLabels(kind: Astronomy.EclipseKind): { labelJa: string; labelEn: string } {
  switch (kind) {
    case Astronomy.EclipseKind.Total:
      return { labelJa: '皆既日食', labelEn: 'Total Solar' };
    case Astronomy.EclipseKind.Annular:
      return { labelJa: '金環日食', labelEn: 'Annular Solar' };
    default:
      return { labelJa: '部分日食', labelEn: 'Partial Solar' };
  }
}

function lunarKindLabels(kind: Astronomy.EclipseKind): { labelJa: string; labelEn: string } {
  switch (kind) {
    case Astronomy.EclipseKind.Total:
      return { labelJa: '皆既月食', labelEn: 'Total Lunar' };
    case Astronomy.EclipseKind.Partial:
      return { labelJa: '部分月食', labelEn: 'Partial Lunar' };
    default:
      return { labelJa: '半影月食', labelEn: 'Penumbral Lunar' };
  }
}

/**
 * Find the next visible local Solar Eclipses and visible Partial/Total Lunar Eclipses
 * from the given observer location and starting timestamp.
 */
export function findUpcomingEclipses(
  lat: number,
  lon: number,
  elevationM: number,
  fromMs: number,
  maxSolar = 3,
  maxLunar = 3
): { solar: UpcomingEclipse[]; lunar: UpcomingEclipse[] } {
  const observer = new Astronomy.Observer(lat, lon, Math.max(0, elevationM));
  // Start slightly earlier so an eclipse currently in progress is included
  const startDate = new Date(fromMs - 6 * 3600_000);

  const solarList: UpcomingEclipse[] = [];
  try {
    let se = Astronomy.SearchLocalSolarEclipse(startDate, observer);
    for (let i = 0; i < 36 && solarList.length < maxSolar; i++) {
      // Only include eclipses where the Sun is above the horizon at peak (or well visible)
      if (se.peak.altitude > 0.5 && se.obscuration >= 0.02) {
        const peakTime = se.peak.time;
        const eq = Astronomy.Equator(Astronomy.Body.Sun, peakTime, observer, true, true);
        const hor = Astronomy.Horizon(peakTime, observer, eq.ra, eq.dec, 'normal');
        const labels = solarKindLabels(se.kind);
        solarList.push({
          id: `se-${peakTime.date.getTime()}`,
          type: 'solar',
          kind: se.kind,
          peakMs: peakTime.date.getTime(),
          obscuration: se.obscuration,
          azimuthDeg: hor.azimuth,
          altitudeDeg: hor.altitude,
          ...labels
        });
      }
      se = Astronomy.NextLocalSolarEclipse(se.peak.time, observer);
    }
  } catch {
    // Safety guard for extreme dates
  }

  const lunarList: UpcomingEclipse[] = [];
  try {
    let le = Astronomy.SearchLunarEclipse(startDate);
    for (let i = 0; i < 40 && lunarList.length < maxLunar; i++) {
      if (le.kind !== Astronomy.EclipseKind.Penumbral) {
        const peakTime = le.peak;
        const eq = Astronomy.Equator(Astronomy.Body.Moon, peakTime, observer, true, true);
        const hor = Astronomy.Horizon(peakTime, observer, eq.ra, eq.dec, 'normal');
        if (hor.altitude > 1.0) {
          const labels = lunarKindLabels(le.kind);
          lunarList.push({
            id: `le-${peakTime.date.getTime()}`,
            type: 'lunar',
            kind: le.kind,
            peakMs: peakTime.date.getTime(),
            obscuration: le.obscuration,
            azimuthDeg: hor.azimuth,
            altitudeDeg: hor.altitude,
            ...labels
          });
        }
      }
      le = Astronomy.NextLunarEclipse(le.peak);
    }
  } catch {
    // Safety guard for extreme dates
  }

  return { solar: solarList, lunar: lunarList };
}
