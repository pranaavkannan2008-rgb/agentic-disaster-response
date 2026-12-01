import React, { useEffect, useMemo, useState } from 'react';
import L, { type LatLngBoundsExpression } from 'leaflet';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from 'react-leaflet';
import {
  Compass,
  Expand,
  ExternalLink,
  Layers,
  Minimize2,
  Search,
  Shrink,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  DamageClass,
  MissionSimulation,
  RescueTeamState,
  TeamOperationalStatus,
} from '../engine/missionEngine';

export type BasemapMode = 'street' | 'satellite';

interface DisasterLeafletMapProps {
  simulation: MissionSimulation;
  aoiBounds4326: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  rescueTeams: RescueTeamState[];
  showUncertaintyCircles?: boolean;
  isFullScreen: boolean;
  onToggleFullScreen: (next: boolean) => void;
  onSelectTeam?: (teamId: string) => void;
}

interface MapControllerProps {
  aoiBoundsLatLng: [[number, number], [number, number]];
  zoomAction: { id: number; type: 'in' | 'out' | 'aoi' | 'tn' | 'fly'; lat?: number; lon?: number } | null;
  layoutSignal: string;
}

const TAMIL_NADU_BOUNDS: [[number, number], [number, number]] = [
  [8.0, 76.2],
  [13.6, 80.4],
];

const MapController: React.FC<MapControllerProps> = ({
  aoiBoundsLatLng,
  zoomAction,
  layoutSignal,
}) => {
  const map = useMap();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [map, layoutSignal]);

  useEffect(() => {
    map.fitBounds(aoiBoundsLatLng, { padding: [24, 24] });
  }, [map, aoiBoundsLatLng]);

  useEffect(() => {
    if (!zoomAction) return;
    if (zoomAction.type === 'in') {
      map.zoomIn();
    } else if (zoomAction.type === 'out') {
      map.zoomOut();
    } else if (zoomAction.type === 'aoi') {
      map.fitBounds(aoiBoundsLatLng, { padding: [24, 24], animate: true });
    } else if (zoomAction.type === 'tn') {
      map.fitBounds(TAMIL_NADU_BOUNDS, { padding: [20, 20], animate: true });
    } else if (zoomAction.type === 'fly' && zoomAction.lat != null && zoomAction.lon != null) {
      map.flyTo([zoomAction.lat, zoomAction.lon], 16, { duration: 0.6 });
    }
  }, [map, zoomAction, aoiBoundsLatLng]);

  return null;
};

const DAMAGE_COLORS: Record<DamageClass, string> = {
  no_damage: '#10b981',
  minor: '#eab308',
  major: '#f97316',
  destroyed: '#ef4444',
};

const CLASS_COLORS: Record<string, string> = {
  person: '#facc15',
  vehicle: '#38bdf8',
  building: '#fb923c',
};

const STATUS_BADGE_COLORS: Record<TeamOperationalStatus, string> = {
  Standby: '#64748b',
  Dispatched: '#f59e0b',
  'En route': '#06b6d4',
  'On scene': '#10b981',
  Returning: '#a855f7',
};

