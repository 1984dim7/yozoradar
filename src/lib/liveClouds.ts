/**
 * Live "reality check" layers for the map drawer — all keyless + CORS-enabled:
 *  - NASA GIBS geostationary clean-IR (band 13) from GOES-East, GOES-West and Himawari (~10 min cadence)
 *  - RainViewer precipitation radar (latest past frame)
 */

export type MapOverlay = 'none' | 'ir' | 'radar';

export interface GeoSatellite {
  id: string;
  label: string;
  layer: string;
  /** Usable longitude span of the full disk (deg) */
  lonMin: number;
  lonMax: number;
}

export const GEO_SATELLITES: GeoSatellite[] = [
  {
    id: 'goes-west',
    label: 'GOES-West (NOAA)',
    layer: 'GOES-West_ABI_Band13_Clean_Infrared',
    lonMin: 165,
    lonMax: -105
  },
  {
    id: 'goes-east',
    label: 'GOES-East (NOAA)',
    layer: 'GOES-East_ABI_Band13_Clean_Infrared',
    lonMin: -135,
    lonMax: -15
  },
  {
    id: 'himawari',
    label: 'Himawari-9 (JMA)',
    layer: 'Himawari_AHI_Band13_Clean_Infrared',
    lonMin: 75,
    lonMax: -165
  }
];

export function gibsTileUrl(layer: string): string {
  return `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/default/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png`;
}

function inLonSpan(lon: number, min: number, max: number): boolean {
  return min <= max ? lon >= min && lon <= max : lon >= min || lon <= max;
}

/** Best covering satellite: the one whose disk centre is closest in longitude. */
export function coveringSatellite(lat: number, lon: number): GeoSatellite | null {
  if (Math.abs(lat) > 72) return null;
  const centres: Record<string, number> = { 'goes-west': -137.2, 'goes-east': -75.2, himawari: 140.7 };
  let best: GeoSatellite | null = null;
  let bestDist = Infinity;
  for (const sat of GEO_SATELLITES) {
    if (!inLonSpan(lon, sat.lonMin, sat.lonMax)) continue;
    let d = Math.abs(lon - centres[sat.id]);
    if (d > 180) d = 360 - d;
    if (d < bestDist) {
      bestDist = d;
      best = sat;
    }
  }
  return best;
}

/** Reads the actual timestamp GIBS resolved for "default" (exposed via CORS header). */
export async function fetchGibsLatestTime(layer: string): Promise<string | null> {
  try {
    const res = await fetch(gibsTileUrl(layer).replace('{z}', '0').replace('{y}', '0').replace('{x}', '0'), {
      signal: AbortSignal.timeout(6000)
    });
    return res.headers.get('layer-time-actual');
  } catch {
    return null;
  }
}

export interface RadarFrame {
  tileUrl: string;
  timeMs: number;
}

export async function fetchLatestRadarFrame(): Promise<RadarFrame | null> {
  try {
    const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
      signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      host: string;
      radar?: { past?: Array<{ time: number; path: string }> };
    };
    const past = data.radar?.past ?? [];
    const last = past[past.length - 1];
    if (!last) return null;
    return { tileUrl: `${data.host}${last.path}/256/{z}/{x}/{y}/2/1_1.png`, timeMs: last.time * 1000 };
  } catch {
    return null;
  }
}

/** Outbound links for a human cross-check (coordinates rounded to ~1 km; opened only on click). */
export function liveSkyLinks(lat: number, lon: number): Array<{ label: string; url: string }> {
  const la = lat.toFixed(2);
  const lo = lon.toFixed(2);
  return [
    {
      label: 'Public webcams near here (Windy)',
      url: `https://www.windy.com/-Webcams/webcams?${la},${lo},9`
    },
    {
      label: 'Live satellite viewer (Zoom Earth)',
      url: `https://zoom.earth/maps/satellite/#view=${la},${lo},8z`
    },
    {
      label: 'NASA Worldview imagery',
      url: `https://worldview.earthdata.nasa.gov/?v=${(lon - 6).toFixed(1)},${(lat - 4).toFixed(1)},${(lon + 6).toFixed(1)},${(lat + 4).toFixed(1)}`
    }
  ];
}
