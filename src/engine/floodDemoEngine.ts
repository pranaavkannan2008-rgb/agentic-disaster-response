import {
  computeTotalAffectedAreaKm2,
  makeEllipseRing,
  type DispatchAssignment,
  type ZoneAssessment,
} from './missionEngine';

export type FloodRegionId = 'chennai_velachery' | 'thoothukudi' | 'cuddalore';

export interface FloodRegionPreset {
  id: FloodRegionId;
  label: string;
  incidentName: string;
  bounds4326: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  center: [number, number]; // [lon, lat]
  basePopulation: number;
  baseRiverName: string;
  dangerLevelM: number;
  seed: number;
}

export interface CapAlertItem {
  id: string;
  severity: 'Extreme' | 'Severe' | 'Moderate';
  headline: string;
  issuedAt: string;
  areaDesc: string;
}

export interface FloodTimelineFrame {
  hour: number; // 0..24
  severity: 'MODERATE' | 'HIGH' | 'CRITICAL';
  rainfallMmHr: number;
  cumulativeRainfallMm: number;
  riverLevelM: number;
  dangerLevelM: number;
  floodPolygons: [number, number][][];
  affectedAreaKm2: number;
  affectedPopulation: number;
  buildingsFlooded: number;
  buildingsDamaged: number;
  roadsBlocked: number;
  operationalHospitals: number;
  operationalShelters: number;
  capAlerts: CapAlertItem[];
  eventLog: { timeLabel: string; message: string; level: 'info' | 'warn' | 'alert' }[];
}

export const TAMIL_NADU_BOUNDS: [[number, number], [number, number]] = [
  [8.0, 76.2],
  [13.6, 80.4],
];

export const FLOOD_REGION_PRESETS: Record<FloodRegionId, FloodRegionPreset> = {
  chennai_velachery: {
    id: 'chennai_velachery',
    label: 'Chennai Velachery',
    incidentName: 'NEM Cyclone-Induced Adyar & Velachery Flood',
    bounds4326: [80.205, 12.965, 80.265, 13.025],
    center: [80.232, 12.985],
    basePopulation: 4200,
    baseRiverName: 'Adyar / Buckingham Canal',
    dangerLevelM: 4.8,
    seed: 1041,
  },
  thoothukudi: {
    id: 'thoothukudi',
    label: 'Thoothukudi',
    incidentName: 'Tamirabarani Basin & Thoothukudi Coastal Inundation',
    bounds4326: [78.105, 8.745, 78.165, 8.805],
    center: [78.135, 8.775],
    basePopulation: 3150,
    baseRiverName: 'Tamirabarani Lower Reach',
    dangerLevelM: 4.2,
    seed: 2089,
  },
  cuddalore: {
    id: 'cuddalore',
    label: 'Cuddalore',
    incidentName: 'Pennaiyar & Gadilam Delta Surge Emergency',
    bounds4326: [79.735, 11.715, 79.795, 11.775],
    center: [79.765, 11.745],
    basePopulation: 2780,
    baseRiverName: 'Gadilam River Gauge',
    dangerLevelM: 3.9,
    seed: 3173,
  },
};

