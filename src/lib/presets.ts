import type { ObserverLocation } from './types';

export const PRESET_LOCATIONS: ObserverLocation[] = [
  {
    id: 'yamanakako-fuji',
    name: 'Lake Yamanaka (Mt. Fuji)',
    region: 'Yamanashi, Japan',
    lat: 35.4148,
    lon: 138.8758,
    defaultBortle: 4,
    description: 'Iconic Mt. Fuji ridge silhouette with high-altitude clarity and lakeside horizons.'
  },
  {
    id: 'tokyo-shibuya',
    name: 'Tokyo (Shibuya Sky)',
    region: 'Tokyo, Japan',
    lat: 35.658,
    lon: 139.7016,
    defaultBortle: 9,
    description: 'Extreme urban light dome contrast — test sunset fire and urban limiting magnitude.'
  },
  {
    id: 'mauna-kea',
    name: 'Mauna Kea Summit',
    region: 'Hawaii, USA',
    lat: 19.8207,
    lon: -155.4681,
    defaultBortle: 1,
    description: '4,207m volcanic summit above 40% of Earth’s atmosphere; world-class Bortle 1 sky.'
  },
  {
    id: 'atacama-alma',
    name: 'Atacama Plateau',
    region: 'Antofagasta, Chile',
    lat: -23.0234,
    lon: -67.7538,
    defaultBortle: 1,
    description: 'Hyper-arid southern hemisphere desert with unmatched Milky Way core overhead.'
  },
  {
    id: 'lake-tekapo',
    name: 'Lake Tekapo',
    region: 'Canterbury, New Zealand',
    lat: -44.0047,
    lon: 170.4771,
    defaultBortle: 2,
    description: 'Aoraki Mackenzie Dark Sky Reserve framed by Southern Alps peaks.'
  },
  {
    id: 'grand-canyon',
    name: 'Grand Canyon South Rim',
    region: 'Arizona, USA',
    lat: 36.0544,
    lon: -112.1401,
    defaultBortle: 2,
    description: 'Certified International Dark Sky Park with dramatic canyon sunset scattering.'
  },
  {
    id: 'norikura',
    name: 'Mt. Norikura Tatamidaira',
    region: 'Nagano / Gifu, Japan',
    lat: 36.1243,
    lon: 137.5546,
    defaultBortle: 2,
    description: '2,700m alpine ridge in the Japanese Alps with crisp 360-degree mountain horizons.'
  },
  {
    id: 'reykjavik-thingvellir',
    name: 'Thingvellir National Park',
    region: 'Iceland',
    lat: 64.2559,
    lon: -21.1299,
    defaultBortle: 3,
    description: 'Sub-arctic volcanic valley with long golden twilight and crisp northern constellations.'
  }
];
