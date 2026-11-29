import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import {
  CloudSun,
  Compass,
  Crosshair,
  ExternalLink,
  MapPin,
  Maximize2,
  Minimize2,
  Radar,
  Search,
  X
} from 'lucide-react';
import {
  GEO_SATELLITES,
  coveringSatellite,
  fetchGibsLatestTime,
  fetchLatestRadarFrame,
  gibsTileUrl,
  liveSkyLinks,
  type MapOverlay
} from '../lib/liveClouds';
import { scanNearbyClearSkies, type NearbySpotResult } from '../lib/nearbySpots';
import { PRESET_LOCATIONS } from '../lib/presets';
import type { LightPollutionEstimate, ObserverLocation } from '../lib/types';

interface LocationDrawerProps {
  open: boolean;
  onClose: () => void;
  location: ObserverLocation;
  currentMs: number;
  lightPollution: LightPollutionEstimate;
  bortleOverride: number | undefined;
  onSelectLocation: (loc: ObserverLocation) => void;
  onChangeBortleOverride: (bortle: number | undefined) => void;
  overlay: MapOverlay;
  onChangeOverlay: (overlay: MapOverlay) => void;
}

const OVERLAY_LAYER_IDS = ['ov-ir-goes-west', 'ov-ir-goes-east', 'ov-ir-himawari', 'ov-radar'];

