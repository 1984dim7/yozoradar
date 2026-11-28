import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Building2, Camera, Eye, EyeOff, MapPin, Sparkles, Sunset } from 'lucide-react';
import {
  BrowserAgentRuntime,
  loadAgentArtifacts,
  loadByokProfile,
  type AgentManifest,
  type AgentNetworkSpec,
  type AgentTraceStep,
  type ByokProfile,
  type SiteActionHandlers
} from './agent/runtime';
import { AgentPanel } from './components/AgentPanel';
import { LocationDrawer } from './components/LocationDrawer';
import { SkyCanvas, type CameraTarget } from './components/SkyCanvas';
import { TelemetryPanel } from './components/TelemetryPanel';
import { TimelineBar } from './components/TimelineBar';
import { computeCelestialSnapshot } from './lib/astronomy';
import { fetchNearbyBuildings, type BuildingFootprint } from './lib/buildings';
import { estimateLightPollution } from './lib/lightPollution';
import { scanNearbyClearSkies } from './lib/nearbySpots';
import { PRESET_LOCATIONS } from './lib/presets';
import { createFlatTerrain, fetchTerrainProfile } from './lib/terrain';
import type { ObserverLocation, TerrainProfile, WeatherForecast } from './lib/types';
import {
  computeSkyScores,
  fetchWeatherForecast,
  findBestWindows,
  interpolateWeatherAt
} from './lib/weather';

