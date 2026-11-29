import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Cloud, Eye, Moon, Mountain, Sparkles, Sun, Sunset, X } from 'lucide-react';
import type {
  CelestialSnapshot,
  HourlyWeather,
  LightPollutionEstimate,
  SkyScores,
  TerrainProfile
} from '../lib/types';

interface TelemetryPanelProps {
  open: boolean;
  onToggleOpen: () => void;
  weather: HourlyWeather;
  weatherSource: 'open-meteo' | 'fallback' | 'astro';
  mlCalibratedPairs?: number;
  celestial: CelestialSnapshot;
  scores: SkyScores;
  lightPollution: LightPollutionEstimate;
  terrain: TerrainProfile;
  loadingData: boolean;
  onAimSunset: () => void;
  onAimMilkyWay: () => void;
  onAimMoon: () => void;
}

function CloudBar({ label, pct, color }: { label: string; pct: number; color: string }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11px]">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono-num text-slate-200">{pct}%</span>
      </div>
      <div className="h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${color}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

const TelemetryBody: React.FC<TelemetryPanelProps> = ({
  weather,
  weatherSource,
  mlCalibratedPairs = 0,
  celestial,
  scores,
  lightPollution,
  terrain,
  loadingData,
  onAimSunset,
  onAimMilkyWay,
  onAimMoon
}) => {
  return (
    <>
      {/* Dual Score Readout: Stargazing vs Sunset */}
      <div className="grid grid-cols-2 gap-2">
        <div className="p-2.5 rounded-xl bg-[#060912]/65 border border-cyan-400/20">
          <div className="flex items-center justify-between text-[11px] text-cyan-200/90">
            <span className="flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" />
              Stargazing
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="font-mono-num text-2xl font-semibold text-slate-50">
              {scores.stargazingScore}
            </span>
            <span className="text-[11px] text-slate-400">/100</span>
          </div>
          <p className="text-[10px] text-slate-400 mt-0.5 truncate">
            Lim Mag {scores.effectiveLimitingMag.toFixed(1)} · MW {scores.milkyWayVisibility}
          </p>
        </div>

        <div className="p-2.5 rounded-xl bg-[#060912]/65 border border-amber-400/20">
          <div className="flex items-center justify-between text-[11px] text-amber-200/90">
            <span className="flex items-center gap-1">
              <Sunset className="w-3.5 h-3.5" />
              Sunset Glow
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="font-mono-num text-2xl font-semibold text-slate-50">
              {scores.sunsetGlowScore}
            </span>
            <span className="text-[11px] text-slate-400">/100</span>
          </div>
          <p className="text-[10px] text-slate-400 mt-0.5 truncate">
            Sun Alt {celestial.sun.altitudeDeg.toFixed(1)}°
          </p>
        </div>
      </div>

      {/* 3-Layer Cloud Breakdown */}
      <div className="p-2.5 rounded-xl bg-[#060912]/60 border border-slate-400/15 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="flex items-center gap-1.5 font-medium text-slate-200">
            <Cloud className="w-3.5 h-3.5 text-sky-300" />
            Cloud Layers
          </span>
          <span className="text-[10px] font-mono-num text-slate-400">
            {loadingData
              ? 'Syncing...'
              : weatherSource === 'astro'
                ? 'Astro Sim'
                : weatherSource === 'open-meteo'
                  ? mlCalibratedPairs > 0
                    ? `Open-Meteo · ML (${(mlCalibratedPairs / 1000).toFixed(1)}k)`
                    : 'Open-Meteo'
                  : 'Sim'}
          </span>
        </div>
        <CloudBar label="High (Cirrus · Sunset canvas)" pct={weather.cloudHigh} color="bg-amber-300/80" />
        <CloudBar label="Mid (Altocumulus)" pct={weather.cloudMid} color="bg-sky-300/80" />
        <CloudBar label="Low (Stratus · Blocks sky)" pct={weather.cloudLow} color="bg-rose-400/80" />
      </div>

      {/* Ephemeris & Terrain Summary */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] px-0.5">
        <div className="flex items-center justify-between">
          <span className="text-slate-400 flex items-center gap-1">
            <Moon className="w-3 h-3 text-slate-300" /> Moon
          </span>
          <span className="font-mono-num text-slate-200">
            {Math.round(celestial.moon.illumination * 100)}% ({Math.round(celestial.moon.altitudeDeg)}°)
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400 flex items-center gap-1">
            <Eye className="w-3 h-3 text-slate-300" /> Humidity
          </span>
          <span className="font-mono-num text-slate-200">{weather.humidity}%</span>
        </div>
        <div className="flex items-center justify-between gap-1">
          <span className="text-slate-400 flex items-center gap-1 whitespace-nowrap">
            <Mountain className="w-3 h-3 text-slate-300" /> Elev
          </span>
          <span className="font-mono-num text-slate-200 whitespace-nowrap">
            {terrain.observerElevationM}m ({terrain.maxPeakDeg}°)
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Bortle</span>
          <span className="font-mono-num text-amber-300">Class {lightPollution.bortle}</span>
        </div>
      </div>

      {/* Quick Camera Targets */}
      <div className="flex items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={onAimSunset}
          className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-[11px] font-medium bg-amber-400/12 text-amber-200 border border-amber-400/25 hover:bg-amber-400/20 transition"
        >
          <Sun className="w-3 h-3" /> Sun
        </button>
        <button
          type="button"
          onClick={onAimMilkyWay}
          className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-[11px] font-medium bg-cyan-400/12 text-cyan-200 border border-cyan-400/25 hover:bg-cyan-400/20 transition"
        >
          <Sparkles className="w-3 h-3" /> Milky Way
        </button>
        <button
          type="button"
          onClick={onAimMoon}
          className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-[11px] font-medium bg-slate-400/12 text-slate-200 border border-slate-400/25 hover:bg-slate-400/20 transition"
        >
          <Moon className="w-3 h-3" /> Moon
        </button>
      </div>
    </>
  );
};