function formatUtcShort(ms: number): string {
  const d = new Date(ms);
  return `${d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

export const LocationDrawer: React.FC<LocationDrawerProps> = ({
  open,
  onClose,
  location,
  currentMs,
  lightPollution,
  bortleOverride,
  onSelectLocation,
  onChangeBortleOverride,
  overlay,
  onChangeOverlay
}) => {
  const inlineMapSlotRef = useRef<HTMLDivElement | null>(null);
  const expandedMapSlotRef = useRef<HTMLDivElement | null>(null);
  const mapHostElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<MapLibreMarker | null>(null);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [scanningNearby, setScanningNearby] = useState(false);
  const [nearbyError, setNearbyError] = useState<string | null>(null);
  const [nearbySpots, setNearbySpots] = useState<NearbySpotResult[]>([]);
  const [mapReady, setMapReady] = useState(false);
  const [overlayInfo, setOverlayInfo] = useState<string | null>(null);
  const coverSat = coveringSatellite(location.lat, location.lon);

  useEffect(() => {
    setNearbySpots([]);
    setNearbyError(null);
  }, [location.lat, location.lon]);

  useEffect(() => {
    if (!open) setMapExpanded(false);
  }, [open]);

  useEffect(() => {
    if (!mapExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMapExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [mapExpanded]);

  useEffect(() => {
    const initialSlot = mapExpanded ? expandedMapSlotRef.current : inlineMapSlotRef.current;
    if (!open || !initialSlot) return;
    if (mapRef.current) {
      mapRef.current.resize();
      return;
    }

    // maplibre-gl (~1 MB) is code-split and only fetched the first time the drawer opens.
    // A detached host div holds the WebGL canvas so expanding/collapsing reparents it without reloading tiles.
    let disposed = false;
    let map: MapLibreMap | null = null;
    const hostEl = document.createElement('div');
    hostEl.className = 'w-full h-full';
    initialSlot.appendChild(hostEl);
    mapHostElRef.current = hostEl;

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            mapRef.current?.resize();
          })
        : null;
    resizeObserver?.observe(hostEl);

    import('maplibre-gl')
      .then(({ default: maplibregl }) => {
        if (disposed) return;
        map = new maplibregl.Map({
          container: hostEl,
          style: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
          center: [location.lon, location.lat],
          zoom: 6,
          attributionControl: { compact: true }
        });

        const marker = new maplibregl.Marker({ color: '#67e8f9' })
          .setLngLat([location.lon, location.lat])
          .addTo(map);

        map.on('click', (e) => {
          const { lng, lat } = e.lngLat;
          onSelectLocation({
            name: `Custom Point (${lat.toFixed(2)}°, ${lng.toFixed(2)}°)`,
            region: 'Interactive Map Pick',
            lat: Number(lat.toFixed(4)),
            lon: Number(lng.toFixed(4))
          });
        });

        map.on('load', () => setMapReady(true));

        mapRef.current = map;
        markerRef.current = marker;
      })
      .catch(() => setMapLoadError('Map failed to load — search or presets still work.'));

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      map?.remove();
      hostEl.remove();
      mapHostElRef.current = null;
      mapRef.current = null;
      markerRef.current = null;
      setMapReady(false);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !mapHostElRef.current) return;
    const target = mapExpanded ? expandedMapSlotRef.current : inlineMapSlotRef.current;
    if (target && mapHostElRef.current.parentElement !== target) {
      target.appendChild(mapHostElRef.current);
    }
    mapRef.current?.resize();
    const raf = requestAnimationFrame(() => mapRef.current?.resize());
    return () => cancelAnimationFrame(raf);
  }, [open, mapExpanded]);

  // Live satellite IR / radar overlays for cross-checking simulated clouds against reality
  useEffect(() => {
    const map = mapRef.current;
    if (!open || !map || !mapReady) return;
    let cancelled = false;

    for (const id of OVERLAY_LAYER_IDS) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    setOverlayInfo(null);

    if (overlay === 'ir') {
      for (const sat of GEO_SATELLITES) {
        const id = `ov-ir-${sat.id}`;
        map.addSource(id, {
          type: 'raster',
          tiles: [gibsTileUrl(sat.layer)],
          tileSize: 256,
          maxzoom: 6,
          attribution: 'IR: NASA GIBS / NOAA / JMA'
        });
        map.addLayer({
          id,
          type: 'raster',
          source: id,
          paint: { 'raster-opacity': 0.62, 'raster-fade-duration': 200 }
        });
      }
      const sat = coveringSatellite(location.lat, location.lon);
      if (sat) {
        setOverlayInfo(`${sat.label} clean-IR · loading frame time…`);
        fetchGibsLatestTime(sat.layer).then((t) => {
          if (cancelled) return;
          setOverlayInfo(
            t
              ? `${sat.label} clean-IR · frame ${formatUtcShort(Date.parse(t))}`
              : `${sat.label} clean-IR · latest frame`
          );
        });
      } else {
        setOverlayInfo(
          'No GIBS geostationary IR over this longitude (Europe/Africa/India) — use radar or the links below.'
        );
      }
    } else if (overlay === 'radar') {
      setOverlayInfo('Loading latest RainViewer radar frame…');
      fetchLatestRadarFrame().then((frame) => {
        if (cancelled || !mapRef.current) return;
        if (!frame) {
          setOverlayInfo('Radar unavailable right now.');
          return;
        }
        map.addSource('ov-radar', {
          type: 'raster',
          tiles: [frame.tileUrl],
          tileSize: 256,
          maxzoom: 7,
          attribution: 'Radar: RainViewer'
        });
        map.addLayer({
          id: 'ov-radar',
          type: 'raster',
          source: 'ov-radar',
          paint: { 'raster-opacity': 0.75 }
        });
        setOverlayInfo(`Precipitation radar · frame ${formatUtcShort(frame.timeMs)}`);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [overlay, open, mapReady, location.lat, location.lon]);

  useEffect(() => {
    if (!mapRef.current || !markerRef.current) return;
    markerRef.current.setLngLat([location.lon, location.lat]);
    mapRef.current.easeTo({ center: [location.lon, location.lat], duration: 650 });
  }, [location.lat, location.lon]);

  const handleGeocodeSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=en&format=json`
      );
      if (!res.ok) throw new Error('Geocoding lookup failed');
      const data = await res.json();
      const first = data.results?.[0];
      if (!first) {
        setSearchError(`No coordinates found for "${q}"`);
      } else {
        onSelectLocation({
          name: first.name,
          region: [first.admin1, first.country].filter(Boolean).join(', '),
          lat: Number(first.latitude.toFixed(4)),
          lon: Number(first.longitude.toFixed(4)),
          elevationOverride: typeof first.elevation === 'number' ? Math.round(first.elevation) : undefined
        });
      }
    } catch {
      setSearchError('Location search unavailable — click directly on the map.');
    } finally {
      setSearching(false);
    }
  };

  const handleUseMyLocation = async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 15000 });
        onSelectLocation({
          name: 'My Current Location',
          region: 'GPS',
          lat: Number(pos.coords.latitude.toFixed(4)),
          lon: Number(pos.coords.longitude.toFixed(4))
        });
      } catch {
        setSearchError('Location permission denied or unavailable. You can allow it in Settings › Yozoradar.');
      }
      return;
    }
    if (!navigator.geolocation) {
      setSearchError('Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onSelectLocation({
          name: 'My Current Location',
          region: 'Browser GPS',
          lat: Number(pos.coords.latitude.toFixed(4)),
          lon: Number(pos.coords.longitude.toFixed(4))
        });
      },
      () => setSearchError('Location permission denied or unavailable.')
    );
  };

  const handleScanNearby = async () => {
    setScanningNearby(true);
    setNearbyError(null);
    try {
      const results = await scanNearbyClearSkies(location.lat, location.lon, currentMs);
      setNearbySpots(results.slice(0, 4));
    } catch {
      setNearbyError('Nearby radar scan failed. Check connection or try again.');
    } finally {
      setScanningNearby(false);
    }
  };

  if (!open) return null;

  return (
    <aside
      aria-label="Observatory Location Picker"
      className="fixed top-16 left-4 z-30 w-[355px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-11rem)] flex flex-col rounded-2xl obs-glass-strong overflow-hidden"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-400/15">
        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-cyan-300" />
          <h2 className="font-display text-sm font-semibold tracking-tight text-slate-100">
            Site &amp; Light Pollution
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close location drawer"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/10 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3.5 space-y-3 overflow-y-auto obs-scroll">
        {/* Global Place Search */}
        <form onSubmit={handleGeocodeSearch} className="flex gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search any city, mountain, park..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-[#060912]/80 border border-slate-400/20 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-cyan-400/15 text-cyan-200 border border-cyan-400/30 hover:bg-cyan-400/25 transition disabled:opacity-50"
          >
            {searching ? '...' : 'Go'}
          </button>
          <button
            type="button"
            onClick={handleUseMyLocation}
            title="Use my current location"
            className="p-1.5 rounded-lg bg-white/5 text-slate-300 border border-slate-400/20 hover:bg-white/10 transition"
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>
        </form>

        {searchError && <p className="text-[11px] text-rose-300">{searchError}</p>}

        {/* MapLibre GL JS Map */}
        <div className="relative h-44 rounded-xl overflow-hidden border border-slate-400/20">
          <div ref={inlineMapSlotRef} className="w-full h-full" />
          {!mapReady && (
            <div className="absolute inset-0 flex items-center justify-center text-[10px] text-slate-400 bg-[#060912]/60">
              {mapLoadError ?? 'Loading map…'}
            </div>
          )}
          <div className="pointer-events-none absolute top-2 left-2 z-10 px-2 py-0.5 rounded bg-[#060912]/80 text-[10px] font-mono-num text-slate-300 border border-slate-400/15">
            Click anywhere to pick
          </div>
          <button
            type="button"
            onClick={() => setMapExpanded(true)}
            title="Expand map"
            aria-label="Expand map"
            className="absolute top-2 right-2 z-10 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#060912]/85 hover:bg-cyan-400/20 text-[10px] font-medium text-slate-200 hover:text-cyan-100 border border-slate-400/25 hover:border-cyan-400/45 transition"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Expand</span>
          </button>
        </div>

        {/* Live reality check: satellite IR clouds, radar, webcams */}
        <div className="p-2.5 rounded-xl bg-[#060912]/65 border border-slate-400/15 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-200 flex items-center gap-1.5">
              <CloudSun className="w-3.5 h-3.5 text-sky-300" />
              Live Cloud Check
            </span>
            <div
              className="flex rounded-lg border border-slate-400/20 overflow-hidden text-[10px]"
              role="group"
              aria-label="Map overlay"
            >
              {(['none', 'ir', 'radar'] as MapOverlay[]).map((o) => (
                <button
                  key={o}
                  type="button"
                  aria-pressed={overlay === o}
                  onClick={() => onChangeOverlay(o)}
                  className={`px-2 py-1 transition ${
                    overlay === o ? 'bg-sky-400/20 text-sky-100' : 'text-slate-400 hover:bg-white/5'
                  }`}
                >
                  {o === 'none' ? 'Off' : o === 'ir' ? 'Sat IR' : 'Radar'}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[10px] text-slate-400 leading-snug">
            {overlayInfo ??
              (coverSat
                ? `Compare the simulated sky with live ${coverSat.label} infrared clouds (bright = cold high cloud).`
                : 'Compare the simulated sky with live radar and public webcams.')}
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {liveSkyLinks(location.lat, location.lon).map((l) => (
              <a
                key={l.url}
                href={l.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10px] text-cyan-300 hover:underline inline-flex items-center gap-0.5"
              >
                {l.label} <ExternalLink className="w-2.5 h-2.5" />
              </a>
            ))}
          </div>
        </div>

        {/* Bortle Scale Simulator */}
        <div className="p-2.5 rounded-xl bg-[#060912]/65 border border-slate-400/15 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300 font-medium">Light Pollution (Bortle)</span>
            <div className="flex items-center gap-2">
              <span className="font-mono-num text-amber-300 font-semibold">
                Class {lightPollution.bortle}
              </span>
              {bortleOverride !== undefined && (
                <button
                  type="button"
                  onClick={() => onChangeBortleOverride(undefined)}
                  className="text-[10px] text-cyan-300 hover:underline"
                >
                  Reset auto
                </button>
              )}
            </div>
          </div>
          <input
            type="range"
            min={1}
            max={9}
            step={1}
            value={bortleOverride ?? lightPollution.bortle}
            onChange={(e) => onChangeBortleOverride(Number(e.target.value))}
            className="w-full obs-range"
            aria-label="Simulate Bortle light pollution class"
          />
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>1 · Pristine Dark</span>
            <span>{lightPollution.zenithMpsas.toFixed(2)} mag/arcsec²</span>
            <span>9 · Inner City</span>
          </div>
          <p className="text-[10px] text-slate-500">
            {lightPollution.source === 'viirs-grid'
              ? 'Source: NASA VIIRS Black Marble 2016 radiance grid (0.1°)'
              : 'Source: metro city model (VIIRS grid loading…)'}
          </p>
          {lightPollution.domes.length > 0 && (
            <p className="text-[10px] text-slate-400 pt-0.5">
              Horizon skyglow:{' '}
              {lightPollution.domes
                .slice(0, 2)
                .map((d) => `${d.cityName} (${Math.round(d.azimuthDeg)}°, ${d.distanceKm}km)`)
                .join(' · ')}
            </p>
          )}
        </div>

        {/* Nearby Clear & Dark Sky Radar */}
        <div className="p-2.5 rounded-xl bg-[#060912]/65 border border-slate-400/15 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-200 flex items-center gap-1.5">
              <Radar className="w-3.5 h-3.5 text-emerald-300" />
              Nearby Clear Sky Radar
            </span>
            <button
              type="button"
              onClick={handleScanNearby}
              disabled={scanningNearby}
              className="px-2 py-1 rounded-lg text-[10px] font-medium bg-emerald-400/15 text-emerald-200 border border-emerald-400/30 hover:bg-emerald-400/25 transition disabled:opacity-50"
            >
              {scanningNearby ? 'Scanning...' : 'Scan 55–110 km'}
            </button>
          </div>
          {nearbyError && <p className="text-[10px] text-rose-300">{nearbyError}</p>}
          {nearbySpots.length > 0 ? (
            <div className="space-y-1">
              {nearbySpots.map((spot) => (
                <button
                  key={`${spot.direction}-${spot.distanceKm}`}
                  type="button"
                  onClick={() =>
                    onSelectLocation({
                      name: `${spot.distanceKm}km ${spot.direction} of ${location.name}`,
                      region: `Radar Pick (${spot.lat.toFixed(2)}°, ${spot.lon.toFixed(2)}°)`,
                      lat: spot.lat,
                      lon: spot.lon
                    })
                  }
                  className="w-full text-left px-2 py-1.5 rounded-lg bg-[#0b1224]/80 border border-slate-400/15 hover:border-emerald-400/40 transition flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-[11px] font-medium text-slate-100">
                      {spot.direction} · {spot.distanceKm} km
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-400">
                      Bortle {spot.bortle} · Cloud {spot.cloudTotal}%
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="font-mono-num text-xs font-semibold text-emerald-300">
                      {spot.stargazingScore}
                    </span>
                    <span className="text-[10px] text-slate-500">/100</span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[10px] text-slate-400">
              Batch-checks 12 surrounding directions for dark skies &amp; low clouds tonight.
            </p>
          )}
        </div>

        {/* Global Curated Presets */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
            <Compass className="w-3.5 h-3.5 text-cyan-300" />
            <span>Global Observatory Presets</span>
          </div>
          <div className="grid grid-cols-1 gap-1.5">
            {PRESET_LOCATIONS.map((preset) => {
              const active =
                Math.abs(preset.lat - location.lat) < 0.01 && Math.abs(preset.lon - location.lon) < 0.01;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectLocation(preset)}
                  className={`text-left px-2.5 py-2 rounded-xl border transition ${
                    active
                      ? 'bg-cyan-400/15 border-cyan-400/45 text-slate-100'
                      : 'bg-[#060912]/45 border-slate-400/15 text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium truncate">{preset.name}</span>
                    <span className="text-[10px] font-mono-num text-slate-400 shrink-0">
                      B{preset.defaultBortle}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 truncate">{preset.region}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {mapExpanded &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm"
              onClick={() => setMapExpanded(false)}
              aria-hidden="true"
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Expanded location map"
              className="fixed inset-3 sm:inset-6 lg:inset-10 z-50 flex flex-col rounded-2xl obs-glass-strong border border-cyan-400/30 overflow-hidden shadow-2xl"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-400/15">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-cyan-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-100 truncate">
                      {location.name}
                    </div>
                    <div className="text-[11px] font-mono-num text-slate-400">
                      {location.lat.toFixed(4)}°, {location.lon.toFixed(4)}° · Bortle{' '}
                      {lightPollution.bortle}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <form onSubmit={handleGeocodeSearch} className="flex items-center gap-1.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search city, mountain..."
                        className="w-40 sm:w-52 pl-8 pr-2.5 py-1 text-xs rounded-lg bg-[#060912]/80 border border-slate-400/20 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={searching}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium bg-cyan-400/15 text-cyan-200 border border-cyan-400/30 hover:bg-cyan-400/25 transition disabled:opacity-50"
                    >
                      {searching ? '...' : 'Go'}
                    </button>
                    <button
                      type="button"
                      onClick={handleUseMyLocation}
                      title="Use my current location"
                      aria-label="Use my current location"
                      className="p-1.5 rounded-lg bg-white/5 text-slate-300 border border-slate-400/20 hover:bg-white/10 transition"
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                    </button>
                  </form>

                  <div
                    className="flex rounded-lg border border-slate-400/20 overflow-hidden text-[10px]"
                    role="group"
                    aria-label="Expanded map overlay"
                  >
                    {(['none', 'ir', 'radar'] as MapOverlay[]).map((o) => (
                      <button
                        key={o}
                        type="button"
                        aria-pressed={overlay === o}
                        onClick={() => onChangeOverlay(o)}
                        className={`px-2 py-1 transition ${
                          overlay === o ? 'bg-sky-400/20 text-sky-100' : 'text-slate-400 hover:bg-white/5'
                        }`}
                      >
                        {o === 'none' ? 'Off' : o === 'ir' ? 'Sat IR' : 'Radar'}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setMapExpanded(false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-cyan-400/15 text-cyan-200 border border-cyan-400/30 hover:bg-cyan-400/25 transition"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Done</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapExpanded(false)}
                    aria-label="Close expanded map"
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/10 transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="relative flex-1 min-h-0">
                <div ref={expandedMapSlotRef} className="w-full h-full" />
                {!mapReady && (
                  <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400 bg-[#060912]/60">
                    {mapLoadError ?? 'Loading map…'}
                  </div>
                )}
                <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-col gap-1">
                  <div className="px-2.5 py-1 rounded-lg bg-[#060912]/80 text-[11px] font-mono-num text-slate-200 border border-slate-400/20 w-fit">
                    Click anywhere on Earth to select site
                  </div>
                  {overlayInfo && (
                    <div className="px-2.5 py-1 rounded-lg bg-[#060912]/80 text-[10px] text-sky-200 border border-sky-400/20 w-fit">
                      {overlayInfo}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>,
          document.body
        )}
    </aside>
  );
};
