import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Search, Sunrise, Sunset, X } from 'lucide-react';
import {
  getTargetById,
  searchTargets,
  targetHorizontal,
  targetNeedsDark,
  type HorizonFn,
  type SkyTarget
} from '../lib/targets';

export type TargetGoMode = 'auto' | 'now' | 'next_rise' | 'next_dark';

export interface TargetGoResult {
  ok: boolean;
  message: string;
}

interface TargetFinderProps {
  lat: number;
  lon: number;
  elevationM: number;
  currentMs: number;
  horizon: HorizonFn;
  activeTargetId: string | null;
  onGo: (target: SkyTarget, mode: TargetGoMode) => TargetGoResult;
  onClear: () => void;
}

const KIND_LABEL: Record<SkyTarget['kind'], string> = {
  sun: 'Sun',
  sunset: 'Event',
  sunrise: 'Event',
  moon: 'Moon',
  planet: 'Planet',
  galactic: 'Milky Way',
  constellation: 'Constellation',
  star: 'Star',
  deepsky: 'Deep sky',
  meteor: 'Meteor shower'
};

const QUICK_IDS = ['sunset', 'milky-way-core', 'moon', 'jupiter', 'dso-m31', 'dso-m42', 'dso-m45', 'con-ori'];

export const TargetFinder: React.FC<TargetFinderProps> = ({
  lat,
  lon,
  elevationM,
  currentMs,
  horizon,
  activeTargetId,
  onGo,
  onClear
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<SkyTarget | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const results = useMemo(() => {
    if (query.trim()) return searchTargets(query, 7);
    return QUICK_IDS.map((id) => getTargetById(id)).filter((t): t is SkyTarget => Boolean(t));
  }, [query]);

  const status = useMemo(() => {
    if (!selected) return null;
    const pos = targetHorizontal(selected, lat, lon, elevationM, currentMs);
    const skyline = horizon(pos.azimuthDeg);
    return { ...pos, skyline, up: pos.altitudeDeg > skyline + 1 };
  }, [selected, lat, lon, elevationM, currentMs, horizon]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.clearTimeout(t);
    };
  }, [open]);

  const go = (target: SkyTarget, mode: TargetGoMode) => {
    const res = onGo(target, mode);
    setFeedback(res.message);
  };

  const pick = (t: SkyTarget) => {
    setSelected(t);
    setFeedback(null);
    go(t, 'auto');
  };

  const isEvent = selected?.kind === 'sunset' || selected?.kind === 'sunrise';

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Find & aim at a celestial target"
        aria-expanded={open}
        className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition obs-glass ${
          open || activeTargetId
            ? 'border-cyan-400/55 text-cyan-200 bg-cyan-400/15'
            : 'border-slate-400/20 text-slate-200 hover:border-cyan-400/40'
        }`}
      >
        <Crosshair className="w-3.5 h-3.5 text-cyan-300" />
        <span className="hidden sm:inline">Find</span>
      </button>

      {open && (
        <div className="absolute left-0 top-[calc(100%+6px)] w-[300px] max-w-[calc(100vw-2rem)] rounded-2xl obs-glass-strong p-2.5 space-y-2 z-40 obs-pop">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && results[0]) pick(results[0]);
                if (e.key === 'Escape') setOpen(false);
                e.stopPropagation();
              }}
              placeholder="Orion, Saturn, 天の川, Vega, sunset…"
              aria-label="Search celestial targets"
              className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-[#060912]/80 border border-slate-400/20 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
            />
          </div>

          <ul className="max-h-[210px] overflow-y-auto obs-scroll space-y-0.5" role="listbox">
            {results.map((t) => {
              const active = selected?.id === t.id;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => pick(t)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-xs transition ${
                      active ? 'bg-cyan-400/15 text-cyan-100' : 'text-slate-200 hover:bg-white/5'
                    }`}
                  >
                    <span className="truncate">
                      {t.name}
                      {t.aliases[0] && /[^\x00-\x7F]/.test(t.aliases[0]) && (
                        <span className="ml-1.5 text-[10px] text-slate-400">{t.aliases[0]}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-[9px] uppercase tracking-wide text-slate-500">
                      {KIND_LABEL[t.kind]}
                    </span>
                  </button>
                </li>
              );
            })}
            {results.length === 0 && (
              <li className="px-2 py-1.5 text-[11px] text-slate-400">No matching target.</li>
            )}
          </ul>

          {selected && status && (
            <div className="p-2 rounded-xl bg-[#060912]/70 border border-slate-400/15 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-100">{selected.name}</span>
                <span className={`font-mono-num ${status.up ? 'text-emerald-300' : 'text-slate-400'}`}>
                  {isEvent
                    ? `Sun ${status.altitudeDeg.toFixed(0)}°`
                    : status.up
                      ? `Up · ${status.altitudeDeg.toFixed(0)}° alt`
                      : `Below skyline (${status.skyline.toFixed(0)}°)`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {isEvent ? (
                  <button
                    type="button"
                    onClick={() => go(selected, 'auto')}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium bg-amber-400/15 text-amber-200 border border-amber-400/30 hover:bg-amber-400/25"
                  >
                    {selected.kind === 'sunset' ? (
                      <Sunset className="w-3 h-3" />
                    ) : (
                      <Sunrise className="w-3 h-3" />
                    )}
                    Next {selected.kind} over skyline
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => go(selected, 'now')}
                      className="px-2 py-1 rounded-lg text-[10px] font-medium bg-cyan-400/15 text-cyan-200 border border-cyan-400/30 hover:bg-cyan-400/25"
                    >
                      Aim now
                    </button>
                    <button
                      type="button"
                      onClick={() => go(selected, 'next_rise')}
                      className="px-2 py-1 rounded-lg text-[10px] font-medium bg-white/5 text-slate-200 border border-slate-400/20 hover:bg-white/10"
                    >
                      Next rise over skyline
                    </button>
                    {targetNeedsDark(selected) && (
                      <button
                        type="button"
                        onClick={() => go(selected, 'next_dark')}
                        className="px-2 py-1 rounded-lg text-[10px] font-medium bg-indigo-400/15 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-400/25"
                      >
                        Next dark-sky view
                      </button>
                    )}
                  </>
                )}
              </div>
              {feedback && <p className="text-[10px] text-slate-400 leading-snug">{feedback}</p>}
            </div>
          )}

          {activeTargetId && (
            <button
              type="button"
              onClick={() => {
                onClear();
                setSelected(null);
                setFeedback(null);
              }}
              className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200"
            >
              <X className="w-3 h-3" /> Clear target marker
            </button>
          )}
        </div>
      )}
    </div>
  );
};
