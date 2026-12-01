import React, { useMemo, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { MissionSimulation } from '../engine/missionEngine';

export interface MapLayerState {
  flood: boolean;
  buildings: boolean;
  roads: boolean;
  facilities: boolean;
  zones: boolean;
  detections: boolean;
  routes: boolean;
}

interface TacticalMapProps {
  simulation: MissionSimulation;
  layers: MapLayerState;
  selectedZoneId: string | null;
  onSelectZone: (zoneId: string) => void;
}

interface HoverInfo {
  title: string;
  detail: string;
  x: number;
  y: number;
}

const SVG_W = 860;
const SVG_H = 540;
const PAD = 32;

export const TacticalMap: React.FC<TacticalMapProps> = ({
  simulation,
  layers,
  selectedZoneId,
  onSelectZone,
}) => {
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [cursorCoords, setCursorCoords] = useState<[number, number] | null>(null);

  const [minLon, minLat, maxLon, maxLat] = simulation.aoiBounds;

  const project = useMemo(() => {
    const spanLon = maxLon - minLon;
    const spanLat = maxLat - minLat;
    const innerW = SVG_W - PAD * 2;
    const innerH = SVG_H - PAD * 2;
    return (lon: number, lat: number): [number, number] => {
      const x = PAD + ((lon - minLon) / spanLon) * innerW;
      const y = PAD + ((maxLat - lat) / spanLat) * innerH;
      return [x, y];
    };
  }, [minLon, minLat, maxLon, maxLat]);

  const unproject = (clientX: number, clientY: number, rect: DOMRect): [number, number] => {
    const svgX = ((clientX - rect.left) / rect.width) * SVG_W;
    const svgY = ((clientY - rect.top) / rect.height) * SVG_H;
    const innerW = SVG_W - PAD * 2;
    const innerH = SVG_H - PAD * 2;
    const lon = minLon + ((svgX - PAD) / innerW) * (maxLon - minLon);
    const lat = maxLat - ((svgY - PAD) / innerH) * (maxLat - minLat);
    return [lon, lat];
  };

  const toPointsAttr = (coords: [number, number][]) =>
    coords
      .map((c) => {
        const [x, y] = project(c[0], c[1]);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const dmgFill: Record<string, string> = {
    no_damage: '#10b981',
    minor: '#eab308',
    major: '#f97316',
    destroyed: '#ef4444',
  };

  const viewBox = useMemo(() => {
    const w = SVG_W / zoom;
    const h = SVG_H / zoom;
    const x = (SVG_W - w) / 2;
    const y = (SVG_H - h) / 2;
    return `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`;
  }, [zoom]);

  const gridLons = [80.248, 80.254, 80.26, 80.266, 80.272];
  const gridLats = [13.038, 13.044, 13.05, 13.056, 13.062];

  return (
    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg overflow-hidden flex flex-col">
      <div className="flex items-start sm:items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 bg-[#0F141E]">
        <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-slate-100">Tactical Geospatial Situation Map</h2>
          <span className="text-[11px] sm:text-xs font-mono tabular-nums text-slate-400 truncate">
            EPSG:4326 · AOI [80.245°E–80.275°E, 13.035°N–13.065°N]
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {cursorCoords && (
            <span className="hidden sm:inline text-xs font-mono tabular-nums text-cyan-400 mr-3">
              {cursorCoords[1].toFixed(5)}°N, {cursorCoords[0].toFixed(5)}°E
            </span>
          )}
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.25).toFixed(2))))}
            aria-label="Zoom in map"
            className="p-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
            aria-label="Zoom out map"
            className="p-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="Reset map zoom"
            className="p-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="relative w-full bg-[#070A10]">
        <svg
          data-testid="tactical-map-svg"
          viewBox={viewBox}
          className="w-full h-[380px] xl:h-[410px] cursor-crosshair select-none block"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setCursorCoords(unproject(e.clientX, e.clientY, rect));
          }}
          onMouseLeave={() => {
            setHover(null);
            setCursorCoords(null);
          }}
        >
          {/* Coordinate Graticule */}
          {gridLons.map((lon) => {
            const [gx] = project(lon, minLat);
            return (
              <g key={`lon-${lon}`}>
                <line x1={gx} y1={PAD} x2={gx} y2={SVG_H - PAD} stroke="#162032" strokeWidth={1} />
                <text x={gx} y={SVG_H - 12} textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="IBM Plex Mono">
                  {lon.toFixed(3)}°E
                </text>
              </g>
            );
          })}
          {gridLats.map((lat) => {
            const [, gy] = project(minLon, lat);
            return (
              <g key={`lat-${lat}`}>
                <line x1={PAD} y1={gy} x2={SVG_W - PAD} y2={gy} stroke="#162032" strokeWidth={1} />
                <text x={6} y={gy + 3} fill="#64748b" fontSize="10" fontFamily="IBM Plex Mono">
                  {lat.toFixed(3)}°N
                </text>
              </g>
            );
          })}

          {/* Flood Polygons (SAR / NDWI) */}
          {layers.flood &&
            simulation.floodPolygons.map((ring, idx) => (
              <polygon
                key={`flood-${idx}`}
                points={toPointsAttr(ring)}
                fill="rgba(14, 165, 233, 0.24)"
                stroke="#38bdf8"
                strokeWidth={1.5}
              />
            ))}

          {/* Priority Zones */}
          {layers.zones &&
            simulation.zones.map((z) => {
              const isSelected = selectedZoneId === z.zoneId;
              const stroke = z.priorityRank === 1 ? '#ef4444' : z.priorityRank === 2 ? '#f97316' : '#eab308';
              const [cx, cy] = project(z.centroid[0], z.centroid[1]);
              const topY = Math.min(...z.polygon.map((p) => project(p[0], p[1])[1]));
              const labelY = Math.max(PAD + 14, topY - 12);
              return (
                <g
                  key={z.zoneId}
                  className="cursor-pointer"
                  onClick={() => onSelectZone(z.zoneId)}
                  onMouseEnter={() =>
                    setHover({
                      title: `Priority ${z.priorityRank} · ${z.zoneId}`,
                      detail: `Score ${z.priorityScore.toFixed(2)} · ${z.peopleDetected} people · ${z.buildingsDamaged} buildings impacted`,
                      x: cx,
                      y: cy,
                    })
                  }
                >
                  <polygon
                    points={toPointsAttr(z.polygon)}
                    fill={isSelected ? 'rgba(239, 68, 68, 0.20)' : 'rgba(245, 158, 11, 0.10)'}
                    stroke={stroke}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                    strokeDasharray="6 4"
                  />
                  <rect x={cx - 36} y={labelY - 10} width={72} height={19} rx={3} fill="#0b1120" stroke={stroke} strokeWidth={1.2} />
                  <text
                    x={cx}
                    y={labelY + 3}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="10"
                    fontWeight="600"
                    fontFamily="IBM Plex Mono"
                  >
                    P{z.priorityRank} {z.zoneId}
                  </text>
                </g>
              );
            })}

          {/* Road Network */}
          {layers.roads &&
            simulation.roads.map((road) => (
              <polyline
                key={road.id}
                points={toPointsAttr(road.coords)}
                fill="none"
                stroke={road.blocked ? '#ef4444' : '#22c55e'}
                strokeWidth={road.blocked ? 3.5 : 2.2}
                strokeDasharray={road.blocked ? '6 4' : undefined}
                opacity={0.9}
                onMouseEnter={() => {
                  const mid = road.coords[Math.floor(road.coords.length / 2)];
                  const [mx, my] = project(mid[0], mid[1]);
                  setHover({
                    title: `${road.name} (${road.highway})`,
                    detail: `${road.status.replace('_', ' ')} · ${road.lengthM.toFixed(0)} m · ${road.reason}`,
                    x: mx,
                    y: my,
                  });
                }}
              />
            ))}

          {/* Response Team Routes */}
          {layers.routes &&
            simulation.assignments.map((asgn) => {
              const isWater = asgn.routeMode === 'amphibious_water_corridor';
              return (
                <g key={asgn.unitId}>
                  <polyline
                    points={toPointsAttr(asgn.routeCoords)}
                    fill="none"
                    stroke={isWater ? '#f59e0b' : '#06b6d4'}
                    strokeWidth={3}
                    strokeDasharray={isWater ? '4 4' : undefined}
                    opacity={0.95}
                  />
                  {(() => {
                    const [bx, by] = project(asgn.baseCoords[0], asgn.baseCoords[1]);
                    return (
                      <g
                        onMouseEnter={() =>
                          setHover({
                            title: `${asgn.unitId} (${asgn.unitType}) → ${asgn.targetZone}`,
                            detail: `From ${asgn.baseName} · ETA ${asgn.etaMin} min (${asgn.distanceKm} km)`,
                            x: bx,
                            y: by,
                          })
                        }
                      >
                        <rect x={bx - 5} y={by - 5} width={10} height={10} rx={2} fill="#a855f7" stroke="#fff" strokeWidth={1.2} />
                      </g>
                    );
                  })()}
                </g>
              );
            })}

          {/* Building Footprints */}
          {layers.buildings &&
            simulation.buildings.map((b) => {
              const [bx, by] = project(b.centroid[0], b.centroid[1]);
              return (
                <polygon
                  key={b.id}
                  points={toPointsAttr(b.ring)}
                  fill={dmgFill[b.damageClass] ?? '#64748b'}
                  stroke="#020617"
                  strokeWidth={1}
                  opacity={0.9}
                  onMouseEnter={() =>
                    setHover({
                      title: `${b.name} (${b.id})`,
                      detail: `Damage: ${b.damageClass} (score ${b.damageScore.toFixed(2)})${b.flooded ? ' · Flooded' : ''}`,
                      x: bx,
                      y: by,
                    })
                  }
                />
              );
            })}

          {/* Critical Facilities */}
          {layers.facilities &&
            simulation.facilities.map((fac) => {
              const [fx, fy] = project(fac.coords[0], fac.coords[1]);
              const col = fac.operational ? '#10b981' : '#ef4444';
              return (
                <g
                  key={fac.id}
                  onMouseEnter={() =>
                    setHover({
                      title: `${fac.name} (${fac.facilityType})`,
                      detail: `Status: ${fac.status}`,
                      x: fx,
                      y: fy,
                    })
                  }
                >
                  <polygon
                    points={`${fx},${fy - 7} ${fx + 7},${fy} ${fx},${fy + 7} ${fx - 7},${fy}`}
                    fill={col}
                    stroke="#020617"
                    strokeWidth={1.3}
                  />
                  <text
                    x={fac.name.includes('Riverbend') ? fx : fx + 10}
                    y={fac.name.includes('Riverbend') ? fy + 17 : fy + 3}
                    textAnchor={fac.name.includes('Riverbend') ? 'middle' : 'start'}
                    fill="#e2e8f0"
                    stroke="#070A10"
                    strokeWidth={3}
                    paintOrder="stroke"
                    fontSize="9.5"
                    fontWeight="500"
                    fontFamily="Plus Jakarta Sans"
                  >
                    {fac.name.split(' ').slice(0, 2).join(' ')}
                  </text>
                </g>
              );
            })}

          {/* Georeferenced UAV Detections */}
          {layers.detections &&
            simulation.uavDetections.map((det) => {
              const [dx, dy] = project(det.lon, det.lat);
              const col = det.className === 'person' ? '#facc15' : '#38bdf8';
              return (
                <circle
                  key={det.detectionId}
                  cx={dx}
                  cy={dy}
                  r={4.2}
                  fill={col}
                  stroke="#020617"
                  strokeWidth={1}
                  onMouseEnter={() =>
                    setHover({
                      title: `UAV Track #${det.trackId} · ${det.className}`,
                      detail: `Conf ${(det.confidence * 100).toFixed(0)}% · (${det.lat.toFixed(4)}°N, ${det.lon.toFixed(4)}°E)`,
                      x: dx,
                      y: dy,
                    })
                  }
                />
              );
            })}
        </svg>

        {hover && (
          <div
            className="pointer-events-none absolute top-3 left-3 bg-[#0F141E]/95 border border-slate-700 rounded px-3 py-2 text-xs shadow-lg max-w-xs"
          >
            <div className="font-semibold text-slate-100">{hover.title}</div>
            <div className="text-slate-300 font-mono tabular-nums mt-0.5">{hover.detail}</div>
          </div>
        )}
      </div>

      {/* Compact Map Legend */}
      <div className="px-4 py-2.5 border-t border-slate-800 bg-[#0F141E] flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-300">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 inline-block" /> UAV Person
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-sky-400 inline-block" /> UAV Vehicle
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-2 bg-sky-500/40 border border-sky-400 inline-block" /> SAR Flood Extent
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-emerald-500 inline-block" /> Road Passable
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 border-t-2 border-dashed border-red-500 inline-block" /> Road Blocked
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 bg-orange-500 inline-block" /> Major/Destroyed Bldg
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-cyan-400 inline-block" /> Dispatch Route
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 border-t-2 border-dashed border-amber-400 inline-block" /> Boat Corridor
        </span>
      </div>
    </div>
  );
};
