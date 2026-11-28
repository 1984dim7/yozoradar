/**
 * Stick-figure asterisms for 26 iconic constellations. Vertex coordinates are J2000 (RA hours, Dec deg),
 * so they are converted with the same raDecToEquatorialUnit() as the starfield and rotate in the same
 * eqToHorMat4 celestial group — lines and stars cannot drift apart.
 */

export interface ConstellationFigure {
  id: string;
  name: string;
  /** Japanese name, shown as a secondary search alias */
  nameJa: string;
  /** Line segments as pairs of vertex keys into `stars` */
  lines: Array<[string, string]>;
  stars: Record<string, [number, number]>;
}

export const CONSTELLATIONS: ConstellationFigure[] = [
  {
    id: 'ori',
    name: 'Orion',
    nameJa: 'オリオン座',
    stars: {
      betelgeuse: [5.9195, 7.4071],
      bellatrix: [5.4189, 6.3497],
      meissa: [5.5856, 9.9342],
      mintaka: [5.5334, -0.2991],
      alnilam: [5.6036, -1.2019],
      alnitak: [5.6793, -1.9426],
      saiph: [5.7959, -9.6696],
      rigel: [5.2423, -8.2016]
    },
    lines: [
      ['betelgeuse', 'meissa'],
      ['meissa', 'bellatrix'],
      ['betelgeuse', 'alnitak'],
      ['bellatrix', 'mintaka'],
      ['mintaka', 'alnilam'],
      ['alnilam', 'alnitak'],
      ['alnitak', 'saiph'],
      ['mintaka', 'rigel']
    ]
  },
  {
    id: 'uma',
    name: 'Ursa Major',
    nameJa: 'おおぐま座（北斗七星）',
    stars: {
      dubhe: [11.0621, 61.751],
      merak: [11.0307, 56.3824],
      phecda: [11.8972, 53.6948],
      megrez: [12.257, 57.0326],
      alioth: [12.9005, 55.9598],
      mizar: [13.3988, 54.9254],
      alkaid: [13.7923, 49.3133]
    },
    lines: [
      ['alkaid', 'mizar'],
      ['mizar', 'alioth'],
      ['alioth', 'megrez'],
      ['megrez', 'dubhe'],
      ['dubhe', 'merak'],
      ['merak', 'phecda'],
      ['phecda', 'megrez']
    ]
  },
  {
    id: 'umi',
    name: 'Ursa Minor',
    nameJa: 'こぐま座',
    stars: {
      polaris: [2.5303, 89.2641],
      yildun: [17.5369, 86.5865],
      eps: [16.7662, 82.0373],
      zeta: [15.7343, 77.7945],
      eta: [16.2918, 75.7553],
      pherkad: [15.3455, 71.834],
      kochab: [14.8451, 74.1555]
    },
    lines: [
      ['polaris', 'yildun'],
      ['yildun', 'eps'],
      ['eps', 'zeta'],
      ['zeta', 'eta'],
      ['eta', 'pherkad'],
      ['pherkad', 'kochab'],
      ['kochab', 'zeta']
    ]
  },
  {
    id: 'cas',
    name: 'Cassiopeia',
    nameJa: 'カシオペヤ座',
    stars: {
      caph: [0.1529, 59.1498],
      schedar: [0.6751, 56.5373],
      navi: [0.9451, 60.7167],
      ruchbah: [1.4303, 60.2353],
      segin: [1.9066, 63.6701]
    },
    lines: [
      ['caph', 'schedar'],
      ['schedar', 'navi'],
      ['navi', 'ruchbah'],
      ['ruchbah', 'segin']
    ]
  },
  {
    id: 'cyg',
    name: 'Cygnus',
    nameJa: 'はくちょう座',
    stars: {
      deneb: [20.6905, 45.2803],
      sadr: [20.3705, 40.2567],
      eta: [19.9384, 35.0834],
      albireo: [19.512, 27.9597],
      gienah: [20.7702, 33.9703],
      fawaris: [19.7496, 45.1308]
    },
    lines: [
      ['deneb', 'sadr'],
      ['sadr', 'eta'],
      ['eta', 'albireo'],
      ['fawaris', 'sadr'],
      ['sadr', 'gienah']
    ]
  },
  {
    id: 'lyr',
    name: 'Lyra',
    nameJa: 'こと座',
    stars: {
      vega: [18.6156, 38.7837],
      eps: [18.7392, 39.67],
      zeta: [18.7462, 37.6051],
      delta: [18.9084, 36.8986],
      sulafat: [18.9824, 32.6896],
      sheliak: [18.8347, 33.3627]
    },
    lines: [
      ['vega', 'eps'],
      ['vega', 'zeta'],
      ['zeta', 'delta'],
      ['delta', 'sulafat'],
      ['sulafat', 'sheliak'],
      ['sheliak', 'zeta']
    ]
  },
  {
    id: 'aql',
    name: 'Aquila',
    nameJa: 'わし座',
    stars: {
      altair: [19.8464, 8.8683],
      tarazed: [19.771, 10.6133],
      alshain: [19.9219, 6.4068],
      zeta: [19.0902, 13.8635],
      delta: [19.4249, 3.1148],
      lambda: [19.1041, -4.8826],
      theta: [20.1884, -0.8215]
    },
    lines: [
      ['tarazed', 'altair'],
      ['altair', 'alshain'],
      ['alshain', 'theta'],
      ['altair', 'delta'],
      ['delta', 'lambda'],
      ['tarazed', 'zeta']
    ]
  },
  {
    id: 'sco',
    name: 'Scorpius',
    nameJa: 'さそり座',
    stars: {
      graffias: [16.0906, -19.8055],
      dschubba: [16.0056, -22.6217],
      pi: [15.9809, -26.1141],
      sigma: [16.3531, -25.5928],
      antares: [16.4901, -26.432],
      tau: [16.598, -28.216],
      eps: [16.8361, -34.2932],
      mu: [16.8645, -38.0474],
      zeta: [16.9097, -42.3614],
      eta: [17.2025, -43.2392],
      sargas: [17.6219, -42.9978],
      iota: [17.793, -40.127],
      kappa: [17.7082, -39.03],
      shaula: [17.5601, -37.1038],
      lesath: [17.5127, -37.2958]
    },
    lines: [
      ['graffias', 'dschubba'],
      ['dschubba', 'pi'],
      ['dschubba', 'sigma'],
      ['sigma', 'antares'],
      ['antares', 'tau'],
      ['tau', 'eps'],
      ['eps', 'mu'],
      ['mu', 'zeta'],
      ['zeta', 'eta'],
      ['eta', 'sargas'],
      ['sargas', 'iota'],
      ['iota', 'kappa'],
      ['kappa', 'shaula'],
      ['shaula', 'lesath']
    ]
  },
  {
    id: 'sgr',
    name: 'Sagittarius',
    nameJa: 'いて座（南斗六星）',
    stars: {
      alnasl: [18.0968, -30.4241],
      kausMedia: [18.3499, -29.8281],
      kausAustralis: [18.4029, -34.3846],
      kausBorealis: [18.466, -25.4217],
      phi: [18.7609, -26.9908],
      nunki: [18.9211, -26.2967],
      tau: [19.1157, -27.6704],
      ascella: [19.0434, -29.88],
      eta: [18.2938, -36.7617]
    },
    lines: [
      ['alnasl', 'kausMedia'],
      ['alnasl', 'kausAustralis'],
      ['kausMedia', 'kausAustralis'],
      ['kausMedia', 'kausBorealis'],
      ['kausBorealis', 'phi'],
      ['kausMedia', 'phi'],
      ['phi', 'nunki'],
      ['nunki', 'tau'],
      ['tau', 'ascella'],
      ['ascella', 'phi'],
      ['ascella', 'kausAustralis'],
      ['kausAustralis', 'eta']
    ]
  },
  {
    id: 'cru',
    name: 'Crux',
    nameJa: 'みなみじゅうじ座',
    stars: {
      acrux: [12.4433, -63.0991],
      mimosa: [12.7953, -59.6888],
      gacrux: [12.5194, -57.1132],
      imai: [12.2524, -58.7489]
    },
    lines: [
      ['acrux', 'gacrux'],
      ['mimosa', 'imai']
    ]
  },
  {
    id: 'cen',
    name: 'Centaurus',
    nameJa: 'ケンタウルス座',
    stars: {
      rigil: [14.6601, -60.834],
      hadar: [14.0637, -60.373],
      eps: [13.6648, -53.4664],
      zeta: [13.9257, -47.2884],
      eta: [14.5918, -42.1578],
      menkent: [14.1114, -36.37]
    },
    lines: [
      ['rigil', 'hadar'],
      ['hadar', 'eps'],
      ['eps', 'zeta'],
      ['zeta', 'eta'],
      ['zeta', 'menkent']
    ]
  },
  {
    id: 'leo',
    name: 'Leo',
    nameJa: 'しし座',
    stars: {
      regulus: [10.1395, 11.9672],
      eta: [10.1222, 16.7627],
      algieba: [10.3329, 19.8415],
      adhafera: [10.2782, 23.4173],
      mu: [9.8794, 26.007],
      eps: [9.7642, 23.7743],
      zosma: [11.2351, 20.5237],
      chertan: [11.2373, 15.4296],
      denebola: [11.8177, 14.5721]
    },
    lines: [
      ['regulus', 'eta'],
      ['eta', 'algieba'],
      ['algieba', 'adhafera'],
      ['adhafera', 'mu'],
      ['mu', 'eps'],
      ['algieba', 'zosma'],
      ['zosma', 'denebola'],
      ['denebola', 'chertan'],
      ['chertan', 'regulus'],
      ['zosma', 'chertan']
    ]
  },
  {
    id: 'tau',
    name: 'Taurus',
    nameJa: 'おうし座',
    stars: {
      aldebaran: [4.5987, 16.5093],
      zeta: [5.6274, 21.1425],
      gamma: [4.3299, 15.6276],
      delta: [4.3825, 17.5425],
      eps: [4.4769, 19.1804],
      elnath: [5.4382, 28.6075],
      lambda: [4.011, 12.4903],
      pleiades: [3.7914, 24.1051]
    },
    lines: [
      ['aldebaran', 'zeta'],
      ['aldebaran', 'gamma'],
      ['gamma', 'delta'],
      ['delta', 'eps'],
      ['eps', 'elnath'],
      ['gamma', 'lambda'],
      ['eps', 'pleiades']
    ]
  },
  {
    id: 'gem',
    name: 'Gemini',
    nameJa: 'ふたご座',
    stars: {
      castor: [7.5767, 31.8883],
      pollux: [7.7553, 28.0262],
      mebsuta: [6.7322, 25.1311],
      tejat: [6.3827, 22.5136],
      wasat: [7.3354, 21.9823],
      mekbuda: [7.0685, 20.5703],
      alhena: [6.6285, 16.3993]
    },
    lines: [
      ['castor', 'pollux'],
      ['castor', 'mebsuta'],
      ['mebsuta', 'tejat'],
      ['pollux', 'wasat'],
      ['wasat', 'mekbuda'],
      ['mekbuda', 'alhena']
    ]
  },
  {
    id: 'cma',
    name: 'Canis Major',
    nameJa: 'おおいぬ座',
    stars: {
      sirius: [6.7525, -16.7161],
      mirzam: [6.3783, -17.9559],
      iota: [6.9356, -17.0542],
      muliphein: [7.0627, -15.6333],
      wezen: [7.1398, -26.3932],
      adhara: [6.9771, -28.9721],
      aludra: [7.4016, -29.3031],
      furud: [6.3385, -30.0634]
    },
    lines: [
      ['sirius', 'mirzam'],
      ['sirius', 'iota'],
      ['iota', 'muliphein'],
      ['sirius', 'wezen'],
      ['wezen', 'adhara'],
      ['adhara', 'furud'],
      ['wezen', 'aludra']
    ]
  },
  {
    id: 'cmi',
    name: 'Canis Minor',
    nameJa: 'こいぬ座',
    stars: {
      procyon: [7.655, 5.225],
      gomeisa: [7.4525, 8.2893]
    },
    lines: [['procyon', 'gomeisa']]
  },
  {
    id: 'aur',
    name: 'Auriga',
    nameJa: 'ぎょしゃ座',
    stars: {
      capella: [5.2782, 45.998],
      menkalinan: [5.9921, 44.9474],
      theta: [5.9954, 37.2126],
      elnath: [5.4382, 28.6075],
      hassaleh: [4.9499, 33.1661],
      almaaz: [5.0328, 43.8233]
    },
    lines: [
      ['capella', 'menkalinan'],
      ['menkalinan', 'theta'],
      ['theta', 'elnath'],
      ['elnath', 'hassaleh'],
      ['hassaleh', 'almaaz'],
      ['almaaz', 'capella']
    ]
  },
  {
    id: 'per',
    name: 'Perseus',
    nameJa: 'ペルセウス座',
    stars: {
      eta: [2.8449, 55.8955],
      gamma: [3.0799, 53.5064],
      mirfak: [3.4054, 49.8612],
      delta: [3.7154, 47.7876],
      eps: [3.9642, 40.0102],
      zeta: [3.9022, 31.8836],
      algol: [3.1361, 40.9556]
    },
    lines: [
      ['eta', 'gamma'],
      ['gamma', 'mirfak'],
      ['mirfak', 'delta'],
      ['delta', 'eps'],
      ['eps', 'zeta'],
      ['mirfak', 'algol']
    ]
  },
  {
    id: 'and',
    name: 'Andromeda',
    nameJa: 'アンドロメダ座',
    stars: {
      alpheratz: [0.1398, 29.0904],
      delta: [0.6555, 30.8612],
      mirach: [1.1622, 35.6206],
      almach: [2.065, 42.3297],
      mu: [0.9458, 38.4993]
    },
    lines: [
      ['alpheratz', 'delta'],
      ['delta', 'mirach'],
      ['mirach', 'almach'],
      ['mirach', 'mu']
    ]
  },
  {
    id: 'peg',
    name: 'Pegasus',
    nameJa: 'ペガスス座',
    stars: {
      alpheratz: [0.1398, 29.0904],
      scheat: [23.0629, 28.0828],
      markab: [23.0793, 15.2053],
      algenib: [0.2206, 15.1836],
      homam: [22.691, 10.8314],
      biham: [22.17, 6.1979],
      enif: [21.7364, 9.875]
    },
    lines: [
      ['alpheratz', 'scheat'],
      ['scheat', 'markab'],
      ['markab', 'algenib'],
      ['algenib', 'alpheratz'],
      ['markab', 'homam'],
      ['homam', 'biham'],
      ['biham', 'enif']
    ]
  },
  {
    id: 'boo',
    name: 'Boötes',
    nameJa: 'うしかい座',
    stars: {
      arcturus: [14.261, 19.1824],
      muphrid: [13.9114, 18.3977],
      izar: [14.7498, 27.0742],
      delta: [15.2584, 33.3148],
      nekkar: [15.0324, 40.3906],
      seginus: [14.5347, 38.3083],
      rho: [14.53, 30.3714]
    },
    lines: [
      ['muphrid', 'arcturus'],
      ['arcturus', 'izar'],
      ['izar', 'delta'],
      ['delta', 'nekkar'],
      ['nekkar', 'seginus'],
      ['seginus', 'rho'],
      ['rho', 'arcturus']
    ]
  },
  {
    id: 'crb',
    name: 'Corona Borealis',
    nameJa: 'かんむり座',
    stars: {
      theta: [15.5488, 31.3591],
      beta: [15.4638, 29.1057],
      alphecca: [15.5781, 26.7147],
      gamma: [15.7124, 26.2956],
      delta: [15.8259, 26.0684],
      eps: [15.9598, 26.8779]
    },
    lines: [
      ['theta', 'beta'],
      ['beta', 'alphecca'],
      ['alphecca', 'gamma'],
      ['gamma', 'delta'],
      ['delta', 'eps']
    ]
  },
  {
    id: 'her',
    name: 'Hercules',
    nameJa: 'ヘルクレス座',
    stars: {
      eps: [17.0047, 30.9264],
      zeta: [16.6881, 31.6031],
      eta: [16.7149, 38.9223],
      pi: [17.2507, 36.8092],
      kornephoros: [16.5037, 21.4896],
      rasalgethi: [17.2442, 14.3903],
      delta: [17.2505, 24.8392]
    },
    lines: [
      ['eps', 'zeta'],
      ['zeta', 'eta'],
      ['eta', 'pi'],
      ['pi', 'eps'],
      ['zeta', 'kornephoros'],
      ['eps', 'delta'],
      ['delta', 'rasalgethi']
    ]
  },
  {
    id: 'vir',
    name: 'Virgo',
    nameJa: 'おとめ座',
    stars: {
      spica: [13.4199, -11.1613],
      porrima: [12.6943, -1.4494],
      eta: [12.3318, -0.6668],
      beta: [11.8448, 1.7647],
      delta: [12.9268, 3.3975],
      vindemiatrix: [13.0363, 10.9591],
      zeta: [13.5783, -0.5958]
    },
    lines: [
      ['spica', 'porrima'],
      ['porrima', 'eta'],
      ['eta', 'beta'],
      ['porrima', 'delta'],
      ['delta', 'vindemiatrix'],
      ['delta', 'zeta'],
      ['zeta', 'spica']
    ]
  },
  {
    id: 'crv',
    name: 'Corvus',
    nameJa: 'からす座',
    stars: {
      gienah: [12.2634, -17.5419],
      algorab: [12.4977, -16.5154],
      kraz: [12.5731, -23.3968],
      minkar: [12.1688, -22.6198],
      alchiba: [12.1402, -24.7289]
    },
    lines: [
      ['gienah', 'algorab'],
      ['algorab', 'kraz'],
      ['kraz', 'minkar'],
      ['minkar', 'gienah'],
      ['minkar', 'alchiba']
    ]
  },
  {
    id: 'tra',
    name: 'Triangulum Australe',
    nameJa: 'みなみのさんかく座',
    stars: {
      atria: [16.8111, -69.0277],
      beta: [15.9191, -63.4307],
      gamma: [15.3152, -68.6795]
    },
    lines: [
      ['atria', 'beta'],
      ['beta', 'gamma'],
      ['gamma', 'atria']
    ]
  }
];

const DEG2RAD = Math.PI / 180;

/** Mean direction (RA hours, Dec deg) of a figure's vertices — used for labels and the target finder. */
export function constellationCentroid(c: ConstellationFigure): { raHours: number; decDeg: number } {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const [ra, dec] of Object.values(c.stars)) {
    const a = ra * 15 * DEG2RAD;
    const d = dec * DEG2RAD;
    x += Math.cos(d) * Math.cos(a);
    y += Math.cos(d) * Math.sin(a);
    z += Math.sin(d);
  }
  const len = Math.hypot(x, y, z) || 1;
  const raHours = ((((Math.atan2(y, x) / DEG2RAD) % 360) + 360) % 360) / 15;
  const decDeg = Math.asin(z / len) / DEG2RAD;
  return { raHours, decDeg };
}
