import * as Astronomy from 'astronomy-engine';
import { computeEclipseState } from './eclipses';
import type { CelestialBodyPos, CelestialSnapshot, TerrainProfile } from './types';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface StarRecord {
  name: string;
  raHours: number;
  decDeg: number;
  mag: number;
  bv: number; // color index (-0.3 blue to +1.8 red)
}

// Curated catalog of prominent real navigation & constellation stars (J2000)
export const BRIGHT_STARS: StarRecord[] = [
  { name: 'Sirius', raHours: 6.7525, decDeg: -16.7161, mag: -1.46, bv: 0.0 },
  { name: 'Canopus', raHours: 6.3992, decDeg: -52.6957, mag: -0.74, bv: 0.15 },
  { name: 'Rigil Kentaurus', raHours: 14.6601, decDeg: -60.834, mag: -0.27, bv: 0.71 },
  { name: 'Arcturus', raHours: 14.261, decDeg: 19.1824, mag: -0.05, bv: 1.23 },
  { name: 'Vega', raHours: 18.6156, decDeg: 38.7837, mag: 0.03, bv: 0.0 },
  { name: 'Capella', raHours: 5.2782, decDeg: 45.998, mag: 0.08, bv: 0.8 },
  { name: 'Rigel', raHours: 5.2423, decDeg: -8.2016, mag: 0.13, bv: -0.03 },
  { name: 'Procyon', raHours: 7.655, decDeg: 5.225, mag: 0.34, bv: 0.42 },
  { name: 'Achernar', raHours: 1.6286, decDeg: -57.2368, mag: 0.46, bv: -0.16 },
  { name: 'Betelgeuse', raHours: 5.9195, decDeg: 7.4071, mag: 0.42, bv: 1.85 },
  { name: 'Hadar', raHours: 14.0637, decDeg: -60.373, mag: 0.61, bv: -0.23 },
  { name: 'Altair', raHours: 19.8464, decDeg: 8.8683, mag: 0.76, bv: 0.22 },
  { name: 'Acrux', raHours: 12.4433, decDeg: -63.0991, mag: 0.76, bv: -0.24 },
  { name: 'Aldebaran', raHours: 4.5987, decDeg: 16.5093, mag: 0.86, bv: 1.54 },
  { name: 'Antares', raHours: 16.4901, decDeg: -26.432, mag: 0.96, bv: 1.83 },
  { name: 'Spica', raHours: 13.4199, decDeg: -11.1613, mag: 0.97, bv: -0.23 },
  { name: 'Pollux', raHours: 7.7553, decDeg: 28.0262, mag: 1.14, bv: 1.0 },
  { name: 'Fomalhaut', raHours: 22.9608, decDeg: -29.6222, mag: 1.16, bv: 0.09 },
  { name: 'Deneb', raHours: 20.6905, decDeg: 45.2803, mag: 1.25, bv: 0.09 },
  { name: 'Mimosa', raHours: 12.7953, decDeg: -59.6888, mag: 1.25, bv: -0.23 },
  { name: 'Regulus', raHours: 10.1395, decDeg: 11.9672, mag: 1.35, bv: -0.11 },
  { name: 'Adhara', raHours: 6.9771, decDeg: -28.9721, mag: 1.5, bv: -0.21 },
  { name: 'Castor', raHours: 7.5767, decDeg: 31.8883, mag: 1.58, bv: 0.03 },
  { name: 'Gacrux', raHours: 12.5194, decDeg: -57.1132, mag: 1.63, bv: 1.59 },
  { name: 'Shaula', raHours: 17.5601, decDeg: -37.1038, mag: 1.62, bv: -0.22 },
  { name: 'Bellatrix', raHours: 5.4189, decDeg: 6.3497, mag: 1.64, bv: -0.22 },
  { name: 'Elnath', raHours: 5.4382, decDeg: 28.6075, mag: 1.65, bv: -0.13 },
  { name: 'Miaplacidus', raHours: 9.22, decDeg: -69.7172, mag: 1.67, bv: 0.0 },
  { name: 'Alnilam', raHours: 5.6036, decDeg: -1.2019, mag: 1.69, bv: -0.18 },
  { name: 'Alnair', raHours: 22.1372, decDeg: -46.961, mag: 1.74, bv: -0.13 },
  { name: 'Alnitak', raHours: 5.6793, decDeg: -1.9426, mag: 1.77, bv: -0.21 },
  { name: 'Alioth', raHours: 12.9005, decDeg: 55.9598, mag: 1.77, bv: -0.02 },
  { name: 'Dubhe', raHours: 11.0621, decDeg: 61.751, mag: 1.79, bv: 1.07 },
  { name: 'Mirfak', raHours: 3.4054, decDeg: 49.8612, mag: 1.8, bv: 0.48 },
  { name: 'Wezen', raHours: 7.1398, decDeg: -26.3932, mag: 1.83, bv: 0.68 },
  { name: 'Sargas', raHours: 17.6219, decDeg: -42.9978, mag: 1.86, bv: 0.4 },
  { name: 'Kaus Australis', raHours: 18.4029, decDeg: -34.3846, mag: 1.85, bv: -0.03 },
  { name: 'Avior', raHours: 8.3752, decDeg: -59.5095, mag: 1.86, bv: 1.28 },
  { name: 'Alkaid', raHours: 13.7923, decDeg: 49.3133, mag: 1.86, bv: -0.19 },
  { name: 'Menkalinan', raHours: 5.9921, decDeg: 44.9474, mag: 1.9, bv: 0.03 },
  { name: 'Atria', raHours: 16.8111, decDeg: -69.0277, mag: 1.91, bv: 1.44 },
  { name: 'Alhena', raHours: 6.6285, decDeg: 16.3993, mag: 1.93, bv: 0.0 },
  { name: 'Peacock', raHours: 20.4275, decDeg: -56.7351, mag: 1.94, bv: -0.2 },
  { name: 'Alsephina', raHours: 8.745, decDeg: -54.7088, mag: 1.96, bv: 0.04 },
  { name: 'Mirzam', raHours: 6.3783, decDeg: -17.9559, mag: 1.98, bv: -0.24 },
  { name: 'Polaris', raHours: 2.5303, decDeg: 89.2641, mag: 1.98, bv: 0.6 },
  { name: 'Alphard', raHours: 9.4598, decDeg: -8.6586, mag: 2.0, bv: 1.44 },
  { name: 'Mintaka', raHours: 5.5334, decDeg: -0.2991, mag: 2.23, bv: -0.22 },
  { name: 'Saiph', raHours: 5.7959, decDeg: -9.6696, mag: 2.09, bv: -0.17 },
  { name: 'Hamal', raHours: 2.1195, decDeg: 23.4624, mag: 2.0, bv: 1.15 },
  { name: 'Algieba', raHours: 10.3329, decDeg: 19.8415, mag: 2.08, bv: 1.15 },
  { name: 'Diphda', raHours: 0.7265, decDeg: -17.9866, mag: 2.04, bv: 1.02 },
  { name: 'Nunki', raHours: 18.9211, decDeg: -26.2967, mag: 2.05, bv: -0.22 },
  { name: 'Menkent', raHours: 14.1114, decDeg: -36.37, mag: 2.06, bv: 1.01 },
  { name: 'Mirach', raHours: 1.1622, decDeg: 35.6206, mag: 2.06, bv: 1.58 },
  { name: 'Alpheratz', raHours: 0.1398, decDeg: 29.0904, mag: 2.06, bv: -0.11 },
  { name: 'Rasalhague', raHours: 17.5822, decDeg: 12.56, mag: 2.07, bv: 0.15 },
  { name: 'Kochab', raHours: 14.8451, decDeg: 74.1555, mag: 2.08, bv: 1.47 },
  { name: 'Almach', raHours: 2.065, decDeg: 42.3297, mag: 2.1, bv: 1.21 },
  { name: 'Algol', raHours: 3.1361, decDeg: 40.9556, mag: 2.12, bv: -0.05 },
  { name: 'Denebola', raHours: 11.8177, decDeg: 14.5721, mag: 2.14, bv: 0.09 },
  { name: 'Mizar', raHours: 13.3988, decDeg: 54.9254, mag: 2.23, bv: 0.02 },
  { name: 'Merak', raHours: 11.0307, decDeg: 56.3824, mag: 2.37, bv: -0.02 },
  { name: 'Phecda', raHours: 11.8972, decDeg: 53.6948, mag: 2.44, bv: 0.0 },
  { name: 'Megrez', raHours: 12.257, decDeg: 57.0326, mag: 3.31, bv: 0.08 },
  { name: 'Schedar', raHours: 0.6751, decDeg: 56.5373, mag: 2.24, bv: 1.17 },
  { name: 'Caph', raHours: 0.1529, decDeg: 59.1498, mag: 2.28, bv: 0.34 },
  { name: 'Navi', raHours: 0.9451, decDeg: 60.7167, mag: 2.15, bv: -0.15 },
  { name: 'Ruchbah', raHours: 1.4303, decDeg: 60.2353, mag: 2.68, bv: 0.13 },
  { name: 'Segin', raHours: 1.9066, decDeg: 63.6701, mag: 3.35, bv: -0.15 },
  { name: 'Sadr', raHours: 20.3705, decDeg: 40.2567, mag: 2.23, bv: 0.67 },
  { name: 'Gienah Cyg', raHours: 20.7702, decDeg: 33.9703, mag: 2.48, bv: 1.03 },
  { name: 'Albireo', raHours: 19.512, decDeg: 27.9597, mag: 3.05, bv: 1.13 },
  { name: 'Markab', raHours: 23.0793, decDeg: 15.2053, mag: 2.49, bv: -0.04 },
  { name: 'Scheat', raHours: 23.0629, decDeg: 28.0828, mag: 2.42, bv: 1.67 },
  { name: 'Algenib', raHours: 0.2206, decDeg: 15.1836, mag: 2.83, bv: -0.23 },
  { name: 'Enif', raHours: 21.7364, decDeg: 9.875, mag: 2.38, bv: 1.53 },
  { name: 'Dschubba', raHours: 16.0056, decDeg: -22.6217, mag: 2.29, bv: -0.12 },
  { name: 'Graffias', raHours: 16.0906, decDeg: -19.8055, mag: 2.56, bv: -0.08 },
  { name: 'Lesath', raHours: 17.5127, decDeg: -37.2958, mag: 2.7, bv: -0.22 },
  { name: 'Sabik', raHours: 17.173, decDeg: -15.7249, mag: 2.43, bv: 0.06 },
  { name: 'Alnath (Pleione/Alcyone)', raHours: 3.7914, decDeg: 24.1051, mag: 2.87, bv: -0.09 },
  { name: 'Elnath S', raHours: 2.971, decDeg: 4.0897, mag: 2.53, bv: 1.64 },
  { name: 'Thuban', raHours: 14.0732, decDeg: 64.3758, mag: 3.65, bv: -0.05 },
  { name: 'Eltanin', raHours: 17.9434, decDeg: 51.4889, mag: 2.24, bv: 1.52 },
  { name: 'Alphecca', raHours: 15.5781, decDeg: 26.7147, mag: 2.22, bv: -0.02 },
  { name: 'Izar', raHours: 14.7498, decDeg: 27.0742, mag: 2.35, bv: 0.97 },
  { name: 'Unukalhai', raHours: 15.7378, decDeg: 6.4256, mag: 2.63, bv: 1.17 },
  { name: 'Zubeneschamali', raHours: 15.2833, decDeg: -9.3829, mag: 2.61, bv: -0.11 },
  { name: 'Zubenelgenubi', raHours: 14.848, decDeg: -16.0418, mag: 2.75, bv: 0.15 },
  { name: 'Rasalgethi', raHours: 17.2442, decDeg: 14.3903, mag: 3.37, bv: 1.44 },
  { name: 'Kaus Media', raHours: 18.3499, decDeg: -29.8281, mag: 2.7, bv: 1.38 },
  { name: 'Kaus Borealis', raHours: 18.466, decDeg: -25.4217, mag: 2.82, bv: 1.04 },
  { name: 'Ascella', raHours: 19.0434, decDeg: -29.88, mag: 2.6, bv: 0.08 },
  { name: 'Albaldah', raHours: 19.1627, decDeg: -21.0236, mag: 2.89, bv: 0.35 },
  { name: 'Tarazed', raHours: 19.771, decDeg: 10.6133, mag: 2.72, bv: 1.52 },
  { name: 'Alshain', raHours: 19.9219, decDeg: 6.4068, mag: 3.71, bv: 0.86 },
  { name: 'Sualocin', raHours: 20.6606, decDeg: 15.912, mag: 3.77, bv: -0.06 },
  { name: 'Deneb Algedi', raHours: 21.784, decDeg: -16.1273, mag: 2.85, bv: 0.29 },
  { name: 'Sadalmelik', raHours: 22.0964, decDeg: -0.3198, mag: 2.95, bv: 0.97 },
  { name: 'Sadalsuud', raHours: 21.526, decDeg: -5.5712, mag: 2.9, bv: 0.83 },
  { name: 'Ankaa', raHours: 0.4381, decDeg: -42.306, mag: 2.4, bv: 1.09 },
  { name: 'Cursa', raHours: 5.1308, decDeg: -5.0864, mag: 2.79, bv: 0.13 },
  { name: 'Zaurak', raHours: 3.9672, decDeg: -13.5085, mag: 2.95, bv: 1.59 },
  { name: 'Phact', raHours: 5.6608, decDeg: -34.0741, mag: 2.65, bv: -0.12 },
  { name: 'Suhail', raHours: 9.1333, decDeg: -43.4326, mag: 2.23, bv: 1.66 },
  { name: 'Naos', raHours: 8.0597, decDeg: -40.0031, mag: 2.21, bv: -0.26 },
  { name: 'Regor', raHours: 8.1589, decDeg: -47.3366, mag: 1.75, bv: -0.22 },
  { name: 'Aspidiske', raHours: 9.2848, decDeg: -59.2752, mag: 2.21, bv: 0.18 },
  { name: 'Acuben', raHours: 8.9747, decDeg: 11.8577, mag: 4.26, bv: 0.14 },
  { name: 'Cor Caroli', raHours: 12.9338, decDeg: 38.3184, mag: 2.89, bv: -0.12 },
  { name: 'Vindemiatrix', raHours: 13.0363, decDeg: 10.9591, mag: 2.85, bv: 0.94 },
  { name: 'Porrima', raHours: 12.6943, decDeg: -1.4494, mag: 2.74, bv: 0.36 },
  { name: 'Gienah Crv', raHours: 12.2634, decDeg: -17.5419, mag: 2.58, bv: -0.11 },
  { name: 'Kraz', raHours: 12.5731, decDeg: -23.3968, mag: 2.65, bv: 0.89 }
];

