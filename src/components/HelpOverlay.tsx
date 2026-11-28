import React, { useEffect } from 'react';
import { Camera, Clapperboard, Hand, Keyboard, Move, X, ZoomIn } from 'lucide-react';

interface HelpOverlayProps {
  open: boolean;
  firstRun: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<[string, string]> = [
  ['WASD', 'Walk / fly'],
  ['Space·E', 'Rise'],
  ['Shift·Q', 'Sink'],
  ['R', 'Back to origin'],
  ['K', 'Timelapse'],
  ['M', 'Meteors'],
  ['C', 'Constellations'],
  ['L', 'Labels'],
  ['H', 'Cinema mode'],
  ['P', 'Auto-pan'],
  ['?', 'Help']
];

export const HelpOverlay: React.FC<HelpOverlayProps> = ({ open, firstRun, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="How to use Prestar"
      className="fixed z-40 top-16 right-3 md:right-4 w-[320px] max-w-[calc(100vw-1.5rem)] rounded-2xl obs-glass-strong p-3.5 space-y-3 obs-pop"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-50">
            {firstRun ? 'Welcome to the observatory' : 'Controls'}
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            A live 3D sky for any point on Earth — real clouds, terrain, city light and ephemeris.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close help"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/10 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <ul className="space-y-2 text-[11px] text-slate-200">
        <li className="flex gap-2.5">
          <Move className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
          <span>
            <b className="font-medium">Drag</b> anywhere to look around the sky.
          </span>
        </li>
        <li className="flex gap-2.5">
          <ZoomIn className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
          <span>
            <b className="font-medium">Scroll</b> or <b className="font-medium">pinch</b> to zoom the field of
            view (12°–102°) — zoom in on galaxies and nebulae like a finder scope.
          </span>
        </li>
        <li className="flex gap-2.5">
          <Camera className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
          <span>
            <b className="font-medium">Eye</b> shows what your dark-adapted eyes see;{' '}
            <b className="font-medium">Photo</b> simulates a long-exposure camera — fainter stars and a
            brighter Milky Way.
          </span>
        </li>
        <li className="flex gap-2.5">
          <Hand className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>
            <b className="font-medium">Find</b> jumps to Orion, Saturn, the Milky Way core or sunset — and to
            the next time it clears your real mountain and building skyline.
          </span>
        </li>
        <li className="flex gap-2.5">
          <Clapperboard className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
          <span>
            <b className="font-medium">Cinema</b> hides every overlay for clean sunset-to-Milky-Way
            recordings.
          </span>
        </li>
      </ul>

      <div className="hidden sm:block pt-1 border-t border-slate-400/15">
        <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-slate-500 mb-1.5">
          <Keyboard className="w-3 h-3" /> Keyboard
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
          {SHORTCUTS.map(([k, label]) => (
            <div key={k} className="flex items-center gap-2 text-[11px] text-slate-300">
              <kbd className="min-w-[38px] text-center px-1.5 py-0.5 rounded bg-white/8 border border-slate-400/25 font-mono-num text-[10px] text-slate-100">
                {k}
              </kbd>
              <span className="truncate">{label}</span>
            </div>
          ))}
        </div>
      </div>

      {firstRun && (
        <button
          type="button"
          onClick={onClose}
          className="w-full py-1.5 rounded-xl text-xs font-medium bg-cyan-400/20 text-cyan-100 border border-cyan-400/35 hover:bg-cyan-400/30 transition"
        >
          Start exploring
        </button>
      )}
    </div>
  );
};
