import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck, Siren, Upload } from 'lucide-react';
import { AccuracyPanel } from './components/AccuracyPanel';
import { AgentStatusPanel } from './components/AgentStatusPanel';
import { CodeExplorer, type ProjectFileEntry } from './components/CodeExplorer';
import { DisasterLeafletMap } from './components/DisasterLeafletMap';
import { FloodDemoOverlay } from './components/FloodDemoOverlay';
import { RescueLinkColumn } from './components/RescueLinkColumn';
import { TrustAnalyticsPanel } from './components/TrustAnalyticsPanel';
import { UavFeedPreview } from './components/UavFeedPreview';
import { UploadImageryModal, type UploadedImageryPayload } from './components/UploadImageryModal';
import {
  buildInitialRescueTeams,
  computeDashboardKpis,
  dispatchTeamToZone,
  evaluateGcps,
  parseAgentTrace,
  parseConfigBounds4326,
  parseGcpCsv,
  parseResourcesYaml,
  runMissionSimulation,
  stepRescueTeams,
  type AgentTraceSummary,
  type HazardType,
  type OsmGeoJson,
  type PipelineOutputsPayload,
  type RescueTeamState,
} from './engine/missionEngine';
import {
  SimulatedProvider,
  buildSeededMessages,
  type CommsMessage,
} from './services/commsProvider';

type ViewTab = 'command' | 'accuracy' | 'trust' | 'dispatch' | 'code';

