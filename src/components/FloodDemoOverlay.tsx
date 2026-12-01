import React, { useEffect, useMemo, useState } from 'react';
import L, { type LatLngBoundsExpression } from 'leaflet';
import {
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from 'react-leaflet';
import {
  AlertTriangle,
  FileText,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  FLOOD_REGION_PRESETS,
  TAMIL_NADU_BOUNDS,
  generateFloodTimelineFrame,
  type FloodRegionId,
} from '../engine/floodDemoEngine';
import {
  computeBearingDeg,
  interpolatePolyline,
  type MissionSimulation,
  type RescueTeamState,
} from '../engine/missionEngine';

interface FloodDemoOverlayProps {
  open: boolean;
  simulation: MissionSimulation;
  rescueTeams: RescueTeamState[];
  onClose: () => void;
  onSyncRescueLinkEvent?: (teamId: string, msg: string) => void;
}

const DemoMapCamera: React.FC<{ regionId: FloodRegionId }> = ({ regionId }) => {
  const map = useMap();

  useEffect(() => {
    map.fitBounds(TAMIL_NADU_BOUNDS, { padding: [20, 20], animate: false });
    const timer = window.setTimeout(() => {
      const [minLon, minLat, maxLon, maxLat] = FLOOD_REGION_PRESETS[regionId].bounds4326;
      map.flyToBounds(
        [
          [minLat, minLon],
          [maxLat, maxLon],
        ],
        { padding: [28, 28], duration: 1.1 },
      );
    }, 350);
    return () => window.clearTimeout(timer);
  }, [map, regionId]);

  return null;
};

function makeDemoTeamIcon(team: RescueTeamState): L.DivIcon {
  const color = team.unitType === 'helicopter' ? '#22d3ee' : '#38bdf8';
  return L.divIcon({
    className: 'demo-team-icon',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%)">
      <div style="width:16px;height:16px;border-radius:9999px;background:#070A10;border:2px solid ${color};display:flex;align-items:center;justify-content:center;color:${color};font-size:9px;font-weight:700;">${team.unitType === 'helicopter' ? 'H' : 'B'}</div>
      <span style="margin-top:1px;background:#070A10;border:1px solid ${color};color:#fff;font-size:9px;padding:0 3px;border-radius:2px;font-family:'IBM Plex Mono',monospace;white-space:nowrap;">${team.callsign}</span>
    </div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

export const FloodDemoOverlay: React.FC<FloodDemoOverlayProps> = ({
  open,
  simulation,
  rescueTeams,
  onClose,
  onSyncRescueLinkEvent,
}) => {
  const [regionId, setRegionId] = useState<FloodRegionId>('chennai_velachery');
  const [simHour, setSimHour] = useState<number>(6);
  const [playing, setPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);

  const [sitrepLoading, setSitrepLoading] = useState(false);
  const [sitrepData, setSitrepData] = useState<{
    english: string;
    tamil: string;
    source: string;
  } | null>(null);

  useEffect(() => {
    if (!open || !playing) return;
    const intervalMs = Math.round(1200 / speed);
    const timer = window.setInterval(() => {
      setSimHour((prev) => (prev >= 24 ? 0 : prev + 1));
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [open, playing, speed]);

  const preset = FLOOD_REGION_PRESETS[regionId];

  const frame = useMemo(
    () =>
      generateFloodTimelineFrame(regionId, simHour, {
        pipelinePolygons:
          simulation.dataOrigin === 'pipeline_output' ? simulation.floodPolygons : undefined,
        baseZones: simulation.zones,
        baseAssignments: simulation.assignments,
        baseBuildingsCount: simulation.buildings.length,
        baseRoadsCount: simulation.roads.length,
        baseHospitals: simulation.facilities.filter((f) => f.facilityType === 'hospital').length,
        baseShelters: simulation.facilities.filter((f) => f.facilityType === 'shelter').length,
      }),
    [regionId, simHour, simulation],
  );

  // Auto-dispatched boats and helicopters animated proportionally to T+0..T+24h
  const demoTeams = useMemo(() => {
    const active = rescueTeams.filter((t) => t.unitType === 'boat' || t.unitType === 'helicopter').slice(0, 4);
    const [cLon, cLat] = preset.center;
    const progress = Math.min(1, simHour / 10);

    return active.map((team, idx) => {
      const start: [number, number] = [
        cLon + (idx % 2 === 0 ? -0.018 : 0.019),
        cLat + (idx < 2 ? -0.014 : 0.015),
      ];
      const target: [number, number] = [
        cLon + (idx - 1.5) * 0.0035,
        cLat + (idx % 2 === 0 ? 0.002 : -0.0025),
      ];
      const cur = interpolatePolyline([start, target], progress);
      return {
        ...team,
        baseCoords: start,
        targetCoords: target,
        currentCoords: cur,
        headingDeg: computeBearingDeg(start, target),
        status: (progress >= 0.95 ? 'On scene' : progress > 0.05 ? 'En route' : 'Dispatched') as RescueTeamState['status'],
        routeCoords: [start, target] as [number, number][],
      };
    });
  }, [rescueTeams, preset.center, simHour]);

  const [demoRescueMessages, setDemoRescueMessages] = useState<{ time: string; callsign: string; text: string }[]>([]);

  useEffect(() => {
    if (!open || demoTeams.length === 0) return;
    if (simHour === 0) {
      setDemoRescueMessages([]);
      return;
    }
    if (simHour === 3 || simHour === 6 || simHour === 12 || simHour === 18) {
      const lead = demoTeams[simHour % demoTeams.length];
      const msg = `[T+${simHour}h · ${preset.label}] ${lead.callsign} ${lead.status.toLowerCase()} — ${frame.severity} flood response active.`;
      setDemoRescueMessages((prev) => {
        if (prev.some((m) => m.text === msg)) return prev;
        return [{ time: `T+${String(simHour).padStart(2, '0')}h`, callsign: lead.callsign, text: msg }, ...prev].slice(0, 6);
      });
      onSyncRescueLinkEvent?.(lead.teamId, msg);
    }
  }, [open, simHour, preset.label, frame.severity, demoTeams, onSyncRescueLinkEvent]);

  if (!open) return null;

  const handleGenerateSituationReport = async () => {
    setSitrepLoading(true);
    try {
      const topZone = simulation.zones[0];
      const res = await fetch('/api/situation-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          regionName: `${preset.label}, Tamil Nadu`,
          hazardType: 'flood',
          severity: frame.severity,
          simHour: frame.hour,
          affectedAreaKm2: frame.affectedAreaKm2,
          affectedPopulation: frame.affectedPopulation,
          buildingsFlooded: frame.buildingsFlooded,
          buildingsDamaged: frame.buildingsDamaged,
          roadsBlocked: frame.roadsBlocked,
          operationalHospitals: frame.operationalHospitals,
          operationalShelters: frame.operationalShelters,
          topZoneText: topZone
            ? `${topZone.zoneId} Rank #${topZone.priorityRank} (Score ${topZone.priorityScore.toFixed(2)})`
            : 'Zone 1 Rank #1',
          activeTeamsSummary: demoTeams.map((t) => `${t.callsign} (${t.status})`).join(', '),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setSitrepData({
        english: json.english || '',
        tamil: json.tamil || '',
        source: json.source || 'deterministic_offline_fallback',
      });
    } catch {
      setSitrepData({
        english: `SITUATION REPORT (T+${frame.hour}h) — ${preset.label.toUpperCase()}\nSeverity: ${frame.severity} | Affected Area: ${frame.affectedAreaKm2.toFixed(2)} km² | Exposed Pop: ${frame.affectedPopulation}\nBuildings Flooded/Damaged: ${frame.buildingsFlooded}/${frame.buildingsDamaged} | Blocked Roads: ${frame.roadsBlocked}\nActive Teams: ${demoTeams.map((t) => `${t.callsign} (${t.status})`).join(', ')}`,
        tamil: `நிலைமை அறிக்கை (T+${frame.hour} மணி) — ${preset.label}\nதீவிரம்: ${frame.severity} | பாதிப்பு: ${frame.affectedAreaKm2.toFixed(2)} ச.கி.மீ | மக்கள்: ${frame.affectedPopulation}\nபாதிக்கப்பட்ட கட்டிடங்கள்: ${frame.buildingsFlooded}/${frame.buildingsDamaged} | தடைபட்ட சாலைகள்: ${frame.roadsBlocked}`,
        source: 'deterministic_offline_fallback',
      });
    } finally {
      setSitrepLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Emergency Command View — Flood Demo"
      className="fixed inset-0 z-50 bg-[#07090E] text-slate-100 flex flex-col overflow-hidden"
    >
      {/* Top Emergency Command Bar */}
      <div className="px-4 py-3 border-b border-slate-800 bg-[#0B0F17] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-white">
              Emergency Command View — {preset.incidentName}
            </h2>
          </div>
          <span className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-amber-300 text-[10px] font-mono font-semibold">
            SIMULATED DEMONSTRATION DATA
          </span>
          <span
            className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${
              frame.severity === 'CRITICAL'
                ? 'border-red-500/50 bg-red-500/20 text-red-300'
                : frame.severity === 'HIGH'
                  ? 'border-orange-500/50 bg-orange-500/20 text-orange-300'
                  : 'border-yellow-500/50 bg-yellow-500/20 text-yellow-300'
            }`}
          >
            {frame.severity} · T+{String(frame.hour).padStart(2, '0')}h
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select flood demo region"
            value={regionId}
            onChange={(e) => {
              setRegionId(e.target.value as FloodRegionId);
              setSitrepData(null);
            }}
            className="px-2.5 py-1.5 rounded border border-slate-700 bg-[#070A10] text-xs text-slate-100"
          >
            <option value="chennai_velachery">Chennai Velachery</option>
            <option value="thoothukudi">Thoothukudi</option>
            <option value="cuddalore">Cuddalore</option>
          </select>

          <button
            type="button"
            onClick={handleGenerateSituationReport}
            disabled={sitrepLoading}
            className="px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            {sitrepLoading ? 'Generating...' : 'Situation Report'}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded border border-slate-700 bg-[#0F141E] hover:bg-slate-800 text-xs font-medium text-slate-200 flex items-center gap-1.5"
          >
            <X className="w-3.5 h-3.5" />
            Exit Demo
          </button>
        </div>
      </div>

      {/* Main Split: Map + Timeline (left) | Emergency Information Panel (right) */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-y-auto lg:overflow-hidden">
        {/* Map & Timeline */}
        <div className="lg:col-span-7 flex flex-col border-b lg:border-b-0 lg:border-r border-slate-800 min-h-[360px]">
          <div className="flex-1 relative min-h-[300px]">
            <MapContainer
              bounds={TAMIL_NADU_BOUNDS as LatLngBoundsExpression}
              zoomControl={false}
              className="w-full h-full z-0"
            >
              <DemoMapCamera regionId={regionId} />
              <TileLayer
                className="gis-dark-street-tiles"
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &middot; Dark theme &copy; CARTO'
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              />

              {frame.floodPolygons.map((ring, idx) => (
                <Polygon
                  key={`demo-flood-${idx}`}
                  positions={ring.map(([lon, lat]): [number, number] => [lat, lon])}
                  pathOptions={{
                    color: '#38bdf8',
                    weight: 2,
                    fillColor: '#0ea5e9',
                    fillOpacity: 0.35,
                  }}
                />
              ))}

              {demoTeams.map((team) => (
                <React.Fragment key={team.teamId}>
                  <Polyline
                    positions={team.routeCoords.map(([lon, lat]): [number, number] => [lat, lon])}
                    pathOptions={{
                      color: team.unitType === 'helicopter' ? '#22d3ee' : '#38bdf8',
                      weight: 2,
                      dashArray: '5 4',
                    }}
                  />
                  <Marker
                    position={[team.currentCoords[1], team.currentCoords[0]]}
                    icon={makeDemoTeamIcon(team)}
                  >
                    <Popup>
                      <div className="font-semibold">{team.callsign}</div>
                      <div className="text-xs font-mono">
                        {team.status} · Heading {team.headingDeg}°
                      </div>
                    </Popup>
                  </Marker>
                </React.Fragment>
              ))}
            </MapContainer>
          </div>

          {/* T+0 to T+24h Timeline Controls */}
          <div className="p-3 border-t border-slate-800 bg-[#0B0F17] flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1"
            >
              {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {playing ? 'Pause' : 'Play'}
            </button>

            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setSimHour(0);
              }}
              className="px-2.5 py-1.5 rounded border border-slate-700 bg-[#0F141E] text-xs text-slate-200 flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>

            <div className="flex items-center gap-1 text-xs">
              {([1, 2, 4] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSpeed(sp)}
                  className={`px-2 py-1 rounded font-mono ${
                    speed === sp
                      ? 'bg-cyan-500/20 border border-cyan-500/50 text-cyan-300'
                      : 'border border-slate-800 text-slate-400'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>

            <div className="flex-1 min-w-[180px] flex items-center gap-2">
              <span className="text-xs font-mono text-slate-400">T+0</span>
              <input
                type="range"
                min={0}
                max={24}
                value={simHour}
                aria-label="Flood simulation timeline hour"
                onChange={(e) => {
                  setPlaying(false);
                  setSimHour(Number(e.target.value));
                }}
                className="flex-1 accent-cyan-500"
              />
              <span className="text-xs font-mono tabular-nums text-cyan-300 w-12 text-right">
                T+{simHour}h
              </span>
            </div>
          </div>
        </div>

        {/* Emergency Information Panel */}
        <div className="lg:col-span-5 overflow-y-auto p-4 space-y-4 bg-[#080B12]">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-2.5 rounded border border-slate-800 bg-[#0F141E]">
              <div className="text-slate-400">Affected Area</div>
              <div className="font-mono text-sm font-semibold tabular-nums text-sky-400 mt-0.5">
                {frame.affectedAreaKm2.toFixed(2)} km²
              </div>
            </div>
            <div className="p-2.5 rounded border border-slate-800 bg-[#0F141E]">
              <div className="text-slate-400">Affected Pop</div>
              <div className="font-mono text-sm font-semibold tabular-nums text-amber-400 mt-0.5">
                {frame.affectedPopulation.toLocaleString()}
              </div>
            </div>
            <div className="p-2.5 rounded border border-slate-800 bg-[#0F141E]">
              <div className="text-slate-400">Rainfall / River</div>
              <div className="font-mono text-sm font-semibold tabular-nums text-cyan-300 mt-0.5">
                {frame.rainfallMmHr} mm/h · {frame.riverLevelM}m
              </div>
            </div>
            <div className="p-2.5 rounded border border-slate-800 bg-[#0F141E]">
              <div className="text-slate-400">Buildings Flooded / Dmg</div>
              <div className="font-mono text-sm font-semibold tabular-nums text-orange-400 mt-0.5">
                {frame.buildingsFlooded} / {frame.buildingsDamaged}
              </div>
            </div>
            <div className="p-2.5 rounded border border-slate-800 bg-[#0F141E]">
              <div className="text-slate-400">Roads Blocked</div>
              <div className="font-mono text-sm font-semibold tabular-nums text-red-400 mt-0.5">
                {frame.roadsBlocked}
              </div>
            </div>
            <div className="p-2.5 rounded border border-slate-800 bg-[#0F141E]">
              <div className="text-slate-400">Hosp / Shelters</div>
              <div className="font-mono text-sm font-semibold tabular-nums text-emerald-400 mt-0.5">
                {frame.operationalHospitals} / {frame.operationalShelters} open
              </div>
            </div>
          </div>

          <div className="text-[11px] font-mono text-slate-400 flex justify-between border-y border-slate-800 py-2">
            <span>Start: 2026-11-30 06:00 IST</span>
            <span>Gauge Danger Mark: {frame.dangerLevelM} m · Cum Rain {frame.cumulativeRainfallMm} mm</span>
          </div>

          {/* Bilingual Situation Report Drawer */}
          {sitrepData && (
            <div className="p-3.5 rounded border border-cyan-500/40 bg-[#0B1320] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-cyan-300">Bilingual Situation Report (EN + TA)</span>
                <span className="font-mono text-[10px] text-slate-400">{sitrepData.source}</span>
              </div>
              <pre className="whitespace-pre-wrap text-[11px] text-slate-200 font-sans leading-relaxed bg-[#070A10] p-2.5 rounded border border-slate-800">
                {sitrepData.english}
              </pre>
              <pre lang="ta" className="whitespace-pre-wrap text-[11px] text-amber-100 font-tamil leading-relaxed bg-[#070A10] p-2.5 rounded border border-slate-800">
                {sitrepData.tamil}
              </pre>
            </div>
          )}

          {/* CAP-style Alert Feed */}
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              CAP Alert Feed
            </h3>
            {frame.capAlerts.map((a) => (
              <div key={a.id} className="p-2.5 rounded border border-slate-800 bg-[#0F141E] text-xs">
                <div className="flex items-center justify-between font-mono text-[10px] text-amber-300">
                  <span>{a.id} · {a.severity.toUpperCase()}</span>
                  <span>{a.issuedAt}</span>
                </div>
                <div className="text-slate-100 font-medium mt-0.5">{a.headline}</div>
                <div className="text-[11px] text-slate-400">{a.areaDesc}</div>
              </div>
            ))}
          </div>

          {/* Ranked Priority Zones & Recommended Routes */}
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-200">
              Ranked Priority Zones & Auto-Dispatched Routes
            </h3>
            {simulation.zones.map((z) => (
              <div key={z.zoneId} className="p-2.5 rounded border border-slate-800 bg-[#0F141E] text-[11px] space-y-1">
                <div className="flex justify-between font-semibold text-slate-100">
                  <span>Rank #{z.priorityRank} · {z.zoneId}</span>
                  <span className="font-mono text-cyan-400">Score {z.priorityScore.toFixed(2)}</span>
                </div>
                <div className="text-slate-400">{z.evidenceExplanation}</div>
              </div>
            ))}
            {demoTeams.map((t) => (
              <div key={t.teamId} className="px-2.5 py-1.5 rounded border border-slate-800/80 bg-[#0B0F17] text-[11px] flex justify-between font-mono">
                <span className="text-cyan-300">{t.callsign} ({t.unitType})</span>
                <span className="text-emerald-400">{t.status} · Hdg {t.headingDeg}°</span>
              </div>
            ))}
          </div>

          {/* Live Event Log */}
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-200">Live Event Log</h3>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {frame.eventLog.map((ev, idx) => (
                <div key={idx} className="p-2 rounded border border-slate-800 bg-[#0B0F17] text-[11px]">
                  <span className="font-mono text-cyan-400 mr-2">{ev.timeLabel}</span>
                  <span className="text-slate-300">{ev.message}</span>
                </div>
              ))}
            </div>
          </div>

          {/* RescueLink Live Sync Feed */}
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-200">RescueLink Live Radio Sync</h3>
            <div className="space-y-1.5">
              {demoRescueMessages.length === 0 ? (
                <div className="p-2 rounded border border-slate-800 bg-[#0B0F17] text-[11px] text-slate-400">
                  Awaiting T+03h automated RescueLink telemetry bursts...
                </div>
              ) : (
                demoRescueMessages.map((m, i) => (
                  <div key={i} className="p-2 rounded border border-cyan-900/40 bg-[#0B111C] text-[11px]">
                    <span className="font-mono text-emerald-400 mr-2">{m.callsign}</span>
                    <span className="text-slate-200">{m.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