/**
 * Convert Azimuth (deg, 0=N, 90=E) and Altitude (deg) into a unit 3D vector
 * in Three.js world space where +X = East, +Y = Up (Zenith), -Z = North (+Z = South).
 * Note: (East, Up, South) = (+X, +Y, +Z) is right-handed.
 */
export function azAltToVec3(azimuthDeg: number, altitudeDeg: number): [number, number, number] {
  const az = azimuthDeg * DEG2RAD;
  const alt = altitudeDeg * DEG2RAD;
  const cosAlt = Math.cos(alt);
  const x = cosAlt * Math.sin(az); // East
  const y = Math.sin(alt); // Up
  const z = -cosAlt * Math.cos(az); // North is -Z
  return [x, y, z];
}

/**
 * Standard right-handed J2000 Equatorial unit vector:
 * +X = (RA=0h, Dec=0°), +Y = (RA=6h, Dec=0°), +Z = North Celestial Pole (Dec=+90°).
 */
export function raDecToEquatorialUnit(raHours: number, decDeg: number): [number, number, number] {
  const ra = raHours * 15 * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const cosD = Math.cos(dec);
  return [cosD * Math.cos(ra), cosD * Math.sin(ra), Math.sin(dec)];
}

/**
 * Orthonormal basis columns [eX, eY, eZ] transforming J2000 Equatorial unit vectors
 * into Three.js Horizontal world space (+X=E, +Y=Up, -Z=N), with determinant +1.
 */
