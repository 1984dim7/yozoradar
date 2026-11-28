/**
 * Shared zero-dependency helpers for Prestar's ML Sky & Cloud Data Engine.
 */
import { inflateSync } from 'node:zlib';

export const SATELLITE_LAYERS = {
  himawari: 'Himawari_AHI_Band13_Clean_Infrared',
  'goes-west': 'GOES-West_ABI_Band13_Clean_Infrared',
  'goes-east': 'GOES-East_ABI_Band13_Clean_Infrared'
};

const SAT_ZOOM = 4; // ~9.8 km/px at equator (~Open-Meteo grid scale)
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG');
  let off = 8;
  let width = 0,
    height = 0,
    colorType = 0,
    bitDepth = 0,
    interlace = 0;
  let palette = null,
    trns = null;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Unsupported PNG (depth ${bitDepth}, interlace ${interlace})`);
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * channels);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a),
          pb = Math.abs(p - b),
          pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    prev = cur;
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    let r,
      g,
      b,
      al = 255;
    if (colorType === 3) {
      const p = out[i];
      r = palette[p * 3];
      g = palette[p * 3 + 1];
      b = palette[p * 3 + 2];
      if (trns && p < trns.length) al = trns[p];
    } else if (colorType === 0) {
      r = g = b = out[i];
    } else if (colorType === 4) {
      r = g = b = out[i * 2];
      al = out[i * 2 + 1];
    } else if (colorType === 2) {
      r = out[i * 3];
      g = out[i * 3 + 1];
      b = out[i * 3 + 2];
    } else {
      r = out[i * 4];
      g = out[i * 4 + 1];
      b = out[i * 4 + 2];
      al = out[i * 4 + 3];
    }
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = al;
  }
  return { width, height, rgba };
}

/** Fast astronomical solar altitude (deg) for IR ground-temperature disambiguation. */
export function computeSolarAltitudeDeg(lat, lon, timestampMs) {
  const jd = timestampMs / 86400_000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = ((280.46 + 0.9856474 * n) % 360 + 360) % 360;
  const g = (((357.528 + 0.9856003 * n) % 360 + 360) % 360) * DEG2RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG2RAD;
  const eps = (23.439 - 0.0000004 * n) * DEG2RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const gmst = (((18.697374558 + 24.06570982441908 * n) % 24 + 24) % 24) * 15 * DEG2RAD;
  const ha = gmst + lon * DEG2RAD - ra;
  const latR = lat * DEG2RAD;
  const sinAlt = Math.sin(latR) * Math.sin(dec) + Math.cos(latR) * Math.cos(dec) * Math.cos(ha);
  return Math.round(Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD2DEG * 10) / 10;
}

function latLonToTilePixel(lat, lon, zoom) {
  const n = Math.pow(2, zoom);
  const xf = ((lon + 180) / 360) * n;
  const latRad = lat * DEG2RAD;
  const yf = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tx = Math.floor(xf);
  const ty = Math.floor(yf);
  const px = Math.max(0, Math.min(255, Math.floor((xf - tx) * 256)));
  const py = Math.max(0, Math.min(255, Math.floor((yf - ty) * 256)));
  return { tx, ty, px, py };
}

function readLum(img, sx, sy) {
  const x = Math.max(0, Math.min(img.width - 1, sx));
  const y = Math.max(0, Math.min(img.height - 1, sy));
  const idx = (y * img.width + x) * 4;
  if (img.rgba[idx + 3] < 16) return null;
  return (0.299 * img.rgba[idx] + 0.587 * img.rgba[idx + 1] + 0.114 * img.rgba[idx + 2]) / 255;
}

export async function sampleSatelliteCloud(site, timeSpec = 'default', tileCache = new Map()) {
  const layer = SATELLITE_LAYERS[site.satellite];
  if (!layer) return { available: false, reason: 'unknown_satellite' };

  const { tx, ty, px, py } = latLonToTilePixel(site.lat, site.lon, SAT_ZOOM);
  const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${timeSpec}/GoogleMapsCompatible_Level6/${SAT_ZOOM}/${ty}/${tx}.png`;

  try {
    let decoded = tileCache.get(url);
    if (!decoded) {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) return { available: false, layer, reason: `http_${res.status}` };
      const satTime = res.headers.get('layer-time-actual') || (timeSpec === 'default' ? null : timeSpec);
      const buf = Buffer.from(await res.arrayBuffer());
      const img = decodePng(buf);
      decoded = { img, satTime };
      tileCache.set(url, decoded);
    }

    const { img, satTime } = decoded;
    const vals = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const lum = readLum(img, px + dx, py + dy);
        if (lum !== null) vals.push(lum);
      }
    }

    if (vals.length === 0) {
      return { available: false, layer, satTime, reason: 'transparent_mask' };
    }

    const centerVal = readLum(img, px, py) ?? vals[0];
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const std = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length);

    // 4-direction gradient ~40-60 km away (captures sunset horizon clear/cloud gaps)
    const step = 5;
    const irN = readLum(img, px, py - step);
    const irE = readLum(img, px + step, py);
    const irS = readLum(img, px, py + step);
    const irW = readLum(img, px - step, py);

    return {
      available: true,
      layer,
      satTime,
      irMean: Number(mean.toFixed(4)),
      irCenter: Number(centerVal.toFixed(4)),
      irStd: Number(std.toFixed(4)),
      irN: irN !== null ? Number(irN.toFixed(4)) : null,
      irE: irE !== null ? Number(irE.toFixed(4)) : null,
      irS: irS !== null ? Number(irS.toFixed(4)) : null,
      irW: irW !== null ? Number(irW.toFixed(4)) : null
    };
  } catch (err) {
    return { available: false, layer, reason: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchOpenMeteoBatch(sites, { pastDays = 0, forecastDays = 2 } = {}) {
  const results = [];
  const chunkSize = 35;

  for (let i = 0; i < sites.length; i += chunkSize) {
    const chunk = sites.slice(i, i + chunkSize);
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', chunk.map((s) => s.lat.toFixed(4)).join(','));
    url.searchParams.set('longitude', chunk.map((s) => s.lon.toFixed(4)).join(','));
    url.searchParams.set(
      'hourly',
      'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,relative_humidity_2m,dew_point_2m,temperature_2m,visibility,surface_pressure,wind_speed_10m'
    );
    if (pastDays > 0) url.searchParams.set('past_days', String(pastDays));
    url.searchParams.set('forecast_days', String(forecastDays));
    url.searchParams.set('timezone', 'GMT');

    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    const raw = await res.json();
    const arr = Array.isArray(raw) ? raw : [raw];
    results.push(...arr);
  }
  return results;
}

export function extractHourSnapshot(hourly, targetMs) {
  const times = hourly?.time;
  if (!Array.isArray(times) || times.length === 0) return null;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < times.length; i++) {
    const ts = Date.parse(`${times[i]}Z`);
    const diff = Math.abs(ts - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return {
    forecastTimeUtc: `${times[bestIdx]}Z`,
    cloudTotal: Number(hourly.cloud_cover?.[bestIdx] ?? 0),
    cloudLow: Number(hourly.cloud_cover_low?.[bestIdx] ?? 0),
    cloudMid: Number(hourly.cloud_cover_mid?.[bestIdx] ?? 0),
    cloudHigh: Number(hourly.cloud_cover_high?.[bestIdx] ?? 0),
    humidity: Number(hourly.relative_humidity_2m?.[bestIdx] ?? 0),
    dewPointC: Number(hourly.dew_point_2m?.[bestIdx] ?? 0),
    temperatureC: Number(hourly.temperature_2m?.[bestIdx] ?? 12),
    visibilityM: Number(hourly.visibility?.[bestIdx] ?? 0),
    pressureHpa: Number(hourly.surface_pressure?.[bestIdx] ?? 0),
    windSpeedKmh: Number(hourly.wind_speed_10m?.[bestIdx] ?? 0)
  };
}

const COVER_FRACTION = {
  CLR: 0.0,
  SKC: 0.0,
  NCD: 0.0,
  NSC: 0.05,
  FEW: 0.2,
  SCT: 0.45,
  BKN: 0.75,
  OVC: 1.0,
  VV: 1.0
};

export async function fetchMetarBatch(icaoList) {
  const unique = [...new Set(icaoList.filter(Boolean))];
  const map = new Map();
  if (unique.length === 0) return map;

  try {
    const url = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(unique.join(','))}&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return map;
    const rows = await res.json();
    if (!Array.isArray(rows)) return map;

    for (const row of rows) {
      const icao = row.icaoId;
      if (!icao) continue;
      let maxCover = 0;
      let lowestBaseFt = null;
      const clouds = Array.isArray(row.clouds) ? row.clouds : [];
      for (const c of clouds) {
        const frac = COVER_FRACTION[String(c.cover || '').toUpperCase()];
        if (typeof frac === 'number' && frac > maxCover) maxCover = frac;
        if (typeof c.base === 'number' && (lowestBaseFt === null || c.base < lowestBaseFt)) {
          lowestBaseFt = c.base;
        }
      }
      if (clouds.length === 0 && typeof row.rawOb === 'string') {
        if (/\b(CLR|SKC|CAVOK)\b/.test(row.rawOb)) maxCover = 0.0;
      }

      map.set(icao, {
        icao,
        reportTime: row.reportTime || null,
        cloudFrac: Number(maxCover.toFixed(2)),
        lowestBaseFt,
        visib: row.visib ?? null,
        tempC: typeof row.temp === 'number' ? row.temp : null,
        dewpC: typeof row.dewp === 'number' ? row.dewp : null,
        clouds: clouds.map((c) => `${c.cover}${c.base ?? ''}`).join(' ')
      });
    }
  } catch {
    // Non-fatal if aviationweather API temporarily times out
  }
  return map;
}

/**
 * Fetch historical hourly METAR sky cover observations from Iowa Environmental Mesonet (IEM).
 * Returns Map<"${icao}:${hourKey}", metarRecord> choosing the report closest to each UTC hour.
 */
export async function fetchIemMetarArchive(icaoList, startDate, endDate) {
  const unique = [...new Set(icaoList.filter(Boolean))];
  const map = new Map();
  if (unique.length === 0) return map;

  const endInclusive = new Date(endDate.getTime() + 86400_000);
  const bestDist = new Map();
  const chunkSize = 15;
  const dataFields = ['tmpc', 'dwpc', 'vsby', 'skyc1', 'skyc2', 'skyc3', 'skyc4', 'skyl1', 'skyl2', 'skyl3', 'skyl4', 'metar'];

  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const url = new URL('https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py');
    for (const st of chunk) url.searchParams.append('station', st);
    for (const f of dataFields) url.searchParams.append('data', f);
    url.searchParams.set('year1', String(startDate.getUTCFullYear()));
    url.searchParams.set('month1', String(startDate.getUTCMonth() + 1));
    url.searchParams.set('day1', String(startDate.getUTCDate()));
    url.searchParams.set('year2', String(endInclusive.getUTCFullYear()));
    url.searchParams.set('month2', String(endInclusive.getUTCMonth() + 1));
    url.searchParams.set('day2', String(endInclusive.getUTCDate()));
    url.searchParams.set('tz', 'Etc/UTC');
    url.searchParams.set('format', 'onlycomma');
    url.searchParams.set('latlon', 'no');
    url.searchParams.set('elev', 'no');
    url.searchParams.set('missing', 'M');
    url.searchParams.set('trace', 'T');
    url.searchParams.set('direct', 'no');
    url.searchParams.set('report_type', '3');

    try {
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(25000) });
      if (!res.ok) continue;
      const text = await res.text();
      const lines = text.split('\n');

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith('station,')) continue;
        const parts = line.split(',');
        if (parts.length < 14) continue;

        const station = parts[0].trim();
        const valid = parts[1].trim();
        const tmpc = parts[2].trim();
        const dwpc = parts[3].trim();
        const vsby = parts[4].trim();
        const skyc = [parts[5], parts[6], parts[7], parts[8]].map((v) => v.trim().toUpperCase());
        const skyl = [parts[9], parts[10], parts[11], parts[12]].map((v) => Number(v.trim()));
        const metar = parts.slice(13).join(',').trim();

        const ts = Date.parse(`${valid.replace(' ', 'T')}:00Z`);
        if (!station || !Number.isFinite(ts)) continue;

        let maxCover = 0;
        let hasSkyCode = false;
        let lowestBaseFt = null;
        const cloudTokens = [];

        for (let idx = 0; idx < 4; idx++) {
          const code = skyc[idx];
          const base = Number.isFinite(skyl[idx]) && skyl[idx] > 0 ? skyl[idx] : null;
          if (base !== null && (lowestBaseFt === null || base < lowestBaseFt)) {
            lowestBaseFt = base;
          }
          if (!code || code === 'M') continue;
          const frac = COVER_FRACTION[code];
          if (typeof frac === 'number') {
            hasSkyCode = true;
            if (frac > maxCover) maxCover = frac;
            cloudTokens.push(`${code}${base ?? ''}`);
          }
        }

        if (!hasSkyCode) {
          if (/\b(CLR|SKC|CAVOK)\b/.test(metar)) {
            maxCover = 0.0;
          } else {
            continue;
          }
        }

        const hourKey = Math.round(ts / 3600_000);
        const distFromHour = Math.abs(ts - hourKey * 3600_000);
        const mapKey = `${station}:${hourKey}`;
        const prevDist = bestDist.get(mapKey);
        if (prevDist !== undefined && distFromHour >= prevDist) continue;

        const tempNum = tmpc !== 'M' && tmpc !== '' ? Number(tmpc) : NaN;
        const dewpNum = dwpc !== 'M' && dwpc !== '' ? Number(dwpc) : NaN;
        const vsbyNum = vsby !== 'M' && vsby !== '' ? Number(vsby) : NaN;

        bestDist.set(mapKey, distFromHour);
        map.set(mapKey, {
          icao: station,
          reportTime: `${valid.replace(' ', 'T')}:00Z`,
          cloudFrac: Number(maxCover.toFixed(2)),
          lowestBaseFt,
          visib: Number.isFinite(vsbyNum) ? vsbyNum : null,
          tempC: Number.isFinite(tempNum) ? tempNum : null,
          dewpC: Number.isFinite(dewpNum) ? dewpNum : null,
          clouds: cloudTokens.join(' ')
        });
      }
    } catch {
      // Non-fatal if an IEM chunk times out or fails
    }
  }

  return map;
}