interface ProjectDataResponse {
  osmGeoJson: OsmGeoJson;
  gcpCsv: string;
  resourcesYaml: string;
  configYaml: string;
  agentTrace: unknown;
  errorBudget: unknown;
  pipelineOutputs?: PipelineOutputsPayload;
  files: ProjectFileEntry[];
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ViewTab>('command');
  const [hazardType, setHazardType] = useState<HazardType>('flood');
  const [isFullScreenMap, setIsFullScreenMap] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('view') === 'fullscreen';
  });
  const [floodDemoOpen, setFloodDemoOpen] = useState<boolean>(false);

  const [projectData, setProjectData] = useState<ProjectDataResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadedScenario, setUploadedScenario] = useState<UploadedImageryPayload | null>(null);

  // Responsible AI human-in-the-loop dispatch confirmation
  const [requireHumanConfirmation, setRequireHumanConfirmation] = useState(true);
  const [pendingDispatchTeam, setPendingDispatchTeam] = useState<RescueTeamState | null>(null);

  // Rescue teams live 1s telemetry & RescueLink communications
  const commsProviderRef = useRef(new SimulatedProvider());
  const [rescueTeams, setRescueTeams] = useState<RescueTeamState[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [threads, setThreads] = useState<Record<string, CommsMessage[]>>({});
  const [broadcastLog, setBroadcastLog] = useState<CommsMessage[]>([]);

  useEffect(() => {
    let active = true;
    fetch('/api/project-data')
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load project data (HTTP ${res.status})`);
        return res.json();
      })
      .then((data: ProjectDataResponse) => {
        if (active) {
          setProjectData(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setLoadError((err as Error).message);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const baseAoiBounds = useMemo<[number, number, number, number]>(() => {
    if (!projectData?.configYaml) return [80.245, 13.035, 80.275, 13.065];
    return parseConfigBounds4326(projectData.configYaml);
  }, [projectData]);

  const activeBounds = uploadedScenario?.customBounds ?? baseAoiBounds;

  const parsedTrace = useMemo<AgentTraceSummary | null>(() => {
    if (!projectData) return null;
    const base = parseAgentTrace(projectData.agentTrace);
    if (!uploadedScenario) return base;
    return {
      ...base,
      simulated: false,
      totalDurationMs: Number((base.totalDurationMs + uploadedScenario.processingMs).toFixed(1)),
      agents: base.agents.map((a) =>
        a.key === 'computer_vision'
          ? {
              ...a,
              description: `Processed uploaded imagery (${uploadedScenario.fileName}) -> ${uploadedScenario.customDetections.length} georeferenced detections.`,
              durationMs: uploadedScenario.processingMs,
            }
          : a,
      ),
    };
  }, [projectData, uploadedScenario]);

  const resources = useMemo(() => {
    if (!projectData) return [];
    return parseResourcesYaml(projectData.resourcesYaml);
  }, [projectData]);

  const simulation = useMemo(() => {
    if (!projectData) return null;
    return runMissionSimulation(
      uploadedScenario?.customOsm ?? projectData.osmGeoJson,
      resources,
      hazardType,
      {
        aoiBounds: activeBounds,
        customDetections: uploadedScenario?.customDetections,
        pipelineOutputs: uploadedScenario ? null : projectData.pipelineOutputs,
        rawErrorBudget: projectData.errorBudget,
      },
    );
  }, [projectData, resources, hazardType, activeBounds, uploadedScenario]);

  const isSimulated = uploadedScenario
    ? false
    : (parsedTrace?.simulated ?? true) || simulation?.dataOrigin !== 'pipeline_output';

  // Initialize RescueTeams & RescueLink threads when simulation/hazard updates
  useEffect(() => {
    if (!simulation || resources.length === 0) return;
    const initTeams = buildInitialRescueTeams(resources, simulation.assignments);
    setRescueTeams(initTeams);
    setSelectedTeamId((prev) => prev ?? initTeams[0]?.teamId ?? null);
    setThreads(buildSeededMessages(initTeams));
  }, [simulation, resources]);

  // 1-second live telemetry position update loop
  useEffect(() => {
    if (rescueTeams.length === 0) return;
    const timer = window.setInterval(() => {
      setRescueTeams((prev) => stepRescueTeams(prev, 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [rescueTeams.length]);

  const gcpEval = useMemo(() => {
    if (!projectData) return null;
    return evaluateGcps(parseGcpCsv(projectData.gcpCsv), 10.0);
  }, [projectData]);

  const kpis = useMemo(() => {
    if (!simulation) return null;
    return computeDashboardKpis(simulation, parsedTrace);
  }, [simulation, parsedTrace]);

  const handleApplyUpload = (payload: UploadedImageryPayload) => {
    setUploadedScenario(payload);
    setHazardType(payload.hazardType);
  };

  const handleToggleFullScreen = (next: boolean) => {
    setIsFullScreenMap(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next) url.searchParams.set('view', 'fullscreen');
      else url.searchParams.delete('view');
      window.history.replaceState({}, '', url.toString());
    }
  };

  const executeTeamDispatch = useCallback(
    (team: RescueTeamState) => {
      if (!simulation || simulation.zones.length === 0) return;
      const nextZoneIdx =
        team.targetZone && simulation.zones.length > 1
          ? (simulation.zones.findIndex((z) => z.zoneId === team.targetZone) + 1) % simulation.zones.length
          : 0;
      const targetZone = simulation.zones[nextZoneIdx];
      const updated = dispatchTeamToZone(team, targetZone, simulation.roads, simulation.hazardType);

      setRescueTeams((prev) => prev.map((t) => (t.teamId === team.teamId ? updated : t)));
      const { outgoing, reply } = commsProviderRef.current.sendMessage(
        updated,
        `Dispatch order confirmed: proceed to ${targetZone.zoneId} (${updated.assignmentReason})`,
      );
      setThreads((prev) => ({
        ...prev,
        [team.teamId]: [...(prev[team.teamId] ?? []), outgoing, reply],
      }));
    },
    [simulation],
  );

  const handleDispatchClick = (team: RescueTeamState) => {
    if (requireHumanConfirmation) {
      setPendingDispatchTeam(team);
      return;
    }
    executeTeamDispatch(team);
  };

  const handleSendMessage = useCallback(
    (team: RescueTeamState, text: string) => {
      const { outgoing, reply } = commsProviderRef.current.sendMessage(team, text);
      setThreads((prev) => ({
        ...prev,
        [team.teamId]: [...(prev[team.teamId] ?? []), outgoing, reply],
      }));

      // Reflect quick operational commands on live map state
      const lower = text.toLowerCase();
      if (lower.includes('return to base')) {
        setRescueTeams((prev) =>
          prev.map((t) =>
            t.teamId === team.teamId
              ? { ...t, status: 'Returning', assignmentReason: `${t.callsign} returning to ${t.baseName}` }
              : t,
          ),
        );
      } else if (lower.includes('zone') && simulation) {
        const m = lower.match(/zone\s*(\d+)/);
        const target = m ? simulation.zones.find((z) => z.zoneId.toLowerCase() === `zone ${m[1]}`) : undefined;
        if (target) {
          const updated = dispatchTeamToZone(team, target, simulation.roads, simulation.hazardType);
          setRescueTeams((prev) => prev.map((t) => (t.teamId === team.teamId ? updated : t)));
        }
      }
    },
    [simulation],
  );

  const handleBroadcast = useCallback(
    (text: string) => {
      const { outgoing, replies } = commsProviderRef.current.broadcastMessage(rescueTeams, text);
      setBroadcastLog((prev) => [...prev, outgoing]);
      setThreads((prev) => {
        const next = { ...prev };
        for (const r of replies) {
          next[r.teamId] = [...(next[r.teamId] ?? []), outgoing, r];
        }
        return next;
      });
    },
    [rescueTeams],
  );

  const handleRequestUpdate = useCallback((team: RescueTeamState) => {
    const msg = commsProviderRef.current.requestStatusUpdate(team);
    setThreads((prev) => ({
      ...prev,
      [team.teamId]: [...(prev[team.teamId] ?? []), msg],
    }));
  }, []);

  const handleSyncDemoEvent = useCallback((teamId: string, msgText: string) => {
    setThreads((prev) => ({
      ...prev,
      [teamId]: [
        ...(prev[teamId] ?? []),
        {
          id: `demo-sync-${Date.now()}-${Math.random()}`,
          teamId,
          sender: 'system',
          senderLabel: 'Flood Demo Sync',
          text: msgText,
          timestampIso: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
          simulated: true,
        },
      ],
    }));
  }, []);

  return (
    <div className="min-h-screen bg-[#07090E] text-slate-100 flex flex-col">
      {/* HEADER */}
      <header className="border-b border-slate-800 bg-[#0B0F17] px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-100 whitespace-nowrap">
            Demonstration Mission
          </h1>
          {isSimulated && (
            <span
              data-testid="simulated-badge"
              className="px-2.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-amber-300 text-[11px] font-mono font-semibold tracking-wide whitespace-nowrap"
            >
              SIMULATED DEMONSTRATION DATA
            </span>
          )}
          {uploadedScenario && (
            <span className="text-xs font-mono text-emerald-400 truncate max-w-[220px]">
              Source: {uploadedScenario.fileName} (Demo)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setFloodDemoOpen(true)}
            className="px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Siren className="w-3.5 h-3.5" />
            Launch Flood Demo
          </button>

          <button
            type="button"
            onClick={() => setUploadModalOpen(true)}
            className="px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload New Imagery (Demo)
          </button>
        </div>
      </header>

      {/* Workspace Navigation & Hazard Selector */}
      <div className="border-b border-slate-800/80 bg-[#090D14] px-4 sm:px-6 py-2.5">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <nav className="flex items-center gap-4 sm:gap-5 overflow-x-auto max-w-full" aria-label="Dashboard sections">
            {(
              [
                ['command', 'GIS Command'],
                ['accuracy', 'UAV & Georef'],
                ['trust', 'Trust & Analytics'],
                ['dispatch', 'Dispatch Plan'],
                ['code', 'Project Code'],
              ] as [ViewTab, string][]
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setActiveTab(tabId)}
                className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors ${
                  activeTab === tabId
                    ? 'text-cyan-400 border-cyan-400'
                    : 'text-slate-400 border-transparent hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-1 p-0.5 bg-[#0F141E] border border-slate-800 rounded-md shrink-0">
            {(['flood', 'earthquake', 'cyclone'] as HazardType[]).map((hz) => (
              <button
                key={hz}
                type="button"
                onClick={() => setHazardType(hz)}
                className={`px-3 py-1 rounded text-xs font-semibold capitalize whitespace-nowrap shrink-0 transition-colors ${
                  hazardType === hz
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                {hz}
              </button>
            ))}
          </div>
        </div>
      </div>

      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {loading && (
          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-8 text-sm text-slate-400 font-mono">
            Loading GIS layers, config.yaml AOI bounds, resources.yaml, and outputs/agent_trace.json...
          </div>
        )}

        {loadError && (
          <div className="bg-red-950/30 border border-red-800 rounded-lg p-5 text-sm text-red-300">
            Unable to load project workspace data: {loadError}
          </div>
        )}

        {simulation && gcpEval && kpis && parsedTrace && (
          <>
            {/* KPI ROW */}
            <section
              aria-label="Key Performance Indicators"
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3"
            >
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Assets</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-slate-100 mt-1">
                  {kpis.assets}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">{kpis.assetsBreakdown}</div>
              </div>

              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Detected Objects</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-cyan-400 mt-1">
                  {kpis.detectedObjects}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">
                  {kpis.detectedBreakdown} ({simulation.trackingLabel})
                </div>
              </div>

              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Affected Area (km²)</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-sky-400 mt-1">
                  {kpis.affectedAreaKm2.toFixed(2)} km²
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">
                  {simulation.hazardType === 'earthquake' ? 'Impacted zone footprint' : 'SAR / NDWI flood extent'}
                </div>
              </div>

              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Buildings Flagged</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
                  {kpis.buildingsFlagged}
                  <span className="text-sm text-slate-400 font-normal"> / {kpis.buildingsTotal}</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">xBD severity assessment</div>
              </div>

              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Priority Alerts</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-red-400 mt-1">
                  {kpis.priorityAlerts}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">
                  Top: {simulation.zones[0]?.zoneId ?? 'None'} ({simulation.zones[0]?.priorityScore.toFixed(2) ?? '0.00'})
                </div>
              </div>

              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">AI Pipeline</div>
                <div className="text-lg sm:text-xl font-mono font-semibold tabular-nums text-emerald-400 mt-1 whitespace-nowrap">
                  {kpis.aiPipelineStatus}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">
                  {parsedTrace.totalDurationMs} ms · agent_trace.json
                </div>
              </div>
            </section>

            {activeTab === 'command' && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                <div className="xl:col-span-8 space-y-5 min-w-0">
                  {/* SECTION 1: Interactive Disaster Map */}
                  <DisasterLeafletMap
                    simulation={simulation}
                    aoiBounds4326={activeBounds}
                    rescueTeams={rescueTeams}
                    isFullScreen={isFullScreenMap}
                    onToggleFullScreen={handleToggleFullScreen}
                    onSelectTeam={(tid) => setSelectedTeamId(tid)}
                  />

                  {/* SECTION 2: AI Agent Status Panel */}
                  <AgentStatusPanel agentTrace={parsedTrace} />
                </div>

                {/* PHASE 3: Right-hand RescueLink Contact Column */}
                <div className="xl:col-span-4 min-w-0">
                  <RescueLinkColumn
                    teams={rescueTeams}
                    provider={commsProviderRef.current}
                    threads={threads}
                    broadcastLog={broadcastLog}
                    selectedTeamId={selectedTeamId}
                    onSelectTeam={(tid) => setSelectedTeamId(tid)}
                    onSendMessage={handleSendMessage}
                    onBroadcast={handleBroadcast}
                    onRequestUpdate={handleRequestUpdate}
                    onDispatchTeam={handleDispatchClick}
                  />
                </div>
              </div>
            )}

            {activeTab === 'accuracy' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                  <div className="xl:col-span-5">
                    <UavFeedPreview hazardType={simulation.hazardType} />
                  </div>
                  <div className="xl:col-span-7 bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-100">
                        Explainable Zone Prioritisation
                      </h2>
                      <p className="text-xs font-mono text-slate-400 mt-1 break-all">
                        {simulation.priorityFormula}
                      </p>
                    </div>
                    <div className="space-y-2.5">
                      {simulation.zones.map((z) => (
                        <div
                          key={z.zoneId}
                          className="p-3 rounded border border-slate-800 bg-[#090D14]"
                        >
                          <div className="flex items-center justify-between text-xs font-semibold">
                            <span className="text-slate-100">
                              Priority {z.priorityRank} · {z.zoneId}
                            </span>
                            <span className="font-mono tabular-nums text-cyan-400">
                              Score {z.priorityScore.toFixed(3)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                            {z.evidenceExplanation}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <AccuracyPanel gcpEval={gcpEval} simulation={simulation} />
              </div>
            )}

            {activeTab === 'trust' && (
              <TrustAnalyticsPanel
                simulation={simulation}
                rawErrorBudget={projectData?.errorBudget ?? null}
                requireHumanConfirmation={requireHumanConfirmation}
                onToggleHumanConfirmation={setRequireHumanConfirmation}
              />
            )}

            {activeTab === 'dispatch' && (
              <div className="space-y-5">
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-5">
                  <h2 className="text-base font-semibold text-slate-100">
                    Optimized Resource Deployment Plan ({simulation.hazardType.toUpperCase()})
                  </h2>
                  <p className="text-xs text-slate-400 mt-1 mb-4">
                    {simulation.executiveSummary}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-2.5 pr-4 font-medium">Callsign</th>
                          <th className="py-2.5 pr-4 font-medium">Type</th>
                          <th className="py-2.5 pr-4 font-medium">Target Zone</th>
                          <th className="py-2.5 pr-4 font-medium">Explainable Reason</th>
                          <th className="py-2.5 pr-4 font-medium text-right">Distance</th>
                          <th className="py-2.5 pr-4 font-medium text-right">ETA</th>
                          <th className="py-2.5 font-medium text-right">Capacity</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {simulation.assignments.map((a) => (
                          <tr key={a.unitId} className="hover:bg-slate-800/30">
                            <td className="py-2.5 pr-4 font-mono font-semibold text-cyan-400 whitespace-nowrap">
                              {a.callsign} ({a.unitId})
                            </td>
                            <td className="py-2.5 pr-4 text-slate-200 capitalize whitespace-nowrap">
                              {a.unitType.replace(/_/g, ' ')}
                            </td>
                            <td className="py-2.5 pr-4 font-medium text-slate-100 whitespace-nowrap">
                              {a.targetZone}
                            </td>
                            <td className="py-2.5 pr-4 text-slate-300">{a.assignmentReason}</td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                              {a.distanceKm.toFixed(2)} km
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                              {a.etaMin.toFixed(1)} min
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-slate-200">
                              {a.capacityPeople}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-5">
                  <h3 className="text-sm font-semibold text-slate-100 mb-3">
                    Zone Demand vs. Assigned Capacity & Unmet-Demand Flags
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {simulation.unmetDemandZones.map((u) => (
                      <div key={u.zoneId} className="border border-slate-800 rounded p-4 bg-[#0F141E]">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-slate-100">{u.zoneId}</span>
                          <span
                            className={`text-xs font-mono ${
                              u.unmet > 0 ? 'text-amber-400' : 'text-emerald-400'
                            }`}
                          >
                            {u.unmet > 0 ? `UNMET: ${u.unmet} ppl` : 'COVERED'}
                          </span>
                        </div>
                        <div className="mt-2 text-xs font-mono tabular-nums text-slate-300 flex justify-between">
                          <span>Estimated Need: {u.demand}</span>
                          <span>Assigned Cap: {u.covered}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'code' && <CodeExplorer files={projectData?.files || []} />}
          </>
        )}
      </main>

      {/* Human-in-the-loop Dispatch Confirmation Modal */}
      {pendingDispatchTeam && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dispatch-heading"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#0B0F17] border border-slate-700 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 text-emerald-400">
              <ShieldCheck className="w-5 h-5" />
              <h2 id="confirm-dispatch-heading" className="text-sm font-semibold text-slate-100">
                Human Operator Confirmation Required
              </h2>
            </div>
            <div className="text-xs text-slate-300 space-y-2">
              <p>
                Confirm dispatch authorization for <strong className="text-white">{pendingDispatchTeam.callsign}</strong> ({pendingDispatchTeam.name}):
              </p>
              <div className="p-3 rounded border border-slate-800 bg-[#0F141E] font-mono text-[11px] text-cyan-300">
                {pendingDispatchTeam.assignmentReason}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPendingDispatchTeam(null)}
                className="px-3.5 py-1.5 rounded border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  executeTeamDispatch(pendingDispatchTeam);
                  setPendingDispatchTeam(null);
                }}
                className="px-3.5 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold"
              >
                Confirm Dispatch
              </button>
            </div>
          </div>
        </div>
      )}

      {simulation && (
        <FloodDemoOverlay
          open={floodDemoOpen}
          simulation={simulation}
          rescueTeams={rescueTeams}
          onClose={() => setFloodDemoOpen(false)}
          onSyncRescueLinkEvent={handleSyncDemoEvent}
        />
      )}

      <UploadImageryModal
        open={uploadModalOpen}
        isSimulated={isSimulated}
        currentHazard={hazardType}
        defaultBounds={baseAoiBounds}
        onClose={() => setUploadModalOpen(false)}
        onApplyUpload={handleApplyUpload}
        onRestoreDemo={() => setUploadedScenario(null)}
      />
    </div>
  );
}
