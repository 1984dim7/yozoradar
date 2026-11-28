import React from 'react';
import { Globe2, ShieldCheck } from 'lucide-react';
import type { PeerConsentRequest } from '../agent/runtime';

interface PeerConsentModalProps {
  request: PeerConsentRequest | null;
  onDecide: (allow: boolean) => void;
}

/** Open Agentic Web §3.2: explicit user consent before the concierge contacts a peer on another origin. */
export const PeerConsentModal: React.FC<PeerConsentModalProps> = ({ request, onDecide }) => {
  if (!request) return null;
  const crossOrigin = typeof location !== 'undefined' && request.origin !== location.origin;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#02040a]/60 backdrop-blur-[2px] p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="peer-consent-title"
        className="w-[400px] max-w-full rounded-2xl obs-glass-strong p-4 space-y-3 obs-pop"
      >
        <div className="flex items-center gap-2">
          <Globe2 className="w-4 h-4 text-cyan-300" />
          <h2 id="peer-consent-title" className="font-display text-sm font-semibold text-slate-50">
            Contact a peer agent network?
          </h2>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          The Sky Concierge wants to ask <b className="text-slate-100">{request.alias}</b>
          {crossOrigin ? ' on another website' : ' (bundled demo peer)'}.
        </p>
        <dl className="text-[11px] space-y-1 p-2.5 rounded-xl bg-[#060912]/70 border border-slate-400/15">
          <div className="flex gap-2">
            <dt className="text-slate-500 w-16 shrink-0">Origin</dt>
            <dd className="font-mono-num text-cyan-200 break-all">{request.origin}</dd>
          </div>
          {request.description && (
            <div className="flex gap-2">
              <dt className="text-slate-500 w-16 shrink-0">About</dt>
              <dd className="text-slate-300">{request.description}</dd>
            </div>
          )}
          <div className="flex gap-2">
            <dt className="text-slate-500 w-16 shrink-0">Sends</dt>
            <dd className="text-slate-300 italic line-clamp-4">“{request.request}”</dd>
          </div>
        </dl>
        <p className="flex items-start gap-1.5 text-[10px] text-slate-400 leading-snug">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          Prestar only downloads the peer&apos;s public manifest from that origin. The request above is
          answered by your own BYOK model following the peer&apos;s instructions, sandboxed — the peer cannot
          call Prestar actions or read your key.
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => onDecide(false)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 border border-slate-400/25 hover:bg-white/5"
          >
            Deny
          </button>
          <button
            type="button"
            onClick={() => onDecide(true)}
            autoFocus
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-cyan-400/20 text-cyan-100 border border-cyan-400/40 hover:bg-cyan-400/30"
          >
            Allow for this session
          </button>
        </div>
      </div>
    </div>
  );
};
