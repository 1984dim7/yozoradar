import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Clock, Cloud, Moon, Pause, Play, RotateCcw, Sparkles, Star, Sun, Sunset } from 'lucide-react';
import { findUpcomingEclipses, type EclipseState, type UpcomingEclipse } from '../lib/eclipses';
import { METEOR_SHOWERS, nextPeakMs, type MeteorShower } from '../lib/meteors';
import type { BestWindowSummary } from '../lib/types';

interface TimelineBarProps {
  lat: number;
  lon: number;
  elevationM: number;
  minMs: number;
  maxMs: number;
  currentMs: number;
  playing: boolean;
  isAstroMode: boolean;
  astroCloudPct: number;
  eclipse?: EclipseState;
  onChangeAstroCloudPct: (pct: number) => void;
  onChangeTime: (ms: number) => void;
  onTogglePlay: () => void;
  onReturnToLive: () => void;
  bestWindows: BestWindowSummary;
  onJumpBestStargazing: () => void;
  onJumpNextSunset: () => void;
  onJumpToShower: (shower: MeteorShower) => void;
  onJumpToEclipse: (eclipse: UpcomingEclipse) => void;
}

function formatLocalTime(ms: number): { dateLabel: string; timeLabel: string } {
  const d = new Date(ms);
  const dateLabel = d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    weekday: 'short'
  });
  const timeLabel = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return { dateLabel, timeLabel };
}