function seededFloat(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function generateFloodTimelineFrame(
  regionId: FloodRegionId,
  hourRaw: number,
  options?: {
    pipelinePolygons?: [number, number][][];
    baseZones?: ZoneAssessment[];
    baseAssignments?: DispatchAssignment[];
    baseBuildingsCount?: number;
    baseRoadsCount?: number;
    baseHospitals?: number;
    baseShelters?: number;
  },
): FloodTimelineFrame {
  const region = FLOOD_REGION_PRESETS[regionId];
  const hour = Math.max(0, Math.min(24, Math.round(hourRaw)));

  // Peak surge around T+14h to T+18h, mild recession T+20h..T+24h
  const surgeCurve =
    hour <= 16
      ? Math.sin((hour / 16) * (Math.PI / 2)) ** 1.15
      : 1 - 0.16 * ((hour - 16) / 8);
  const scale = 0.25 + 0.9 * surgeCurve;

  const [cx, cy] = region.center;
  const jit1 = (seededFloat(region.seed + 1) - 0.5) * 0.004;
  const jit2 = (seededFloat(region.seed + 2) - 0.5) * 0.004;

  const usePipe =
    regionId === 'chennai_velachery' &&
    options?.pipelinePolygons &&
    options.pipelinePolygons.length > 0;

  let floodPolygons: [number, number][][];
  if (usePipe && options?.pipelinePolygons) {
    floodPolygons = options.pipelinePolygons.map((ring) => {
      const rx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
      const ry = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      return ring.map(([lon, lat]): [number, number] => [
        Number((rx + (lon - rx) * scale).toFixed(6)),
        Number((ry + (lat - ry) * scale).toFixed(6)),
      ]);
    });
  } else {
    floodPolygons = [
      makeEllipseRing(cx - 0.004 + jit1, cy + 0.002 + jit2, 0.0045 * scale, 0.0031 * scale, 28),
      makeEllipseRing(cx + 0.0055 - jit2, cy - 0.004 + jit1, 0.0036 * scale, 0.0027 * scale, 28),
      ...(hour >= 4
        ? [makeEllipseRing(cx - 0.0085, cy - 0.006, 0.0028 * scale, 0.0021 * scale, 24)]
        : []),
    ];
  }

  const affectedAreaKm2 = computeTotalAffectedAreaKm2(floodPolygons);
  const rainfallMmHr = Number((12 + 48 * Math.sin((Math.min(hour, 18) / 18) * Math.PI) + seededFloat(region.seed + hour) * 4).toFixed(1));
  const cumulativeRainfallMm = Number((hour * 18.4 * (0.65 + 0.35 * surgeCurve)).toFixed(1));
  const riverLevelM = Number((region.dangerLevelM - 1.4 + 2.15 * surgeCurve).toFixed(2));
  const severity: FloodTimelineFrame['severity'] =
    riverLevelM >= region.dangerLevelM + 0.3 ? 'CRITICAL' : riverLevelM >= region.dangerLevelM - 0.3 ? 'HIGH' : 'MODERATE';

  const totalBlds = Math.max(12, options?.baseBuildingsCount ?? 24);
  const buildingsFlooded = Math.max(2, Math.round(totalBlds * 0.15 + totalBlds * 0.52 * surgeCurve));
  const buildingsDamaged = Math.max(buildingsFlooded, Math.round(buildingsFlooded * 1.25));
  const totalRoads = Math.max(12, options?.baseRoadsCount ?? 18);
  const roadsBlocked = Math.max(1, Math.round(totalRoads * 0.1 + totalRoads * 0.45 * surgeCurve));

  const baseHosp = Math.max(2, options?.baseHospitals ?? 3);
  const baseShelt = Math.max(2, options?.baseShelters ?? 3);
  const operationalHospitals = hour >= 12 ? Math.max(1, baseHosp - 1) : baseHosp;
  const operationalShelters = hour >= 15 ? Math.max(1, baseShelt - 1) : baseShelt;
  const affectedPopulation = Math.round(region.basePopulation * (0.28 + 0.72 * surgeCurve));

  const capAlerts: CapAlertItem[] = [
    {
      id: `CAP-${region.id}-01`,
      severity: severity === 'CRITICAL' ? 'Extreme' : severity === 'HIGH' ? 'Severe' : 'Moderate',
      headline: `${region.label}: ${region.baseRiverName} at ${riverLevelM} m (Danger ${region.dangerLevelM} m)`,
      issuedAt: `T+${String(hour).padStart(2, '0')}:00 IST`,
      areaDesc: `${region.label} Low-Lying Wards & Floodplain`,
    },
  ];
  if (hour >= 6) {
    capAlerts.push({
      id: `CAP-${region.id}-02`,
      severity: 'Severe',
      headline: `${roadsBlocked} arterial road corridors submerged — boat & helicopter extraction active`,
      issuedAt: `T+${String(Math.min(hour, 10)).padStart(2, '0')}:30 IST`,
      areaDesc: `${region.label} Primary Evacuation Corridors`,
    });
  }

  const eventLog: FloodTimelineFrame['eventLog'] = [
    { timeLabel: 'T+00h', message: `Baseline Sentinel-1 SAR & OSM graph initialized for ${region.label}.`, level: 'info' },
  ];
  if (hour >= 3) {
    eventLog.unshift({
      timeLabel: 'T+03h',
      message: `UAV reconnaissance identified stranded residents on flooded rooftops; Zone 1 flagged Priority #1.`,
      level: 'warn',
    });
  }
  if (hour >= 6) {
    eventLog.unshift({
      timeLabel: 'T+06h',
      message: `Auto-dispatch executed: Heli-1 airlift vector & Boat-Alpha-1 shallow-water corridor active.`,
      level: 'alert',
    });
  }
  if (hour >= 12) {
    eventLog.unshift({
      timeLabel: 'T+12h',
      message: `${region.baseRiverName} crossed ${region.dangerLevelM} m danger mark; secondary feeder roads flooded.`,
      level: 'alert',
    });
  }
  if (hour >= 18) {
    eventLog.unshift({
      timeLabel: 'T+18h',
      message: `Peak surge stabilization; medevac shuttle continuing between rooftop clusters and operational hospitals.`,
      level: 'info',
    });
  }

  return {
    hour,
    severity,
    rainfallMmHr,
    cumulativeRainfallMm,
    riverLevelM,
    dangerLevelM: region.dangerLevelM,
    floodPolygons,
    affectedAreaKm2,
    affectedPopulation,
    buildingsFlooded,
    buildingsDamaged,
    roadsBlocked,
    operationalHospitals,
    operationalShelters,
    capAlerts,
    eventLog,
  };
}
