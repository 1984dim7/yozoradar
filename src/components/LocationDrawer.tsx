import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { Compass, Crosshair, MapPin, Radar, Search, X } from 'lucide-react';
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
}

export const LocationDrawer: React.FC<LocationDrawerProps> = ({
  open,
  onClose,
  location,
  currentMs,
  lightPollution,
  bortleOverride,
  onSelectLocation,
  onChangeBortleOverride
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [scanningNearby, setScanningNearby] = useState(false);
  const [nearbyError, setNearbyError] = useState<string | null>(null);
  const [nearbySpots, setNearbySpots] = useState<NearbySpotResult[]>([]);

  useEffect(() => {
    setNearbySpots([]);
    setNearbyError(null);
  }, [location.lat, location.lon]);

  useEffect(() => {
    if (!open || !mapContainerRef.current) return;
    if (mapRef.current) {
      mapRef.current.resize();
      return;
    }

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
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

    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [open]);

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

  const handleUseMyLocation = () => {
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
          <div ref={mapContainerRef} className="w-full h-full" />
          <div className="pointer-events-none absolute bottom-1.5 left-2 px-2 py-0.5 rounded bg-[#060912]/80 text-[10px] font-mono-num text-slate-300 border border-slate-400/15">
            Click anywhere on Earth to inspect sky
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
            <span>{lightPollution.zenithMpsas.toFixed(1)} mag/arcsec²</span>
            <span>9 · Inner City</span>
          </div>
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
                Math.abs(preset.lat - location.lat) < 0.01 &&
                Math.abs(preset.lon - location.lon) < 0.01;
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
    </aside>
  );
};
