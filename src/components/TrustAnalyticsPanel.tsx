import React, { useMemo, useState } from 'react';
import { Download, ShieldCheck, Sliders, Target } from 'lucide-react';
import {
  PRIORITY_WEIGHTS,
  computeMonteCarloErrorBudget,
  recalculateZonePriorities,
  type MissionSimulation,
  type PriorityWeights,
} from '../engine/missionEngine';

interface TrustAnalyticsPanelProps {
  simulation: MissionSimulation;
  rawErrorBudget: unknown;
  requireHumanConfirmation: boolean;
  onToggleHumanConfirmation: (next: boolean) => void;
}

export const TrustAnalyticsPanel: React.FC<TrustAnalyticsPanelProps> = ({
  simulation,
  rawErrorBudget,
  requireHumanConfirmation,
  onToggleHumanConfirmation,
}) => {
  const [weights, setWeights] = useState<PriorityWeights>({ ...PRIORITY_WEIGHTS });

  const errorBudget = useMemo(
    () => computeMonteCarloErrorBudget(simulation.uavDetections, rawErrorBudget),
    [simulation.uavDetections, rawErrorBudget],
  );

  const sensitivity = useMemo(
    () => recalculateZonePriorities(simulation.zones, weights),
    [simulation.zones, weights],
  );

  const totalWeight =
    weights.peopleCount +
    weights.damageSeverity +
    weights.populationExposure +
    weights.accessCut +
    weights.facilityDistance;

  const buildCapUrl = (zone: (typeof simulation.zones)[number]) => {
    const params = new URLSearchParams({
      zoneId: zone.zoneId,
      hazardType: simulation.hazardType,
      priorityRank: String(zone.priorityRank),
      priorityScore: String(zone.priorityScore),
      peopleDetected: String(zone.peopleDetected),
      buildingsDamaged: String(zone.buildingsDamaged),
      affectedAreaKm2: '0.38',
      centroidLat: String(zone.centroid[1]),
      centroidLon: String(zone.centroid[0]),
      reason: zone.evidenceExplanation,
    });
    return `/api/export/cap?${params.toString()}`;
  };

  return (
    <div className="space-y-6">
      {/* 1. Monte Carlo Georeferencing Error Budget */}
      <section className="bg-[#0B0F17] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-cyan-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Georeferencing Error Budget (Monte Carlo)
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Propagates GNSS (±{errorBudget.noiseModel.sigmaGnssM}m), altitude (±{errorBudget.noiseModel.sigmaAltM}m), attitude (±{errorBudget.noiseModel.sigmaYawDeg}° yaw / ±{errorBudget.noiseModel.sigmaPitchDeg}° pitch), and pixel (±{errorBudget.noiseModel.sigmaPx}px) uncertainty
            </p>
          </div>
          <span
            className={`px-2.5 py-1 rounded border text-xs font-mono font-semibold ${
              errorBudget.passed
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/40 bg-red-500/10 text-red-300'
            }`}
          >
            {errorBudget.passed ? 'WITHIN <= 10.0m TARGET' : 'EXCEEDS 10.0m TARGET'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="border border-slate-800 rounded p-3 bg-[#0F141E]">
            <div className="text-xs text-slate-400">Monte Carlo Mean</div>
            <div className="text-lg font-mono font-semibold tabular-nums text-cyan-400 mt-1">
              {errorBudget.meanErrorM.toFixed(2)} m
            </div>
          </div>
          <div className="border border-slate-800 rounded p-3 bg-[#0F141E]">
            <div className="text-xs text-slate-400">CEP90 Radius</div>
            <div className="text-lg font-mono font-semibold tabular-nums text-amber-400 mt-1">
              {errorBudget.cep90M.toFixed(2)} m
            </div>
          </div>
          <div className="border border-slate-800 rounded p-3 bg-[#0F141E]">
            <div className="text-xs text-slate-400">Estimated RMSE</div>
            <div className="text-lg font-mono font-semibold tabular-nums text-slate-100 mt-1">
              {errorBudget.rmseM.toFixed(2)} m
            </div>
          </div>
          <div className="border border-slate-800 rounded p-3 bg-[#0F141E]">
            <div className="text-xs text-slate-400">Tracked Samples</div>
            <div className="text-lg font-mono font-semibold tabular-nums text-slate-100 mt-1">
              {errorBudget.perDetection.length}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-4 font-medium">Detection ID</th>
                <th className="py-2 pr-4 font-medium">Track</th>
                <th className="py-2 pr-4 font-medium text-right">Mean Uncertainty</th>
                <th className="py-2 font-medium text-right">CEP90 Radius</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {errorBudget.perDetection.slice(0, 6).map((d) => (
                <tr key={d.detectionId}>
                  <td className="py-2 pr-4 text-slate-200">{d.detectionId}</td>
                  <td className="py-2 pr-4 text-cyan-400">#{d.trackId}</td>
                  <td className="py-2 pr-4 text-right text-slate-300">{d.meanErrorM.toFixed(2)} m</td>
                  <td className="py-2 text-right text-amber-300">±{d.uncertaintyRadiusM.toFixed(2)} m</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 2. Priority-Weight Sensitivity & CAP 1.2 XML Export */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-[#0B0F17] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-cyan-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Priority-Weight Sensitivity
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setWeights({ ...PRIORITY_WEIGHTS })}
              className="px-2.5 py-1 rounded border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
            >
              Reset Defaults
            </button>
          </div>

          <div className="space-y-3 text-xs">
            {(
              [
                ['peopleCount', 'UAV People Count'],
                ['damageSeverity', 'Building Damage Severity'],
                ['populationExposure', 'Population Exposure'],
                ['accessCut', 'Access Road Severed'],
                ['facilityDistance', 'Distance to Hospital'],
              ] as [keyof PriorityWeights, string][]
            ).map(([key, label]) => (
              <label key={key} className="block">
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>{label}</span>
                  <span className="font-mono tabular-nums text-cyan-400">
                    {weights[key].toFixed(2)} (norm {((weights[key] / Math.max(0.01, totalWeight)) * 100).toFixed(0)}%)
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.6}
                  step={0.05}
                  value={weights[key]}
                  onChange={(e) =>
                    setWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                  }
                  className="w-full accent-cyan-500"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800 font-mono tabular-nums text-xs">
            <div className="p-2.5 rounded bg-[#0F141E] border border-slate-800">
              <div className="text-slate-400">Rank Stability</div>
              <div className="text-base font-semibold text-emerald-400 mt-0.5">
                {sensitivity.rankStabilityPct}%
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#0F141E] border border-slate-800">
              <div className="text-slate-400">Spearman ρ</div>
              <div className="text-base font-semibold text-cyan-400 mt-0.5">
                {sensitivity.spearmanCorrelation.toFixed(2)}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bg-[#0B0F17] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Live Re-Ranked Zones & CAP 1.2 XML Export
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Sliders re-rank impacted zones live; download OASIS CAP 1.2 XML alert feeds per zone
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {sensitivity.zones.map((z) => {
              const delta = z.baselineRank - z.priorityRank;
              return (
                <div
                  key={z.zoneId}
                  className="p-3.5 rounded border border-slate-800 bg-[#0F141E] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-100">
                        Rank #{z.priorityRank} · {z.zoneId}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-cyan-400">
                        Score {z.priorityScore.toFixed(3)}
                      </span>
                      <span
                        className={`text-[11px] font-mono ${
                          delta === 0
                            ? 'text-slate-400'
                            : delta > 0
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                        }`}
                      >
                        {delta === 0 ? '(Rank Unchanged)' : delta > 0 ? `(▲ +${delta})` : `(▼ ${delta})`}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      {z.peopleDetected} people · {z.buildingsDamaged} bldgs damaged · {z.accessCut ? 'Access cut' : 'Road open'}
                    </p>
                  </div>

                  <a
                    href={buildCapUrl(z)}
                    download={`cap-${z.zoneId.toLowerCase().replace(/\s+/g, '-')}.xml`}
                    className="px-3 py-1.5 rounded border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-300 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CAP 1.2 XML
                  </a>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Responsible AI, Governance, Licenses & Limitations */}
      <section className="bg-[#0B0F17] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <h2 className="text-base font-semibold text-slate-100">
            Responsible AI, Governance & Dataset Provenance
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded border border-slate-800 bg-[#0F141E] space-y-2">
            <div className="font-semibold text-slate-100">Human-in-the-Loop Dispatch</div>
            <p className="text-slate-400 leading-relaxed">
              Recommendations are advisory only. An emergency operations officer must review coordinates and confirm dispatch before tasking boats or helicopters.
            </p>
            <label className="flex items-center gap-2 pt-1 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={requireHumanConfirmation}
                onChange={(e) => onToggleHumanConfirmation(e.target.checked)}
                className="accent-emerald-500 rounded"
              />
              Require human confirmation before dispatch
            </label>
          </div>

          <div className="p-4 rounded border border-slate-800 bg-[#0F141E] space-y-1.5">
            <div className="font-semibold text-slate-100">Data & Model Licenses</div>
            <ul className="text-slate-400 space-y-1 list-disc list-inside">
              <li>OpenStreetMap roads & facilities: ODbL 1.0</li>
              <li>Copernicus Sentinel-1 SAR / S2 Optical: Open ESA</li>
              <li>VisDrone aerial training benchmark: Academic</li>
              <li>xBD building damage schema: CC BY-NC-SA 4.0</li>
            </ul>
          </div>

          <div className="p-4 rounded border border-slate-800 bg-[#0F141E] space-y-1.5">
            <div className="font-semibold text-slate-100">Known Operational Limitations</div>
            <ul className="text-slate-400 space-y-1 list-disc list-inside">
              <li>Flat-earth AGL intersection degrades over steep terrain without DEM.</li>
              <li>Cloud cover blocks optical imagery (SAR fallback active).</li>
              <li>Demo phone numbers, team GPS, and SITREPs fall back cleanly offline.</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
