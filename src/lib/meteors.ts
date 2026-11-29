import * as Astronomy from 'astronomy-engine';

/**
 * Major annual meteor showers (IMO Meteor Shower Calendar 2024/2025 working list).
 * Peak and activity window are given as J2000 solar longitude so they hold for every year;
 * the radiant drifts linearly (deg / day of solar longitude) around its peak position.
 */
export interface MeteorShower {
  code: string;
  name: string;
  nameJa: string;
  /** Activity window and peak, solar longitude J2000 (deg) */
  lambdaStart: number;
  lambdaPeak: number;
  lambdaEnd: number;
  /** Radiant at peak (J2000) and daily drift */
  raDeg: number;
  decDeg: number;
  dRaPerDay: number;
  dDecPerDay: number;
  zhr: number;
  /** Geocentric entry speed km/s */
  speedKms: number;
  /** Population index r */
  r: number;
  /** Activity profile slope: ZHR = ZHRmax * 10^(-B |dλ|) */
  slope: number;
}

export const METEOR_SHOWERS: MeteorShower[] = [
  { code: 'QUA', name: 'Quadrantids', nameJa: 'しぶんぎ座流星群', lambdaStart: 277.0, lambdaPeak: 283.15, lambdaEnd: 291.5, raDeg: 230.1, decDeg: 48.5, dRaPerDay: 0.8, dDecPerDay: -0.2, zhr: 80, speedKms: 41, r: 2.1, slope: 2.0 },
  { code: 'LYR', name: 'Lyrids', nameJa: 'こと座流星群', lambdaStart: 24.0, lambdaPeak: 32.32, lambdaEnd: 40.0, raDeg: 271.4, decDeg: 33.6, dRaPerDay: 1.1, dDecPerDay: -0.2, zhr: 18, speedKms: 49, r: 2.1, slope: 0.35 },
  { code: 'ETA', name: 'Eta Aquariids', nameJa: 'みずがめ座η流星群', lambdaStart: 29.0, lambdaPeak: 45.5, lambdaEnd: 67.0, raDeg: 338.0, decDeg: -0.8, dRaPerDay: 0.9, dDecPerDay: 0.4, zhr: 50, speedKms: 66, r: 2.4, slope: 0.08 },
  { code: 'CAP', name: 'Alpha Capricornids', nameJa: 'やぎ座α流星群', lambdaStart: 101.0, lambdaPeak: 127.0, lambdaEnd: 142.0, raDeg: 306.6, decDeg: -8.2, dRaPerDay: 0.9, dDecPerDay: 0.3, zhr: 5, speedKms: 22, r: 2.5, slope: 0.05 },
  { code: 'SDA', name: 'Southern Delta Aquariids', nameJa: 'みずがめ座δ南流星群', lambdaStart: 110.0, lambdaPeak: 127.0, lambdaEnd: 151.0, raDeg: 340.0, decDeg: -16.0, dRaPerDay: 0.8, dDecPerDay: 0.18, zhr: 25, speedKms: 41, r: 2.5, slope: 0.07 },
  { code: 'PER', name: 'Perseids', nameJa: 'ペルセウス座流星群', lambdaStart: 115.0, lambdaPeak: 140.0, lambdaEnd: 151.0, raDeg: 48.2, decDeg: 57.4, dRaPerDay: 1.35, dDecPerDay: 0.12, zhr: 100, speedKms: 59, r: 2.2, slope: 0.2 },
  { code: 'AUR', name: 'Aurigids', nameJa: 'ぎょしゃ座流星群', lambdaStart: 155.0, lambdaPeak: 158.6, lambdaEnd: 163.0, raDeg: 91.0, decDeg: 39.0, dRaPerDay: 1.1, dDecPerDay: 0.0, zhr: 6, speedKms: 66, r: 2.5, slope: 0.6 },
  { code: 'DRA', name: 'Draconids', nameJa: 'りゅう座流星群', lambdaStart: 193.0, lambdaPeak: 195.4, lambdaEnd: 197.0, raDeg: 262.0, decDeg: 54.0, dRaPerDay: 0.0, dDecPerDay: 0.0, zhr: 10, speedKms: 20, r: 2.6, slope: 1.2 },
  { code: 'STA', name: 'Southern Taurids', nameJa: 'おうし座南流星群', lambdaStart: 177.0, lambdaPeak: 197.0, lambdaEnd: 238.0, raDeg: 32.0, decDeg: 9.0, dRaPerDay: 0.8, dDecPerDay: 0.3, zhr: 5, speedKms: 27, r: 2.3, slope: 0.03 },
  { code: 'ORI', name: 'Orionids', nameJa: 'オリオン座流星群', lambdaStart: 189.0, lambdaPeak: 208.0, lambdaEnd: 225.0, raDeg: 95.3, decDeg: 15.8, dRaPerDay: 0.7, dDecPerDay: 0.1, zhr: 20, speedKms: 66, r: 2.5, slope: 0.12 },
  { code: 'NTA', name: 'Northern Taurids', nameJa: 'おうし座北流星群', lambdaStart: 207.0, lambdaPeak: 230.0, lambdaEnd: 258.0, raDeg: 58.0, decDeg: 22.0, dRaPerDay: 0.8, dDecPerDay: 0.2, zhr: 5, speedKms: 29, r: 2.3, slope: 0.03 },
  { code: 'LEO', name: 'Leonids', nameJa: 'しし座流星群', lambdaStart: 224.0, lambdaPeak: 235.27, lambdaEnd: 248.0, raDeg: 152.3, decDeg: 22.2, dRaPerDay: 0.7, dDecPerDay: -0.4, zhr: 15, speedKms: 71, r: 2.5, slope: 0.4 },
  { code: 'GEM', name: 'Geminids', nameJa: 'ふたご座流星群', lambdaStart: 252.0, lambdaPeak: 262.2, lambdaEnd: 269.0, raDeg: 112.3, decDeg: 32.5, dRaPerDay: 1.0, dDecPerDay: -0.1, zhr: 150, speedKms: 35, r: 2.6, slope: 0.39 },
  { code: 'URS', name: 'Ursids', nameJa: 'こぐま座流星群', lambdaStart: 265.0, lambdaPeak: 270.7, lambdaEnd: 274.0, raDeg: 217.0, decDeg: 76.0, dRaPerDay: 0.0, dDecPerDay: 0.0, zhr: 10, speedKms: 33, r: 3.0, slope: 0.9 }
];