export default function App() {
  const [location, setLocation] = useState<ObserverLocation>(PRESET_LOCATIONS[0]);
  const [bortleOverride, setBortleOverride] = useState<number | undefined>(undefined);
  const [forecast, setForecast] = useState<WeatherForecast | null>(null);
  const [terrain, setTerrain] = useState<TerrainProfile>(() => createFlatTerrain(980));
  const [buildings, setBuildings] = useState<BuildingFootprint[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  const [currentMs, setCurrentMs] = useState<number>(() => Date.now());
  const [playing, setPlaying] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [showBuildings, setShowBuildings] = useState(true);
  const [viewMode, setViewMode] = useState<'eye' | 'photo'>('eye');
  const [locationOpen, setLocationOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);

  // Open Agentic Web state
  const [manifest, setManifest] = useState<AgentManifest | null>(null);
  const [network, setNetwork] = useState<AgentNetworkSpec | null>(null);
  const [byok, setByok] = useState<ByokProfile>(() => loadByokProfile());

  // Load Open Agentic Web manifest & network
  useEffect(() => {
    loadAgentArtifacts()
      .then(({ manifest: m, network: n }) => {
        setManifest(m);
        setNetwork(n);
      })
      .catch(() => {
        // Non-fatal if static preview fails
      });
  }, []);

  // Fetch weather, terrain, & nearby OSM buildings whenever location changes
  const syncLocationData = useCallback(async (loc: ObserverLocation) => {
    setLoadingData(true);
    const [wx, terr, bldg] = await Promise.all([
      fetchWeatherForecast(loc.lat, loc.lon),
      fetchTerrainProfile(loc.lat, loc.lon),
      fetchNearbyBuildings(loc.lat, loc.lon)
    ]);
    const finalTerr: TerrainProfile =
      loc.elevationOverride !== undefined
        ? { ...terr, observerElevationM: loc.elevationOverride }
        : terr;

    setForecast(wx);
    setTerrain(finalTerr);
    setBuildings(bldg.buildings);
    setLoadingData(false);
    return { wx, terr: finalTerr };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingData(true);
    Promise.all([
      fetchWeatherForecast(location.lat, location.lon),
      fetchTerrainProfile(location.lat, location.lon),
      fetchNearbyBuildings(location.lat, location.lon)
    ]).then(([wx, terr, bldg]) => {
      if (!active) return;
      const finalTerr =
        location.elevationOverride !== undefined
          ? { ...terr, observerElevationM: location.elevationOverride }
          : terr;
      setForecast(wx);
      setTerrain(finalTerr);
      setBuildings(bldg.buildings);
      setLoadingData(false);
    });
    return () => {
      active = false;
    };
  }, [location]);

  // Timelapse loop
  useEffect(() => {
    if (!playing || !forecast || forecast.hourly.length === 0) return;
    const minMs = forecast.hourly[0].timestampMs;
    const maxMs = forecast.hourly[forecast.hourly.length - 1].timestampMs;
    const timer = window.setInterval(() => {
      setCurrentMs((prev) => {
        const next = prev + 10 * 60_000; // +10 min per tick (~3h/sec)
        return next > maxMs ? minMs : next;
      });
    }, 55);
    return () => window.clearInterval(timer);
  }, [playing, forecast]);

  const minMs = forecast?.hourly[0]?.timestampMs ?? Date.now();
  const maxMs =
    forecast?.hourly[forecast.hourly.length - 1]?.timestampMs ?? Date.now() + 72 * 3600_000;

  const lightPollution = useMemo(
    () => estimateLightPollution(location.lat, location.lon, bortleOverride),
    [location.lat, location.lon, bortleOverride]
  );

  const activeWeather = useMemo(() => {
    if (!forecast) {
      return {
        time: new Date(currentMs).toISOString(),
        timestampMs: currentMs,
        cloudCover: 18,
        cloudLow: 5,
        cloudMid: 12,
        cloudHigh: 25,
        humidity: 48,
        visibilityMeters: 24000,
        temperatureC: 12,
        windSpeedKmh: 8,
        pressureHpa: 1016
      };
    }
    return interpolateWeatherAt(forecast, currentMs);
  }, [forecast, currentMs]);

  const celestial = useMemo(
    () =>
      computeCelestialSnapshot(
        location.lat,
        location.lon,
        terrain.observerElevationM,
        currentMs,
        terrain
      ),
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
        celestial.galacticCore.altitudeDeg
      ),
    [activeWeather, lightPollution.bortle, celestial]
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
  }, [forecast, location.lat, location.lon, terrain.observerElevationM, lightPollution.bortle]);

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
    bestWindows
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
    bestWindows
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
      bestWindows.bestSunsetHour?.timestampMs ??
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
  }, [bestWindows.bestSunsetHour, celestial.nextSunsetMs, currentMs, location.lat, location.lon, terrain, aimCamera]);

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
      }
    }),
    [aimCamera, syncLocationData]
  );

  const handleRunAgentPrompt = useCallback(
    async (prompt: string, onTrace: (step: AgentTraceStep) => void) => {
      const netSpec: AgentNetworkSpec = network ?? {
        tools: [
          {
            name: 'sky_concierge',
            instructions:
              'You are the Sky Concierge for Prestar. Use get_sky_report, find_best_window, set_location, set_time, and set_camera_view.',
            tools: [
              'get_sky_report',
              'set_location',
              'set_time',
              'set_camera_view',
              'find_best_window'
            ]
          }
        ]
      };
      const frontName = manifest?.networks[0]?.front_man ?? 'sky_concierge';
      const runtime = new BrowserAgentRuntime(netSpec, frontName, siteActions);
      return runtime.run(prompt, byok, onTrace);
    },
    [network, manifest, siteActions, byok]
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

  return (
    <div className="relative w-full h-full bg-[#060912] overflow-hidden">
      {/* Full-Viewport 3D Sky & Terrain Renderer */}
      <SkyCanvas
        lat={location.lat}
        lon={location.lon}
        weather={activeWeather}
        celestial={celestial}
        lightPollution={lightPollution}
        terrain={terrain}
        buildings={buildings}
        showBuildings={showBuildings}
        showLabels={showLabels}
        viewMode={viewMode}
        cameraTarget={cameraTarget}
      />

      {/* Top Left Brand & Observatory Controls */}
      <header className="fixed top-3 left-4 z-20 flex flex-wrap items-center gap-2 max-w-[calc(100vw-2rem)]">
        <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-2xl obs-glass">
          <div className="w-2 h-2 rounded-full bg-cyan-300 shadow-[0_0_8px_#67e8f9]" />
          <div>
            <h1 className="font-display text-sm font-bold tracking-tight text-slate-50 leading-none">
              Prestar
            </h1>
            <p className="text-[10px] font-mono-num text-slate-400 leading-tight mt-0.5">
              {location.name} · {location.lat.toFixed(2)}°, {location.lon.toFixed(2)}°
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setLocationOpen((v) => !v)}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition obs-glass ${
            locationOpen
              ? 'border-cyan-400/55 text-cyan-200 bg-cyan-400/15'
              : 'border-slate-400/20 text-slate-200 hover:border-cyan-400/40'
          }`}
        >
          <MapPin className="w-3.5 h-3.5 text-cyan-300" />
          <span>Location</span>
        </button>

        <button
          type="button"
          onClick={() => setShowLabels((v) => !v)}
          title="Toggle star and planet labels"
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-400/20 text-slate-200 hover:border-cyan-400/40 transition obs-glass"
        >
          {showLabels ? <Eye className="w-3.5 h-3.5 text-sky-300" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
          <span className="hidden sm:inline">Labels</span>
        </button>

        <button
          type="button"
          onClick={() => setShowBuildings((v) => !v)}
          title={`Toggle 3D OSM buildings (${buildings.length} loaded)`}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition obs-glass ${
            showBuildings
              ? 'border-slate-400/20 text-slate-200 hover:border-cyan-400/40'
              : 'border-slate-400/15 text-slate-400'
          }`}
        >
          <Building2 className={`w-3.5 h-3.5 ${showBuildings ? 'text-amber-300' : 'text-slate-500'}`} />
          <span className="hidden sm:inline">
            Buildings{buildings.length > 0 ? ` (${buildings.length})` : ''}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setViewMode((m) => (m === 'eye' ? 'photo' : 'eye'))}
          title="Switch between realistic Naked-Eye darkness and Long-Exposure Astrophotography sensitivity"
          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition obs-glass ${
            viewMode === 'photo'
              ? 'border-indigo-400/50 text-indigo-200 bg-indigo-400/15'
              : 'border-slate-400/20 text-slate-200 hover:border-cyan-400/40'
          }`}
        >
          <Camera className={`w-3.5 h-3.5 ${viewMode === 'photo' ? 'text-indigo-300' : 'text-slate-300'}`} />
          <span className="hidden sm:inline">{viewMode === 'photo' ? 'Photo' : 'Eye'}</span>
        </button>

        {/* Mobile quick score pill */}
        <div className="flex md:hidden items-center gap-2 px-2.5 py-2 rounded-xl obs-glass text-[11px] font-mono-num">
          <span className="text-cyan-300 flex items-center gap-1">
            <Sparkles className="w-3 h-3" /> {scores.stargazingScore}
          </span>
          <span className="text-amber-300 flex items-center gap-1">
            <Sunset className="w-3 h-3" /> {scores.sunsetGlowScore}
          </span>
        </div>
      </header>

      {/* Top Right Agent Toggle */}
      <div className="fixed top-3 right-4 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setAgentOpen((v) => !v)}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border transition obs-glass ${
            agentOpen
              ? 'border-cyan-400/55 text-cyan-200 bg-cyan-400/15'
              : 'border-slate-400/20 text-slate-100 hover:border-cyan-400/45'
          }`}
        >
          <Bot className="w-4 h-4 text-cyan-300" />
          <span>Sky Agent</span>
        </button>
      </div>

      {/* Collapsible Location + MapLibre Drawer */}
      <LocationDrawer
        open={locationOpen}
        onClose={() => setLocationOpen(false)}
        location={location}
        currentMs={currentMs}
        lightPollution={lightPollution}
        bortleOverride={bortleOverride}
        onSelectLocation={(loc) => {
          setLocation(loc);
          setBortleOverride(undefined);
        }}
        onChangeBortleOverride={setBortleOverride}
      />

      {/* Right Live Telemetry HUD */}
      <TelemetryPanel
        weather={activeWeather}
        weatherSource={forecast?.source ?? 'fallback'}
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

      {/* Open Agentic Web Concierge Drawer */}
      <AgentPanel
        open={agentOpen}
        onClose={() => setAgentOpen(false)}
        manifest={manifest}
        network={network}
        byok={byok}
        onUpdateByok={setByok}
        onRunAgentPrompt={handleRunAgentPrompt}
        onRunKeylessBrief={handleRunKeylessBrief}
      />

      {/* Bottom 72-Hour Timeline & Quick Jump Bar */}
      <TimelineBar
        minMs={minMs}
        maxMs={maxMs}
        currentMs={currentMs}
        playing={playing}
        onChangeTime={(ms) => {
          setPlaying(false);
          setCurrentMs(ms);
        }}
        onTogglePlay={() => setPlaying((p) => !p)}
        bestWindows={bestWindows}
        onJumpBestStargazing={handleJumpBestStargazing}
        onJumpNextSunset={handleJumpNextSunset}
      />
    </div>
  );
}
