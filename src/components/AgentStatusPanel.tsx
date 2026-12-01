import React from 'react';
import { CheckCircle2, Clock, AlertCircle, Loader2 } from 'lucide-react';
import type { AgentTraceSummary } from '../engine/missionEngine';

interface AgentStatusPanelProps {
  agentTrace: AgentTraceSummary;
}

function formatDuration(durationMs: number | null): string {
  if (durationMs == null) return '—';
  if (durationMs >= 1000) return `${(durationMs / 1000).toFixed(2)} s`;
  return `${Math.round(durationMs)} ms`;
}

export const AgentStatusPanel: React.FC<AgentStatusPanelProps> = ({ agentTrace }) => {
  return (
    <section
      aria-labelledby="agent-status-heading"
      className="bg-[#0B0F17] border border-slate-800 rounded-lg overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-800 bg-[#0F141E] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="agent-status-heading" className="text-sm sm:text-base font-semibold text-slate-100">
            AI Agent Status Panel
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Per-agent execution status and measured runtime from outputs/agent_trace.json
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-300">
          Total Runtime: <span className="text-cyan-400 font-semibold">{formatDuration(agentTrace.totalDurationMs)}</span>
        </div>
      </div>

      <div className="divide-y divide-slate-800/80">
        {agentTrace.agents.map((agent) => {
          const isCompleted = agent.status === 'Completed';
          const isFailed = agent.status === 'Failed';
          const isRunning = agent.status === 'Running';

          return (
            <div
              key={agent.key}
              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-800/25 transition-colors"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-semibold text-slate-100">{agent.name}</div>
                <p className="text-xs text-slate-400 leading-relaxed">{agent.description}</p>
              </div>

              <div className="flex items-center gap-4 shrink-0 self-start sm:self-center">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border whitespace-nowrap ${
                    isCompleted
                      ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
                      : isFailed
                        ? 'text-red-300 bg-red-500/10 border-red-500/30'
                        : isRunning
                          ? 'text-cyan-300 bg-cyan-500/10 border-cyan-500/30'
                          : 'text-amber-300 bg-amber-500/10 border-amber-500/30'
                  }`}
                >
                  {isCompleted ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : isFailed ? (
                    <AlertCircle className="w-3.5 h-3.5" />
                  ) : isRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Clock className="w-3.5 h-3.5" />
                  )}
                  {agent.status}
                </span>

                <div className="w-20 text-right font-mono text-xs tabular-nums text-slate-200">
                  {formatDuration(agent.durationMs)}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
