import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  BYOK_PROVIDERS,
  clearByokProfile,
  saveByokProfile,
  type AgentManifest,
  type AgentNetworkSpec,
  type AgentTraceStep,
  type ByokProfile
} from '../agent/runtime';

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  trace?: AgentTraceStep[];
}

interface AgentPanelProps {
  open: boolean;
  onClose: () => void;
  telemetryOpen?: boolean;
  manifest: AgentManifest | null;
  network: AgentNetworkSpec | null;
  byok: ByokProfile;
  onUpdateByok: (profile: ByokProfile) => void;
  onRunAgentPrompt: (prompt: string, onTrace: (s: AgentTraceStep) => void) => Promise<string>;
  onRunKeylessBrief: () => Promise<string>;
}

export const AgentPanel: React.FC<AgentPanelProps> = ({
  open,
  onClose,
  telemetryOpen = false,
  manifest,
  network,
  byok,
  onUpdateByok,
  onRunAgentPrompt,
  onRunKeylessBrief
}) => {
  const [showSettings, setShowSettings] = useState(false);
  const [showManifestModal, setShowManifestModal] = useState(false);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [liveTrace, setLiveTrace] = useState<AgentTraceStep[]>([]);
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text:
        'Open Agentic Web Sky Concierge ready. Ask to evaluate tonight’s sky, move anywhere on Earth, or aim the 3D viewport toward the sunset or Milky Way. No API key yet? Click "Keyless Instant Brief" below.'
    }
  ]);

  const [draftProfile, setDraftProfile] = useState<ByokProfile>(byok);

  if (!open) return null;

  const sampleQueries = manifest?.networks[0]?.sample_queries ?? [
    'Analyze tonight’s sky here: when is the best stargazing window?',
    'Aim the 3D sky toward the sunset and rate the cloud glow.',
    'Move to Atacama Plateau and find the best Milky Way window.'
  ];

  const handleSubmit = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || running) return;
    setInput('');
    setRunning(true);
    setLiveTrace([]);

    const userMsg: ChatItem = { id: `u-${Date.now()}`, role: 'user', text: q };
    setMessages((prev) => [...prev, userMsg]);

    const traceAcc: AgentTraceStep[] = [];
    try {
      const reply = await onRunAgentPrompt(q, (step) => {
        traceAcc.push(step);
        setLiveTrace([...traceAcc]);
      });
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', text: reply, trace: traceAcc }
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: `${msg}`,
          trace: traceAcc
        }
      ]);
      if (msg.includes('No LLM API key')) {
        setShowSettings(true);
      }
    } finally {
      setRunning(false);
      setLiveTrace([]);
    }
  };

  const handleKeyless = async () => {
    if (running) return;
    setRunning(true);
    try {
      const summary = await onRunKeylessBrief();
      setMessages((prev) => [
        ...prev,
        {
          id: `k-${Date.now()}`,
          role: 'assistant',
          text: summary,
          trace: [
            {
              id: 'local-site-action',
              agent: 'site_actions',
              kind: 'tool',
              label: 'get_sky_report + find_best_window (Keyless)'
            }
          ]
        }
      ]);
    } finally {
      setRunning(false);
    }
  };

  const handleSaveByok = (e: React.FormEvent) => {
    e.preventDefault();
    saveByokProfile(draftProfile);
    onUpdateByok(draftProfile);
    setShowSettings(false);
  };

  const handleDeleteByok = () => {
    clearByokProfile();
    const reset: ByokProfile = {
      providerId: 'otari',
      baseUrl: 'https://api.otari.ai/api/v1',
      model: 'alibaba/qwen3.8-flash',
      apiKey: ''
    };
    setDraftProfile(reset);
    onUpdateByok(reset);
  };

  return (
    <aside
      aria-label="Open Agentic Web Assistant"
      className={`fixed z-30 w-[380px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-11rem)] flex flex-col rounded-2xl obs-glass-strong overflow-hidden transition-all ${
        telemetryOpen ? 'top-16 right-4 md:right-[316px]' : 'top-[108px] right-4'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-400/15">
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-cyan-300" />
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Sky Concierge Agent
          </h2>
          <span className="px-1.5 py-0.5 rounded text-[9px] font-mono-num bg-emerald-400/15 text-emerald-300 border border-emerald-400/25">
            WWAW 0.3
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setDraftProfile(byok);
              setShowSettings((s) => !s);
              setShowManifestModal(false);
            }}
            title="AI Model & BYOK Settings"
            className={`p-1.5 rounded-lg text-xs flex items-center gap-1 transition ${
              showSettings
                ? 'bg-cyan-400/20 text-cyan-200'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close agent drawer"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/10 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* BYOK Settings Panel */}
      {showSettings && (
        <form
          onSubmit={handleSaveByok}
          className="p-3.5 bg-[#060912]/85 border-b border-slate-400/15 space-y-2.5 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-200 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-amber-300" />
              BYOK Browser Runtime Settings
            </span>
            <button
              type="button"
              onClick={() => setShowManifestModal((v) => !v)}
              className="text-[11px] text-cyan-300 hover:underline flex items-center gap-1"
            >
              Inspect Manifest <ExternalLink className="w-3 h-3" />
            </button>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-slate-400">Provider Preset</label>
            <select
              value={draftProfile.providerId}
              onChange={(e) => {
                const preset = BYOK_PROVIDERS.find((p) => p.id === e.target.value);
                if (preset) {
                  setDraftProfile((prev) => ({
                    ...prev,
                    providerId: preset.id,
                    baseUrl: preset.baseUrl || prev.baseUrl,
                    model: preset.defaultModel || prev.model
                  }));
                }
              }}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b1224] border border-slate-400/20 text-slate-100"
            >
              {BYOK_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Router Base URL</label>
              <input
                type="text"
                value={draftProfile.baseUrl}
                onChange={(e) => setDraftProfile((p) => ({ ...p, baseUrl: e.target.value }))}
                className="w-full px-2 py-1.5 rounded-lg bg-[#0b1224] border border-slate-400/20 text-slate-100 font-mono-num text-[11px]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Model</label>
              <input
                type="text"
                value={draftProfile.model}
                onChange={(e) => setDraftProfile((p) => ({ ...p, model: e.target.value }))}
                className="w-full px-2 py-1.5 rounded-lg bg-[#0b1224] border border-slate-400/20 text-slate-100 font-mono-num text-[11px]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-slate-400">
              Your API Key (stored only in browser localStorage)
            </label>
            <input
              type="password"
              value={draftProfile.apiKey}
              onChange={(e) => setDraftProfile((p) => ({ ...p, apiKey: e.target.value }))}
              placeholder="Paste Otari, OpenAI, Gemini, or OpenRouter key..."
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b1224] border border-slate-400/20 text-slate-100 font-mono-num text-[11px]"
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={handleDeleteByok}
              className="flex items-center gap-1 text-[11px] text-rose-300 hover:text-rose-200"
            >
              <Trash2 className="w-3 h-3" /> Delete stored key
            </button>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-cyan-400/20 text-cyan-200 border border-cyan-400/35 hover:bg-cyan-400/30 font-medium"
            >
              Save &amp; Apply
            </button>
          </div>
        </form>
      )}

      {/* Optional Manifest Inspector */}
      {showManifestModal && (
        <div className="p-3 bg-[#050811] border-b border-slate-400/15 max-h-44 overflow-y-auto obs-scroll text-[10px] font-mono-num text-cyan-200/90">
          <div className="flex justify-between items-center mb-1 text-slate-400">
            <span>/agent-manifest.json &amp; /networks/prestar_sky.network.json</span>
            <button type="button" onClick={() => setShowManifestModal(false)} className="text-slate-300">
              Close
            </button>
          </div>
          <pre className="whitespace-pre-wrap break-all">
            {JSON.stringify({ manifest, networkAgents: network?.tools.map((t) => t.name) }, null, 2)}
          </pre>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 p-3.5 space-y-3 overflow-y-auto obs-scroll min-h-[200px]">
        {messages.map((m) => (
          <div key={m.id} className={`space-y-1.5 ${m.role === 'user' ? 'text-right' : 'text-left'}`}>
            {m.trace && m.trace.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {m.trace.map((t) => (
                  <span
                    key={t.id}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-400/15 text-[10px] font-mono-num text-cyan-200/85"
                  >
                    <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                    {t.label}
                  </span>
                ))}
              </div>
            )}
            <div
              className={`inline-block max-w-[92%] px-3 py-2 rounded-xl text-xs leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-cyan-500/20 text-slate-100 border border-cyan-400/30 text-left'
                  : 'bg-[#060912]/70 text-slate-200 border border-slate-400/15'
              }`}
            >
              {m.text}
            </div>
          </div>
        ))}

        {running && liveTrace.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {liveTrace.map((t) => (
              <span
                key={t.id}
                className="px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-400/30 text-[10px] font-mono-num text-cyan-200"
              >
                {t.label}…
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Quick Prompts & Keyless Mode */}
      <div className="px-3.5 py-2 border-t border-slate-400/15 space-y-2 bg-[#060912]/60">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleKeyless}
            disabled={running}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-emerald-400/15 text-emerald-200 border border-emerald-400/30 hover:bg-emerald-400/25 transition"
          >
            <Sparkles className="w-3 h-3" /> Keyless Instant Brief
          </button>
          <span className="text-[10px] font-mono-num text-slate-400">
            {byok.apiKey ? `BYOK: ${byok.model}` : 'No key set (BYOK)'}
          </span>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1 obs-scroll">
          {sampleQueries.map((sq) => (
            <button
              key={sq}
              type="button"
              disabled={running}
              onClick={() => handleSubmit(sq)}
              className="shrink-0 max-w-[220px] truncate px-2 py-1 rounded-lg text-[10px] bg-white/5 text-slate-300 border border-slate-400/15 hover:bg-white/10 transition"
              title={sq}
            >
              {sq}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit(input);
          }}
          className="flex gap-1.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              byok.apiKey
                ? 'Ask the sky agent network...'
                : 'Enter BYOK key in Settings or use Instant Brief...'
            }
            className="flex-1 px-3 py-1.5 text-xs rounded-xl bg-[#0b1224] border border-slate-400/20 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
          />
          <button
            type="submit"
            disabled={running || !input.trim()}
            aria-label="Send prompt to agent"
            className="px-3 py-1.5 rounded-xl bg-cyan-400/20 text-cyan-200 border border-cyan-400/35 hover:bg-cyan-400/30 disabled:opacity-40 transition"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    </aside>
  );
};
