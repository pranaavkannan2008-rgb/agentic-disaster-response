import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { AccuracyPanel } from './components/AccuracyPanel';
import { CodeExplorer, type ProjectFileEntry } from './components/CodeExplorer';
import { TacticalMap, type MapLayerState } from './components/TacticalMap';
import { UavFeedPreview } from './components/UavFeedPreview';
import {
  evaluateGcps,
  parseGcpCsv,
  parseResourcesYaml,
  runMissionSimulation,
  type HazardType,
  type OsmGeoJson,
} from './engine/missionEngine';

type ViewTab = 'mission' | 'accuracy' | 'dispatch' | 'code';

interface ProjectDataResponse {
  osmGeoJson: OsmGeoJson;
  gcpCsv: string;
  resourcesYaml: string;
  configYaml: string;
  files: ProjectFileEntry[];
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ViewTab>('mission');
  const [hazardType, setHazardType] = useState<HazardType>('flood');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>('Zone 1');
  const [projectData, setProjectData] = useState<ProjectDataResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [layers, setLayers] = useState<MapLayerState>({
    flood: true,
    buildings: true,
    roads: true,
    facilities: true,
    zones: true,
    detections: true,
    routes: true,
  });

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

  const simulation = useMemo(() => {
    if (!projectData) return null;
    const resources = parseResourcesYaml(projectData.resourcesYaml);
    return runMissionSimulation(projectData.osmGeoJson, resources, hazardType);
  }, [projectData, hazardType]);

  const gcpEval = useMemo(() => {
    if (!projectData) return null;
    return evaluateGcps(parseGcpCsv(projectData.gcpCsv), 10.0);
  }, [projectData]);

  const handleExportBundle = () => {
    if (!simulation || !gcpEval) return;
    const payload = {
      generatedAt: new Date().toISOString(),
      hazardType: simulation.hazardType,
      executiveSummary: simulation.executiveSummary,
      priorityFormula: simulation.priorityFormula,
      zones: simulation.zones,
      assignments: simulation.assignments,
      unmetDemandZones: simulation.unmetDemandZones,
      georefEvaluation: gcpEval,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mission_export_${simulation.hazardType}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleLayer = (key: keyof MapLayerState) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="min-h-screen bg-[#07090E] text-slate-100 flex flex-col">
      {/* Top Bar Contract: [Brand title, one line] — [4 nav links] — [1 primary action] */}
      <header className="border-b border-slate-800 bg-[#0B0F17] px-4 sm:px-6 py-3 flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-6 gap-y-2.5">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('mission');
          }}
          className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 order-1"
        >
          ISRO DMSP · Disaster AI
        </a>