export const TelemetryPanel: React.FC<TelemetryPanelProps> = (props) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { open, onToggleOpen, weather, celestial, scores, lightPollution } = props;
  return (
    <>
      {/* Desktop: compact score pill by default, expands into full telemetry drawer */}
      <aside
        aria-label="Live Sky Telemetry"
        className="hidden md:block fixed top-16 right-4 z-20"
      >
        {open ? (
          <div className="w-[290px] rounded-2xl obs-glass p-3.5 space-y-3">
            <div className="flex items-center justify-between -mt-0.5 pb-1 border-b border-slate-400/15">
              <span className="font-display text-xs font-semibold text-slate-200 tracking-tight">
                Sky Telemetry
              </span>
              <button
                type="button"
                onClick={onToggleOpen}
                aria-label="Collapse telemetry panel"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/10 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <TelemetryBody {...props} />
          </div>
        ) : (
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={false}
            title="Expand sky telemetry & cloud layers"
            className="flex items-center gap-2.5 px-3 py-2 rounded-xl obs-glass text-[11px] font-mono-num text-slate-200 border border-slate-400/20 hover:border-cyan-400/45 transition"
          >
            <span className="flex items-center gap-1 text-cyan-300 font-semibold">
              <Sparkles className="w-3.5 h-3.5" />
              {scores.stargazingScore}
            </span>
            <span className="text-slate-600">·</span>
            <span className="flex items-center gap-1 text-amber-300 font-semibold">
              <Sunset className="w-3.5 h-3.5" />
              {scores.sunsetGlowScore}
            </span>
            <span className="text-slate-600">·</span>
            <span className="flex items-center gap-1" title="Cloud Low / Mid / High %">
              <Cloud className="w-3.5 h-3.5 text-sky-300" />
              <span className="text-rose-300">{weather.cloudLow}</span>/
              <span className="text-sky-300">{weather.cloudMid}</span>/
              <span className="text-amber-200">{weather.cloudHigh}</span>
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-amber-300">B{lightPollution.bortle}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 ml-0.5" />
          </button>
        )}
      </aside>

      {/* Mobile: always-visible compact strip that expands into the full panel as a sheet */}
      <aside
        aria-label="Live Sky Telemetry (compact)"
        className="md:hidden fixed left-3 right-3 z-20 bottom-[calc(var(--timeline-h,132px)+10px)] rounded-2xl obs-glass overflow-hidden"
      >
        {mobileOpen && (
          <div className="p-3 space-y-3 max-h-[46vh] overflow-y-auto obs-scroll border-b border-slate-400/15">
            <TelemetryBody {...props} />
          </div>
        )}
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-expanded={mobileOpen}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-[11px] font-mono-num text-slate-200"
        >
          <span className="flex items-center gap-1 text-cyan-300">
            <Sparkles className="w-3 h-3" />
            {scores.stargazingScore}
          </span>
          <span className="flex items-center gap-1 text-amber-300">
            <Sunset className="w-3 h-3" />
            {scores.sunsetGlowScore}
          </span>
          <span className="flex items-center gap-1" title="Cloud low / mid / high">
            <Cloud className="w-3 h-3 text-sky-300" />
            <span className="text-rose-300">{weather.cloudLow}</span>/
            <span className="text-sky-300">{weather.cloudMid}</span>/
            <span className="text-amber-200">{weather.cloudHigh}</span>
          </span>
          <span className="flex items-center gap-1">
            <Moon className="w-3 h-3 text-slate-300" />
            {Math.round(celestial.moon.illumination * 100)}%
          </span>
          <span className="text-amber-300">B{lightPollution.bortle}</span>
          <span className="ml-auto text-slate-400">
            {mobileOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </span>
        </button>
      </aside>
    </>
  );
};
