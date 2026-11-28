/**
 * Deep-sky catalogue: the brightest / most iconic galaxies, nebulae and clusters with J2000
 * positions, apparent sizes (major x minor arcmin, position angle N->E) and integrated V magnitude.
 * Sources: SEDS Messier database, NGC/IC (Steinicke revised NGC 2021), Wikipedia/SIMBAD cross-check.
 *
 * Each object is drawn by SkyCanvas as a quad in the J2000 celestial group, shaded by a
 * morphology-specific procedural GLSL shader (see components/deepSkyLayer.ts).
 */

export type DeepSkyType =
  | 'spiral'
  | 'elliptical'
  | 'irregular'
  | 'emission'
  | 'reflection'
  | 'globular'
  | 'open'
  | 'planetary';

export interface DeepSkyObject {
  id: string;
  name: string;
  nameJa: string;
  /** Catalogue designations (M / NGC / IC / Caldwell) used as search aliases */
  designations: string[];
  type: DeepSkyType;
  raHours: number;
  decDeg: number;
  /** Major / minor axis in arcminutes */
  majorArcmin: number;
  minorArcmin: number;
  /** Position angle of the major axis, degrees from North through East */
  paDeg: number;
  /** Integrated visual magnitude */
  mag: number;
  /**
   * Shader sub-variant: spiral 0 = face-on/normal, 1 = edge-on w/ dust lane; elliptical 1 = dust lane (Cen A);
   * emission 0 = diffuse, 1 = shell/ring, 2 = trifid, 3 = filamentary SNR; planetary 0 = ring,
   * 1 = bipolar, 2 = helix; open 1 = double cluster; irregular 1 = edge-on starburst (M82).
   */
  variant?: number;
}

const hms = (h: number, m: number, s: number) => h + m / 60 + s / 3600;
const dms = (d: number, m: number, s: number) => {
  const sign = d < 0 || Object.is(d, -0) ? -1 : 1;
  return sign * (Math.abs(d) + m / 60 + s / 3600);
};

