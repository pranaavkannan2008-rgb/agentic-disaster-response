import React, { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Navigation,
  Phone,
  PhoneOff,
  Radio,
  RefreshCw,
  Send,
  Signal,
  Smartphone,
  MessageSquare,
} from 'lucide-react';
import type { RescueTeamState } from '../engine/missionEngine';
import {
  QUICK_MESSAGE_TEMPLATES,
  type CommsMessage,
  type CommsProvider,
  type SimulatedCallSession,
} from '../services/commsProvider';

interface RescueLinkColumnProps {
  teams: RescueTeamState[];
  provider: CommsProvider;
  threads: Record<string, CommsMessage[]>;
  broadcastLog: CommsMessage[];
  selectedTeamId: string | null;
  onSelectTeam: (teamId: string) => void;
  onSendMessage: (team: RescueTeamState, text: string) => void;
  onBroadcast: (text: string) => void;
  onRequestUpdate: (team: RescueTeamState) => void;
  onDispatchTeam: (team: RescueTeamState) => void;
}

const STATUS_STYLES: Record<RescueTeamState['status'], string> = {
  Standby: 'text-slate-300 border-slate-600 bg-slate-800/60',
  Dispatched: 'text-amber-300 border-amber-500/40 bg-amber-500/15',
  'En route': 'text-cyan-300 border-cyan-500/40 bg-cyan-500/15',
  'On scene': 'text-emerald-300 border-emerald-500/40 bg-emerald-500/15',
  Returning: 'text-purple-300 border-purple-500/40 bg-purple-500/15',
};

