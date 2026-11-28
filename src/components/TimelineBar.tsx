import React, { useEffect, useRef } from 'react';
import { Clock, Pause, Play, Sparkles, Sunset } from 'lucide-react';
import type { BestWindowSummary } from '../lib/types';

interface TimelineBarProps {
  minMs: number;
  maxMs: number;
  currentMs: number;
  playing: boolean;
  onChangeTime: (ms: number) => void;
  onTogglePlay: () => void;
  bestWindows: BestWindowSummary;
  onJumpBestStargazing: () => void;
  onJumpNextSunset: () => void;
}

function formatLocalTime(ms: number): { dateLabel: string; timeLabel: string } {
  const d = new Date(ms);
  const dateLabel = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', weekday: 'short' });
  const timeLabel = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return { dateLabel, timeLabel };
}

export const TimelineBar: React.FC<TimelineBarProps> = ({
  minMs,
  maxMs,
  currentMs,
  playing,
  onChangeTime,
  onTogglePlay,
  bestWindows,
  onJumpBestStargazing,
  onJumpNextSunset
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);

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

  const { dateLabel, timeLabel } = formatLocalTime(currentMs);
  const hoursOffset = Math.round(((currentMs - minMs) / 3600_000) * 10) / 10;

  return (
    <div
      ref={barRef}
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(780px,calc(100vw-1.5rem))] rounded-2xl obs-glass px-3 sm:px-4 py-2.5 sm:py-3 space-y-2"
    >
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
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono-num text-sm font-semibold text-slate-100">{timeLabel}</span>
              <span className="text-xs text-slate-400">{dateLabel}</span>
            </div>
            <p className="text-[10px] font-mono-num text-slate-400 flex items-center gap-1">
              <Clock className="w-2.5 h-2.5" />
              {hoursOffset <= 0.2 ? 'Now' : `+${hoursOffset}h forecast`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onJumpNextSunset}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-amber-400/15 text-amber-200 border border-amber-400/30 hover:bg-amber-400/25 transition"
          >
            <Sunset className="w-3.5 h-3.5" />
            <span>
              <span className="hidden sm:inline">Best </span>Sunset{' '}
              {bestWindows.bestSunsetHour ? `(${bestWindows.bestSunsetScore})` : ''}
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
              {bestWindows.bestStargazingHour ? `(${bestWindows.bestStargazingScore})` : ''}
            </span>
          </button>
        </div>
      </div>

      {/* 72-Hour Forecast Strip & Scrubber */}
      <div className="space-y-1">
        {bestWindows.hourlyScores.length > 1 && (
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
          step={300_000}
          value={Math.max(minMs, Math.min(maxMs, currentMs))}
          onChange={(e) => onChangeTime(Number(e.target.value))}
          className="w-full obs-range"
          aria-label="72-hour sky timeline scrubber"
        />
      </div>
    </div>
  );
};
