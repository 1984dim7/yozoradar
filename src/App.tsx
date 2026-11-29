import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Building2,
  Camera,
  ChevronDown,
  Clapperboard,
  Eye,
  HelpCircle,
  Home,
  MapPin,
  Move3d,
  Orbit,
  RotateCw,
  SlidersHorizontal,
  Sparkles
} from 'lucide-react';
import {
  BrowserAgentRuntime,
  loadAgentArtifacts,
  loadByokProfile,
  type AgentManifest,
  type AgentNetworkSpec,
  type AgentTraceStep,
  type ByokProfile,
  type PeerConsentRequest,
  type PeerLink,
  type SiteActionHandlers
} from './agent/runtime';
import { AgentPanel } from './components/AgentPanel';
import { HelpOverlay } from './components/HelpOverlay';
import { LocationDrawer } from './components/LocationDrawer';
import { PeerConsentModal } from './components/PeerConsentModal';
import { SkyCanvas, type CameraTarget, type TargetMarker } from './components/SkyCanvas';
import { TargetFinder, type TargetGoMode, type TargetGoResult } from './components/TargetFinder';
import { TelemetryPanel } from './components/TelemetryPanel';
import { TimelineBar } from './components/TimelineBar';
import { computeCelestialSnapshot } from './lib/astronomy';
import type { UpcomingEclipse } from './lib/eclipses';
import { activeShowers, bestNightViewingMsForShower, nextPeakMs, type MeteorShower } from './lib/meteors';
import {
  computeBuildingHorizon,
  fetchNearbyBuildings,
  fetchNearbyWater,
  type BuildingFootprint,
  type RoadSegment,
  type WaterBody
} from './lib/buildings';
import { isInJapan, loadPlateauBuildings, type PlateauMeshData, type PlateauStatus } from './lib/plateau';
import { getLoadedCloudCalibration, loadCloudCalibration } from './lib/cloudCalibration';
import { loadLightGrid } from './lib/lightGrid';
import { estimateLightPollution } from './lib/lightPollution';
import {
  GEO_SATELLITES,
  coveringSatellite,
  fetchGibsLatestTime,
  fetchLatestRadarFrame,
  liveSkyLinks,
  type MapOverlay
} from './lib/liveClouds';
import { scanNearbyClearSkies } from './lib/nearbySpots';
import { PRESET_LOCATIONS } from './lib/presets';
import {
  findNextSunEvent,
  findNextVisible,
  getTargetById,
  makeHorizonFn,
  resolveTarget,
  targetHorizontal,
  targetNeedsDark,
  type SkyTarget
} from './lib/targets';
import { createFlatTerrain, fetchTerrainProfile } from './lib/terrain';
import type { ObserverLocation, TerrainProfile, WeatherForecast } from './lib/types';
import {
  buildAstroModeWeather,
  computeSkyScores,
  fetchWeatherForecast,
  findBestWindows,
  interpolateWeatherAt
} from './lib/weather';

const HELP_SEEN_KEY = 'prestar.help.seen.v1';