export const DEEP_SKY_OBJECTS: DeepSkyObject[] = [
  // --- Galaxies ---
  { id: 'm31', name: 'Andromeda Galaxy', nameJa: 'アンドロメダ銀河', designations: ['M31', 'NGC 224'], type: 'spiral', raHours: hms(0, 42, 44.3), decDeg: dms(41, 16, 9), majorArcmin: 190, minorArcmin: 60, paDeg: 35, mag: 3.44 },
  { id: 'm33', name: 'Triangulum Galaxy', nameJa: 'さんかく座銀河', designations: ['M33', 'NGC 598'], type: 'spiral', raHours: hms(1, 33, 50.9), decDeg: dms(30, 39, 37), majorArcmin: 70.8, minorArcmin: 41.7, paDeg: 23, mag: 5.72 },
  { id: 'm81', name: "Bode's Galaxy", nameJa: 'ボーデの銀河', designations: ['M81', 'NGC 3031'], type: 'spiral', raHours: hms(9, 55, 33.2), decDeg: dms(69, 3, 55), majorArcmin: 26.9, minorArcmin: 14.1, paDeg: 157, mag: 6.94 },
  { id: 'm82', name: 'Cigar Galaxy', nameJa: '葉巻銀河', designations: ['M82', 'NGC 3034'], type: 'irregular', variant: 1, raHours: hms(9, 55, 52.7), decDeg: dms(69, 40, 46), majorArcmin: 11.2, minorArcmin: 4.3, paDeg: 65, mag: 8.41 },
  { id: 'm51', name: 'Whirlpool Galaxy', nameJa: '子持ち銀河', designations: ['M51', 'NGC 5194'], type: 'spiral', raHours: hms(13, 29, 52.7), decDeg: dms(47, 11, 43), majorArcmin: 11.2, minorArcmin: 6.9, paDeg: 163, mag: 8.4 },
  { id: 'm101', name: 'Pinwheel Galaxy', nameJa: '回転花火銀河', designations: ['M101', 'NGC 5457'], type: 'spiral', raHours: hms(14, 3, 12.6), decDeg: dms(54, 20, 57), majorArcmin: 28.8, minorArcmin: 26.9, paDeg: 0, mag: 7.86 },
  { id: 'm104', name: 'Sombrero Galaxy', nameJa: 'ソンブレロ銀河', designations: ['M104', 'NGC 4594'], type: 'spiral', variant: 1, raHours: hms(12, 39, 59.4), decDeg: dms(-11, 37, 23), majorArcmin: 8.7, minorArcmin: 3.5, paDeg: 90, mag: 8.0 },
  { id: 'ngc253', name: 'Sculptor Galaxy', nameJa: 'ちょうこくしつ座銀河', designations: ['NGC 253', 'C65'], type: 'spiral', variant: 1, raHours: hms(0, 47, 33.1), decDeg: dms(-25, 17, 18), majorArcmin: 27.5, minorArcmin: 6.8, paDeg: 52, mag: 7.1 },
  { id: 'cena', name: 'Centaurus A', nameJa: 'ケンタウルス座A', designations: ['NGC 5128', 'C77'], type: 'elliptical', variant: 1, raHours: hms(13, 25, 27.6), decDeg: dms(-43, 1, 9), majorArcmin: 25.7, minorArcmin: 20.0, paDeg: 35, mag: 6.84 },
  { id: 'lmc', name: 'Large Magellanic Cloud', nameJa: '大マゼラン雲', designations: ['LMC'], type: 'irregular', raHours: hms(5, 23, 34.5), decDeg: dms(-69, 45, 22), majorArcmin: 645, minorArcmin: 550, paDeg: 170, mag: 0.9 },
  { id: 'smc', name: 'Small Magellanic Cloud', nameJa: '小マゼラン雲', designations: ['SMC', 'NGC 292'], type: 'irregular', raHours: hms(0, 52, 44.8), decDeg: dms(-72, 49, 43), majorArcmin: 320, minorArcmin: 185, paDeg: 45, mag: 2.7 },

  // --- Emission / reflection nebulae & supernova remnants ---
  { id: 'm42', name: 'Orion Nebula', nameJa: 'オリオン大星雲', designations: ['M42', 'NGC 1976'], type: 'emission', raHours: hms(5, 35, 17.3), decDeg: dms(-5, 23, 28), majorArcmin: 85, minorArcmin: 60, paDeg: 10, mag: 4.0 },
  { id: 'm8', name: 'Lagoon Nebula', nameJa: '干潟星雲', designations: ['M8', 'NGC 6523'], type: 'emission', raHours: hms(18, 3, 37), decDeg: dms(-24, 23, 12), majorArcmin: 90, minorArcmin: 40, paDeg: 90, mag: 6.0 },
  { id: 'm20', name: 'Trifid Nebula', nameJa: '三裂星雲', designations: ['M20', 'NGC 6514'], type: 'emission', variant: 2, raHours: hms(18, 2, 23), decDeg: dms(-23, 1, 48), majorArcmin: 28, minorArcmin: 28, paDeg: 0, mag: 6.3 },
  { id: 'm16', name: 'Eagle Nebula', nameJa: 'わし星雲', designations: ['M16', 'NGC 6611'], type: 'emission', raHours: hms(18, 18, 48), decDeg: dms(-13, 49, 0), majorArcmin: 35, minorArcmin: 28, paDeg: 30, mag: 6.0 },
  { id: 'm17', name: 'Omega Nebula', nameJa: 'オメガ星雲', designations: ['M17', 'NGC 6618', 'Swan Nebula'], type: 'emission', raHours: hms(18, 20, 26), decDeg: dms(-16, 10, 36), majorArcmin: 46, minorArcmin: 37, paDeg: 120, mag: 6.0 },
  { id: 'ngc7000', name: 'North America Nebula', nameJa: '北アメリカ星雲', designations: ['NGC 7000', 'C20'], type: 'emission', raHours: hms(20, 59, 17), decDeg: dms(44, 31, 44), majorArcmin: 120, minorArcmin: 100, paDeg: 0, mag: 4.0 },
  { id: 'veil', name: 'Veil Nebula', nameJa: '網状星雲', designations: ['NGC 6960', 'NGC 6992', 'Cygnus Loop'], type: 'emission', variant: 3, raHours: hms(20, 51, 0), decDeg: dms(30, 40, 0), majorArcmin: 180, minorArcmin: 160, paDeg: 0, mag: 7.0 },
  { id: 'rosette', name: 'Rosette Nebula', nameJa: 'ばら星雲', designations: ['NGC 2237', 'C49'], type: 'emission', variant: 1, raHours: hms(6, 33, 45), decDeg: dms(4, 59, 54), majorArcmin: 80, minorArcmin: 80, paDeg: 0, mag: 6.0 },
  { id: 'carina', name: 'Carina Nebula', nameJa: 'イータカリーナ星雲', designations: ['NGC 3372', 'C92'], type: 'emission', raHours: hms(10, 45, 8.5), decDeg: dms(-59, 52, 4), majorArcmin: 120, minorArcmin: 120, paDeg: 0, mag: 1.0 },
  { id: 'm1', name: 'Crab Nebula', nameJa: 'かに星雲', designations: ['M1', 'NGC 1952'], type: 'emission', variant: 3, raHours: hms(5, 34, 31.9), decDeg: dms(22, 0, 52), majorArcmin: 7, minorArcmin: 5, paDeg: 125, mag: 8.4 },
  { id: 'm45', name: 'Pleiades', nameJa: 'プレアデス星団（すばる）', designations: ['M45', 'Seven Sisters', 'Subaru'], type: 'reflection', raHours: hms(3, 47, 24), decDeg: dms(24, 7, 0), majorArcmin: 110, minorArcmin: 110, paDeg: 0, mag: 1.6 },
  { id: 'm78', name: 'M78 Reflection Nebula', nameJa: 'M78 反射星雲', designations: ['M78', 'NGC 2068'], type: 'reflection', raHours: hms(5, 46, 46.7), decDeg: dms(0, 0, 50), majorArcmin: 8, minorArcmin: 6, paDeg: 0, mag: 8.3 },

  // --- Planetary nebulae ---
  { id: 'm57', name: 'Ring Nebula', nameJa: '環状星雲', designations: ['M57', 'NGC 6720'], type: 'planetary', variant: 0, raHours: hms(18, 53, 35.1), decDeg: dms(33, 1, 45), majorArcmin: 1.4, minorArcmin: 1.0, paDeg: 60, mag: 8.8 },
  { id: 'm27', name: 'Dumbbell Nebula', nameJa: '亜鈴状星雲', designations: ['M27', 'NGC 6853'], type: 'planetary', variant: 1, raHours: hms(19, 59, 36.3), decDeg: dms(22, 43, 16), majorArcmin: 8.0, minorArcmin: 5.6, paDeg: 30, mag: 7.5 },
  { id: 'helix', name: 'Helix Nebula', nameJa: 'らせん星雲', designations: ['NGC 7293', 'C63'], type: 'planetary', variant: 2, raHours: hms(22, 29, 38.5), decDeg: dms(-20, 50, 14), majorArcmin: 25, minorArcmin: 20, paDeg: 120, mag: 7.6 },

  // --- Globular clusters ---
  { id: 'm13', name: 'Hercules Globular Cluster', nameJa: 'ヘルクレス座球状星団', designations: ['M13', 'NGC 6205'], type: 'globular', raHours: hms(16, 41, 41.2), decDeg: dms(36, 27, 35), majorArcmin: 20, minorArcmin: 20, paDeg: 0, mag: 5.8 },
  { id: 'm92', name: 'M92 Globular Cluster', nameJa: 'M92 球状星団', designations: ['M92', 'NGC 6341'], type: 'globular', raHours: hms(17, 17, 7.4), decDeg: dms(43, 8, 9), majorArcmin: 14, minorArcmin: 14, paDeg: 0, mag: 6.4 },
  { id: 'm22', name: 'M22 Globular Cluster', nameJa: 'M22 球状星団', designations: ['M22', 'NGC 6656'], type: 'globular', raHours: hms(18, 36, 23.9), decDeg: dms(-23, 54, 17), majorArcmin: 32, minorArcmin: 32, paDeg: 0, mag: 5.1 },
  { id: 'm3', name: 'M3 Globular Cluster', nameJa: 'M3 球状星団', designations: ['M3', 'NGC 5272'], type: 'globular', raHours: hms(13, 42, 11.6), decDeg: dms(28, 22, 38), majorArcmin: 18, minorArcmin: 18, paDeg: 0, mag: 6.2 },
  { id: 'm5', name: 'M5 Globular Cluster', nameJa: 'M5 球状星団', designations: ['M5', 'NGC 5904'], type: 'globular', raHours: hms(15, 18, 33.2), decDeg: dms(2, 4, 52), majorArcmin: 23, minorArcmin: 23, paDeg: 0, mag: 5.6 },
  { id: 'm4', name: 'M4 Globular Cluster', nameJa: 'M4 球状星団', designations: ['M4', 'NGC 6121'], type: 'globular', raHours: hms(16, 23, 35.2), decDeg: dms(-26, 31, 33), majorArcmin: 36, minorArcmin: 36, paDeg: 0, mag: 5.6 },
  { id: 'omegacen', name: 'Omega Centauri', nameJa: 'オメガ星団', designations: ['NGC 5139', 'C80', 'ω Cen'], type: 'globular', raHours: hms(13, 26, 47.3), decDeg: dms(-47, 28, 46), majorArcmin: 36, minorArcmin: 36, paDeg: 0, mag: 3.9 },
  { id: '47tuc', name: '47 Tucanae', nameJa: 'きょしちょう座47', designations: ['NGC 104', 'C106'], type: 'globular', raHours: hms(0, 24, 5.7), decDeg: dms(-72, 4, 53), majorArcmin: 31, minorArcmin: 31, paDeg: 0, mag: 4.1 },

  // --- Open clusters ---
  { id: 'm44', name: 'Beehive Cluster', nameJa: 'プレセペ星団', designations: ['M44', 'NGC 2632', 'Praesepe'], type: 'open', raHours: hms(8, 40, 24), decDeg: dms(19, 40, 0), majorArcmin: 95, minorArcmin: 95, paDeg: 0, mag: 3.7 },
  { id: 'doublecluster', name: 'Double Cluster', nameJa: 'ペルセウス座二重星団', designations: ['NGC 869', 'NGC 884', 'h & χ Persei', 'C14'], type: 'open', variant: 1, raHours: hms(2, 20, 30), decDeg: dms(57, 8, 0), majorArcmin: 64, minorArcmin: 30, paDeg: 68, mag: 3.7 },
  { id: 'm7', name: 'Ptolemy Cluster', nameJa: 'トレミー星団', designations: ['M7', 'NGC 6475'], type: 'open', raHours: hms(17, 53, 51), decDeg: dms(-34, 47, 34), majorArcmin: 80, minorArcmin: 80, paDeg: 0, mag: 3.3 },
  { id: 'm35', name: 'M35 Open Cluster', nameJa: 'M35 散開星団', designations: ['M35', 'NGC 2168'], type: 'open', raHours: hms(6, 8, 56), decDeg: dms(24, 20, 48), majorArcmin: 28, minorArcmin: 28, paDeg: 0, mag: 5.3 },
  { id: 'm11', name: 'Wild Duck Cluster', nameJa: '野鴨星団', designations: ['M11', 'NGC 6705'], type: 'open', raHours: hms(18, 51, 6), decDeg: dms(-6, 16, 0), majorArcmin: 14, minorArcmin: 14, paDeg: 0, mag: 6.3 }
];