export function computeEquatorialToHorizontalBasis(
  latDeg: number,
  lstDeg: number
): {
  eX: [number, number, number];
  eY: [number, number, number];
  eZ: [number, number, number];
} {
  const eq0 = equToHorizontal(0, 0, latDeg, lstDeg);
  const eq6 = equToHorizontal(6, 0, latDeg, lstDeg);
  const ncp = equToHorizontal(0, 90, latDeg, lstDeg);
  return {
    eX: azAltToVec3(eq0.azimuthDeg, eq0.altitudeDeg),
    eY: azAltToVec3(eq6.azimuthDeg, eq6.altitudeDeg),
    eZ: azAltToVec3(ncp.azimuthDeg, ncp.altitudeDeg)
  };
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

/**
 * Exact IAU J2000 Galactic orthonormal basis expressed in J2000 Equatorial coordinates:
 * - gCoreEq: Galactic Center (l=0°, b=0°), RA 266.4051°, Dec -28.93617°
 * - gEastEq: l=90°, b=0° (Cygnus direction)
 * - gPoleEq: North Galactic Pole (b=+90°), RA 192.85948°, Dec +27.12825°
 */
export const GALACTIC_BASIS_EQ = (() => {
  const pole = normalize3(raDecToEquatorialUnit(192.85948 / 15, 27.12825));
  const rawCore = normalize3(raDecToEquatorialUnit(266.4051 / 15, -28.93617));
  const east = normalize3(cross3(pole, rawCore));
  const core = normalize3(cross3(east, pole));
  return { core, east, pole };
})();

/** Convert Galactic (lDeg, bDeg) into a J2000 Equatorial unit vector. */
export function galacticToEquatorialUnit(lDeg: number, bDeg: number): [number, number, number] {
  const l = lDeg * DEG2RAD;
  const b = bDeg * DEG2RAD;
  const cosB = Math.cos(b);
  const sinB = Math.sin(b);
  const cosL = Math.cos(l);
  const sinL = Math.sin(l);
  const { core, east, pole } = GALACTIC_BASIS_EQ;
  return [
    cosB * (cosL * core[0] + sinL * east[0]) + sinB * pole[0],
    cosB * (cosL * core[1] + sinL * east[1]) + sinB * pole[1],
    cosB * (cosL * core[2] + sinL * east[2]) + sinB * pole[2]
  ];
}

export function equToHorizontal(
  raHours: number,
  decDeg: number,
  latDeg: number,
  lstDeg: number
): { azimuthDeg: number; altitudeDeg: number } {
  const haDeg = ((lstDeg - raHours * 15) % 360 + 360) % 360;
  const ha = haDeg * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const lat = latDeg * DEG2RAD;

  const sinAlt = Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const cosAlt = Math.cos(alt);

  let az = 0;
  if (cosAlt > 1e-6) {
    const sinAz = (-Math.cos(dec) * Math.sin(ha)) / cosAlt;
    const cosAz = (Math.sin(dec) - Math.sin(alt) * Math.sin(lat)) / (cosAlt * Math.cos(lat) || 1e-6);
    az = ((Math.atan2(sinAz, cosAz) * RAD2DEG) + 360) % 360;
  }

  return { azimuthDeg: az, altitudeDeg: alt * RAD2DEG };
}

export function getTerrainAngleAtAzimuth(terrain: TerrainProfile | null, azimuthDeg: number): number {
  if (!terrain || terrain.horizonAnglesRad.length === 0) return 0;
  const bins = terrain.horizonAnglesRad.length;
  const normAz = ((azimuthDeg % 360) + 360) % 360;
  const idx = Math.floor((normAz / 360) * bins) % bins;
  return (terrain.horizonAnglesRad[idx] ?? 0) * RAD2DEG;
}

function getMoonPhaseName(phaseAngleDeg: number): string {
  const p = ((phaseAngleDeg % 360) + 360) % 360;
  if (p < 22.5 || p >= 337.5) return 'New Moon';
  if (p < 67.5) return 'Waxing Crescent';
  if (p < 112.5) return 'First Quarter';
  if (p < 157.5) return 'Waxing Gibbous';
  if (p < 202.5) return 'Full Moon';
  if (p < 247.5) return 'Waning Gibbous';
  if (p < 292.5) return 'Last Quarter';
  return 'Waning Crescent';
}

export function computeCelestialSnapshot(
  lat: number,
  lon: number,
  elevationM: number,
  timestampMs: number,
  terrain: TerrainProfile | null
): CelestialSnapshot {
  const date = new Date(timestampMs);
  const observer = new Astronomy.Observer(lat, lon, Math.max(0, elevationM));
  const time = Astronomy.MakeTime(date);

  // Sidereal time in degrees
  const gmstHours = Astronomy.SiderealTime(time);
  const lstDeg = (((gmstHours * 15 + lon) % 360) + 360) % 360;

  const getBodyPos = (body: Astronomy.Body, name: string): CelestialBodyPos => {
    const eq = Astronomy.Equator(body, time, observer, true, true);
    const hor = Astronomy.Horizon(time, observer, eq.ra, eq.dec, 'normal');
    const horizonDeg = getTerrainAngleAtAzimuth(terrain, hor.azimuth);
    return {
      name,
      azimuthDeg: hor.azimuth,
      altitudeDeg: hor.altitude,
      occludedByTerrain: hor.altitude < horizonDeg
    };
  };

  const sun = getBodyPos(Astronomy.Body.Sun, 'Sun');
  const moonPos = getBodyPos(Astronomy.Body.Moon, 'Moon');
  const moonIllum = Astronomy.Illumination(Astronomy.Body.Moon, time);
  const moonPhaseDeg = Astronomy.MoonPhase(time);

  // Galactic Core (IAU J2000: RA 17h 45m 37.2s = 17.7603h, Dec -28.9362 deg)
  const gcHor = equToHorizontal(17.7603, -28.9362, lat, lstDeg);
  const galacticCore: CelestialBodyPos = {
    name: 'Galactic Core',
    azimuthDeg: gcHor.azimuthDeg,
    altitudeDeg: gcHor.altitudeDeg,
    occludedByTerrain: gcHor.altitudeDeg < getTerrainAngleAtAzimuth(terrain, gcHor.azimuthDeg)
  };

  const planets: CelestialBodyPos[] = [
    getBodyPos(Astronomy.Body.Venus, 'Venus'),
    getBodyPos(Astronomy.Body.Mars, 'Mars'),
    getBodyPos(Astronomy.Body.Jupiter, 'Jupiter'),
    getBodyPos(Astronomy.Body.Saturn, 'Saturn')
  ];

  let twilightPhase: CelestialSnapshot['twilightPhase'] = 'night';
  if (sun.altitudeDeg > 6) twilightPhase = 'day';
  else if (sun.altitudeDeg > 0) twilightPhase = 'golden-hour';
  else if (sun.altitudeDeg > -6) twilightPhase = 'civil-twilight';
  else if (sun.altitudeDeg > -12) twilightPhase = 'nautical-twilight';
  else if (sun.altitudeDeg > -18) twilightPhase = 'astronomical-twilight';

  let nextSunsetMs: number | null = null;
  let nextSunriseMs: number | null = null;
  try {
    const sunset = Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, -1, date, 2);
    if (sunset) nextSunsetMs = sunset.date.getTime();
    const sunrise = Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, +1, date, 2);
    if (sunrise) nextSunriseMs = sunrise.date.getTime();
  } catch {
    // Polar day/night edge case: leave null
  }

  const eclipse = computeEclipseState(lat, lon, elevationM, timestampMs);

  return {
    timestampMs,
    lstDeg,
    sun,
    moon: {
      ...moonPos,
      illumination: moonIllum.phase_fraction,
      phaseAngleDeg: moonPhaseDeg,
      phaseName: getMoonPhaseName(moonPhaseDeg)
    },
    galacticCore,
    planets,
    twilightPhase,
    nextSunsetMs,
    nextSunriseMs,
    eclipse
  };
}