export const RescueLinkColumn: React.FC<RescueLinkColumnProps> = ({
  teams,
  provider,
  threads,
  broadcastLog,
  selectedTeamId,
  onSelectTeam,
  onSendMessage,
  onBroadcast,
  onRequestUpdate,
  onDispatchTeam,
}) => {
  const [activeCall, setActiveCall] = useState<SimulatedCallSession | null>(null);
  const [chatTeamId, setChatTeamId] = useState<string | null>(selectedTeamId);
  const [draftText, setDraftText] = useState('');
  const [broadcastText, setBroadcastText] = useState('');

  useEffect(() => {
    if (selectedTeamId) setChatTeamId(selectedTeamId);
  }, [selectedTeamId]);

  useEffect(() => {
    if (!activeCall) return;
    const timer = window.setInterval(() => {
      setActiveCall((prev) => (prev ? { ...prev, durationSec: prev.durationSec + 1 } : null));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeCall]);

  const activeChatTeam = teams.find((t) => t.teamId === chatTeamId) ?? teams[0] ?? null;
  const activeMessages = activeChatTeam ? threads[activeChatTeam.teamId] ?? [] : [];

  const handleBroadcastSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastText.trim()) return;
    onBroadcast(broadcastText.trim());
    setBroadcastText('');
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChatTeam || !draftText.trim()) return;
    onSendMessage(activeChatTeam, draftText.trim());
    setDraftText('');
  };

  const formatDuration = (sec: number) => {
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  };

  return (
    <aside
      aria-label="RescueLink Contact Column"
      className="bg-[#0B0F17] border border-slate-800 rounded-xl overflow-hidden flex flex-col shadow-xl"
    >
      {/* Mobile App Top Bar */}
      <div className="px-4 py-3 border-b border-slate-800 bg-[#0F141E] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Smartphone className="w-4 h-4 text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 leading-tight">RescueLink</h2>
            <p className="text-[10px] font-mono text-amber-300 truncate">
              {provider.providerName}
            </p>
          </div>
        </div>
        <span className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-[10px] font-mono text-amber-300 whitespace-nowrap">
          SIMULATED
        </span>
      </div>

      {/* Broadcast Bar */}
      <form onSubmit={handleBroadcastSubmit} className="p-3 border-b border-slate-800 bg-[#080B12] space-y-2">
        <div className="flex items-center justify-between text-[11px] font-medium text-slate-300">
          <span className="flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5 text-cyan-400" />
            Broadcast to All Teams ({teams.length})
          </span>
          {broadcastLog.length > 0 && (
            <span className="text-[10px] font-mono text-emerald-400">
              {broadcastLog.length} sent
            </span>
          )}
        </div>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={broadcastText}
            onChange={(e) => setBroadcastText(e.target.value)}
            placeholder="Broadcast alert to all units..."
            aria-label="Broadcast message to all rescue teams"
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded border border-slate-700 bg-[#0F141E] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            className="px-2.5 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            Broadcast
          </button>
        </div>
      </form>

      {/* Simulated Active Call Screen */}
      {activeCall && (
        <div
          role="region"
          aria-label="Simulated radio call"
          className="m-3 p-3.5 rounded-lg border border-emerald-500/40 bg-[#071513] space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-300">
              Simulated Voice Link · Demo Only
            </span>
            <span className="text-xs font-mono tabular-nums text-emerald-300">
              {formatDuration(activeCall.durationSec)}
            </span>
          </div>
          <div>
            <div className="text-sm font-semibold text-white">{activeCall.callsign}</div>
            <div className="text-xs text-slate-300">
              {activeCall.commander} · {activeCall.phone}
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] font-mono text-emerald-400">Encrypted Net · Connected</span>
            <button
              type="button"
              onClick={() => setActiveCall(null)}
              className="px-3 py-1 rounded bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1"
            >
              <PhoneOff className="w-3 h-3" />
              End Call
            </button>
          </div>
        </div>
      )}

      {/* Team Contact Cards */}
      <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-800/80">
        {teams.map((team) => {
          const isSelected = activeChatTeam?.teamId === team.teamId;
          return (
            <div
              key={team.teamId}
              className={`p-3 space-y-2 transition-colors ${isSelected ? 'bg-[#101724]' : 'hover:bg-[#0D131F]'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-slate-100">{team.callsign}</span>
                    <span className="text-[10px] font-mono uppercase text-cyan-400">
                      {team.unitType.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">{team.name}</div>
                  <div className="text-[11px] text-slate-400">
                    {team.commander} · <span className="font-mono">{team.phone}</span>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded border text-[10px] font-mono whitespace-nowrap shrink-0 ${STATUS_STYLES[team.status]}`}
                >
                  {team.status}
                </span>
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                <span>
                  ETA: <strong className="text-slate-200">{team.etaMin !== null ? `${team.etaMin.toFixed(1)}m` : 'Base'}</strong>
                  {team.targetZone ? ` -> ${team.targetZone}` : ''}
                </span>
                <span className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-0.5 text-emerald-400">
                    <Signal className="w-3 h-3" />
                    {team.signalPct}%
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-sky-400">
                    <BatteryCharging className="w-3 h-3" />
                    {team.batteryPct}%
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setActiveCall(provider.startCall(team))}
                  className="px-2 py-1 rounded border border-slate-700 bg-[#070A10] hover:bg-slate-800 text-[11px] text-emerald-300 flex items-center justify-center gap-1"
                >
                  <Phone className="w-3 h-3" />
                  Call
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChatTeamId(team.teamId);
                    onSelectTeam(team.teamId);
                  }}
                  className="px-2 py-1 rounded border border-slate-700 bg-[#070A10] hover:bg-slate-800 text-[11px] text-cyan-300 flex items-center justify-center gap-1"
                >
                  <MessageSquare className="w-3 h-3" />
                  Message
                </button>
                <button
                  type="button"
                  onClick={() => onDispatchTeam(team)}
                  className="px-2 py-1 rounded border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-[11px] text-cyan-200 flex items-center justify-center gap-1"
                >
                  <Navigation className="w-3 h-3" />
                  Dispatch
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChatTeamId(team.teamId);
                    onRequestUpdate(team);
                  }}
                  aria-label={`Request Update from ${team.callsign}`}
                  className="px-1.5 py-1 rounded border border-slate-700 bg-[#070A10] hover:bg-slate-800 text-[11px] text-slate-300 flex items-center justify-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  Update
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Active Chat Thread */}
      {activeChatTeam && (
        <div className="border-t border-slate-800 bg-[#070A10] p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-200">
              Thread: {activeChatTeam.callsign}
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              {activeMessages.length} msgs
            </span>
          </div>

          <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
            {activeMessages.map((m) => (
              <div
                key={m.id}
                className={`p-2 rounded text-[11px] leading-snug ${
                  m.sender === 'command'
                    ? 'bg-cyan-950/50 border border-cyan-800/50 text-cyan-100 ml-4'
                    : m.sender === 'system'
                      ? 'bg-slate-900 border border-slate-800 text-slate-400'
                      : 'bg-[#0F141E] border border-slate-800 text-slate-200 mr-4'
                }`}
              >
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mb-0.5">
                  <span>{m.senderLabel}</span>
                  <span>{m.timestampIso.slice(11, 19)}Z</span>
                </div>
                <div>{m.text}</div>
              </div>
            ))}
          </div>

          {/* Quick Templates */}
          <div className="flex flex-wrap gap-1">
            {QUICK_MESSAGE_TEMPLATES.slice(0, 2).map((tpl) => (
              <button
                key={tpl}
                type="button"
                onClick={() => onSendMessage(activeChatTeam, tpl)}
                className="px-2 py-0.5 rounded border border-slate-700 bg-[#0F141E] hover:bg-slate-800 text-[10px] text-cyan-300 whitespace-nowrap"
              >
                {tpl}
              </button>
            ))}
          </div>

          <form onSubmit={handleChatSubmit} className="flex gap-1.5">
            <input
              type="text"
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder={`Message ${activeChatTeam.callsign}...`}
              aria-label={`Message ${activeChatTeam.callsign}`}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded border border-slate-700 bg-[#0F141E] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              aria-label="Send message"
              className="px-2.5 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}
    </aside>
  );
};