function readHelpSeen(): boolean {
  try {
    return localStorage.getItem(HELP_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

function formatShortTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

export default function App() {
  const [location, setLocation] = useState<ObserverLocation>(PRESET_LOCATIONS[0]);
  const [bortleOverride, setBortleOverride] = useState<number | undefined>(undefined);
  const [forecast, setForecast] = useState<WeatherForecast | null>(null);
  const [terrain, setTerrain] = useState<TerrainProfile>(() => createFlatTerrain(980));
  const [buildings, setBuildings] = useState<BuildingFootprint[]>([]);
  const [roads, setRoads] = useState<RoadSegment[]>([]);
  const [waterBodies, setWaterBodies] = useState<WaterBody[]>([]);
  const [plateau, setPlateau] = useState<PlateauMeshData | null>(null);
  const [plateauStatus, setPlateauStatus] = useState<PlateauStatus>({ state: 'idle' });
  const [plateauEnabled, setPlateauEnabled] = useState(true);
  const [loadingData, setLoadingData] = useState(true);

  const [currentMs, setCurrentMs] = useState<number>(() => Date.now());
  const [playing, setPlaying] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [showBuildings, setShowBuildings] = useState(true);
  const [viewMode, setViewMode] = useState<'eye' | 'photo'>('eye');
  const [locationOpen, setLocationOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const displayMenuRef = useRef<HTMLDivElement | null>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);
  const [showConstellations, setShowConstellations] = useState(true);
  const [showMeteors, setShowMeteors] = useState(true);
  const [astroCloudPct, setAstroCloudPct] = useState(0);
  const [meteorBurstNonce, setMeteorBurstNonce] = useState(0);
  const [resetPositionNonce, setResetPositionNonce] = useState(0);
  const [cinema, setCinema] = useState(false);
  const [cinemaHint, setCinemaHint] = useState(false);
  const [autoPan, setAutoPan] = useState(false);
  const [activeTargetId, setActiveTargetId] = useState<string | null>(null);
  const [mapOverlay, setMapOverlay] = useState<MapOverlay>('none');
  const [lightGridReady, setLightGridReady] = useState(false);
  const [cloudCalReady, setCloudCalReady] = useState(false);
  const [helpFirstRun] = useState(() => !readHelpSeen());
  const [helpOpen, setHelpOpen] = useState(() => !readHelpSeen());
  const [peers, setPeers] = useState<PeerLink[]>([]);
  const [consentRequest, setConsentRequest] = useState<PeerConsentRequest | null>(null);
  const consentResolverRef = useRef<((allow: boolean) => void) | null>(null);

  // Close Display popover on outside click or Escape
  useEffect(() => {
    if (!displayOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (displayMenuRef.current && !displayMenuRef.current.contains(e.target as Node)) {
        setDisplayOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDisplayOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [displayOpen]);

  // Open Agentic Web state
  const [manifest, setManifest] = useState<AgentManifest | null>(null);
  const [network, setNetwork] = useState<AgentNetworkSpec | null>(null);
  const [byok, setByok] = useState<ByokProfile>(() => loadByokProfile());

  // Load Open Agentic Web manifest & network
  useEffect(() => {
    loadAgentArtifacts()
      .then(({ manifest: m, network: n, peers: p }) => {
        setManifest(m);
        setNetwork(n);
        setPeers(p);
      })
      .catch(() => {
        // Non-fatal if static preview fails
      });
  }, []);

  // Bundled NASA VIIRS night-lights grid (0.27 MB) — city model is used until it decodes
  useEffect(() => {
    let active = true;
    loadLightGrid().then((grid) => {
      if (active && grid) setLightGridReady(true);
    });
    loadCloudCalibration().then((cal) => {
      if (active && cal) setCloudCalReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Fetch weather, terrain, & nearby OSM buildings whenever location changes
  const syncLocationData = useCallback(async (loc: ObserverLocation) => {
    setLoadingData(true);
    const [wx, terr] = await Promise.all([
      fetchWeatherForecast(loc.lat, loc.lon),
      fetchTerrainProfile(loc.lat, loc.lon)
    ]);
    const finalTerr: TerrainProfile =
      loc.elevationOverride !== undefined ? { ...terr, observerElevationM: loc.elevationOverride } : terr;

    setForecast(wx);
    setTerrain(finalTerr);
    setLoadingData(false);
    return { wx, terr: finalTerr };
  }, []);

  // Weather + terrain gate the "Syncing sky" veil; OSM buildings (slow public Overpass) stream in afterwards
  useEffect(() => {
    let active = true;
    setLoadingData(true);
    setBuildings([]);
    setRoads([]);
    setWaterBodies([]);
    Promise.all([
      fetchWeatherForecast(location.lat, location.lon),
      fetchTerrainProfile(location.lat, location.lon)
    ]).then(([wx, terr]) => {
      if (!active) return;
      const finalTerr =
        location.elevationOverride !== undefined
          ? { ...terr, observerElevationM: location.elevationOverride }
          : terr;
      setForecast(wx);
      setTerrain(finalTerr);
      setLoadingData(false);
    });
    fetchNearbyBuildings(location.lat, location.lon)
      .then((bldg) => {
        if (active) {
          setBuildings(bldg.buildings);
          setRoads(bldg.roads);
        }
      })
      // Lakes / reservoirs / river areas for the 3D water surface (ocean comes from the DEM).
      // Sequential on purpose: public Overpass allows ~2 concurrent slots per client.
      .then(() => (active ? fetchNearbyWater(location.lat, location.lon) : null))
      .then((w) => {
        if (active && w) setWaterBodies(w.bodies);
      });
    return () => {
      active = false;
    };
  }, [location]);

  // Dev-only hook for visual QA (stripped from production builds)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as Record<string, unknown>).__yozoradarApp = { setLocation, setCurrentMs, setViewMode };
  }, []);

  // PLATEAU 3D Tiles (Japan): auto-replaces OSM extrusions when coverage loads, else OSM stays
  useEffect(() => {
    setPlateau(null);
    if (!plateauEnabled || !isInJapan(location.lat, location.lon)) {
      setPlateauStatus({ state: isInJapan(location.lat, location.lon) ? 'idle' : 'unavailable' });
      return;
    }
    const ctrl = new AbortController();
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const lowPower = coarse || (navigator.hardwareConcurrency ?? 8) <= 4;
    setPlateauStatus({ state: 'loading', areaName: '', progress: 0 });
    loadPlateauBuildings(location.lat, location.lon, {
      radiusM: lowPower ? 380 : 560,
      maxVertices: lowPower ? 260_000 : 900_000,
      signal: ctrl.signal,
      onProgress: (st) => {
        if (!ctrl.signal.aborted) setPlateauStatus(st);
      }
    })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setPlateau(data);
        setPlateauStatus(
          data
            ? { state: 'ready', areaName: data.areaName, buildingCount: data.buildingCount, lod: data.lod }
            : { state: 'unavailable' }
        );
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setPlateauStatus({ state: 'error', message: String(e) });
      });
    return () => ctrl.abort();
  }, [location.lat, location.lon, plateauEnabled]);

  const forecastMinMs = forecast?.hourly[0]?.timestampMs ?? Date.now();
  const forecastMaxMs = forecast?.hourly[forecast.hourly.length - 1]?.timestampMs ?? Date.now() + 72 * 3600_000;
  const isAstroMode = !!forecast && (currentMs < forecastMinMs - 1800_000 || currentMs > forecastMaxMs + 1800_000);

  // In Astro Simulator Mode (outside 72h forecast), scrubber covers the selected local 24h day
  const dayStartHourBucket = Math.floor(currentMs / 3600_000);
  const dayStartMs = useMemo(() => {
    const d = new Date(dayStartHourBucket * 3600_000);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, [dayStartHourBucket]);
  const minMs = isAstroMode ? dayStartMs : forecastMinMs;
  const maxMs = isAstroMode ? dayStartMs + 24 * 3600_000 - 300_000 : forecastMaxMs;

  // Timelapse loop (works seamlessly in both 72h Forecast Mode and 24h Astro Simulator Mode)
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setCurrentMs((prev) => {
        const next = prev + (isAstroMode ? 5 * 60_000 : 10 * 60_000);
        return next > maxMs ? minMs : next;
      });
    }, 55);
    return () => window.clearInterval(timer);
  }, [playing, minMs, maxMs, isAstroMode]);

  const lightPollution = useMemo(
    () => estimateLightPollution(location.lat, location.lon, bortleOverride, terrain.observerElevationM),
    // lightGridReady re-runs the estimate once the VIIRS grid is decoded
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [location.lat, location.lon, bortleOverride, terrain.observerElevationM, lightGridReady]
  );

  const activeWeather = useMemo(() => {
    if (isAstroMode) {
      return buildAstroModeWeather(currentMs, location.lat, astroCloudPct);
    }
    if (!forecast) {
      return buildAstroModeWeather(currentMs, location.lat, 18);
    }
    return interpolateWeatherAt(forecast, currentMs);
  }, [forecast, currentMs, isAstroMode, location.lat, astroCloudPct]);

  // Meteor showers active at the timeline moment (recomputed per 10 min of timeline)
  const meteorBucket = Math.floor(currentMs / 600_000);
  const meteorInfo = useMemo(() => {
    const ms = meteorBucket * 600_000;
    return activeShowers(ms)
      .filter((a) => a.zhrNow >= 2 || Math.abs(a.daysFromPeak) < 3)
      .slice(0, 3)
      .map((a) => ({
        code: a.shower.code,
        name: a.shower.name,
        nameJa: a.shower.nameJa,
        zhr: Math.round(a.zhrNow),
        peakMs: Math.abs(a.daysFromPeak) < 0.5 ? ms : nextPeakMs(a.shower, ms - 20 * 86400_000)
      }));
  }, [meteorBucket]);

  const celestial = useMemo(
    () =>
      computeCelestialSnapshot(location.lat, location.lon, terrain.observerElevationM, currentMs, terrain),
    [location.lat, location.lon, terrain, currentMs]
  );

  const scores = useMemo(
    () =>
      computeSkyScores(
        activeWeather,
        lightPollution.bortle,
        celestial.sun.altitudeDeg,
        celestial.moon.altitudeDeg,
        celestial.moon.illumination,
        celestial.galacticCore.altitudeDeg,
        terrain.observerElevationM
      ),
    // cloudCalReady re-runs the calibrated score once cloud_calibration.json finishes loading
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeWeather, lightPollution.bortle, celestial, terrain.observerElevationM, cloudCalReady]
  );

  const bestWindows = useMemo(() => {
    if (!forecast) {
      return {
        bestStargazingHour: null,
        bestStargazingScore: 0,
        bestSunsetHour: null,
        bestSunsetScore: 0,
        hourlyScores: []
      };
    }
    return findBestWindows(
      forecast,
      location.lat,
      location.lon,
      terrain.observerElevationM,
      lightPollution.bortle
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forecast, location.lat, location.lon, terrain.observerElevationM, lightPollution.bortle, cloudCalReady]);

  const buildingHorizon = useMemo(() => {
    if (!showBuildings) return null;
    if (plateau) return plateau.horizonDeg;
    return buildings.length > 0 ? computeBuildingHorizon(buildings) : null;
  }, [buildings, showBuildings, plateau]);
  const horizonFn = useMemo(() => makeHorizonFn(terrain, buildingHorizon), [terrain, buildingHorizon]);

  const targetMarker: TargetMarker | null = useMemo(() => {
    const t = activeTargetId ? getTargetById(activeTargetId) : null;
    if (!t || t.kind === 'sunset' || t.kind === 'sunrise' || t.kind === 'sun' || t.kind === 'moon')
      return null;
    const pos = targetHorizontal(t, location.lat, location.lon, terrain.observerElevationM, currentMs);
    return { name: t.name, ...pos };
  }, [activeTargetId, location.lat, location.lon, terrain.observerElevationM, currentMs]);

  // Ref snapshot so sequential multi-agent tool calls always see live updated state
  const liveStateRef = useRef({
    location,
    bortleOverride,
    forecast,
    terrain,
    currentMs,
    lightPollution,
    activeWeather,
    celestial,
    scores,
    bestWindows,
    horizonFn,
    minMs,
    maxMs
  });
  liveStateRef.current = {
    location,
    bortleOverride,
    forecast,
    terrain,
    currentMs,
    lightPollution,
    activeWeather,
    celestial,
    scores,
    bestWindows,
    horizonFn,
    minMs,
    maxMs
  };

  const aimCamera = useCallback((azimuthDeg: number, altitudeDeg: number, fovDeg?: number) => {
    setCameraTarget({ azimuthDeg, altitudeDeg, fovDeg, nonce: Date.now() + Math.random() });
  }, []);

  const handleJumpBestStargazing = useCallback(() => {
    setPlaying(false);
    const best = bestWindows.bestStargazingHour;
    if (best) {
      setCurrentMs(best.timestampMs);
      const snap = computeCelestialSnapshot(
        location.lat,
        location.lon,
        terrain.observerElevationM,
        best.timestampMs,
        terrain
      );
      if (snap.galacticCore.altitudeDeg > 5) {
        aimCamera(snap.galacticCore.azimuthDeg, Math.max(18, snap.galacticCore.altitudeDeg));
      } else {
        aimCamera(180, 32);
      }
    }
  }, [bestWindows.bestStargazingHour, location.lat, location.lon, terrain, aimCamera]);

  const handleJumpNextSunset = useCallback(() => {
    setPlaying(false);
    const targetMs =
      (!isAstroMode ? bestWindows.bestSunsetHour?.timestampMs : null) ??
      celestial.nextSunsetMs ??
      currentMs + 3 * 3600_000;
    setCurrentMs(targetMs);
    const snap = computeCelestialSnapshot(
      location.lat,
      location.lon,
      terrain.observerElevationM,
      targetMs,
      terrain
    );
    aimCamera(snap.sun.azimuthDeg, Math.max(8, snap.sun.altitudeDeg + 7));
  }, [
    isAstroMode,
    bestWindows.bestSunsetHour,
    celestial.nextSunsetMs,
    currentMs,
    location.lat,
    location.lon,
    terrain,
    aimCamera
  ]);

  const handleReturnToLive = useCallback(() => {
    setPlaying(false);
    setCurrentMs(Date.now());
  }, []);

  const handleJumpToShower = useCallback(
    (shower: MeteorShower) => {
      setPlaying(false);
      const peak = bestNightViewingMsForShower(
        shower,
        location.lat,
        location.lon,
        terrain.observerElevationM,
        currentMs
      );
      setCurrentMs(peak.viewMs);
      setShowMeteors(true);
      setMeteorBurstNonce((n) => n + 1);
      aimCamera(peak.radiantAzDeg, Math.max(22, Math.min(68, peak.radiantAltDeg)), 76);
    },
    [location.lat, location.lon, terrain.observerElevationM, currentMs, aimCamera]
  );

  const handleJumpToEclipse = useCallback(
    (ec: UpcomingEclipse) => {
      setPlaying(false);
      setCurrentMs(ec.peakMs);
      aimCamera(ec.azimuthDeg, Math.max(6, ec.altitudeDeg), ec.type === 'solar' ? 28 : 24);
    },
    [aimCamera]
  );

  /**
   * Shared by the Find popover and the aim_at_target agent tool: aims the camera at a target, jumping
   * the clock when it is below the real terrain/building skyline (or when darkness is required).
   */
  const goToTarget = useCallback(
    (target: SkyTarget, mode: TargetGoMode): TargetGoResult & { data?: Record<string, unknown> } => {
      const s = liveStateRef.current;
      const { lat, lon } = s.location;
      const elev = s.terrain.observerElevationM;
      const fromMs = s.currentMs;
      const windowHours = Math.max(1, (s.maxMs - fromMs) / 3600_000);
      setPlaying(false);
      setActiveTargetId(target.id);

      const apply = (ms: number, az: number, alt: number, note: string) => {
        if (ms !== fromMs) setCurrentMs(ms);
        aimCamera(
          az,
          // Deep-sky objects are framed dead-centre (narrow FOV); others keep a little foreground
          target.kind === 'deepsky' ? alt : Math.max(target.kind === 'sunset' || target.kind === 'sunrise' ? 4 : 8, alt + (alt < 20 ? 6 : 0)),
          target.fovDeg
        );
        liveStateRef.current = { ...liveStateRef.current, currentMs: ms };
        return {
          ok: true,
          message: note,
          data: {
            target: target.name,
            kind: target.kind,
            timestampUtc: new Date(ms).toISOString(),
            jumpedClock: ms !== fromMs,
            azimuthDeg: Math.round(az * 10) / 10,
            altitudeDeg: Math.round(alt * 10) / 10,
            skylineDeg: Math.round(s.horizonFn(az) * 10) / 10,
            note
          }
        };
      };

      if (target.kind === 'sunset' || target.kind === 'sunrise') {
        const ev = findNextSunEvent(target.kind, lat, lon, elev, fromMs, s.horizonFn, windowHours);
        if (!ev)
          return { ok: false, message: `No ${target.kind} over the local skyline in the forecast window.` };
        return apply(
          ev.timestampMs,
          ev.azimuthDeg,
          ev.altitudeDeg,
          `${target.name} over the ${ev.horizonDeg > 0.5 ? `${ev.horizonDeg.toFixed(1)}° skyline` : 'horizon'} · ${formatShortTime(ev.timestampMs)}`
        );
      }

      const now = targetHorizontal(target, lat, lon, elev, fromMs);
      const skylineNow = s.horizonFn(now.azimuthDeg);
      const upNow = now.altitudeDeg > skylineNow + 1;
      const darkNow = s.celestial.sun.altitudeDeg < -12;

      if (mode === 'now' || (mode === 'auto' && upNow && (darkNow || !targetNeedsDark(target)))) {
        return apply(
          fromMs,
          now.azimuthDeg,
          now.altitudeDeg,
          upNow
            ? `${target.name} is up now at ${now.altitudeDeg.toFixed(0)}° (az ${now.azimuthDeg.toFixed(0)}°).`
            : `${target.name} is below the skyline right now (${now.altitudeDeg.toFixed(0)}° vs ${skylineNow.toFixed(0)}° ridge) — try "Next rise".`
        );
      }

      const wantDark = mode === 'next_dark' || (mode === 'auto' && targetNeedsDark(target));
      let ev = findNextVisible(target, lat, lon, elev, fromMs, s.horizonFn, {
        maxHours: windowHours,
        requireDark: wantDark
      });
      let note = '';
      if (!ev && wantDark) {
        ev = findNextVisible(target, lat, lon, elev, fromMs, s.horizonFn, { maxHours: windowHours });
        note = ' (no fully dark window in range — showing next rise)';
      }
      if (!ev) {
        return {
          ok: false,
          message: `${target.name} does not clear the local skyline within the ${Math.round(windowHours)}h forecast window here.`
        };
      }
      const label =
        ev.timestampMs === fromMs
          ? `${target.name} is visible now at ${ev.altitudeDeg.toFixed(0)}°`
          : `${wantDark && !note ? 'Next dark-sky view' : 'Clears the skyline'} · ${formatShortTime(ev.timestampMs)} at ${ev.altitudeDeg.toFixed(0)}° alt`;
      return apply(ev.timestampMs, ev.azimuthDeg, ev.altitudeDeg, label + note);
    },
    [aimCamera]
  );

  const openCrosscheck = useCallback(() => {
    setMapOverlay('ir');
    setLocationOpen(true);
  }, []);

  const toggleCinema = useCallback((next?: boolean) => {
    setCinema((c) => {
      const v = next ?? !c;
      if (v) {
        setLocationOpen(false);
        setAgentOpen(false);
        setHelpOpen(false);
        setCinemaHint(true);
      }
      return v;
    });
  }, []);

  useEffect(() => {
    if (!cinemaHint) return;
    const t = window.setTimeout(() => setCinemaHint(false), 2600);
    return () => window.clearTimeout(t);
  }, [cinemaHint]);

  const closeHelp = useCallback(() => {
    setHelpOpen(false);
    try {
      localStorage.setItem(HELP_SEEN_KEY, '1');
    } catch {
      // storage unavailable — hint simply shows again next visit
    }
  }, []);

  // Global keyboard shortcuts (ignored while typing in inputs)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'h') toggleCinema();
      else if (k === 'escape' && cinema) toggleCinema(false);
      else if (k === 'p') setAutoPan((v) => !v);
      else if (k === 'c') setShowConstellations((v) => !v);
      else if (k === 'l') setShowLabels((v) => !v);
      else if (k === 'm') setShowMeteors((v) => !v);
      else if (k === '?' || (k === '/' && e.shiftKey)) setHelpOpen((v) => !v);
      // Space now flies upward (free move in SkyCanvas); the timelapse lives on K like a video player
      else if (k === 'k') setPlaying((p) => !p);
      else return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleCinema, cinema]);

  const requestPeerConsent = useCallback(
    (req: PeerConsentRequest) =>
      new Promise<boolean>((resolve) => {
        consentResolverRef.current?.(false);
        consentResolverRef.current = resolve;
        setConsentRequest(req);
      }),
    []
  );

  const decidePeerConsent = useCallback((allow: boolean) => {
    consentResolverRef.current?.(allow);
    consentResolverRef.current = null;
    setConsentRequest(null);
  }, []);

  // Site Actions exposed to Open Agentic Web browser runtime
  const siteActions: SiteActionHandlers = useMemo(
    () => ({
      get_sky_report: async () => {
        const s = liveStateRef.current;
        return {
          location: {
            name: s.location.name,
            region: s.location.region,
            lat: s.location.lat,
            lon: s.location.lon,
            elevationM: s.terrain.observerElevationM,
            maxTerrainPeakDeg: s.terrain.maxPeakDeg
          },
          timestampUtc: new Date(s.currentMs).toISOString(),
          weather: {
            source: s.forecast?.source ?? 'fallback',
            cloudTotalPct: s.activeWeather.cloudCover,
            cloudLowPct: s.activeWeather.cloudLow,
            cloudMidPct: s.activeWeather.cloudMid,
            cloudHighPct: s.activeWeather.cloudHigh,
            humidityPct: s.activeWeather.humidity,
            temperatureC: s.activeWeather.temperatureC,
            visibilityKm: Math.round(s.activeWeather.visibilityMeters / 100) / 10
          },
          lightPollution: {
            bortleClass: s.lightPollution.bortle,
            zenithMpsas: s.lightPollution.zenithMpsas,
            nearestCity: s.lightPollution.nearestCity,
            nearestCityDistKm: s.lightPollution.nearestCityDistKm
          },
          scores: s.scores,
          ephemeris: {
            twilightPhase: s.celestial.twilightPhase,
            sun: s.celestial.sun,
            moon: s.celestial.moon,
            galacticCore: s.celestial.galacticCore,
            planets: s.celestial.planets
          }
        };
      },
      set_location: async ({ lat, lon, name, region }) => {
        const nextLoc: ObserverLocation = {
          name: name || `Point (${lat.toFixed(2)}°, ${lon.toFixed(2)}°)`,
          region: region || 'Agent Selected',
          lat,
          lon
        };
        setLocation(nextLoc);
        setBortleOverride(undefined);
        const { wx, terr } = await syncLocationData(nextLoc);
        const lp = estimateLightPollution(lat, lon);
        const curTime = liveStateRef.current.currentMs;
        const activeWx = interpolateWeatherAt(wx, curTime);
        const cel = computeCelestialSnapshot(lat, lon, terr.observerElevationM, curTime, terr);
        const sc = computeSkyScores(
          activeWx,
          lp.bortle,
          cel.sun.altitudeDeg,
          cel.moon.altitudeDeg,
          cel.moon.illumination,
          cel.galacticCore.altitudeDeg
        );
        const bw = findBestWindows(wx, lat, lon, terr.observerElevationM, lp.bortle);

        liveStateRef.current = {
          ...liveStateRef.current,
          location: nextLoc,
          bortleOverride: undefined,
          forecast: wx,
          terrain: terr,
          lightPollution: lp,
          activeWeather: activeWx,
          celestial: cel,
          scores: sc,
          bestWindows: bw
        };

        return {
          movedTo: nextLoc,
          elevationM: terr.observerElevationM,
          bortleClass: lp.bortle,
          currentScores: sc
        };
      },
      set_time: async ({ isoTime, offsetHours }) => {
        setPlaying(false);
        let nextMs = liveStateRef.current.currentMs;
        if (isoTime) {
          const parsed = Date.parse(isoTime);
          if (!Number.isNaN(parsed)) nextMs = parsed;
        } else if (typeof offsetHours === 'number') {
          nextMs = Date.now() + offsetHours * 3600_000;
        }
        setCurrentMs(nextMs);
        const s = liveStateRef.current;
        if (s.forecast) {
          const activeWx = interpolateWeatherAt(s.forecast, nextMs);
          const cel = computeCelestialSnapshot(
            s.location.lat,
            s.location.lon,
            s.terrain.observerElevationM,
            nextMs,
            s.terrain
          );
          const sc = computeSkyScores(
            activeWx,
            s.lightPollution.bortle,
            cel.sun.altitudeDeg,
            cel.moon.altitudeDeg,
            cel.moon.illumination,
            cel.galacticCore.altitudeDeg
          );
          liveStateRef.current = {
            ...s,
            currentMs: nextMs,
            activeWeather: activeWx,
            celestial: cel,
            scores: sc
          };
        }
        return {
          timestampUtc: new Date(nextMs).toISOString(),
          scores: liveStateRef.current.scores,
          twilightPhase: liveStateRef.current.celestial.twilightPhase
        };
      },
      set_camera_view: async ({ azimuthDeg, altitudeDeg, fovDeg }) => {
        aimCamera(azimuthDeg, altitudeDeg, fovDeg);
        return { aimedAt: { azimuthDeg, altitudeDeg, fovDeg: fovDeg ?? 68 } };
      },
      find_best_window: async () => {
        const s = liveStateRef.current;
        const bw = s.bestWindows;
        return {
          location: s.location.name,
          bestStargazing: bw.bestStargazingHour
            ? {
                timeUtc: bw.bestStargazingHour.time,
                score: bw.bestStargazingScore,
                cloudLow: bw.bestStargazingHour.cloudLow,
                cloudMid: bw.bestStargazingHour.cloudMid,
                cloudHigh: bw.bestStargazingHour.cloudHigh
              }
            : null,
          bestSunsetOrSunrise: bw.bestSunsetHour
            ? {
                timeUtc: bw.bestSunsetHour.time,
                score: bw.bestSunsetScore,
                cloudLow: bw.bestSunsetHour.cloudLow,
                cloudMid: bw.bestSunsetHour.cloudMid,
                cloudHigh: bw.bestSunsetHour.cloudHigh
              }
            : null
        };
      },
      scan_nearby_clear_skies: async () => {
        const s = liveStateRef.current;
        const spots = await scanNearbyClearSkies(s.location.lat, s.location.lon, s.currentMs);
        return {
          origin: s.location.name,
          topRecommendations: spots.slice(0, 5)
        };
      },
      aim_at_target: async ({ target, when }) => {
        const t = resolveTarget(String(target ?? ''));
        if (!t) {
          return {
            error: `Unknown target "${target}". Try a constellation, planet, bright star, Moon, Milky Way Core, sunset or sunrise.`
          };
        }
        const res = goToTarget(t, when ?? 'auto');
        return res.ok
          ? (res.data ?? { message: res.message })
          : { target: t.name, visible: false, message: res.message };
      },
      set_display_options: async (opts) => {
        if (typeof opts.constellations === 'boolean') setShowConstellations(opts.constellations);
        if (typeof opts.labels === 'boolean') setShowLabels(opts.labels);
        if (typeof opts.buildings === 'boolean') setShowBuildings(opts.buildings);
        if (opts.viewMode === 'eye' || opts.viewMode === 'photo') setViewMode(opts.viewMode);
        if (typeof opts.autoPan === 'boolean') setAutoPan(opts.autoPan);
        if (typeof opts.cinema === 'boolean') toggleCinema(opts.cinema);
        return { applied: opts, hint: opts.cinema ? 'Press H or Esc to exit Cinema mode.' : undefined };
      },
      get_live_cloud_crosscheck: async () => {
        const s = liveStateRef.current;
        const sat = coveringSatellite(s.location.lat, s.location.lon);
        const [irTime, radar] = await Promise.all([
          sat ? fetchGibsLatestTime(sat.layer) : Promise.resolve(null),
          fetchLatestRadarFrame()
        ]);
        openCrosscheck();
        return {
          location: s.location.name,
          satellite: sat
            ? { name: sat.label, layer: sat.layer, latestFrameUtc: irTime, source: 'NASA GIBS (keyless)' }
            : { name: null, note: 'No GIBS geostationary IR over this longitude; Meteosat is not on GIBS.' },
          availableSatellites: GEO_SATELLITES.map((g) => g.label),
          radarLatestFrameUtc: radar ? new Date(radar.timeMs).toISOString() : null,
          simulatedCloudsNow: {
            lowPct: s.activeWeather.cloudLow,
            midPct: s.activeWeather.cloudMid,
            highPct: s.activeWeather.cloudHigh
          },
          links: liveSkyLinks(s.location.lat, s.location.lon),
          uiAction: 'Opened the map drawer with the live satellite IR overlay.'
        };
      }
    }),
    [aimCamera, syncLocationData, goToTarget, toggleCinema, openCrosscheck]
  );

  const handleRunAgentPrompt = useCallback(
    async (prompt: string, onTrace: (step: AgentTraceStep) => void) => {
      const netSpec: AgentNetworkSpec = network ?? {
        tools: [
          {
            name: 'sky_concierge',
            instructions:
              'You are the Sky Concierge for Yozoradar. Use get_sky_report, find_best_window, set_location, set_time, and set_camera_view.',
            tools: ['get_sky_report', 'set_location', 'set_time', 'set_camera_view', 'find_best_window']
          }
        ]
      };
      const frontName = manifest?.networks[0]?.front_man ?? 'sky_concierge';
      const runtime = new BrowserAgentRuntime(netSpec, frontName, siteActions, {
        peers,
        requestPeerConsent,
        denyOrigins: manifest?.peer_policy?.deny_origins ?? []
      });
      return runtime.run(prompt, byok, onTrace);
    },
    [network, manifest, siteActions, byok, peers, requestPeerConsent]
  );

  const handleRunKeylessBrief = useCallback(async () => {
    const s = liveStateRef.current;
    const starHour = s.bestWindows.bestStargazingHour;
    const sunHour = s.bestWindows.bestSunsetHour;

    const starTimeStr = starHour
      ? new Date(starHour.timestampMs).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        })
      : 'No dark clear window in 72h';

    const sunTimeStr = sunHour
      ? new Date(sunHour.timestampMs).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        })
      : 'Check sunset slider';

    return [
      `Observatory Brief — ${s.location.name} (${s.terrain.observerElevationM}m, Bortle ${s.lightPollution.bortle})`,
      `• Right now (${s.celestial.twilightPhase}): Stargazing ${s.scores.stargazingScore}/100 | Sunset Glow ${s.scores.sunsetGlowScore}/100`,
      `• Clouds (Low / Mid / High): ${s.activeWeather.cloudLow}% / ${s.activeWeather.cloudMid}% / ${s.activeWeather.cloudHigh}%`,
      `• Moon: ${Math.round(s.celestial.moon.illumination * 100)}% (${s.celestial.moon.phaseName}) at ${Math.round(s.celestial.moon.altitudeDeg)}° alt | Milky Way: ${s.scores.milkyWayVisibility}`,
      `• Best Stargazing Window (72h): ${starTimeStr} (Score ${s.bestWindows.bestStargazingScore}/100)`,
      `• Best Sunset/Golden Window (72h): ${sunTimeStr} (Score ${s.bestWindows.bestSunsetScore}/100)`,
      `• Verdict: ${s.celestial.sun.altitudeDeg > -6 ? s.scores.sunsetVerdict : s.scores.stargazingVerdict}`
    ].join('\n');
  }, []);

  const hudHidden = cinema;
  const toolBtn = (active: boolean) =>
    `flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-medium border transition obs-glass ${
      active
        ? 'border-cyan-400/55 text-cyan-200 bg-cyan-400/15'
        : 'border-slate-400/20 text-slate-200 hover:border-cyan-400/40'
    }`;

  return (
    <div className="relative w-full h-full bg-[#060912] overflow-hidden">
      {/* Full-Viewport 3D Sky & Terrain Renderer */}
      <SkyCanvas
        lat={location.lat}
        lon={location.lon}
        weather={activeWeather}
        forecast={forecast}
        celestial={celestial}
        lightPollution={lightPollution}
        terrain={terrain}
        buildings={buildings}
        roads={roads}
        waterBodies={waterBodies}
        plateau={plateauEnabled ? plateau : null}
        showBuildings={showBuildings}
        showLabels={showLabels}
        showConstellations={showConstellations}
        cinema={cinema}
        autoPan={autoPan}
        targetMarker={targetMarker}
        viewMode={viewMode}
        cameraTarget={cameraTarget}
        showMeteors={showMeteors}
        playing={playing}
        meteorBurstNonce={meteorBurstNonce}
        resetPositionNonce={resetPositionNonce}
      />

      {/* Location-change veil: softens the jump while weather/terrain/buildings re-sync */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-10 bg-[#060912] transition-opacity duration-700 ${
          loadingData ? 'opacity-55' : 'opacity-0'
        }`}
      />
      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 px-3.5 py-2 rounded-xl obs-glass text-xs text-slate-200 transition-all duration-500 ${
          loadingData && !hudHidden ? 'opacity-100 scale-100' : 'opacity-0 scale-95'
        }`}
      >
        <span className="inline-block w-1.5 h-1.5 mr-2 rounded-full bg-cyan-300 animate-pulse align-middle" />
        Syncing sky · {location.name}
      </div>

      {/* Top bar: minimal single-row observatory controls */}
      <div
        className={`fixed top-3 left-3 right-3 md:left-4 md:right-4 z-20 flex items-center justify-between gap-2 transition-all duration-500 ${
          hudHidden ? 'opacity-0 -translate-y-3 pointer-events-none' : 'opacity-100'
        }`}
      >
        <header className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          {/* Unified Brand + Location Pill */}
          <button
            type="button"
            onClick={() => {
              setLocationOpen((v) => !v);
              setDisplayOpen(false);
            }}
            aria-expanded={locationOpen}
            title="Pick location, map, or scan nearby clear skies"
            className={`flex items-center gap-2.5 px-3 py-2 rounded-2xl obs-glass border text-left transition min-w-0 max-w-[54vw] sm:max-w-[300px] ${
              locationOpen
                ? 'border-cyan-400/55 bg-cyan-400/12'
                : 'border-slate-400/20 hover:border-cyan-400/40'
            }`}
          >
            <MapPin className="w-3.5 h-3.5 shrink-0 text-cyan-300" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h1 className="font-display text-sm font-bold tracking-tight text-slate-50 leading-none">
                  Yozoradar
                </h1>
                <span className="hidden sm:inline text-[10px] font-mono-num text-slate-400 leading-none">
                  {location.lat.toFixed(2)}°, {location.lon.toFixed(2)}°
                </span>
              </div>
              <p className="text-[10px] text-slate-300 leading-tight mt-0.5 truncate">
                {location.name}
              </p>
            </div>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform ${
                locationOpen ? 'rotate-180 text-cyan-300' : ''
              }`}
            />
          </button>

          <TargetFinder
            lat={location.lat}
            lon={location.lon}
            elevationM={terrain.observerElevationM}
            currentMs={currentMs}
            horizon={horizonFn}
            activeTargetId={activeTargetId}
            onGo={goToTarget}
            onClear={() => setActiveTargetId(null)}
          />
        </header>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Consolidated Display & Layers Popover */}
          <div ref={displayMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setDisplayOpen((v) => !v);
                setAgentOpen(false);
              }}
              aria-expanded={displayOpen}
              title="View sensitivity, sky layers & recording options"
              className={toolBtn(displayOpen)}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-300" />
              <span className="hidden sm:inline">Display</span>
              <span className="text-[10px] font-mono-num text-slate-400 hidden md:inline">
                · {viewMode === 'photo' ? 'Photo' : 'Eye'}
              </span>
            </button>

            {displayOpen && (
              <div
                role="dialog"
                aria-label="Display & Sky Layer Controls"
                className="absolute right-0 top-full mt-2 w-64 rounded-2xl obs-glass-strong p-3 space-y-2.5 z-30"
              >
                {/* Eye vs Photo Sensitivity */}
                <div className="space-y-1">
                  <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                    Sensitivity
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#060912]/75 border border-slate-400/15">
                    <button
                      type="button"
                      onClick={() => setViewMode('eye')}
                      className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition ${
                        viewMode === 'eye'
                          ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-400/35'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" /> Eye
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('photo')}
                      className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition ${
                        viewMode === 'photo'
                          ? 'bg-indigo-400/20 text-indigo-200 border border-indigo-400/40'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Camera className="w-3.5 h-3.5" /> Photo
                    </button>
                  </div>
                </div>

                {/* Layer Toggles */}
                <div className="space-y-1">
                  <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                    Sky &amp; Horizon Layers
                  </span>
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => setShowConstellations((v) => !v)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs border transition ${
                        showConstellations
                          ? 'bg-sky-400/12 border-sky-400/35 text-slate-100'
                          : 'bg-[#060912]/45 border-slate-400/15 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Orbit className="w-3.5 h-3.5 text-sky-300" /> Constellations
                      </span>
                      <kbd className="text-[10px] font-mono-num text-slate-400">C</kbd>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowLabels((v) => !v)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs border transition ${
                        showLabels
                          ? 'bg-sky-400/12 border-sky-400/35 text-slate-100'
                          : 'bg-[#060912]/45 border-slate-400/15 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Eye className="w-3.5 h-3.5 text-cyan-300" /> Star &amp; Planet Labels
                      </span>
                      <kbd className="text-[10px] font-mono-num text-slate-400">L</kbd>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowBuildings((v) => !v)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs border transition ${
                        showBuildings
                          ? 'bg-amber-400/12 border-amber-400/35 text-slate-100'
                          : 'bg-[#060912]/45 border-slate-400/15 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Building2 className="w-3.5 h-3.5 text-amber-300" />
                        3D Buildings
                        {plateau && plateauEnabled
                          ? ` (${plateau.buildingCount})`
                          : buildings.length > 0
                            ? ` (${buildings.length})`
                            : ''}
                      </span>
                      <kbd className="text-[10px] font-mono-num text-slate-400">B</kbd>
                    </button>

                    {isInJapan(location.lat, location.lon) && (
                      <button
                        type="button"
                        onClick={() => setPlateauEnabled((v) => !v)}
                        title="国土交通省 PLATEAU の実測 3D 都市モデル（出典: 国土交通省 Project PLATEAU）"
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs border transition ${
                          plateauEnabled
                            ? 'bg-amber-400/12 border-amber-400/35 text-slate-100'
                            : 'bg-[#060912]/45 border-slate-400/15 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Building2 className="w-3.5 h-3.5 text-orange-300" />
                          PLATEAU 3D
                        </span>
                        <span className="text-[10px] font-mono-num text-slate-400">
                          {!plateauEnabled
                            ? 'OFF'
                            : plateauStatus.state === 'loading'
                              ? `${Math.round(plateauStatus.progress * 100)}%`
                              : plateauStatus.state === 'ready'
                                ? `LOD${plateauStatus.lod}`
                                : 'OSM'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Meteor showers active at the timeline moment */}
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => setShowMeteors((v) => !v)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs border transition ${
                      showMeteors
                        ? 'bg-amber-300/10 border-amber-300/30 text-slate-100'
                        : 'bg-[#060912]/45 border-slate-400/15 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-amber-200" /> Meteors
                    </span>
                    <kbd className="text-[10px] font-mono-num text-slate-400">M</kbd>
                  </button>
                  <div className="px-2.5 text-[10px] leading-relaxed text-slate-400">
                    {meteorInfo.length === 0 ? (
                      <span>No major shower active · sporadics only</span>
                    ) : (
                      meteorInfo.map((m) => (
                        <div key={m.code} className="flex items-center justify-between gap-2" title={m.nameJa}>
                          <span className="truncate text-slate-300">{m.name}</span>
                          <span className="font-mono-num whitespace-nowrap">
                            ZHR {m.zhr} · peak{' '}
                            {new Date(m.peakMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Free move */}
                <div className="space-y-1">
                  <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">Free Move</span>
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-[10px] bg-[#060912]/45 border border-slate-400/15 text-slate-300">
                    <span className="flex items-center gap-1.5">
                      <Move3d className="w-3.5 h-3.5 text-emerald-300" />
                      <span>
                        <kbd className="font-mono-num">WASD</kbd> walk · <kbd className="font-mono-num">Space</kbd>/
                        <kbd className="font-mono-num">E</kbd> up · <kbd className="font-mono-num">Shift</kbd>/
                        <kbd className="font-mono-num">Q</kbd> down
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setResetPositionNonce((n) => n + 1)}
                      title="Return to the observation point (R)"
                      className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-slate-400/20 hover:border-emerald-300/50 hover:text-emerald-200 transition"
                    >
                      <Home className="w-3 h-3" />
                      <kbd className="font-mono-num">R</kbd>
                    </button>
                  </div>
                </div>

                {/* Camera & Help */}
                <div className="pt-1 border-t border-slate-400/15 space-y-1">
                  <button
                    type="button"
                    onClick={() => setAutoPan((v) => !v)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs border transition ${
                      autoPan
                        ? 'bg-cyan-400/15 border-cyan-400/40 text-cyan-200'
                        : 'bg-[#060912]/45 border-slate-400/15 text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <RotateCw className="w-3.5 h-3.5 text-cyan-300" /> Slow Auto-Pan
                    </span>
                    <kbd className="text-[10px] font-mono-num text-slate-400">P</kbd>
                  </button>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDisplayOpen(false);
                        toggleCinema(true);
                      }}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs bg-[#060912]/45 border border-slate-400/15 text-slate-200 hover:border-rose-400/40 transition"
                    >
                      <span className="flex items-center gap-1.5">
                        <Clapperboard className="w-3.5 h-3.5 text-rose-300" /> Cinema
                      </span>
                      <kbd className="text-[10px] font-mono-num text-slate-400">H</kbd>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDisplayOpen(false);
                        setHelpOpen(true);
                      }}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs bg-[#060912]/45 border border-slate-400/15 text-slate-200 hover:border-cyan-400/40 transition"
                    >
                      <span className="flex items-center gap-1.5">
                        <HelpCircle className="w-3.5 h-3.5 text-slate-300" /> Help
                      </span>
                      <kbd className="text-[10px] font-mono-num text-slate-400">?</kbd>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setAgentOpen((v) => !v);
              setDisplayOpen(false);
            }}
            className={`flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-medium border transition obs-glass ${
              agentOpen
                ? 'border-cyan-400/55 text-cyan-200 bg-cyan-400/15'
                : 'border-slate-400/20 text-slate-100 hover:border-cyan-400/45'
            }`}
          >
            <Bot className="w-4 h-4 text-cyan-300" />
            <span className="hidden sm:inline">Sky Agent</span>
          </button>
        </div>
      </div>

      <HelpOverlay open={helpOpen && !hudHidden} firstRun={helpFirstRun} onClose={closeHelp} />

      {/* Collapsible Location + MapLibre Drawer */}
      <LocationDrawer
        open={locationOpen && !hudHidden}
        onClose={() => setLocationOpen(false)}
        location={location}
        currentMs={currentMs}
        lightPollution={lightPollution}
        bortleOverride={bortleOverride}
        onSelectLocation={(loc) => {
          setLocation(loc);
          setBortleOverride(undefined);
          setActiveTargetId(null);
        }}
        onChangeBortleOverride={setBortleOverride}
        overlay={mapOverlay}
        onChangeOverlay={setMapOverlay}
      />

      <div
        className={`transition-opacity duration-500 ${hudHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
      >
        {/* Right Live Telemetry HUD (collapsible pill on desktop + compact strip on mobile) */}
        <TelemetryPanel
          open={telemetryOpen}
          onToggleOpen={() => setTelemetryOpen((v) => !v)}
          weather={activeWeather}
          weatherSource={isAstroMode ? 'astro' : (forecast?.source ?? 'fallback')}
          mlCalibratedPairs={cloudCalReady ? (getLoadedCloudCalibration()?.metarSkyModel?.samplePairs ?? 0) : 0}
          celestial={celestial}
          scores={scores}
          lightPollution={lightPollution}
          terrain={terrain}
          loadingData={loadingData}
          onAimSunset={() => aimCamera(celestial.sun.azimuthDeg, Math.max(6, celestial.sun.altitudeDeg))}
          onAimMilkyWay={() =>
            aimCamera(celestial.galacticCore.azimuthDeg, Math.max(16, celestial.galacticCore.altitudeDeg))
          }
          onAimMoon={() => aimCamera(celestial.moon.azimuthDeg, Math.max(10, celestial.moon.altitudeDeg))}
        />

        {/* Bottom 72-Hour Forecast / Any-Year Astro Timeline, Eclipse & Shower Jump Bar */}
        <TimelineBar
          lat={location.lat}
          lon={location.lon}
          elevationM={terrain.observerElevationM}
          minMs={minMs}
          maxMs={maxMs}
          currentMs={currentMs}
          playing={playing}
          isAstroMode={isAstroMode}
          astroCloudPct={astroCloudPct}
          eclipse={celestial.eclipse}
          onChangeAstroCloudPct={setAstroCloudPct}
          onChangeTime={(ms) => {
            setPlaying(false);
            setCurrentMs(ms);
          }}
          onTogglePlay={() => setPlaying((p) => !p)}
          onReturnToLive={handleReturnToLive}
          bestWindows={bestWindows}
          onJumpBestStargazing={handleJumpBestStargazing}
          onJumpNextSunset={handleJumpNextSunset}
          onJumpToShower={handleJumpToShower}
          onJumpToEclipse={handleJumpToEclipse}
        />
      </div>

      {/* Open Agentic Web Concierge Drawer (kept mounted state-wise; hidden in cinema) */}
      <AgentPanel
        open={agentOpen && !hudHidden}
        onClose={() => setAgentOpen(false)}
        telemetryOpen={telemetryOpen}
        manifest={manifest}
        network={network}
        byok={byok}
        onUpdateByok={setByok}
        onRunAgentPrompt={handleRunAgentPrompt}
        onRunKeylessBrief={handleRunKeylessBrief}
      />

      <PeerConsentModal request={consentRequest} onDecide={decidePeerConsent} />

      {/* Cinema mode: transient hint + an almost invisible exit affordance for touch devices */}
      {cinema && (
        <>
          <div
            className={`pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-full obs-glass text-[11px] text-slate-200 transition-opacity duration-700 ${
              cinemaHint ? 'opacity-100' : 'opacity-0'
            }`}
          >
            Cinema mode · press <kbd className="font-mono-num">H</kbd> or{' '}
            <kbd className="font-mono-num">Esc</kbd> to exit
          </div>
          <button
            type="button"
            onClick={() => toggleCinema(false)}
            aria-label="Exit cinema mode"
            className="fixed bottom-3 right-3 z-30 w-9 h-9 rounded-full flex items-center justify-center text-slate-300 opacity-0 hover:opacity-80 focus:opacity-80 active:opacity-80 transition-opacity bg-[#060912]/50"
          >
            <Clapperboard className="w-4 h-4" />
          </button>
        </>
      )}
    </div>
  );
}