function formatEclipseDate(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = Math.max(1900, Math.min(2100, d.getFullYear()));
  return `${String(y).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function shiftDate(ms: number, delta: { years?: number; months?: number; days?: number }): number {
  const d = new Date(ms);
  if (delta.years) d.setFullYear(d.getFullYear() + delta.years);
  if (delta.months) d.setMonth(d.getMonth() + delta.months);
  if (delta.days) d.setDate(d.getDate() + delta.days);
  return d.getTime();
}

export const TimelineBar: React.FC<TimelineBarProps> = ({
  lat,
  lon,
  elevationM,
  minMs,
  maxMs,
  currentMs,
  playing,
  isAstroMode,
  astroCloudPct,
  eclipse,
  onChangeAstroCloudPct,
  onChangeTime,
  onTogglePlay,
  onReturnToLive,
  bestWindows,
  onJumpBestStargazing,
  onJumpNextSunset,
  onJumpToShower,
  onJumpToEclipse
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [showersOpen, setShowersOpen] = useState(false);
  const [eclipsesOpen, setEclipsesOpen] = useState(false);

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (!datePickerOpen && !showersOpen && !eclipsesOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setDatePickerOpen(false);
        setShowersOpen(false);
        setEclipsesOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDatePickerOpen(false);
        setShowersOpen(false);
        setEclipsesOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [datePickerOpen, showersOpen, eclipsesOpen]);

  // Publish the bar height so the HUD readout and mobile telemetry strip stack cleanly above it
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => {
      const h = Math.round(el.getBoundingClientRect().height);
      root.style.setProperty('--timeline-h', `${h + 16}px`);
      root.style.setProperty('--hud-bottom', `${h + 30}px`);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Sort all 14 IMO major showers by next upcoming peak from the currently selected date (bucketed per day)
  const dayBucket = Math.floor(currentMs / 86400_000);
  const upcomingShowers = useMemo(() => {
    const refMs = dayBucket * 86400_000;
    return METEOR_SHOWERS.map((s) => ({
      shower: s,
      peakMs: nextPeakMs(s, refMs)
    })).sort((a, b) => a.peakMs - b.peakMs);
  }, [dayBucket]);

  // Compute upcoming visible Solar & Lunar Eclipses only when the Eclipses popover is open
  const upcomingEclipses = useMemo(() => {
    if (!eclipsesOpen) return { solar: [], lunar: [] };
    return findUpcomingEclipses(lat, lon, elevationM, dayBucket * 86400_000, 3, 3);
  }, [eclipsesOpen, lat, lon, elevationM, dayBucket]);

  const activeEclipseBadge = useMemo(() => {
    if (eclipse?.solar.active) {
      const pct = Math.round(eclipse.solar.obscuration * 100);
      if (eclipse.solar.totality > 0.95) return { kind: 'solar' as const, text: '皆既日食' };
      if (eclipse.solar.annular) return { kind: 'solar' as const, text: `金環日食 ${pct}%` };
      return { kind: 'solar' as const, text: `日食 ${pct}%` };
    }
    if (eclipse?.lunar.active) {
      const pct = Math.round(eclipse.lunar.umbralObscuration * 100);
      if (eclipse.lunar.totality > 0.95) return { kind: 'lunar' as const, text: '皆既月食' };
      if (pct > 0) return { kind: 'lunar' as const, text: `月食 ${pct}%` };
      return { kind: 'lunar' as const, text: '半影月食' };
    }
    return null;
  }, [eclipse]);

  const { dateLabel, timeLabel } = formatLocalTime(currentMs);
  const hoursOffset = Math.round(((currentMs - minMs) / 3600_000) * 10) / 10;

  return (
    <div
      ref={barRef}
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(860px,calc(100vw-1.5rem))] rounded-2xl obs-glass px-3 sm:px-4 py-2.5 sm:py-3 space-y-2"
    >
      {/* Upward Date/Year Picker Popover */}
      {datePickerOpen && (
        <div
          role="dialog"
          aria-label="Date, Year & Astro Mode Controls"
          className="absolute left-0 bottom-full mb-2 w-[min(360px,calc(100vw-2rem))] rounded-2xl obs-glass-strong p-3 space-y-3 z-30 border border-slate-400/20"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-200 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-cyan-300" />
              Time Travel (Any Year)
            </span>
            <button
              type="button"
              onClick={() => {
                onReturnToLive();
                setDatePickerOpen(false);
              }}
              className="flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium bg-cyan-400/15 text-cyan-200 border border-cyan-400/35 hover:bg-cyan-400/25 transition"
            >
              <RotateCcw className="w-3 h-3" /> Live Now
            </button>
          </div>

          <input
            type="datetime-local"
            value={toDatetimeLocalValue(currentMs)}
            min="1900-01-01T00:00"
            max="2100-12-31T23:59"
            onChange={(e) => {
              const parsed = Date.parse(e.target.value);
              if (!Number.isNaN(parsed)) onChangeTime(parsed);
            }}
            className="w-full px-2.5 py-1.5 rounded-xl bg-[#060912]/80 border border-slate-400/25 text-xs font-mono-num text-slate-100 focus:outline-none focus:border-cyan-400/60"
          />

          <div className="grid grid-cols-6 gap-1">
            {[
              { label: '-1Y', delta: { years: -1 } },
              { label: '-1M', delta: { months: -1 } },
              { label: '-1D', delta: { days: -1 } },
              { label: '+1D', delta: { days: 1 } },
              { label: '+1M', delta: { months: 1 } },
              { label: '+1Y', delta: { years: 1 } }
            ].map((b) => (
              <button
                key={b.label}
                type="button"
                onClick={() => onChangeTime(shiftDate(currentMs, b.delta))}
                className="py-1 rounded-lg text-[11px] font-mono-num bg-[#060912]/65 border border-slate-400/20 text-slate-200 hover:border-cyan-400/50 hover:text-cyan-200 transition"
              >
                {b.label}
              </button>
            ))}
          </div>

          {isAstroMode && (
            <div className="pt-2 border-t border-slate-400/15 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-violet-200 flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 text-violet-300" />
                  Astro Sim Clouds
                </span>
                <span className="font-mono-num text-slate-300">{astroCloudPct}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={astroCloudPct}
                onChange={(e) => onChangeAstroCloudPct(Number(e.target.value))}
                className="w-full obs-range"
                aria-label="Simulated cloud cover percentage"
              />
              <p className="text-[10px] text-slate-400 leading-snug">
                Outside 72h weather forecast — sky uses astronomical ephemeris &amp; seasonal atmosphere.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Upward 14 Major Meteor Showers Peak Jump Popover */}
      {showersOpen && (
        <div
          role="dialog"
          aria-label="14 Major Meteor Showers Peak Jump"
          className="absolute right-0 bottom-full mb-2 w-[min(360px,calc(100vw-2rem))] rounded-2xl obs-glass-strong p-3 space-y-2 z-30 border border-slate-400/20"
        >
          <div className="flex items-center justify-between pb-1 border-b border-slate-400/15">
            <span className="text-[11px] font-semibold text-amber-200 flex items-center gap-1.5">
              <Star className="w-3.5 h-3.5 text-amber-300" />
              14 Major Meteor Showers (Next Peak)
            </span>
            <span className="text-[10px] text-slate-400">Jumps to dark peak</span>
          </div>
          <div className="max-h-64 overflow-y-auto obs-scroll space-y-1 pr-0.5">
            {upcomingShowers.map(({ shower, peakMs }) => {
              const peakStr = new Date(peakMs).toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric'
              });
              const isMajor = shower.zhr >= 50;
              return (
                <button
                  key={shower.code}
                  type="button"
                  onClick={() => {
                    onJumpToShower(shower);
                    setShowersOpen(false);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left bg-[#060912]/55 border border-slate-400/15 hover:border-amber-300/45 hover:bg-amber-300/10 transition"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100 truncate">
                      {shower.nameJa}{' '}
                      <span className="text-[10px] font-normal text-slate-400">{shower.name}</span>
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-400">
                      {peakStr} · {shower.speedKms} km/s
                    </div>
                  </div>
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-mono-num border ${
                      isMajor
                        ? 'bg-amber-400/15 text-amber-200 border-amber-400/35'
                        : 'bg-slate-700/45 text-slate-300 border-slate-500/30'
                    }`}
                  >
                    ZHR {shower.zhr}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Upward Solar & Lunar Eclipses Jump Popover */}
      {eclipsesOpen && (
        <div
          role="dialog"
          aria-label="Upcoming Visible Solar and Lunar Eclipses"
          className="absolute right-0 bottom-full mb-2 w-[min(370px,calc(100vw-2rem))] rounded-2xl obs-glass-strong p-3 space-y-2.5 z-30 border border-slate-400/20"
        >
          <div className="flex items-center justify-between pb-1 border-b border-slate-400/15">
            <span className="text-[11px] font-semibold text-rose-200 flex items-center gap-1.5">
              <Moon className="w-3.5 h-3.5 text-rose-300" />
              Next Eclipses (Visible Here)
            </span>
            <span className="text-[10px] text-slate-400">Jumps to peak</span>
          </div>

          <div className="space-y-1.5">
            <div className="text-[10px] font-medium uppercase tracking-wider text-amber-300/85 flex items-center gap-1">
              <Sun className="w-3 h-3" /> Solar Eclipses (日食)
            </div>
            {upcomingEclipses.solar.length === 0 ? (
              <p className="text-[11px] text-slate-400 px-2 py-1">No visible solar eclipse found soon.</p>
            ) : (
              upcomingEclipses.solar.map((ec) => (
                <button
                  key={ec.id}
                  type="button"
                  onClick={() => {
                    onJumpToEclipse(ec);
                    setEclipsesOpen(false);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left bg-[#060912]/55 border border-slate-400/15 hover:border-amber-300/45 hover:bg-amber-300/10 transition"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100 truncate">
                      {ec.labelJa}{' '}
                      <span className="text-[10px] font-normal text-slate-400">{ec.labelEn}</span>
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-400">
                      {formatEclipseDate(ec.peakMs)} · ALT {Math.round(ec.altitudeDeg)}°
                    </div>
                  </div>
                  <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-mono-num border bg-amber-400/15 text-amber-200 border-amber-400/35">
                    {Math.round(ec.obscuration * 100)}%
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="space-y-1.5 pt-1 border-t border-slate-400/15">
            <div className="text-[10px] font-medium uppercase tracking-wider text-rose-300/85 flex items-center gap-1">
              <Moon className="w-3 h-3" /> Lunar Eclipses (月食)
            </div>
            {upcomingEclipses.lunar.length === 0 ? (
              <p className="text-[11px] text-slate-400 px-2 py-1">No visible lunar eclipse found soon.</p>
            ) : (
              upcomingEclipses.lunar.map((ec) => (
                <button
                  key={ec.id}
                  type="button"
                  onClick={() => {
                    onJumpToEclipse(ec);
                    setEclipsesOpen(false);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left bg-[#060912]/55 border border-slate-400/15 hover:border-rose-400/45 hover:bg-rose-400/10 transition"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100 truncate">
                      {ec.labelJa}{' '}
                      <span className="text-[10px] font-normal text-slate-400">{ec.labelEn}</span>
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-400">
                      {formatEclipseDate(ec.peakMs)} · ALT {Math.round(ec.altitudeDeg)}°
                    </div>
                  </div>
                  <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-mono-num border bg-rose-500/15 text-rose-200 border-rose-400/35">
                    {ec.kind === 'total' ? '100%' : `${Math.round(ec.obscuration * 100)}%`}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={playing ? 'Pause timelapse' : 'Play sky timelapse'}
            title={playing ? 'Pause timelapse (K)' : 'Play sky timelapse (K)'}
            className="w-8 h-8 flex items-center justify-center rounded-xl bg-cyan-400/20 text-cyan-200 border border-cyan-400/35 hover:bg-cyan-400/30 transition"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setDatePickerOpen((v) => !v);
              setShowersOpen(false);
              setEclipsesOpen(false);
            }}
            aria-expanded={datePickerOpen}
            title="Pick any year, date, or time"
            className={`text-left px-2 py-1 -my-1 rounded-xl border transition ${
              datePickerOpen
                ? 'bg-cyan-400/15 border-cyan-400/45'
                : 'border-transparent hover:bg-white/5 hover:border-slate-400/25'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="font-mono-num text-sm font-semibold text-slate-100">{timeLabel}</span>
              <span className="text-xs text-slate-300 flex items-center gap-1">
                {dateLabel}
                <Calendar className="w-3 h-3 text-cyan-300/80" />
              </span>
              {activeEclipseBadge && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${
                    activeEclipseBadge.kind === 'solar'
                      ? 'bg-amber-400/20 text-amber-200 border-amber-400/45'
                      : 'bg-rose-500/20 text-rose-200 border-rose-400/45'
                  }`}
                >
                  {activeEclipseBadge.text}
                </span>
              )}
            </div>
            <p className="text-[10px] font-mono-num text-slate-400 flex items-center gap-1.5">
              <Clock className="w-2.5 h-2.5" />
              {isAstroMode ? (
                <span className="text-violet-300">Astro Sim · 24h day scrubber</span>
              ) : hoursOffset <= 0.2 ? (
                'Live Now'
              ) : (
                `+${hoursOffset}h forecast`
              )}
            </p>
          </button>

          {isAstroMode && (
            <button
              type="button"
              onClick={onReturnToLive}
              title="Return to live 72-hour weather forecast"
              className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium bg-violet-400/15 text-violet-200 border border-violet-400/35 hover:bg-violet-400/25 transition"
            >
              <RotateCcw className="w-3 h-3" /> Live
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setEclipsesOpen((v) => !v);
              setShowersOpen(false);
              setDatePickerOpen(false);
            }}
            aria-expanded={eclipsesOpen}
            title="Jump to the next visible solar or lunar eclipse"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition ${
              eclipsesOpen || activeEclipseBadge
                ? 'bg-rose-400/22 text-rose-100 border-rose-400/50'
                : 'bg-rose-400/12 text-rose-200 border-rose-400/30 hover:bg-rose-400/20'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            <span>Eclipses</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowersOpen((v) => !v);
              setEclipsesOpen(false);
              setDatePickerOpen(false);
            }}
            aria-expanded={showersOpen}
            title="Jump to the next peak of 14 major meteor showers"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition ${
              showersOpen
                ? 'bg-amber-300/25 text-amber-100 border-amber-300/50'
                : 'bg-amber-300/12 text-amber-200 border-amber-300/30 hover:bg-amber-300/20'
            }`}
          >
            <Star className="w-3.5 h-3.5" />
            <span>Showers</span>
          </button>

          <button
            type="button"
            onClick={onJumpNextSunset}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-amber-400/15 text-amber-200 border border-amber-400/30 hover:bg-amber-400/25 transition"
          >
            <Sunset className="w-3.5 h-3.5" />
            <span>
              <span className="hidden sm:inline">Best </span>Sunset{' '}
              {!isAstroMode && bestWindows.bestSunsetHour ? `(${bestWindows.bestSunsetScore})` : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={onJumpBestStargazing}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-cyan-400/15 text-cyan-200 border border-cyan-400/30 hover:bg-cyan-400/25 transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              <span className="hidden sm:inline">Best </span>Stars{' '}
              {!isAstroMode && bestWindows.bestStargazingHour ? `(${bestWindows.bestStargazingScore})` : ''}
            </span>
          </button>
        </div>
      </div>

      {/* 72-Hour Forecast Strip (Live) or 24-Hour Diurnal Scrubber (Astro Sim) */}
      <div className="space-y-1">
        {!isAstroMode && bestWindows.hourlyScores.length > 1 && (
          <div className="h-3 flex items-end gap-[2px] px-0.5 opacity-85" aria-hidden="true">
            {bestWindows.hourlyScores.map((hs) => {
              const starH = Math.max(12, hs.stargazingScore);
              const isSunset = hs.sunsetGlowScore > 55 && hs.stargazingScore < 30;
              return (
                <div
                  key={hs.timestampMs}
                  className={`flex-1 rounded-t-sm ${
                    isSunset
                      ? 'bg-amber-400/70'
                      : hs.stargazingScore >= 60
                        ? 'bg-cyan-400/75'
                        : 'bg-slate-600/45'
                  }`}
                  style={{ height: `${Math.max(18, isSunset ? hs.sunsetGlowScore : starH)}%` }}
                />
              );
            })}
          </div>
        )}
        <input
          type="range"
          min={minMs}
          max={maxMs}
          step={isAstroMode ? 60_000 : 300_000}
          value={Math.max(minMs, Math.min(maxMs, currentMs))}
          onChange={(e) => onChangeTime(Number(e.target.value))}
          className="w-full obs-range"
          aria-label={isAstroMode ? '24-hour astronomical day scrubber' : '72-hour sky timeline scrubber'}
        />
      </div>
    </div>
  );
};