/** Background sporadic rate (ZHR-equivalent) and its mean speed */
export const SPORADIC_ZHR = 10;
export const SPORADIC_SPEED_KMS = 40;

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/**
 * Apparent solar longitude reduced to the J2000 equinox (IMO tables are J2000):
 * astronomy-engine gives true ecliptic-of-date longitude; general precession is 1.3970 deg / century.
 */
export function solarLongitudeJ2000(ms: number): number {
  const time = Astronomy.MakeTime(new Date(ms));
  const lon = Astronomy.SunPosition(time).elon;
  const centuries = time.tt / 36525;
  return (((lon - 1.397 * centuries) % 360) + 360) % 360;
}

export interface ShowerActivity {
  shower: MeteorShower;
  /** Current ZHR from the activity profile */
  zhrNow: number;
  /** Days from peak (negative = before peak) */
  daysFromPeak: number;
  /** Radiant at this date (J2000 degrees) */
  raDeg: number;
  decDeg: number;
}

/** Degrees of solar longitude per day (mean) */
const DEG_PER_DAY = 360 / 365.2422;

/** Every shower whose activity window contains the given moment, strongest first. */
export function activeShowers(ms: number): ShowerActivity[] {
  const lam = solarLongitudeJ2000(ms);
  const out: ShowerActivity[] = [];
  for (const s of METEOR_SHOWERS) {
    const fromStart = wrap180(lam - s.lambdaStart);
    const toEnd = wrap180(s.lambdaEnd - lam);
    const inWindow = fromStart >= 0 && toEnd >= 0;
    if (!inWindow) continue;
    const dLam = wrap180(lam - s.lambdaPeak);
    const zhrNow = s.zhr * Math.pow(10, -s.slope * Math.abs(dLam));
    const days = dLam / DEG_PER_DAY;
    out.push({
      shower: s,
      zhrNow,
      daysFromPeak: days,
      raDeg: (((s.raDeg + s.dRaPerDay * days) % 360) + 360) % 360,
      decDeg: Math.max(-89, Math.min(89, s.decDeg + s.dDecPerDay * days))
    });
  }
  out.sort((a, b) => b.zhrNow - a.zhrNow);
  return out;
}