        <nav
          className="order-3 lg:order-2 w-full lg:w-auto border-t border-slate-800/70 pt-2 lg:border-t-0 lg:pt-0 flex items-center gap-5 sm:gap-6 overflow-x-auto"
          aria-label="Primary navigation"
        >
          {(
            [
              ['mission', 'Mission Map'],
              ['accuracy', 'Accuracy & Georef'],
              ['dispatch', 'Dispatch Plan'],
              ['code', 'Project Code'],
            ] as [ViewTab, string][]
          ).map(([tabId, label]) => (
            <button
              key={tabId}
              type="button"
              onClick={() => setActiveTab(tabId)}
              className={`text-sm font-medium whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b-2 ${
                activeTab === tabId
                  ? 'text-cyan-400 border-cyan-400'
                  : 'text-slate-400 border-transparent hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <button
          type="button"
          onClick={handleExportBundle}
          disabled={!simulation}
          className="order-2 lg:order-3 px-3.5 sm:px-4 py-2 rounded-md bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          Export Bundle
        </button>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-4 space-y-4">
        {/* Workspace Control Bar */}
        <section className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800/80 pb-3.5">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100">
              Agentic Disaster Assessment & Emergency Response
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Multimodal UAV georeferencing · Sentinel-1 SAR & optical damage · NetworkX routing · 5-agent response planner
            </p>
          </div>

          <div className="flex items-center gap-1.5 p-1 bg-[#0F141E] border border-slate-800 rounded-lg shrink-0 self-start md:self-auto">
            {(['flood', 'earthquake', 'cyclone'] as HazardType[]).map((hz) => (
              <button
                key={hz}
                type="button"
                onClick={() => setHazardType(hz)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold capitalize whitespace-nowrap shrink-0 transition-colors ${
                  hazardType === hz
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                {hz}
              </button>
            ))}
          </div>
        </section>

        {loading && (
          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-8 text-sm text-slate-400 font-mono">
            Loading geospatial cache, GCP telemetry, and Python modules from disaster_response_ai/...
          </div>
        )}

        {loadError && (
          <div className="bg-red-950/30 border border-red-800 rounded-lg p-5 text-sm text-red-300">
            Unable to load project workspace data: {loadError}
          </div>
        )}

        {simulation && gcpEval && (
          <>
            {/* KPI Summary Row */}
            <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">UAV People Tracked</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-slate-100 mt-0.5">
                  {simulation.uavDetections.filter((d) => d.className === 'person').length}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {simulation.uavDetections.length} total tracks · ByteTrack
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Impacted Buildings</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-amber-400 mt-0.5">
                  {simulation.buildings.filter((b) => b.damageClass !== 'no_damage').length}
                  <span className="text-sm text-slate-400 font-normal"> / {simulation.buildings.length}</span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">xBD 4-class assessment</div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Blocked Road Segments</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-red-400 mt-0.5">
                  {simulation.roads.filter((r) => r.blocked).length}
                  <span className="text-sm text-slate-400 font-normal"> / {simulation.roads.length}</span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">Pruned for {simulation.hazardType}</div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Response Units Dispatched</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-cyan-400 mt-0.5">
                  {simulation.assignments.length}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">Across {simulation.zones.length} priority zones</div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                <div className="text-xs text-slate-400">Georef Mean Error</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-emerald-400 mt-0.5">
                  {gcpEval.meanErrorM.toFixed(2)} m
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {gcpEval.passed ? 'PASS <= 10.0 m target' : 'Exceeds 10 m target'}
                </div>
              </div>
            </section>

            {activeTab === 'mission' && (
              <div className="space-y-4">
                {/* Layer Toggle Toolbar */}
                <div className="flex flex-wrap items-center gap-2 bg-[#0B0F17] border border-slate-800 rounded-lg px-4 py-2.5">
                  <span className="text-xs font-medium text-slate-400 mr-2">Map Layers:</span>
                  {(
                    [
                      ['flood', 'Flood Extent'],
                      ['buildings', 'Damaged Buildings'],
                      ['roads', 'Road Network'],
                      ['facilities', 'Critical Facilities'],
                      ['zones', 'Priority Zones'],
                      ['detections', 'UAV Detections'],
                      ['routes', 'Team Routes'],
                    ] as [keyof MapLayerState, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggleLayer(key)}
                      className={`px-2.5 py-1 rounded text-xs font-medium border whitespace-nowrap transition-colors ${
                        layers[key]
                          ? 'bg-slate-800 text-cyan-300 border-cyan-500/40'
                          : 'bg-transparent text-slate-500 border-slate-800 hover:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Map + UAV Feed Split */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                  <div className="xl:col-span-7">
                    <TacticalMap
                      simulation={simulation}
                      layers={layers}
                      selectedZoneId={selectedZoneId}
                      onSelectZone={setSelectedZoneId}
                    />
                  </div>
                  <div className="xl:col-span-5 space-y-6">
                    <UavFeedPreview hazardType={simulation.hazardType} />

                    {/* Agentic Priority Summary */}
                    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-100">
                          5-Agent Explainable Prioritisation
                        </h3>
                        <p className="text-xs font-mono text-slate-400 mt-1 break-all">
                          {simulation.priorityFormula}
                        </p>
                      </div>
                      <div className="space-y-2.5">
                        {simulation.zones.map((z) => {
                          const isSelected = selectedZoneId === z.zoneId;
                          return (
                            <button
                              key={z.zoneId}
                              type="button"
                              onClick={() => setSelectedZoneId(z.zoneId)}
                              className={`w-full text-left p-3 rounded border transition-colors ${
                                isSelected
                                  ? 'bg-[#0F141E] border-cyan-500/60'
                                  : 'bg-[#090D14] border-slate-800 hover:border-slate-700'
                              }`}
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
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'accuracy' && (
              <AccuracyPanel gcpEval={gcpEval} simulation={simulation} />
            )}

            {activeTab === 'dispatch' && (
              <div className="space-y-6">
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
                          <th className="py-2.5 pr-4 font-medium">Unit ID</th>
                          <th className="py-2.5 pr-4 font-medium">Type</th>
                          <th className="py-2.5 pr-4 font-medium">Staging Depot</th>
                          <th className="py-2.5 pr-4 font-medium">Target Zone</th>
                          <th className="py-2.5 pr-4 font-medium">Route Mode</th>
                          <th className="py-2.5 pr-4 font-medium text-right">Distance</th>
                          <th className="py-2.5 pr-4 font-medium text-right">ETA</th>
                          <th className="py-2.5 font-medium text-right">Capacity</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {simulation.assignments.map((a) => (
                          <tr key={a.unitId} className="hover:bg-slate-800/30">
                            <td className="py-2.5 pr-4 font-mono font-semibold text-cyan-400">{a.unitId}</td>
                            <td className="py-2.5 pr-4 text-slate-200 capitalize">{a.unitType.replace(/_/g, ' ')}</td>
                            <td className="py-2.5 pr-4 text-slate-300">{a.baseName}</td>
                            <td className="py-2.5 pr-4 font-medium text-slate-100">{a.targetZone}</td>
                            <td className="py-2.5 pr-4 font-mono text-slate-300">
                              {a.routeMode === 'amphibious_water_corridor' ? 'Boat Corridor' : 'Accessible Road'}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-200">
                              {a.distanceKm.toFixed(2)} km
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-emerald-400">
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

                {/* Zone Demand vs Capacity Coverage */}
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
    </div>
  );
}
