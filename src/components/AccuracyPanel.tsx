import React, { useMemo, useState } from 'react';
import {
  georeferencePixel,
  type GcpEvaluationSummary,
  type MissionSimulation,
} from '../engine/missionEngine';

interface AccuracyPanelProps {
  gcpEval: GcpEvaluationSummary;
  simulation: MissionSimulation;
}

export const AccuracyPanel: React.FC<AccuracyPanelProps> = ({ gcpEval, simulation }) => {
  const [pixelU, setPixelU] = useState(960);
  const [pixelV, setPixelV] = useState(540);
  const [altitudeM, setAltitudeM] = useState(75);
  const [yawDeg, setYawDeg] = useState(45);
  const [pitchDeg, setPitchDeg] = useState(-60);
  const [rollDeg, setRollDeg] = useState(0);

  const liveProjection = useMemo(() => {
    try {
      return {
        ok: true as const,
        ...georeferencePixel({
          u: pixelU,
          v: pixelV,
          uavLat: 13.05,
          uavLon: 80.26,
          altitudeAglM: altitudeM,
          yawDeg,
          pitchDeg,
          rollDeg,
        }),
      };
    } catch (err) {
      return { ok: false as const, error: (err as Error).message };
    }
  }, [pixelU, pixelV, altitudeM, yawDeg, pitchDeg, rollDeg]);

  const maxChartY = Math.max(12, gcpEval.maxErrorM * 1.2);

  return (
    <div className="space-y-6">
      {/* GCP Error Metrics + Plot */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-[#0B0F17] border border-slate-800 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  GCP Georeferencing Error vs. 10.0 m Target
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Computed directly from sample_data/ground_control_points.csv via K⁻¹ + NED rotation
                </p>
              </div>
              <span
                className={`text-xs font-mono font-semibold px-2.5 py-1 rounded border ${
                  gcpEval.passed
                    ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
                    : 'text-red-400 border-red-500/40 bg-red-500/10'
                }`}
              >
                {gcpEval.passed ? 'PASS <= 10.0 m' : 'FAIL > 10.0 m'}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-3 mb-5">
              <div className="border border-slate-800 rounded p-3 bg-[#0F141E]">
                <div className="text-xs text-slate-400">Mean Error</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-cyan-400 mt-1">
                  {gcpEval.meanErrorM.toFixed(2)} m
                </div>
              </div>
              <div className="border border-slate-800 rounded p-3 bg-[#0F141E]">
                <div className="text-xs text-slate-400">Median</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-slate-100 mt-1">
                  {gcpEval.medianErrorM.toFixed(2)} m
                </div>
              </div>
              <div className="border border-slate-800 rounded p-3 bg-[#0F141E]">
                <div className="text-xs text-slate-400">RMSE</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-slate-100 mt-1">
                  {gcpEval.rmseM.toFixed(2)} m
                </div>
              </div>
              <div className="border border-slate-800 rounded p-3 bg-[#0F141E]">
                <div className="text-xs text-slate-400">CEP90</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-slate-100 mt-1">
                  {gcpEval.cep90M.toFixed(2)} m
                </div>
              </div>
            </div>
          </div>

          {/* SVG Bar Chart with 10m pass/fail threshold line */}
          <svg viewBox="0 0 600 220" className="w-full h-48 bg-[#070A10] border border-slate-800 rounded">
            {[0, 5, 10].map((tick) => {
              const y = 185 - (tick / maxChartY) * 155;
              return (
                <g key={tick}>
                  <line x1={42} y1={y} x2={580} y2={y} stroke="#1e293b" strokeWidth={1} />
                  <text x={36} y={y + 4} textAnchor="end" fill="#64748b" fontSize="10" fontFamily="IBM Plex Mono">
                    {tick}m
                  </text>
                </g>
              );
            })}
            {/* 10m target line */}
            {(() => {
              const targetY = 185 - (gcpEval.targetM / maxChartY) * 155;
              const meanY = 185 - (gcpEval.meanErrorM / maxChartY) * 155;
              return (
                <>
                  <line x1={42} y1={targetY} x2={580} y2={targetY} stroke="#ef4444" strokeWidth={1.8} strokeDasharray="6 4" />
                  <text x={576} y={targetY - 5} textAnchor="end" fill="#f87171" fontSize="10" fontFamily="IBM Plex Mono">
                    Target 10.0m
                  </text>
                  <line x1={42} y1={meanY} x2={580} y2={meanY} stroke="#06b6d4" strokeWidth={1.4} strokeDasharray="4 3" />
                  <text x={576} y={meanY - 5} textAnchor="end" fill="#22d3ee" fontSize="9.5" fontFamily="IBM Plex Mono">
                    Mean {gcpEval.meanErrorM.toFixed(2)}m
                  </text>
                </>
              );
            })()}
            {gcpEval.rows.map((r, i) => {
              const barW = Math.min(44, 430 / Math.max(1, gcpEval.rows.length) - 10);
              const x = 58 + i * (445 / Math.max(1, gcpEval.rows.length));
              const h = (r.errorM / maxChartY) * 155;
              const y = 185 - h;
              const fill = r.errorM <= gcpEval.targetM ? '#10b981' : '#ef4444';
              return (
                <g key={r.gcpId}>
                  <rect x={x} y={y} width={barW} height={h} fill={fill} rx={2} opacity={0.9} />
                  <text
                    x={x + barW / 2}
                    y={h >= 18 ? y + 14 : y - 5}
                    textAnchor="middle"
                    fill={h >= 18 ? '#042f2e' : '#e2e8f0'}
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="IBM Plex Mono"
                  >
                    {r.errorM.toFixed(1)}
                  </text>
                  <text x={x + barW / 2} y={204} textAnchor="middle" fill="#94a3b8" fontSize="9.5" fontFamily="IBM Plex Mono">
                    {r.gcpId}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Interactive Pinhole + NED Math Explorer */}
        <div className="lg:col-span-5 bg-[#0B0F17] border border-slate-800 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Interactive Georeferencing Ray Explorer</h2>
            <p className="text-xs text-slate-400 mt-0.5 mb-4">
              Adjust pixel coordinates and UAV attitude to inspect K⁻¹ → NED → WGS84 projection
            </p>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="block">
                <span className="text-slate-400">Pixel U ({pixelU} px)</span>
                <input
                  type="range"
                  min={0}
                  max={1920}
                  value={pixelU}
                  onChange={(e) => setPixelU(Number(e.target.value))}
                  className="w-full accent-cyan-500 mt-1"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Pixel V ({pixelV} px)</span>
                <input
                  type="range"
                  min={0}
                  max={1080}
                  value={pixelV}
                  onChange={(e) => setPixelV(Number(e.target.value))}
                  className="w-full accent-cyan-500 mt-1"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Altitude AGL ({altitudeM} m)</span>
                <input
                  type="range"
                  min={20}
                  max={150}
                  value={altitudeM}
                  onChange={(e) => setAltitudeM(Number(e.target.value))}
                  className="w-full accent-cyan-500 mt-1"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Heading Yaw ({yawDeg}°)</span>
                <input
                  type="range"
                  min={0}
                  max={359}
                  value={yawDeg}
                  onChange={(e) => setYawDeg(Number(e.target.value))}
                  className="w-full accent-cyan-500 mt-1"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Gimbal Pitch ({pitchDeg}°)</span>
                <input
                  type="range"
                  min={-90}
                  max={-10}
                  value={pitchDeg}
                  onChange={(e) => setPitchDeg(Number(e.target.value))}
                  className="w-full accent-cyan-500 mt-1"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Roll ({rollDeg}°)</span>
                <input
                  type="range"
                  min={-25}
                  max={25}
                  value={rollDeg}
                  onChange={(e) => setRollDeg(Number(e.target.value))}
                  className="w-full accent-cyan-500 mt-1"
                />
              </label>
            </div>
          </div>

          <div className="mt-4 border border-slate-800 rounded bg-[#0F141E] p-3.5 font-mono text-xs tabular-nums space-y-1.5">
            <div className="text-slate-400">UAV Reference: 13.05000°N, 80.26000°E</div>
            {liveProjection.ok ? (
              <>
                <div className="flex justify-between text-slate-200">
                  <span>NED Ground Offset:</span>
                  <span>
                    {liveProjection.northM >= 0 ? '+' : ''}
                    {liveProjection.northM} m N, {liveProjection.eastM >= 0 ? '+' : ''}
                    {liveProjection.eastM} m E
                  </span>
                </div>
                <div className="flex justify-between text-slate-200">
                  <span>Slant Range:</span>
                  <span>{liveProjection.slantRangeM} m</span>
                </div>
                <div className="flex justify-between text-cyan-400 font-semibold pt-1 border-t border-slate-800">
                  <span>Projected Target:</span>
                  <span>
                    {liveProjection.lat.toFixed(6)}°N, {liveProjection.lon.toFixed(6)}°E
                  </span>
                </div>
              </>
            ) : (
              <div className="text-amber-400">{liveProjection.error}</div>
            )}
          </div>
        </div>
      </div>

      {/* Edge Runtime Benchmark Table */}
      <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-5">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Edge Inference Benchmark Profile (YOLOv8-nano)</h2>
            <p className="text-xs text-slate-400">Reference runtime comparison from src/benchmark.py</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 pr-4 font-medium">Backend</th>
                <th className="py-2.5 pr-4 font-medium">Target Device</th>
                <th className="py-2.5 pr-4 font-medium text-right">Resolution</th>
                <th className="py-2.5 pr-4 font-medium text-right">Throughput (FPS)</th>
                <th className="py-2.5 pr-4 font-medium text-right">Mean Latency</th>
                <th className="py-2.5 pr-4 font-medium text-right">P95 Latency</th>
                <th className="py-2.5 font-medium text-right">RSS Memory</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {simulation.edgeBenchmarks.map((b) => (
                <tr key={b.backend} className="hover:bg-slate-800/30">
                  <td className="py-2.5 pr-4 font-sans font-medium text-slate-100">{b.backend}</td>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">{b.device}</td>
                  <td className="py-2.5 pr-4 text-right text-slate-300">{b.imgSize}px</td>
                  <td className="py-2.5 pr-4 text-right text-cyan-400 font-semibold">{b.fps.toFixed(1)}</td>
                  <td className="py-2.5 pr-4 text-right text-slate-200">{b.meanLatencyMs.toFixed(1)} ms</td>
                  <td className="py-2.5 pr-4 text-right text-slate-300">{b.p95LatencyMs.toFixed(1)} ms</td>
                  <td className="py-2.5 text-right text-slate-300">{b.rssMemoryMb.toFixed(1)} MB</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