/** UTC ms of the next peak of a shower (searches forward up to one year). */
export function nextPeakMs(s: MeteorShower, fromMs: number): number {
  const lam = solarLongitudeJ2000(fromMs);
  let dLam = (((s.lambdaPeak - lam) % 360) + 360) % 360;
  let ms = fromMs + (dLam / DEG_PER_DAY) * 86400_000;
  // Two Newton-like refinements against the true (non-uniform) solar motion
  for (let i = 0; i < 2; i++) {
    dLam = wrap180(s.lambdaPeak - solarLongitudeJ2000(ms));
    ms += (dLam / DEG_PER_DAY) * 86400_000;
  }
  return ms;
}

/**
 * Observed hourly rate for one stream from its ZHR (standard IMO inverse correction):
 * HR = ZHR * sin(h_radiant) / r^(6.5 - LM).
 */
export function hourlyRate(zhr: number, radiantAltDeg: number, limitingMag: number, r: number): number {
  if (radiantAltDeg <= 0) return 0;
  return (zhr * Math.sin((radiantAltDeg * Math.PI) / 180)) / Math.pow(r, Math.max(0, 6.5 - limitingMag));
}

export interface ShowerPeakViewing {
  shower: MeteorShower;
  peakMs: number;
  viewMs: number;
  radiantAzDeg: number;
  radiantAltDeg: number;
  moonIllum: number;
  zhrAtView: number;
}

/**
 * Finds the best dark-sky viewing moment near a shower's upcoming peak at (lat, lon, elevM).
 * Searches +/-18h around peakMs in 30-minute steps, preferring astronomical darkness (Sun < -10 deg)
 * with high radiant elevation and low moonlight interference.
 */
export function bestNightViewingMsForShower(
  shower: MeteorShower,
  lat: number,
  lon: number,
  elevM: number,
  fromMs: number
): ShowerPeakViewing {
  const peakMs = nextPeakMs(shower, fromMs);
  const obs = new Astronomy.Observer(lat, lon, elevM);

  let bestScore = -1;
  let bestMs = peakMs;
  let bestAz = 180;
  let bestAlt = 35;
  let bestMoon = 0;
  let bestZhr = shower.zhr;

  for (let offH = -18; offH <= 18; offH += 0.5) {
    const ms = peakMs + offH * 3600_000;
    const date = new Date(ms);
    const sunEq = Astronomy.Equator(Astronomy.Body.Sun, date, obs, true, true);
    const sunHor = Astronomy.Horizon(date, obs, sunEq.ra, sunEq.dec, 'normal');
    if (sunHor.altitude > -10) continue;

    const dLam = wrap180(solarLongitudeJ2000(ms) - shower.lambdaPeak);
    const days = dLam / DEG_PER_DAY;
    const zhrNow = shower.zhr * Math.pow(10, -shower.slope * Math.abs(dLam));
    const raHours = ((((shower.raDeg + shower.dRaPerDay * days) % 360) + 360) % 360) / 15;
    const decDeg = Math.max(-89, Math.min(89, shower.decDeg + shower.dDecPerDay * days));
    const radHor = Astronomy.Horizon(date, obs, raHours, decDeg, 'normal');
    if (radHor.altitude <= 2) continue;

    const moonEq = Astronomy.Equator(Astronomy.Body.Moon, date, obs, true, true);
    const moonHor = Astronomy.Horizon(date, obs, moonEq.ra, moonEq.dec, 'normal');
    const moonIllum = Astronomy.Illumination(Astronomy.Body.Moon, date).phase_fraction;
    const moonPen = moonHor.altitude > 0 ? 1 - 0.55 * Math.pow(moonIllum, 1.4) : 1;
    const darkWeight = sunHor.altitude <= -16 ? 1.0 : 0.72;
    const score = zhrNow * Math.sin((radHor.altitude * Math.PI) / 180) * moonPen * darkWeight;

    if (score > bestScore) {
      bestScore = score;
      bestMs = ms;
      bestAz = radHor.azimuth;
      bestAlt = radHor.altitude;
      bestMoon = moonIllum;
      bestZhr = zhrNow;
    }
  }

  return {
    shower,
    peakMs,
    viewMs: bestMs,
    radiantAzDeg: bestAz,
    radiantAltDeg: bestAlt,
    moonIllum: bestMoon,
    zhrAtView: bestZhr
  };
}