function createRescueTeamDivIcon(team: RescueTeamState): L.DivIcon {
  const isHeli = team.unitType === 'helicopter';
  const isBoat = team.unitType === 'boat';
  const color = isHeli ? '#22d3ee' : isBoat ? '#38bdf8' : '#10b981';
  const badge = STATUS_BADGE_COLORS[team.status] || '#64748b';
  const svgIcon = isHeli
    ? `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" style="transform:rotate(${team.headingDeg}deg)"><circle cx="12" cy="12" r="9" stroke-opacity="0.45"/><path d="M12 3v18M3 12h18"/><polygon points="12,5 15,12 12,10 9,12" fill="${color}"/></svg>`
    : isBoat
      ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" style="transform:rotate(${team.headingDeg}deg)"><path d="M12 3l6 13-6 4-6-4z" fill="${color}" fill-opacity="0.3"/></svg>`
      : `<svg width="18" height="18" viewBox="0 0 24 24" fill="${color}" stroke="#020617" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="4"/></svg>`;

  return L.divIcon({
    className: 'gis-rescue-team-marker',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);pointer-events:auto;">
      <div style="background:#0B0F17;border:1.5px solid ${color};border-radius:9999px;padding:3px;box-shadow:0 2px 8px rgba(0,0,0,0.65);">${svgIcon}</div>
      <div style="margin-top:2px;background:#070A10;border:1px solid ${badge};color:#f8fafc;font-family:'IBM Plex Mono',monospace;font-size:10px;line-height:1.1;padding:1px 4px;border-radius:3px;white-space:nowrap;">${team.callsign}</div>
    </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

export const DisasterLeafletMap: React.FC<DisasterLeafletMapProps> = ({
  simulation,
  aoiBounds4326,
  rescueTeams,
  showUncertaintyCircles = false,
  isFullScreen,
  onToggleFullScreen,
  onSelectTeam,
}) => {
  const [basemap, setBasemap] = useState<BasemapMode>('street');
  const [expanded, setExpanded] = useState(false);
  const [facilityQuery, setFacilityQuery] = useState('');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [damageFilter, setDamageFilter] = useState<string>('all');

  const [showDetections, setShowDetections] = useState(true);
  const [showFloodZones, setShowFloodZones] = useState(true);
  const [showHospitals, setShowHospitals] = useState(true);
  const [showShelters, setShowShelters] = useState(true);
  const [showRoads, setShowRoads] = useState(true);
  const [showRescueTeams, setShowRescueTeams] = useState(true);
  const [showBoats, setShowBoats] = useState(true);
  const [showHelicopters, setShowHelicopters] = useState(true);
  const [showUncertainty, setShowUncertainty] = useState(showUncertaintyCircles);
  const [floodSwipePct, setFloodSwipePct] = useState(100);

  const [zoomAction, setZoomAction] = useState<MapControllerProps['zoomAction']>(null);

  useEffect(() => {
    setShowUncertainty(showUncertaintyCircles);
  }, [showUncertaintyCircles]);

  const aoiBoundsLatLng = useMemo<[[number, number], [number, number]]>(() => {
    const [minLon, minLat, maxLon, maxLat] = aoiBounds4326;
    return [
      [minLat, minLon],
      [maxLat, maxLon],
    ];
  }, [aoiBounds4326]);

  const filteredDetections = useMemo(() => {
    if (!showDetections) return [];
    if (classFilter === 'all') return simulation.uavDetections;
    return simulation.uavDetections.filter((d) => d.className === classFilter);
  }, [simulation.uavDetections, showDetections, classFilter]);

  const filteredBuildings = useMemo(() => {
    if (damageFilter === 'all') return simulation.buildings;
    return simulation.buildings.filter((b) => b.damageClass === damageFilter);
  }, [simulation.buildings, damageFilter]);

  const matchingFacilities = useMemo(() => {
    const q = facilityQuery.trim().toLowerCase();
    return simulation.facilities.filter((f) => {
      const isHospital = f.facilityType === 'hospital' || f.facilityType === 'clinic';
      const isShelter = f.facilityType === 'shelter' || f.facilityType === 'school';
      if (isHospital && !showHospitals) return false;
      if (isShelter && !showShelters) return false;
      if (!isHospital && !isShelter && !showHospitals && !showShelters) return false;
      if (!q) return true;
      return f.name.toLowerCase().includes(q) || f.facilityType.toLowerCase().includes(q);
    });
  }, [simulation.facilities, showHospitals, showShelters, facilityQuery]);

  const visibleRescueTeams = useMemo(() => {
    if (!showRescueTeams) return [];
    return rescueTeams.filter((t) => {
      if (t.unitType === 'boat') return showBoats;
      if (t.unitType === 'helicopter') return showHelicopters;
      return true;
    });
  }, [rescueTeams, showRescueTeams, showBoats, showHelicopters]);

  // Split longitude for Before/After flood swipe slider
  const swipeSplitLon = useMemo(() => {
    const [minLon, , maxLon] = aoiBounds4326;
    return minLon + (maxLon - minLon) * (floodSwipePct / 100);
  }, [aoiBounds4326, floodSwipePct]);

  const latestTeamUpdate = useMemo(() => {
    if (rescueTeams.length === 0) return '—';
    return rescueTeams[0].lastUpdatedIso.slice(11, 19) + 'Z';
  }, [rescueTeams]);

  const triggerZoom = (type: 'in' | 'out' | 'aoi' | 'tn') => {
    setZoomAction({ id: Date.now() + Math.random(), type });
  };

  const handleFacilitySearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (matchingFacilities.length > 0) {
      const target = matchingFacilities[0];
      setZoomAction({
        id: Date.now() + Math.random(),
        type: 'fly',
        lon: target.coords[0],
        lat: target.coords[1],
      });
    }
  };

  const mapHeightClass = isFullScreen
    ? 'h-[calc(100vh-178px)]'
    : expanded
      ? 'h-[640px]'
      : 'h-[430px] sm:h-[470px]';

  const containerClass = isFullScreen
    ? 'fixed inset-0 z-50 bg-[#07090E] flex flex-col p-4 overflow-hidden'
    : 'bg-[#0B0F17] border border-slate-800 rounded-lg overflow-hidden flex flex-col';

  return (
    <section aria-labelledby="interactive-map-heading" className={containerClass}>
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-[#0F141E]">
        <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-400 shrink-0" />
            <h2 id="interactive-map-heading" className="text-sm sm:text-base font-semibold text-slate-100 whitespace-nowrap">
              Interactive Disaster Map
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-400 truncate">
            AOI [{aoiBounds4326[1].toFixed(3)}°N–{aoiBounds4326[3].toFixed(3)}°N, {aoiBounds4326[0].toFixed(3)}°E–{aoiBounds4326[2].toFixed(3)}°E]
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Street Map / Satellite Switcher */}
          <div className="flex items-center p-0.5 bg-[#070A10] border border-slate-700 rounded-md">
            <button
              type="button"
              onClick={() => setBasemap('street')}
              className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                basemap === 'street'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Street Map
            </button>
            <button
              type="button"
              onClick={() => setBasemap('satellite')}
              className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                basemap === 'satellite'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Satellite
            </button>
          </div>

          {!isFullScreen && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="px-2.5 py-1.5 rounded border border-slate-700 bg-[#0B0F17] text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {expanded ? <Shrink className="w-3.5 h-3.5" /> : <Expand className="w-3.5 h-3.5" />}
              {expanded ? 'Collapse Map' : 'Expand Map'}
            </button>
          )}

          {isFullScreen ? (
            <button
              type="button"
              onClick={() => onToggleFullScreen(false)}
              className="px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              Exit Full-Screen
            </button>
          ) : (
            <a
              href="?view=fullscreen"
              onClick={(e) => {
                e.preventDefault();
                onToggleFullScreen(true);
              }}
              className="px-2.5 py-1.5 rounded border border-cyan-500/40 bg-cyan-500/10 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Full-Screen GIS View
            </a>
          )}
        </div>
      </div>

      {/* GIS Controls & Filters Bar */}
      <div className="px-4 py-2.5 border-b border-slate-800 bg-[#0B0F17] space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          {/* Search + Dropdown Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={handleFacilitySearchSubmit} className="relative flex items-center gap-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={facilityQuery}
                  onChange={(e) => setFacilityQuery(e.target.value)}
                  placeholder="Search facilities..."
                  aria-label="Search facilities"
                  className="pl-8 pr-3 py-1.5 rounded border border-slate-700 bg-[#070A10] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 w-44 sm:w-48"
                />
              </div>
              {facilityQuery.trim() && (
                <button
                  type="submit"
                  disabled={matchingFacilities.length === 0}
                  className="px-2 py-1.5 rounded border border-slate-700 bg-[#0F141E] text-[11px] font-mono text-cyan-300 hover:bg-slate-800 disabled:text-slate-500 whitespace-nowrap"
                >
                  {matchingFacilities.length > 0 ? `Go (${matchingFacilities.length})` : '0 found'}
                </button>
              )}
            </form>

            <select
              aria-label="Filter by object class"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded border border-slate-700 bg-[#070A10] text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="all">All Object Classes</option>
              <option value="person">Person</option>
              <option value="vehicle">Vehicle</option>
              <option value="building">Building</option>
            </select>

            <select
              aria-label="Filter by damage level"
              value={damageFilter}
              onChange={(e) => setDamageFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded border border-slate-700 bg-[#070A10] text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="all">All Damage Levels</option>
              <option value="no_damage">No Damage</option>
              <option value="minor">Minor</option>
              <option value="major">Major</option>
              <option value="destroyed">Destroyed</option>
            </select>

            {/* Before/After Flood Swipe Slider */}
            <label className="flex items-center gap-2 px-2.5 py-1 rounded border border-slate-800 bg-[#070A10] text-xs text-slate-300">
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="whitespace-nowrap">Before / After Flood</span>
              <input
                type="range"
                min={0}
                max={100}
                value={floodSwipePct}
                onChange={(e) => setFloodSwipePct(Number(e.target.value))}
                aria-label="Before and after flood extent slider"
                className="w-20 sm:w-24 accent-sky-400"
              />
              <span className="font-mono tabular-nums text-[11px] text-sky-300 w-8 text-right">
                {floodSwipePct}%
              </span>
            </label>
          </div>

          {/* Zoom Actions */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => triggerZoom('in')}
              aria-label="Zoom in map"
              className="p-1.5 rounded border border-slate-700 bg-[#070A10] text-slate-200 hover:bg-slate-800 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => triggerZoom('out')}
              aria-label="Zoom out map"
              className="p-1.5 rounded border border-slate-700 bg-[#070A10] text-slate-200 hover:bg-slate-800 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => triggerZoom('aoi')}
              aria-label="Fit mission AOI"
              className="px-2 py-1 rounded border border-slate-700 bg-[#070A10] text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap transition-colors"
            >
              AOI
            </button>
            <button
              type="button"
              onClick={() => triggerZoom('tn')}
              className="px-2.5 py-1 rounded border border-slate-700 bg-[#070A10] text-xs font-medium text-cyan-300 hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap transition-colors"
            >
              <Compass className="w-3 h-3" />
              Tamil Nadu
            </button>
          </div>
        </div>

        {/* Layer Checkboxes */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showDetections}
                onChange={(e) => setShowDetections(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              Detections
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showFloodZones}
                onChange={(e) => setShowFloodZones(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              Flood Zones
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showHospitals}
                onChange={(e) => setShowHospitals(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              Hospitals
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showShelters}
                onChange={(e) => setShowShelters(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              Shelters
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showRoads}
                onChange={(e) => setShowRoads(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              Roads
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showRescueTeams}
                onChange={(e) => setShowRescueTeams(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              Rescue Teams
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showBoats}
                disabled={!showRescueTeams}
                onChange={(e) => setShowBoats(e.target.checked)}
                className="accent-sky-400 rounded"
              />
              Boats
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showHelicopters}
                disabled={!showRescueTeams}
                onChange={(e) => setShowHelicopters(e.target.checked)}
                className="accent-cyan-400 rounded"
              />
              Helicopters
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showUncertainty}
                onChange={(e) => setShowUncertainty(e.target.checked)}
                className="accent-amber-400 rounded"
              />
              CEP90 Radius
            </label>
          </div>

          <div className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap">
            Live positions last updated: <span className="text-emerald-400">{latestTeamUpdate}</span>
          </div>
        </div>
      </div>

      {/* Map Viewport */}
      <div className={`relative w-full ${mapHeightClass}`} data-testid="leaflet-map-wrapper">
        <MapContainer
          bounds={aoiBoundsLatLng as LatLngBoundsExpression}
          zoomControl={false}
          className="w-full h-full z-0"
        >
          <MapController
            aoiBoundsLatLng={aoiBoundsLatLng}
            zoomAction={zoomAction}
            layoutSignal={`${expanded}-${isFullScreen}`}
          />

          {basemap === 'street' ? (
            <TileLayer
              key="street"
              className="gis-dark-street-tiles"
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &middot; Dark theme &copy; CARTO'
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
          ) : (
            <TileLayer
              key="satellite"
              attribution="Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            />
          )}

          {/* Pre-Flood Baseline Extent */}
          {showFloodZones &&
            simulation.preFloodPolygons.map((ring, idx) => (
              <Polygon
                key={`pre-flood-${idx}`}
                positions={ring.map(([lon, lat]): [number, number] => [lat, lon])}
                pathOptions={{
                  color: '#0284c7',
                  weight: 1,
                  dashArray: '4 4',
                  fillColor: '#0369a1',
                  fillOpacity: 0.22,
                }}
              />
            ))}

          {/* Post-Flood Extent controlled by Before / After Flood Swipe */}
          {showFloodZones &&
            floodSwipePct > 0 &&
            simulation.floodPolygons.map((ring, idx) => (
              <Polygon
                key={`flood-${idx}`}
                positions={ring
                  .filter(([lon]) => floodSwipePct === 100 || lon <= swipeSplitLon)
                  .map(([lon, lat]): [number, number] => [lat, lon])}
                pathOptions={{
                  color: '#38bdf8',
                  weight: 1.8,
                  fillColor: '#0ea5e9',
                  fillOpacity: 0.14 + 0.22 * (floodSwipePct / 100),
                }}
              >
                <Popup>
                  <div className="font-semibold text-sky-300">Flood / Affected Extent #{idx + 1}</div>
                  <div className="text-slate-300 font-mono text-xs mt-1">
                    Swipe: {floodSwipePct}% · Source: Sentinel-1 SAR / NDWI change mask
                  </div>
                </Popup>
              </Polygon>
            ))}

          {/* Flood Swipe Divider Curtain Line when 0 < swipe < 100 */}
          {showFloodZones && floodSwipePct > 0 && floodSwipePct < 100 && (
            <Polyline
              positions={[
                [aoiBounds4326[1], swipeSplitLon],
                [aoiBounds4326[3], swipeSplitLon],
              ]}
              pathOptions={{
                color: '#facc15',
                weight: 2,
                dashArray: '5 4',
              }}
            />
          )}

          {/* Priority Zones Outline */}
          {simulation.zones.map((z) => {
            const color = z.priorityRank === 1 ? '#ef4444' : z.priorityRank === 2 ? '#f97316' : '#eab308';
            return (
              <Polygon
                key={`zone-${z.zoneId}`}
                positions={z.polygon.map(([lon, lat]): [number, number] => [lat, lon])}
                pathOptions={{
                  color,
                  weight: 1.5,
                  dashArray: '6 4',
                  fillOpacity: 0.06,
                }}
              >
                <Popup>
                  <div className="font-semibold text-slate-100">
                    Priority {z.priorityRank} · {z.zoneId} (Score {z.priorityScore.toFixed(2)})
                  </div>
                  <div className="text-slate-300 text-xs mt-1">{z.evidenceExplanation}</div>
                </Popup>
              </Polygon>
            );
          })}

          {/* Roads */}
          {showRoads &&
            simulation.roads.map((road) => (
              <Polyline
                key={road.id}
                positions={road.coords.map(([lon, lat]): [number, number] => [lat, lon])}
                pathOptions={{
                  color: road.blocked ? '#ef4444' : '#22c55e',
                  weight: road.blocked ? 4 : 3,
                  dashArray: road.blocked ? '6 5' : undefined,
                  opacity: 0.9,
                }}
              >
                <Popup>
                  <div className="font-semibold text-slate-100">{road.name}</div>
                  <div className="font-mono text-xs text-slate-300 mt-1 space-y-0.5">
                    <div>Status: {road.blocked ? 'Blocked' : 'Passable'} ({road.reason})</div>
                    <div>Class: {road.highway} · Length: {road.lengthM.toFixed(0)} m</div>
                  </div>
                </Popup>
              </Polyline>
            ))}

          {/* Building Footprints colored by Damage Level */}
          {filteredBuildings.map((b) => (
            <Polygon
              key={b.id}
              positions={b.ring.map(([lon, lat]): [number, number] => [lat, lon])}
              pathOptions={{
                color: '#020617',
                weight: 1,
                fillColor: DAMAGE_COLORS[b.damageClass] ?? '#64748b',
                fillOpacity: 0.85,
              }}
            >
              <Popup>
                <div className="font-semibold text-slate-100">{b.name}</div>
                <div className="font-mono text-xs text-slate-300 mt-1 space-y-0.5">
                  <div>Damage: {b.damageClass.replace('_', ' ')} (score {b.damageScore.toFixed(2)})</div>
                  <div>Zone: {b.zoneId}{b.flooded ? ' · Flooded' : ''}</div>
                </div>
              </Popup>
            </Polygon>
          ))}

          {/* Hospitals & Shelters */}
          {matchingFacilities.map((fac) => {
            const isHospital = fac.facilityType === 'hospital' || fac.facilityType === 'clinic';
            const fillColor = !fac.operational ? '#ef4444' : isHospital ? '#ec4899' : '#10b981';
            return (
              <CircleMarker
                key={fac.id}
                center={[fac.coords[1], fac.coords[0]]}
                radius={7}
                pathOptions={{
                  color: '#020617',
                  weight: 1.5,
                  fillColor,
                  fillOpacity: 0.95,
                }}
              >
                <Popup>
                  <div className="font-semibold text-slate-100">{fac.name}</div>
                  <div className="font-mono text-xs text-slate-300 mt-1 space-y-0.5">
                    <div>Type: {fac.facilityType}</div>
                    <div>Status: {fac.operational ? 'Operational' : 'Offline / Inundated'}</div>
                    <div>
                      Coords: {fac.coords[1].toFixed(5)}, {fac.coords[0].toFixed(5)}
                    </div>
                  </div>
                </Popup>
              </CircleMarker>
            );
          })}

          {/* Detection Uncertainty Circles (CEP90) */}
          {showUncertainty &&
            filteredDetections.map((det) => (
              <Circle
                key={`unc-${det.detectionId}`}
                center={[det.lat, det.lon]}
                radius={det.uncertaintyRadiusM ?? 5.5}
                pathOptions={{
                  color: '#f59e0b',
                  weight: 1,
                  dashArray: '3 3',
                  fillColor: '#f59e0b',
                  fillOpacity: 0.14,
                }}
              />
            ))}

          {/* Georeferenced Detections */}
          {filteredDetections.map((det) => (
            <CircleMarker
              key={det.detectionId}
              center={[det.lat, det.lon]}
              radius={5.5}
              pathOptions={{
                color: '#020617',
                weight: 1.2,
                fillColor: CLASS_COLORS[det.className] ?? '#facc15',
                fillOpacity: 0.95,
              }}
            >
              <Popup>
                <div className="font-semibold text-slate-100 capitalize">
                  {det.className} (Track #{det.trackId})
                </div>
                <div className="font-mono text-xs text-slate-300 mt-1 space-y-0.5 tabular-nums">
                  <div>Confidence: {(det.confidence * 100).toFixed(1)}%</div>
                  <div>
                    Lat/Lon: {det.lat.toFixed(6)}, {det.lon.toFixed(6)}
                  </div>
                  <div>Timestamp: {det.timestamp}</div>
                  <div>Uncertainty CEP90: ±{(det.uncertaintyRadiusM ?? 5.5).toFixed(1)} m</div>
                </div>
              </Popup>
            </CircleMarker>
          ))}

          {/* Rescue Team Paths & Live Moving Markers */}
          {visibleRescueTeams.map((team) => {
            const pathColor =
              team.unitType === 'helicopter'
                ? '#22d3ee'
                : team.unitType === 'boat'
                  ? '#38bdf8'
                  : '#10b981';
            return (
              <React.Fragment key={team.teamId}>
                {team.routeCoords.length >= 2 && (
                  <Polyline
                    positions={team.routeCoords.map(([lon, lat]): [number, number] => [lat, lon])}
                    pathOptions={{
                      color: pathColor,
                      weight: team.unitType === 'helicopter' ? 2.5 : 2,
                      dashArray: team.unitType === 'helicopter' ? '7 5' : '4 4',
                      opacity: 0.85,
                    }}
                  />
                )}
                <Marker
                  position={[team.currentCoords[1], team.currentCoords[0]]}
                  icon={createRescueTeamDivIcon(team)}
                  eventHandlers={{
                    click: () => onSelectTeam?.(team.teamId),
                  }}
                >
                  <Popup>
                    <div className="font-semibold text-slate-100">
                      {team.callsign} · {team.name}
                    </div>
                    <div className="font-mono text-xs text-slate-300 mt-1 space-y-0.5 tabular-nums">
                      <div>
                        Status: <span className="text-cyan-300">{team.status}</span> · Heading: {team.headingDeg}°
                      </div>
                      <div>
                        Type: {team.unitType} · Speed: {team.speedKmh} km/h · Cap: {team.capacity} ppl
                      </div>
                      <div>
                        ETA: {team.etaMin !== null ? `${team.etaMin.toFixed(1)} min` : 'On base'} · Endurance: {team.enduranceMin} min
                      </div>
                      <div className="text-slate-200 font-sans pt-1 border-t border-slate-700">
                        {team.assignmentReason}
                      </div>
                      <div className="text-slate-400">
                        Simulated feed · Updated {team.lastUpdatedIso.slice(11, 19)}Z
                      </div>
                    </div>
                  </Popup>
                </Marker>
              </React.Fragment>
            );
          })}
        </MapContainer>
      </div>

      {/* GIS Legend Footer */}
      <div className="px-4 py-2.5 border-t border-slate-800 bg-[#0F141E] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 inline-block" /> Person
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400 inline-block" /> Vehicle
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border border-cyan-300 bg-cyan-500/30 inline-block" /> Helicopter
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border border-sky-300 bg-sky-500/30 inline-block" /> Boat
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-pink-500 inline-block" /> Hospital
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Shelter
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-500 inline-block" /> Passable Road
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t-2 border-dashed border-red-500 inline-block" /> Blocked Road
          </span>
        </div>
        <div className="font-mono tabular-nums text-slate-400">
          {filteredDetections.length} detections · {filteredBuildings.length} buildings · {visibleRescueTeams.length} teams
        </div>
      </div>
    </section>
  );
};