/** Real member stars that make a cluster / nebula recognisable; appended to the starfield (J2000). */
export const DEEP_SKY_MEMBER_STARS: Array<{ name: string; raHours: number; decDeg: number; mag: number; bv: number }> = [
  // Pleiades (Alcyone itself is already in BRIGHT_STARS)
  { name: 'Atlas', raHours: hms(3, 49, 9.74), decDeg: dms(24, 3, 12.3), mag: 3.62, bv: -0.07 },
  { name: 'Electra', raHours: hms(3, 44, 52.54), decDeg: dms(24, 6, 48.0), mag: 3.7, bv: -0.11 },
  { name: 'Maia', raHours: hms(3, 45, 49.61), decDeg: dms(24, 22, 3.9), mag: 3.87, bv: -0.07 },
  { name: 'Merope', raHours: hms(3, 46, 19.57), decDeg: dms(23, 56, 54.1), mag: 4.18, bv: -0.06 },
  { name: 'Taygeta', raHours: hms(3, 45, 12.5), decDeg: dms(24, 28, 2.2), mag: 4.3, bv: -0.11 },
  { name: 'Pleione', raHours: hms(3, 49, 11.22), decDeg: dms(24, 8, 12.2), mag: 5.05, bv: -0.08 },
  { name: 'Celaeno', raHours: hms(3, 44, 48.22), decDeg: dms(24, 17, 22.1), mag: 5.45, bv: -0.04 },
  { name: 'Asterope', raHours: hms(3, 45, 54.48), decDeg: dms(24, 33, 16.2), mag: 5.76, bv: -0.04 },
  // Trapezium (θ1 Ori C) and θ2 Ori A at the heart of M42
  { name: 'θ1 Ori C', raHours: hms(5, 35, 16.46), decDeg: dms(-5, 23, 22.8), mag: 5.13, bv: -0.02 },
  { name: 'θ2 Ori A', raHours: hms(5, 35, 22.9), decDeg: dms(-5, 24, 57.8), mag: 5.08, bv: -0.09 },
  // Lagoon's 9 Sgr, Rosette's central cluster brightest member (12 Mon), Eta Carinae
  { name: '9 Sgr', raHours: hms(18, 3, 52.45), decDeg: dms(-24, 21, 38.6), mag: 5.97, bv: 0.0 },
  { name: 'Eta Carinae', raHours: hms(10, 45, 3.59), decDeg: dms(-59, 41, 4.3), mag: 4.3, bv: 0.61 }
];

export const DEEP_SKY_TYPE_LABEL: Record<DeepSkyType, string> = {
  spiral: 'Spiral galaxy',
  elliptical: 'Galaxy',
  irregular: 'Galaxy',
  emission: 'Nebula',
  reflection: 'Reflection nebula',
  globular: 'Globular cluster',
  open: 'Open cluster',
  planetary: 'Planetary nebula'
};

/**
 * Surface brightness (mag / arcmin^2) of the object's mean disk; drives naked-eye detectability
 * against the sky background together with the integrated magnitude.
 */
export function surfaceBrightness(o: DeepSkyObject): number {
  const area = Math.max(0.5, (Math.PI / 4) * o.majorArcmin * o.minorArcmin);
  return o.mag + 2.5 * Math.log10(area);
}

/** Suggested telescope-like FOV (deg) when aiming at the object: frames it at ~1/3 of the view. */
export function deepSkyFovDeg(o: DeepSkyObject): number {
  return Math.max(12, Math.min(60, (o.majorArcmin / 60) * 3.2));
}
