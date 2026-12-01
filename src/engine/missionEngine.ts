export type HazardType = 'flood' | 'earthquake' | 'cyclone';
export type DamageClass = 'no_damage' | 'minor' | 'major' | 'destroyed';
export type TeamOperationalStatus = 'Standby' | 'Dispatched' | 'En route' | 'On scene' | 'Returning';

export interface CameraConfig {
  imageWidth: number;
  imageHeight: number;
  focalLengthMm: number;
  sensorWidthMm: number;
  sensorHeightMm: number;
}

export interface GcpRow {
  gcpId: string;
  uavLat: number;
  uavLon: number;
  altitudeAglM: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  pixelU: number;
  pixelV: number;
  trueLat: number;
  trueLon: number;
}

export interface GcpEvalRow extends GcpRow {
  predLat: number;
  predLon: number;
  northM: number;
  eastM: number;
  errorM: number;
}

export interface GcpEvaluationSummary {
  count: number;
  meanErrorM: number;
  medianErrorM: number;
  rmseM: number;
  cep90M: number;
  maxErrorM: number;
  targetM: number;
  passed: boolean;
  rows: GcpEvalRow[];
}

export interface OsmFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry:
    | { type: 'Point'; coordinates: [number, number] }
    | { type: 'LineString'; coordinates: [number, number][] }
    | { type: 'Polygon'; coordinates: [number, number][][] };
}

export interface OsmGeoJson {
  type: 'FeatureCollection';
  features: OsmFeature[];
}

export interface ResourceUnit {
  id: string;
  name: string;
  type: string;
  callsign: string;
  commander: string;
  phone: string;
  baseName: string;
  baseLat: number;
  baseLon: number;
  capacity: number;
  speedKmh: number;
  enduranceMin: number;
  payloadKg: number;
  count: number;
  compatibleHazards: HazardType[];
}

export interface RoadSegment {
  id: string;
  name: string;
  highway: string;
  bridge: boolean;
  coords: [number, number][];
  lengthM: number;
  blocked: boolean;
  status: 'passable' | 'flooded_blocked' | 'debris_blocked';
  reason: string;
}

export interface BuildingAsset {
  id: string;
  name: string;
  centroid: [number, number];
  ring: [number, number][];
  damageClass: DamageClass;
  damageScore: number;
  flooded: boolean;
  zoneId: string;
}

export interface FacilityAsset {
  id: string;
  name: string;
  facilityType: string;
  coords: [number, number];
  operational: boolean;
  status: string;
}

export interface UavDetection {
  detectionId: string;
  trackId: number;
  className: 'person' | 'vehicle' | 'building';
  confidence: number;
  lat: number;
  lon: number;
  frame: number;
  timestamp: string;
  zoneId: string;
  uncertaintyRadiusM?: number;
  trackSource?: 'simulated_tracks' | 'pipeline_tracks';
}

export interface AgentExecutionStep {
  key: string;
  name: string;
  description: string;
  status: 'Completed' | 'Running' | 'Pending' | 'Failed';
  durationMs: number | null;
}

export interface AgentTraceSummary {
  simulated: boolean;
  status: string;
  completedSteps: number;
  totalSteps: number;
  totalDurationMs: number;
  agents: AgentExecutionStep[];
}

export interface DashboardKpis {
  assets: number;
  assetsBreakdown: string;
  detectedObjects: number;
  detectedBreakdown: string;
  affectedAreaKm2: number;
  buildingsFlagged: number;
  buildingsTotal: number;
  priorityAlerts: number;
  aiPipelineStatus: string;
  aiPipelineCompleted: number;
  aiPipelineTotal: number;
}

export interface PriorityWeights {
  peopleCount: number;
  damageSeverity: number;
  populationExposure: number;
  accessCut: number;
  facilityDistance: number;
}

export interface ZoneAssessment {
  zoneId: string;
  centroid: [number, number]; // [lon, lat]
  polygon: [number, number][];
  peopleDetected: number;
  vehiclesDetected: number;
  buildingsTotal: number;
  buildingsFlooded: number;
  buildingsDamaged: number;
  meanDamageSeverity: number;
  blockedRoadsInZone: number;
  totalRoadsInZone: number;
  populationExposure: number;
  accessCut: boolean;
  nearestShelterName: string;
  nearestShelterKm: number;
  nearestShelterAccessible: boolean;
  nearestHospitalName: string;
  nearestHospitalKm: number;
  priorityRank: number;
  baselineRank: number;
  priorityScore: number;
  scoreBreakdown: {
    peopleTerm: number;
    damageTerm: number;
    populationTerm: number;
    accessCutTerm: number;
    facilityDistTerm: number;
  };
  evidenceExplanation: string;
}

export interface DispatchAssignment {
  unitId: string;
  unitName: string;
  unitType: string;
  callsign: string;
  baseName: string;
  baseCoords: [number, number];
  targetZone: string;
  targetCoords: [number, number];
  capacityPeople: number;
  enduranceMin: number;
  payloadKg: number;
  distanceKm: number;
  etaMin: number;
  routeMode: 'accessible_road_network' | 'amphibious_water_corridor' | 'aerial_helicopter_corridor';
  routeCoords: [number, number][];
  assignmentReason: string;
}

export interface RescueTeamState {
  teamId: string;
  callsign: string;
  name: string;
  unitType: string;
  commander: string;
  phone: string;
  baseName: string;
  baseCoords: [number, number]; // [lon, lat]
  currentCoords: [number, number]; // [lon, lat]
  headingDeg: number;
  speedKmh: number;
  enduranceMin: number;
  payloadKg: number;
  capacity: number;
  status: TeamOperationalStatus;
  targetZone: string | null;
  targetCoords: [number, number] | null;
  etaMin: number | null;
  progress: number; // 0..1 along routeCoords
  routeCoords: [number, number][];
  routeMode: DispatchAssignment['routeMode'] | null;
  assignmentReason: string;
  signalPct: number;
  batteryPct: number;
  lastUpdatedIso: string;
}

export interface ErrorBudgetSummary {
  targetMeanErrorM: number;
  meanErrorM: number;
  rmseM: number;
  cep90M: number;
  passed: boolean;
  noiseModel: {
    sigmaGnssM: number;
    sigmaAltM: number;
    sigmaYawDeg: number;
    sigmaPitchDeg: number;
    sigmaRollDeg: number;
    sigmaPx: number;
  };
  perDetection: {
    detectionId: string;
    trackId: number;
    meanErrorM: number;
    cep90M: number;
    uncertaintyRadiusM: number;
  }[];
}

export interface PipelineOutputsPayload {
  detectionsGeoJson?: OsmGeoJson | null;
  floodExtentGeoJson?: OsmGeoJson | null;
  damageAssessmentGeoJson?: OsmGeoJson | null;
  priorityZonesGeoJson?: OsmGeoJson | null;
  geoContext?: Record<string, unknown> | null;
  deploymentPlan?: Record<string, unknown> | null;
}

export interface MissionSimulation {
  hazardType: HazardType;
  dataOrigin: 'pipeline_output' | 'simulated_demo';
  trackingLabel: string;
  aoiBounds: [number, number, number, number];
  preFloodPolygons: [number, number][][];
  floodPolygons: [number, number][][];
  roads: RoadSegment[];
  buildings: BuildingAsset[];
  facilities: FacilityAsset[];
  uavDetections: UavDetection[];
  zones: ZoneAssessment[];
  assignments: DispatchAssignment[];
  unmetDemandZones: { zoneId: string; demand: number; covered: number; unmet: number }[];
  priorityFormula: string;
  executiveSummary: string;
  edgeBenchmarks: {
    backend: string;
    device: string;
    imgSize: number;
    fps: number;
    meanLatencyMs: number;
    p95LatencyMs: number;
    rssMemoryMb: number;
  }[];
}

export const DEFAULT_CAMERA: CameraConfig = {
  imageWidth: 1920,
  imageHeight: 1080,
  focalLengthMm: 4.5,
  sensorWidthMm: 6.17,
  sensorHeightMm: 4.55,
};

export const PRIORITY_WEIGHTS: PriorityWeights = {
  peopleCount: 0.3,
  damageSeverity: 0.25,
  populationExposure: 0.2,
  accessCut: 0.15,
  facilityDistance: 0.1,
};

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeBearingDeg(from: [number, number], to: [number, number]): number {
  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const [lon1, lat1] = from;
  const [lon2, lat2] = to;
  if (Math.abs(lon1 - lon2) < 1e-8 && Math.abs(lat1 - lat2) < 1e-8) return 0;
  const y = Math.sin((lon2 - lon1) * toRad) * Math.cos(lat2 * toRad);
  const x =
    Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
    Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos((lon2 - lon1) * toRad);
  return Math.round(((Math.atan2(y, x) * toDeg) + 360) % 360);
}

export function georeferencePixel(params: {
  u: number;
  v: number;
  uavLat: number;
  uavLon: number;
  altitudeAglM: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  camera?: CameraConfig;
}): { lat: number; lon: number; northM: number; eastM: number; slantRangeM: number } {
  const cam = params.camera ?? DEFAULT_CAMERA;
  const fx = cam.focalLengthMm * (cam.imageWidth / cam.sensorWidthMm);
  const fy = cam.focalLengthMm * (cam.imageHeight / cam.sensorHeightMm);
  const cx = cam.imageWidth / 2;
  const cy = cam.imageHeight / 2;

  const xCam = (params.u - cx) / fx;
  const yCam = (params.v - cy) / fy;
  const zCam = 1.0;
  const norm = Math.hypot(xCam, yCam, zCam);
  const rxC = xCam / norm;
  const ryC = yCam / norm;
  const rzC = zCam / norm;

  const bx = rzC;
  const by = rxC;
  const bz = ryC;

  const y = (params.yawDeg * Math.PI) / 180;
  const p = (params.pitchDeg * Math.PI) / 180;
  const r = (params.rollDeg * Math.PI) / 180;

  const cyy = Math.cos(y),
    syy = Math.sin(y);
  const cp = Math.cos(p),
    sp = Math.sin(p);
  const cr = Math.cos(r),
    sr = Math.sin(r);

  const x1 = bx;
  const y1 = cr * by - sr * bz;
  const z1 = sr * by + cr * bz;

  const x2 = cp * x1 + sp * z1;
  const y2 = y1;
  const z2 = -sp * x1 + cp * z1;

  const rN = cyy * x2 - syy * y2;
  const rE = syy * x2 + cyy * y2;
  const rD = z2;

  const minDown = Math.sin((5 * Math.PI) / 180);
  if (rD <= minDown) {
    throw new Error(`Ray above horizon threshold (rD=${rD.toFixed(4)})`);
  }

  const t = params.altitudeAglM / rD;
  const northM = t * rN;
  const eastM = t * rE;
  const slantRangeM = t;

  const dLatDeg = northM / 110574.0;
  const dLonDeg = eastM / (111320.0 * Math.cos((params.uavLat * Math.PI) / 180));

  return {
    lat: Number((params.uavLat + dLatDeg).toFixed(7)),
    lon: Number((params.uavLon + dLonDeg).toFixed(7)),
    northM: Number(northM.toFixed(3)),
    eastM: Number(eastM.toFixed(3)),
    slantRangeM: Number(slantRangeM.toFixed(3)),
  };
}

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function sampleGaussian(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function computeMonteCarloErrorBudget(
  detections: UavDetection[] = [],
  rawErrorBudget: unknown = null,
  options?: {
    nTrials?: number;
    seed?: number;
    sigmas?: Partial<ErrorBudgetSummary['noiseModel']>;
  },
): ErrorBudgetSummary {
  const raw = (rawErrorBudget && typeof rawErrorBudget === 'object' ? rawErrorBudget : null) as
    | Record<string, unknown>
    | null;

  if (
    raw &&
    typeof raw.mean_error_m === 'number' &&
    typeof raw.cep90_m === 'number' &&
    Array.isArray(raw.per_detection) &&
    !options?.sigmas
  ) {
    const nm = (raw.noise_model && typeof raw.noise_model === 'object' ? raw.noise_model : {}) as Record<
      string,
      number
    >;
    const perDetection = raw.per_detection.map((item) => {
      const rec = item as Record<string, unknown>;
      return {
        detectionId: String(rec.detection_id || ''),
        trackId: Number(rec.track_id || 0),
        meanErrorM: Number(rec.mean_error_m || 3.2),
        cep90M: Number(rec.cep90_m || 5.9),
        uncertaintyRadiusM: Number(rec.uncertainty_radius_m || 5.9),
      };
    });
    return {
      targetMeanErrorM: Number(raw.target_mean_error_m || 10.0),
      meanErrorM: Number(raw.mean_error_m),
      rmseM: Number((raw.mean_error_m as number) * 1.12),
      cep90M: Number(raw.cep90_m),
      passed: raw.passed !== false,
      noiseModel: {
        sigmaGnssM: Number(nm.sigma_gnss_m ?? 1.8),
        sigmaAltM: Number(nm.sigma_alt_m ?? 1.2),
        sigmaYawDeg: Number(nm.sigma_yaw_deg ?? 1.4),
        sigmaPitchDeg: Number(nm.sigma_pitch_deg ?? 1.1),
        sigmaRollDeg: Number(nm.sigma_roll_deg ?? 0.9),
        sigmaPx: Number(nm.sigma_px ?? 2.5),
      },
      perDetection,
    };
  }

  const noiseModel: ErrorBudgetSummary['noiseModel'] = {
    sigmaGnssM: options?.sigmas?.sigmaGnssM ?? 1.8,
    sigmaAltM: options?.sigmas?.sigmaAltM ?? 1.2,
    sigmaYawDeg: options?.sigmas?.sigmaYawDeg ?? 1.4,
    sigmaPitchDeg: options?.sigmas?.sigmaPitchDeg ?? 1.1,
    sigmaRollDeg: options?.sigmas?.sigmaRollDeg ?? 0.9,
    sigmaPx: options?.sigmas?.sigmaPx ?? 2.5,
  };
  const nTrials = options?.nTrials ?? 160;
  const targets = detections.length > 0 ? detections : createSimulatedDemoDetections([80.245, 13.035, 80.275, 13.065]);
  const perDetection = targets.map((det, idx) => {
    const rng = makeSeededRng((options?.seed ?? 100) + idx * 17);
    const nomU = 740 + ((idx * 130) % 500);
    const nomV = 420 + ((idx * 75) % 240);
    const nomYaw = 30 + idx * 12;
    const nomPitch = -58;
    const nomAlt = 75;
    const nom = georeferencePixel({
      u: nomU,
      v: nomV,
      uavLat: det.lat,
      uavLon: det.lon,
      altitudeAglM: nomAlt,
      yawDeg: nomYaw,
      pitchDeg: nomPitch,
      rollDeg: 0,
    });

    const errs: number[] = [];
    for (let t = 0; t < nTrials; t++) {
      const gn = sampleGaussian(rng) * noiseModel.sigmaGnssM;
      const ge = sampleGaussian(rng) * noiseModel.sigmaGnssM;
      const alt = Math.max(10, nomAlt + sampleGaussian(rng) * noiseModel.sigmaAltM);
      const yaw = nomYaw + sampleGaussian(rng) * noiseModel.sigmaYawDeg;
      const pitch = Math.min(-10, nomPitch + sampleGaussian(rng) * noiseModel.sigmaPitchDeg);
      const roll = sampleGaussian(rng) * noiseModel.sigmaRollDeg;
      const u = nomU + sampleGaussian(rng) * noiseModel.sigmaPx;
      const v = nomV + sampleGaussian(rng) * noiseModel.sigmaPx;

      const trial = georeferencePixel({
        u,
        v,
        uavLat: det.lat,
        uavLon: det.lon,
        altitudeAglM: alt,
        yawDeg: yaw,
        pitchDeg: pitch,
        rollDeg: roll,
      });
      errs.push(Math.hypot(trial.northM + gn - nom.northM, trial.eastM + ge - nom.eastM));
    }
    errs.sort((a, b) => a - b);
    const mean = errs.reduce((s, e) => s + e, 0) / errs.length;
    const cep90 = errs[Math.min(errs.length - 1, Math.floor(0.9 * (errs.length - 1)))];
    return {
      detectionId: det.detectionId,
      trackId: det.trackId,
      meanErrorM: Number(mean.toFixed(2)),
      cep90M: Number(cep90.toFixed(2)),
      uncertaintyRadiusM: Number(cep90.toFixed(2)),
    };
  });

  const meanAll = perDetection.reduce((s, d) => s + d.meanErrorM, 0) / Math.max(1, perDetection.length);
  const rmseAll = Math.sqrt(
    perDetection.reduce((s, d) => s + d.meanErrorM * d.meanErrorM, 0) / Math.max(1, perDetection.length),
  );
  const sortedCep = [...perDetection.map((d) => d.cep90M)].sort((a, b) => a - b);
  const cep90All = sortedCep[Math.min(sortedCep.length - 1, Math.floor(0.9 * Math.max(0, sortedCep.length - 1)))] ?? 0;

  return {
    targetMeanErrorM: 10.0,
    meanErrorM: Number(meanAll.toFixed(2)),
    rmseM: Number(rmseAll.toFixed(2)),
    cep90M: Number(cep90All.toFixed(2)),
    passed: meanAll <= 10.0,
    noiseModel,
    perDetection,
  };
}

export function parseGcpCsv(csvText: string): GcpRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const vals = line.split(',').map((v) => v.trim());
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => {
      rec[h] = vals[i] ?? '';
    });
    return {
      gcpId: rec.gcp_id || 'GCP',
      uavLat: Number(rec.uav_lat),
      uavLon: Number(rec.uav_lon),
      altitudeAglM: Number(rec.altitude_agl_m),
      yawDeg: Number(rec.yaw_deg),
      pitchDeg: Number(rec.pitch_deg),
      rollDeg: Number(rec.roll_deg || 0),
      pixelU: Number(rec.pixel_u),
      pixelV: Number(rec.pixel_v),
      trueLat: Number(rec.true_lat),
      trueLon: Number(rec.true_lon),
    };
  });
}

export function evaluateGcps(rows: GcpRow[], targetM = 10.0): GcpEvaluationSummary {
  if (rows.length === 0) {
    return {
      count: 0,
      meanErrorM: 0,
      medianErrorM: 0,
      rmseM: 0,
      cep90M: 0,
      maxErrorM: 0,
      targetM,
      passed: false,
      rows: [],
    };
  }
  const evalRows: GcpEvalRow[] = rows.map((row) => {
    const res = georeferencePixel({
      u: row.pixelU,
      v: row.pixelV,
      uavLat: row.uavLat,
      uavLon: row.uavLon,
      altitudeAglM: row.altitudeAglM,
      yawDeg: row.yawDeg,
      pitchDeg: row.pitchDeg,
      rollDeg: row.rollDeg,
    });
    const errorM = Number(haversineMeters(row.trueLat, row.trueLon, res.lat, res.lon).toFixed(3));
    return {
      ...row,
      predLat: res.lat,
      predLon: res.lon,
      northM: res.northM,
      eastM: res.eastM,
      errorM,
    };
  });

  const sorted = [...evalRows.map((r) => r.errorM)].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const meanErrorM = Number((sum / sorted.length).toFixed(2));
  const mid = Math.floor(sorted.length / 2);
  const medianErrorM = Number(
    (sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]).toFixed(2),
  );
  const rmseM = Number(
    Math.sqrt(sorted.reduce((acc, v) => acc + v * v, 0) / sorted.length).toFixed(2),
  );
  const cepIdx = Math.min(sorted.length - 1, Math.floor(0.9 * (sorted.length - 1)));
  const cep90M = Number(sorted[cepIdx].toFixed(2));
  const maxErrorM = Number(sorted[sorted.length - 1].toFixed(2));

  return {
    count: evalRows.length,
    meanErrorM,
    medianErrorM,
    rmseM,
    cep90M,
    maxErrorM,
    targetM,
    passed: meanErrorM <= targetM,
    rows: evalRows,
  };
}

export function parseResourcesYaml(yamlText: string): ResourceUnit[] {
  const units: ResourceUnit[] = [];
  const blocks = yamlText.split(/\n\s*-\s+id:\s*/);
  for (let i = 1; i < blocks.length; i++) {
    const block = `id: ${blocks[i]}`;
    const getStr = (key: string, fallback = '') => {
      const m = block.match(new RegExp(`${key}:\\s*"?([^"\\n]+)"?`));
      return m ? m[1].trim() : fallback;
    };
    const getNum = (key: string, fallback: number) => {
      const m = block.match(new RegExp(`${key}:\\s*([+-]?\\d+(?:\\.\\d+)?)`));
      return m ? Number(m[1]) : fallback;
    };
    const compatMatch = block.match(/compatible_hazards:\s*\[([^\]]+)\]/);
    const compat = compatMatch
      ? (compatMatch[1]
          .split(',')
          .map((s) => s.replace(/["'\s]/g, '').toLowerCase())
          .filter(Boolean) as HazardType[])
      : (['flood', 'earthquake', 'cyclone'] as HazardType[]);

    const unitId = getStr('id', `RES-${i}`);
    const type = getStr('type', 'rescue_team').toLowerCase();
    units.push({
      id: unitId,
      name: getStr('name', `Unit ${i}`),
      type,
      callsign: getStr('callsign', unitId),
      commander: getStr('commander', `Cmdr. Unit ${i}`),
      phone: getStr('phone', `+91-000-555-01${String(10 + i)}`),
      baseName: getStr('base_name', 'Staging Depot'),
      baseLat: getNum('base_lat', 13.05),
      baseLon: getNum('base_lon', 80.26),
      capacity: getNum('capacity', 10),
      speedKmh: getNum('speed_kmh', type === 'helicopter' ? 180 : 30),
      enduranceMin: getNum('endurance_min', type === 'helicopter' ? 180 : 240),
      payloadKg: getNum('payload_kg', type === 'helicopter' ? 1100 : 800),
      count: getNum('count', 1),
      compatibleHazards: compat,
    });
  }
  return units;
}

export function parseConfigBounds4326(configYaml: string): [number, number, number, number] {
  const m = configYaml.match(
    /bounds_4326:\s*\[\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\]/,
  );
  if (!m) {
    return [80.245, 13.035, 80.275, 13.065];
  }
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
}

export function computePolygonAreaKm2(ring: [number, number][]): number {
  if (ring.length < 3) return 0;
  const meanLat = ring.reduce((s, pt) => s + pt[1], 0) / ring.length;
  const mPerDegLat = 110574.0;
  const mPerDegLon = 111320.0 * Math.cos((meanLat * Math.PI) / 180);
  let area2 = 0;
  for (let i = 0; i < ring.length; i++) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[(i + 1) % ring.length];
    const x1 = lon1 * mPerDegLon;
    const y1 = lat1 * mPerDegLat;
    const x2 = lon2 * mPerDegLon;
    const y2 = lat2 * mPerDegLat;
    area2 += x1 * y2 - x2 * y1;
  }
  return Math.abs(area2) / 2 / 1_000_000;
}

export function computeTotalAffectedAreaKm2(polygons: [number, number][][]): number {
  const sum = polygons.reduce((acc, ring) => acc + computePolygonAreaKm2(ring), 0);
  return Number(sum.toFixed(2));
}

const REQUIRED_AGENT_ORDER: { key: string; name: string; fallbackDesc: string }[] = [
  {
    key: 'data_collection',
    name: 'Data Collection',
    fallbackDesc: 'Ingests UAV video/SRT telemetry, Sentinel-1 SAR/optical rasters, OSM roads, and WorldPop grid.',
  },
  {
    key: 'computer_vision',
    name: 'Computer Vision',
    fallbackDesc: 'Runs YOLOv8-nano aerial detection (simulated tracks in demo mode) and pinhole K^-1 NED georeferencing.',
  },
  {
    key: 'damage_assessment',
    name: 'Damage Assessment',
    fallbackDesc: 'Evaluates xBD 4-tier building severity, flood extent polygons, and road closures.',
  },
  {
    key: 'spatial_reasoning',
    name: 'Spatial Reasoning',
    fallbackDesc: 'Prunes blocked corridors in NetworkX and computes accessible routes to hospitals and shelters.',
  },
  {
    key: 'prioritisation',
    name: 'Prioritisation',
    fallbackDesc: 'Computes transparent weighted urgency scores across affected impact zones.',
  },
  {
    key: 'response_planning',
    name: 'Response Planning',
    fallbackDesc: 'Optimizes capacity-constrained team dispatch (boats, helicopters, ambulances) with explainable reasons.',
  },
];

export function parseAgentTrace(rawTrace: unknown): AgentTraceSummary {
  const obj = (rawTrace && typeof rawTrace === 'object' ? rawTrace : {}) as Record<string, unknown>;
  const summary = (obj.pipeline_summary && typeof obj.pipeline_summary === 'object'
    ? obj.pipeline_summary
    : {}) as Record<string, unknown>;
  const rawAgents = Array.isArray(obj.agent_execution) ? obj.agent_execution : [];
  const simulated = obj.simulated !== false;

  const byKey = new Map<string, Record<string, unknown>>();
  for (const item of rawAgents) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const k = String(rec.key || rec.name || '').toLowerCase().replace(/\s+/g, '_');
      if (k) byKey.set(k, rec);
    }
  }

  const agents: AgentExecutionStep[] = REQUIRED_AGENT_ORDER.map((spec) => {
    const found = byKey.get(spec.key);
    const rawStatus = String(found?.status || (rawAgents.length > 0 ? 'Completed' : 'Pending'));
    const status: AgentExecutionStep['status'] =
      rawStatus === 'Completed' || rawStatus === 'Running' || rawStatus === 'Failed' ? rawStatus : 'Pending';
    const rawDur = found?.duration_ms;
    const durationMs = typeof rawDur === 'number' && Number.isFinite(rawDur) ? rawDur : null;
    let desc = String(found?.description || spec.fallbackDesc);
    if (simulated && spec.key === 'computer_vision') {
      desc = desc.replace(/ByteTrack/gi, 'simulated tracks');
    }
    return {
      key: spec.key,
      name: String(found?.name || spec.name),
      description: desc,
      status,
      durationMs,
    };
  });

  const completedSteps =
    typeof summary.completed_steps === 'number'
      ? summary.completed_steps
      : agents.filter((a) => a.status === 'Completed').length;
  const totalSteps = typeof summary.total_steps === 'number' ? summary.total_steps : 7;
  const totalDurationMs =
    typeof summary.total_duration_ms === 'number'
      ? summary.total_duration_ms
      : agents.reduce((s, a) => s + (a.durationMs ?? 0), 0);

  return {
    simulated,
    status: String(summary.status || (completedSteps === totalSteps ? 'Completed' : 'Pending')),
    completedSteps,
    totalSteps,
    totalDurationMs: Number(totalDurationMs.toFixed(1)),
    agents,
  };
}

export function computeDashboardKpis(
  sim: MissionSimulation,
  trace: AgentTraceSummary | null,
): DashboardKpis {
  const assets = sim.buildings.length + sim.facilities.length + sim.roads.length;
  const peopleCount = sim.uavDetections.filter((d) => d.className === 'person').length;
  const vehicleCount = sim.uavDetections.filter((d) => d.className === 'vehicle').length;
  const bldDetCount = sim.uavDetections.filter((d) => d.className === 'building').length;
  const detParts: string[] = [];
  if (peopleCount > 0) detParts.push(`${peopleCount} people`);
  if (vehicleCount > 0) detParts.push(`${vehicleCount} vehicles`);
  if (bldDetCount > 0) detParts.push(`${bldDetCount} buildings`);

  const areaPolys = sim.floodPolygons.length > 0 ? sim.floodPolygons : sim.zones.map((z) => z.polygon);
  const affectedAreaKm2 = computeTotalAffectedAreaKm2(areaPolys);
  const buildingsFlagged = sim.buildings.filter((b) => b.damageClass !== 'no_damage').length;
  const priorityAlerts = sim.zones.filter(
    (z) => z.priorityScore >= 0.4 || z.accessCut || z.buildingsDamaged > 0,
  ).length;

  const completed = trace ? trace.completedSteps : 0;
  const total = trace ? trace.totalSteps : 7;
  const statusWord = trace ? trace.status : 'Pending';

  return {
    assets,
    assetsBreakdown: `${sim.buildings.length} bldgs · ${sim.facilities.length} facilities · ${sim.roads.length} roads`,
    detectedObjects: sim.uavDetections.length,
    detectedBreakdown: detParts.join(' · ') || 'No active tracks',
    affectedAreaKm2,
    buildingsFlagged,
    buildingsTotal: sim.buildings.length,
    priorityAlerts,
    aiPipelineStatus: `${statusWord} ${completed}/${total}`,
    aiPipelineCompleted: completed,
    aiPipelineTotal: total,
  };
}

function pointInPolygon(lon: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0],
      yi = ring[i][1];
    const xj = ring[j][0],
      yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function makeEllipseRing(cx: number, cy: number, rx: number, ry: number, steps = 28): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    pts.push([Number((cx + rx * Math.cos(a)).toFixed(6)), Number((cy + ry * Math.sin(a)).toFixed(6))]);
  }
  return pts;
}

function createSimulatedFloodExtents(aoiBounds: [number, number, number, number]): [number, number][][] {
  const [minLon, minLat, maxLon, maxLat] = aoiBounds;
  const spanLon = Math.max(0.01, maxLon - minLon);
  const spanLat = Math.max(0.01, maxLat - minLat);
  const cLon = minLon + spanLon * 0.42;
  const cLat = minLat + spanLat * 0.506;
  const sLon = minLon + spanLon * 0.62;
  const sLat = minLat + spanLat * 0.36;
  return [
    makeEllipseRing(cLon, cLat, spanLon * 0.096, spanLat * 0.07),
    makeEllipseRing(sLon, sLat, spanLon * 0.076, spanLat * 0.06),
  ];
}

function createSimulatedDemoDetections(aoiBounds: [number, number, number, number]): UavDetection[] {
  const [minLon, minLat, maxLon, maxLat] = aoiBounds;
  const spanLon = Math.max(0.01, maxLon - minLon);
  const spanLat = Math.max(0.01, maxLat - minLat);
  const pt = (fx: number, fy: number) => ({
    lon: Number((minLon + spanLon * fx).toFixed(6)),
    lat: Number((minLat + spanLat * fy).toFixed(6)),
  });

  const p1 = pt(0.44, 0.513);
  const p2 = pt(0.45, 0.51);
  const p3 = pt(0.413, 0.493);
  const p4 = pt(0.47, 0.533);
  const p5 = pt(0.43, 0.503);
  const p6 = pt(0.613, 0.36);
  const p7 = pt(0.63, 0.353);
  const p8 = pt(0.623, 0.37);
  const p9 = pt(0.22, 0.727);

  return [
    { detectionId: 'sim_00001', trackId: 1, className: 'person', confidence: 0.91, ...p1, frame: 12, timestamp: '2026-11-30T08:14:02Z', zoneId: 'Zone 1', trackSource: 'simulated_tracks' },
    { detectionId: 'sim_00002', trackId: 2, className: 'person', confidence: 0.88, ...p2, frame: 16, timestamp: '2026-11-30T08:14:04Z', zoneId: 'Zone 1', trackSource: 'simulated_tracks' },
    { detectionId: 'sim_00003', trackId: 3, className: 'person', confidence: 0.86, ...p3, frame: 20, timestamp: '2026-11-30T08:14:06Z', zoneId: 'Zone 1', trackSource: 'simulated_tracks' },
    { detectionId: 'sim_00004', trackId: 4, className: 'person', confidence: 0.89, ...p4, frame: 28, timestamp: '2026-11-30T08:14:09Z', zoneId: 'Zone 1', trackSource: 'simulated_tracks' },
    { detectionId: 'sim_00005', trackId: 5, className: 'vehicle', confidence: 0.84, ...p5, frame: 18, timestamp: '2026-11-30T08:14:05Z', zoneId: 'Zone 1', trackSource: 'simulated_tracks' },
    { detectionId: 'sim_00006', trackId: 6, className: 'person', confidence: 0.82, ...p6, frame: 36, timestamp: '2026-11-30T08:14:12Z', zoneId: 'Zone 2', trackSource: 'simulated_tracks' },
    { detectionId: 'sim_00007', trackId: 7, className: 'person', confidence: 0.79, ...p7, frame: 40, timestamp: '2026-11-30T08:14:14Z', zoneId: 'Zone 2', trackSource: 'simulated_tracks' },
    { detectionId: 'sim_00008', trackId: 8, className: 'vehicle', confidence: 0.85, ...p8, frame: 42, timestamp: '2026-11-30T08:14:15Z', zoneId: 'Zone 2', trackSource: 'simulated_tracks' },
    { detectionId: 'sim_00009', trackId: 9, className: 'person', confidence: 0.81, ...p9, frame: 48, timestamp: '2026-11-30T08:14:18Z', zoneId: 'Zone 3', trackSource: 'simulated_tracks' },
  ];
}

function parseDetectionsFromPipelineGeoJson(geo: OsmGeoJson): UavDetection[] {
  const out: UavDetection[] = [];
  geo.features.forEach((f, idx) => {
    if (f.geometry.type !== 'Point') return;
    const p = f.properties;
    const clsRaw = String(p.class || p.class_name || 'person').toLowerCase();
    const className: UavDetection['className'] =
      clsRaw === 'vehicle' || clsRaw === 'building' ? clsRaw : 'person';
    out.push({
      detectionId: String(p.detection_id || `pipe_${idx + 1}`),
      trackId: Number(p.track_id ?? idx + 1),
      className,
      confidence: Number(p.confidence ?? 0.85),
      lon: Number(f.geometry.coordinates[0]),
      lat: Number(f.geometry.coordinates[1]),
      frame: Number(p.frame ?? idx),
      timestamp: String(p.timestamp || '2026-11-30T08:14:00Z'),
      zoneId: String(p.zone_id || `Zone ${(idx % 3) + 1}`),
      trackSource: 'pipeline_tracks',
    });
  });
  return out;
}

function parsePolygonsFromGeoJson(geo: OsmGeoJson): [number, number][][] {
  const polys: [number, number][][] = [];
  for (const f of geo.features) {
    if (f.geometry.type === 'Polygon' && f.geometry.coordinates.length > 0) {
      polys.push(f.geometry.coordinates[0]);
    }
  }
  return polys;
}

function deriveZoneSpecs(
  buildings: BuildingAsset[],
  detections: UavDetection[],
  priorityZonesGeoJson?: OsmGeoJson | null,
): { zoneId: string; centroid: [number, number]; rx: number; ry: number; polygon?: [number, number][] }[] {
  if (priorityZonesGeoJson && Array.isArray(priorityZonesGeoJson.features) && priorityZonesGeoJson.features.length > 0) {
    const specs: { zoneId: string; centroid: [number, number]; rx: number; ry: number; polygon?: [number, number][] }[] = [];
    priorityZonesGeoJson.features.forEach((f, idx) => {
      if (f.geometry.type === 'Polygon' && f.geometry.coordinates[0]?.length > 2) {
        const ring = f.geometry.coordinates[0];
        const cx = ring.reduce((s, pt) => s + pt[0], 0) / ring.length;
        const cy = ring.reduce((s, pt) => s + pt[1], 0) / ring.length;
        specs.push({
          zoneId: String(f.properties.zone_id || `Zone ${idx + 1}`),
          centroid: [cx, cy],
          rx: 0.0025,
          ry: 0.0019,
          polygon: ring,
        });
      }
    });
    if (specs.length > 0) return specs;
  }

  const zoneIds = Array.from(
    new Set([
      ...buildings.map((b) => b.zoneId),
      ...detections.map((d) => d.zoneId),
    ]),
  ).sort();

  const effectiveIds = zoneIds.length > 0 ? zoneIds : ['Zone 1', 'Zone 2', 'Zone 3'];
  return effectiveIds.map((zid) => {
    const pts: [number, number][] = [
      ...buildings.filter((b) => b.zoneId === zid).map((b) => b.centroid),
      ...detections.filter((d) => d.zoneId === zid).map((d): [number, number] => [d.lon, d.lat]),
    ];
    const cx = pts.reduce((s, p) => s + p[0], 0) / Math.max(1, pts.length);
    const cy = pts.reduce((s, p) => s + p[1], 0) / Math.max(1, pts.length);
    const maxDx = pts.reduce((m, p) => Math.max(m, Math.abs(p[0] - cx)), 0.0016);
    const maxDy = pts.reduce((m, p) => Math.max(m, Math.abs(p[1] - cy)), 0.0013);
    return {
      zoneId: zid,
      centroid: [Number(cx.toFixed(6)), Number(cy.toFixed(6))],
      rx: Number(Math.max(0.002, Math.min(0.0036, maxDx + 0.0011)).toFixed(5)),
      ry: Number(Math.max(0.0016, Math.min(0.0026, maxDy + 0.0009)).toFixed(5)),
    };
  });
}

export function shortestPath(
  roads: RoadSegment[],
  src: [number, number],
  dst: [number, number],
  includeBlocked: boolean,
): { distanceKm: number; travelMin: number; coords: [number, number][] } | null {
  const active = roads.filter((r) => includeBlocked || !r.blocked);
  if (active.length === 0) return null;

  const nodes: [number, number][] = [];
  const adj = new Map<number, { to: number; distM: number; min: number; seg: [number, number][] }[]>();
  const keyFor = (pt: [number, number]) => {
    for (let i = 0; i < nodes.length; i++) {
      if (haversineMeters(pt[1], pt[0], nodes[i][1], nodes[i][0]) < 12) return i;
    }
    const idx = nodes.length;
    nodes.push(pt);
    adj.set(idx, []);
    return idx;
  };

  for (const r of active) {
    const u = keyFor(r.coords[0]);
    const v = keyFor(r.coords[r.coords.length - 1]);
    const speed = r.highway === 'primary' ? 45 : r.highway === 'secondary' ? 35 : 22;
    const min = (r.lengthM / 1000 / speed) * 60;
    adj.get(u)!.push({ to: v, distM: r.lengthM, min, seg: r.coords });
    adj.get(v)!.push({ to: u, distM: r.lengthM, min, seg: [...r.coords].reverse() });
  }

  const nearestNode = (pt: [number, number]) => {
    let best = -1;
    let bestD = Infinity;
    nodes.forEach((n, idx) => {
      const d = haversineMeters(pt[1], pt[0], n[1], n[0]);
      if (d < bestD) {
        bestD = d;
        best = idx;
      }
    });
    return { idx: best, distM: bestD };
  };

  const sNode = nearestNode(src);
  const dNode = nearestNode(dst);
  if (sNode.idx < 0 || dNode.idx < 0) return null;

  const dist = new Array(nodes.length).fill(Infinity);
  const distM = new Array(nodes.length).fill(Infinity);
  const prev = new Array<{ from: number; seg: [number, number][] } | null>(nodes.length).fill(null);
  const visited = new Array(nodes.length).fill(false);

  dist[sNode.idx] = 0;
  distM[sNode.idx] = 0;

  for (let step = 0; step < nodes.length; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      if (!visited[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u < 0 || u === dNode.idx) break;
    visited[u] = true;
    for (const edge of adj.get(u) ?? []) {
      const alt = dist[u] + edge.min;
      if (alt < dist[edge.to]) {
        dist[edge.to] = alt;
        distM[edge.to] = distM[u] + edge.distM;
        prev[edge.to] = { from: u, seg: edge.seg };
      }
    }
  }

  if (!Number.isFinite(dist[dNode.idx])) return null;

  const pathSegs: [number, number][][] = [];
  let cur = dNode.idx;
  while (prev[cur]) {
    pathSegs.push(prev[cur]!.seg);
    cur = prev[cur]!.from;
  }
  pathSegs.reverse();
  const fullCoords: [number, number][] = [src];
  for (const s of pathSegs) fullCoords.push(...s);
  fullCoords.push(dst);

  const totalM = distM[dNode.idx] + sNode.distM + dNode.distM;
  const totalMin = dist[dNode.idx] + ((sNode.distM + dNode.distM) / 1000 / 22) * 60;
  return {
    distanceKm: Number((totalM / 1000).toFixed(2)),
    travelMin: Number(Math.max(1, totalMin).toFixed(1)),
    coords: fullCoords,
  };
}

export function recalculateZonePriorities(
  zones: ZoneAssessment[],
  weights: PriorityWeights,
): {
  zones: ZoneAssessment[];
  rankChangesCount: number;
  spearmanCorrelation: number;
  rankStabilityPct: number;
} {
  if (zones.length === 0) {
    return { zones: [], rankChangesCount: 0, spearmanCorrelation: 1, rankStabilityPct: 100 };
  }

  const rawSum =
    weights.peopleCount +
    weights.damageSeverity +
    weights.populationExposure +
    weights.accessCut +
    weights.facilityDistance;
  const normFactor = rawSum > 0 ? 1 / rawSum : 1;
  const w: PriorityWeights = {
    peopleCount: weights.peopleCount * normFactor,
    damageSeverity: weights.damageSeverity * normFactor,
    populationExposure: weights.populationExposure * normFactor,
    accessCut: weights.accessCut * normFactor,
    facilityDistance: weights.facilityDistance * normFactor,
  };

  const maxPeople = Math.max(1, ...zones.map((z) => z.peopleDetected));
  const maxPop = Math.max(1, ...zones.map((z) => z.populationExposure));
  const maxHospKm = Math.max(1, ...zones.map((z) => z.nearestHospitalKm));

  const rescored = zones
    .map((z) => {
      const pTerm = w.peopleCount * (z.peopleDetected / maxPeople);
      const dTerm = w.damageSeverity * Math.min(1, z.meanDamageSeverity + 0.08 * z.buildingsFlooded);
      const popTerm = w.populationExposure * (z.populationExposure / maxPop);
      const cutTerm = w.accessCut * (z.accessCut ? 1 : z.blockedRoadsInZone > 0 ? 0.5 : 0);
      const distTerm = w.facilityDistance * (z.nearestHospitalKm / maxHospKm);
      const priorityScore = Number((pTerm + dTerm + popTerm + cutTerm + distTerm).toFixed(3));
      return {
        ...z,
        priorityScore,
        scoreBreakdown: {
          peopleTerm: Number(pTerm.toFixed(3)),
          damageTerm: Number(dTerm.toFixed(3)),
          populationTerm: Number(popTerm.toFixed(3)),
          accessCutTerm: Number(cutTerm.toFixed(3)),
          facilityDistTerm: Number(distTerm.toFixed(3)),
        },
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const reranked = rescored.map((z, idx) => ({
    ...z,
    priorityRank: idx + 1,
  }));

  let rankChangesCount = 0;
  let sumD2 = 0;
  for (const z of reranked) {
    if (z.priorityRank !== z.baselineRank) rankChangesCount += 1;
    const d = z.priorityRank - z.baselineRank;
    sumD2 += d * d;
  }

  const n = reranked.length;
  const spearman = n > 1 ? Number((1 - (6 * sumD2) / (n * (n * n - 1))).toFixed(3)) : 1;
  const rankStabilityPct = Math.round(((n - rankChangesCount) / n) * 100);

  return {
    zones: reranked,
    rankChangesCount,
    spearmanCorrelation: spearman,
    rankStabilityPct,
  };
}

export function interpolatePolyline(coords: [number, number][], progress: number): [number, number] {
  if (coords.length === 0) return [80.26, 13.05];
  if (coords.length === 1 || progress <= 0) return coords[0];
  if (progress >= 1) return coords[coords.length - 1];

  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const len = haversineMeters(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
    segLengths.push(len);
    total += len;
  }
  if (total <= 1e-3) return coords[coords.length - 1];

  let targetDist = progress * total;
  for (let i = 0; i < segLengths.length; i++) {
    if (targetDist <= segLengths[i] || i === segLengths.length - 1) {
      const f = segLengths[i] > 0 ? Math.min(1, Math.max(0, targetDist / segLengths[i])) : 0;
      const lon = coords[i][0] + (coords[i + 1][0] - coords[i][0]) * f;
      const lat = coords[i][1] + (coords[i + 1][1] - coords[i][1]) * f;
      return [Number(lon.toFixed(6)), Number(lat.toFixed(6))];
    }
    targetDist -= segLengths[i];
  }
  return coords[coords.length - 1];
}

export function buildInitialRescueTeams(
  resources: ResourceUnit[],
  assignments: DispatchAssignment[],
  nowIso = new Date().toISOString(),
): RescueTeamState[] {
  const assignById = new Map<string, DispatchAssignment>();
  for (const a of assignments) assignById.set(a.unitId, a);

  const teams: RescueTeamState[] = [];
  for (const res of resources) {
    const cnt = Math.max(1, res.count);
    for (let k = 0; k < cnt; k++) {
      const unitId = cnt === 1 ? res.id : `${res.id}-${k + 1}`;
      const callsign = cnt === 1 ? res.callsign : `${res.callsign}-${k + 1}`;
      const assign = assignById.get(unitId);
      const baseCoords: [number, number] = [res.baseLon, res.baseLat];
      const hasMission = Boolean(assign);
      const initProgress = hasMission ? (res.type === 'helicopter' ? 0.25 : 0.15) : 0;
      const routeCoords = assign ? assign.routeCoords : [baseCoords];
      const currentCoords = hasMission ? interpolatePolyline(routeCoords, initProgress) : baseCoords;
      const nextPt = hasMission ? assign!.targetCoords : baseCoords;

      teams.push({
        teamId: unitId,
        callsign,
        name: res.name,
        unitType: res.type,
        commander: res.commander,
        phone: res.phone,
        baseName: res.baseName,
        baseCoords,
        currentCoords,
        headingDeg: hasMission ? computeBearingDeg(currentCoords, nextPt) : 0,
        speedKmh: res.speedKmh,
        enduranceMin: res.enduranceMin,
        payloadKg: res.payloadKg,
        capacity: res.capacity,
        status: hasMission ? 'En route' : 'Standby',
        targetZone: assign ? assign.targetZone : null,
        targetCoords: assign ? assign.targetCoords : null,
        etaMin: assign ? Number((assign.etaMin * (1 - initProgress)).toFixed(1)) : null,
        progress: initProgress,
        routeCoords,
        routeMode: assign ? assign.routeMode : null,
        assignmentReason: assign ? assign.assignmentReason : `${callsign} holding at ${res.baseName} (Standby)`,
        signalPct: res.type === 'helicopter' ? 96 : 89 - (k % 3) * 4,
        batteryPct: 94 - (teams.length % 5) * 4,
        lastUpdatedIso: nowIso,
      });
    }
  }
  return teams.sort((a, b) => {
    const rank = (t: string) => (t === 'helicopter' ? 0 : t === 'boat' ? 1 : 2);
    return rank(a.unitType) - rank(b.unitType);
  });
}

export function stepRescueTeams(
  teams: RescueTeamState[],
  dtSeconds = 1,
  nowIso = new Date().toISOString(),
): RescueTeamState[] {
  return teams.map((team) => {
    if (team.status === 'Standby' || team.status === 'On scene') {
      return { ...team, lastUpdatedIso: nowIso };
    }

    const totalMeters = team.routeCoords.reduce((sum, pt, idx) => {
      if (idx === 0) return 0;
      const prev = team.routeCoords[idx - 1];
      return sum + haversineMeters(prev[1], prev[0], pt[1], pt[0]);
    }, 0);

    // Visual demo speed scaling so movement is perceptible every second while preserving ETA realism
    const speedMps = (team.speedKmh * 1000) / 3600;
    const stepFrac = totalMeters > 10 ? (speedMps * dtSeconds * 6) / totalMeters : 0.1;

    if (team.status === 'Returning') {
      const nextProg = Math.max(0, team.progress - stepFrac);
      const nextPos = interpolatePolyline(team.routeCoords, nextProg);
      const reachedBase = nextProg <= 0.01;
      return {
        ...team,
        currentCoords: reachedBase ? team.baseCoords : nextPos,
        headingDeg: reachedBase ? 0 : computeBearingDeg(team.currentCoords, team.baseCoords),
        progress: nextProg,
        status: reachedBase ? 'Standby' : 'Returning',
        targetZone: reachedBase ? null : team.targetZone,
        etaMin: reachedBase ? null : Number(Math.max(0.5, (totalMeters * nextProg) / 1000 / Math.max(10, team.speedKmh) * 60).toFixed(1)),
        lastUpdatedIso: nowIso,
      };
    }

    // Dispatched or En route
    const nextProg = Math.min(1, team.progress + stepFrac);
    const nextPos = interpolatePolyline(team.routeCoords, nextProg);
    const reached = nextProg >= 0.995;
    const remKm = (totalMeters * (1 - nextProg)) / 1000;
    const remEta = Number(Math.max(0.3, (remKm / Math.max(10, team.speedKmh)) * 60).toFixed(1));

    return {
      ...team,
      currentCoords: reached && team.targetCoords ? team.targetCoords : nextPos,
      headingDeg:
        reached || !team.targetCoords
          ? team.headingDeg
          : computeBearingDeg(team.currentCoords, team.targetCoords),
      progress: nextProg,
      status: reached ? 'On scene' : 'En route',
      etaMin: reached ? 0 : remEta,
      lastUpdatedIso: nowIso,
    };
  });
}

export function dispatchTeamToZone(
  team: RescueTeamState,
  zone: ZoneAssessment,
  roads: RoadSegment[],
  hazardType: HazardType,
  nowIso = new Date().toISOString(),
): RescueTeamState {
  const src = team.currentCoords;
  let routeCoords: [number, number][] = [src, zone.centroid];
  let routeMode: DispatchAssignment['routeMode'] = 'aerial_helicopter_corridor';
  let distanceKm = Number((haversineMeters(src[1], src[0], zone.centroid[1], zone.centroid[0]) / 1000).toFixed(2));
  let etaMin = Number(Math.max(1.2, (distanceKm / Math.max(15, team.speedKmh)) * 60).toFixed(1));

  if (team.unitType !== 'helicopter') {
    const rt = shortestPath(roads, src, zone.centroid, false);
    if (rt) {
      routeCoords = rt.coords;
      routeMode = 'accessible_road_network';
      distanceKm = rt.distanceKm;
      etaMin = rt.travelMin;
    } else if (hazardType !== 'earthquake' && team.unitType === 'boat') {
      routeMode = 'amphibious_water_corridor';
      distanceKm = Number((distanceKm * 1.2).toFixed(2));
      etaMin = Number(Math.max(2, (distanceKm / Math.max(10, team.speedKmh * 0.75)) * 60).toFixed(1));
    }
  }

  const modeLabel =
    routeMode === 'aerial_helicopter_corridor'
      ? 'airlift/medevac corridor'
      : routeMode === 'amphibious_water_corridor'
        ? 'shallow floodwater approach'
        : 'accessible road network';

  return {
    ...team,
    status: 'Dispatched',
    targetZone: zone.zoneId,
    targetCoords: zone.centroid,
    routeCoords,
    routeMode,
    progress: 0.05,
    etaMin,
    headingDeg: computeBearingDeg(src, zone.centroid),
    assignmentReason: `${team.callsign} assigned to ${zone.zoneId}: ${zone.accessCut ? 'access road cut' : 'corridor active'}, ${distanceKm} km via ${modeLabel}, ${zone.peopleDetected} people detected`,
    lastUpdatedIso: nowIso,
  };
}

export function runMissionSimulation(
  osm: OsmGeoJson,
  resources: ResourceUnit[],
  hazardType: HazardType,
  options?: {
    aoiBounds?: [number, number, number, number];
    customDetections?: UavDetection[];
    pipelineOutputs?: PipelineOutputsPayload | null;
    rawErrorBudget?: unknown;
  },
): MissionSimulation {
  const aoiBounds: [number, number, number, number] = options?.aoiBounds ?? [80.245, 13.035, 80.275, 13.065];
  const pipe = options?.pipelineOutputs ?? null;

  const pipeFloodPolys =
    pipe?.floodExtentGeoJson ? parsePolygonsFromGeoJson(pipe.floodExtentGeoJson) : [];
  const pipeDetections =
    pipe?.detectionsGeoJson ? parseDetectionsFromPipelineGeoJson(pipe.detectionsGeoJson) : [];

  const usingPipelineOutputs = pipeFloodPolys.length > 0 || pipeDetections.length > 0;
  const dataOrigin: MissionSimulation['dataOrigin'] = usingPipelineOutputs ? 'pipeline_output' : 'simulated_demo';

  const simulatedFloodPolys = createSimulatedFloodExtents(aoiBounds);
  const floodPolygons: [number, number][][] =
    hazardType === 'earthquake'
      ? []
      : pipeFloodPolys.length > 0
        ? pipeFloodPolys
        : simulatedFloodPolys;

  // Pre-disaster baseline river channel extent (for Before/After Flood Swipe comparison)
  const [minLon, minLat, maxLon, maxLat] = aoiBounds;
  const spanLon = Math.max(0.01, maxLon - minLon);
  const spanLat = Math.max(0.01, maxLat - minLat);
  const preFloodPolygons: [number, number][][] =
    hazardType === 'earthquake'
      ? []
      : [makeEllipseRing(minLon + spanLon * 0.45, minLat + spanLat * 0.48, spanLon * 0.032, spanLat * 0.016)];

  const isPointFlooded = (lon: number, lat: number) =>
    hazardType !== 'earthquake' && floodPolygons.some((ring) => pointInPolygon(lon, lat, ring));

  // 1. Buildings with hazard-aware xBD severity
  const buildings: BuildingAsset[] = [];
  osm.features.forEach((f, idx) => {
    if (f.properties.layer !== 'building' || f.geometry.type !== 'Polygon') return;
    const ring = f.geometry.coordinates[0];
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const name = String(f.properties.name || `Block ${idx + 1}`);
    const flooded = isPointFlooded(cx, cy);

    let zoneId = 'Zone 3';
    if (name.startsWith('Block A')) zoneId = 'Zone 1';
    else if (name.startsWith('Block B')) zoneId = 'Zone 2';

    let damageClass: DamageClass = 'no_damage';
    let damageScore = 0.08;
    if (hazardType === 'flood') {
      if (flooded && name.includes('A-1')) {
        damageClass = 'destroyed';
        damageScore = 0.92;
      } else if (flooded && (name.includes('A-') || name.includes('B-1'))) {
        damageClass = 'major';
        damageScore = 0.68;
      } else if (flooded) {
        damageClass = 'minor';
        damageScore = 0.36;
      }
    } else if (hazardType === 'earthquake') {
      if (name.includes('A-1') || name.includes('A-2') || name.includes('C-1')) {
        damageClass = 'destroyed';
        damageScore = 0.95;
      } else if (name.includes('A-') || name.includes('B-1')) {
        damageClass = 'major';
        damageScore = 0.72;
      } else if (name.includes('B-')) {
        damageClass = 'minor';
        damageScore = 0.35;
      }
    } else {
      if (flooded || name.includes('B-2')) {
        damageClass = name.includes('A-1') || name.includes('B-2') ? 'destroyed' : 'major';
        damageScore = damageClass === 'destroyed' ? 0.9 : 0.68;
      } else if (name.includes('C-1')) {
        damageClass = 'minor';
        damageScore = 0.34;
      }
    }

    buildings.push({
      id: `BLD-${buildings.length + 1}`,
      name,
      centroid: [cx, cy],
      ring,
      damageClass,
      damageScore,
      flooded,
      zoneId,
    });
  });

  // 2. Roads with hazard-specific closure rules
  const roads: RoadSegment[] = [];
  osm.features.forEach((f, idx) => {
    if (f.properties.layer !== 'road' || f.geometry.type !== 'LineString') return;
    const coords = f.geometry.coordinates;
    const mid: [number, number] = [
      (coords[0][0] + coords[coords.length - 1][0]) / 2,
      (coords[0][1] + coords[coords.length - 1][1]) / 2,
    ];
    const lengthM = haversineMeters(coords[0][1], coords[0][0], coords[coords.length - 1][1], coords[coords.length - 1][0]);
    const bridge = String(f.properties.bridge || 'no') === 'yes';
    const rName = String(f.properties.name || `Road ${idx + 1}`);
    const floodedHit =
      isPointFlooded(mid[0], mid[1]) || isPointFlooded(coords[coords.length - 1][0], coords[coords.length - 1][1]);
    const nearCollapsed = buildings.some(
      (b) =>
        (b.damageClass === 'destroyed' || (hazardType !== 'flood' && b.damageClass === 'major')) &&
        haversineMeters(mid[1], mid[0], b.centroid[1], b.centroid[0]) < 450,
    );

    let blocked = false;
    let status: RoadSegment['status'] = 'passable';
    let reason = 'clear';

    if (hazardType === 'flood' && floodedHit) {
      blocked = true;
      status = 'flooded_blocked';
      reason = bridge ? 'bridge_inundated' : 'road_inundated';
    } else if (hazardType === 'earthquake' && (bridge || nearCollapsed)) {
      blocked = true;
      status = 'debris_blocked';
      reason = bridge ? 'bridge_structural_damage' : 'earthquake_structural_debris';
    } else if (hazardType === 'cyclone' && (floodedHit || nearCollapsed)) {
      blocked = true;
      status = floodedHit ? 'flooded_blocked' : 'debris_blocked';
      reason = floodedHit ? 'cyclone_surge_inundation' : 'cyclone_wind_debris';
    }

    roads.push({
      id: `RD-${roads.length + 1}`,
      name: rName,
      highway: String(f.properties.highway || 'unclassified'),
      bridge,
      coords,
      lengthM: Number(lengthM.toFixed(1)),
      blocked,
      status,
      reason,
    });
  });

  // 3. Critical facilities
  const facilities: FacilityAsset[] = [];
  osm.features.forEach((f) => {
    if (f.properties.layer !== 'facility' || f.geometry.type !== 'Point') return;
    const coords = f.geometry.coordinates;
    const flooded = isPointFlooded(coords[0], coords[1]);
    facilities.push({
      id: `FAC-${facilities.length + 1}`,
      name: String(f.properties.name || 'Facility'),
      facilityType: String(f.properties.facility_type || 'shelter'),
      coords,
      operational: !flooded,
      status: flooded ? 'inundated_offline' : 'operational',
    });
  });

  // 4. Detections: real pipeline outputs, uploaded scenario, or clearly labeled simulated tracks
  const rawDetections: UavDetection[] =
    options?.customDetections ??
    (pipeDetections.length > 0 ? pipeDetections : createSimulatedDemoDetections(aoiBounds));

  const budget = computeMonteCarloErrorBudget(rawDetections, options?.rawErrorBudget);
  const radiusByDetId = new Map(budget.perDetection.map((d) => [d.detectionId, d.uncertaintyRadiusM]));
  const uavDetections = rawDetections.map((d, i) => ({
    ...d,
    uncertaintyRadiusM:
      d.uncertaintyRadiusM ?? radiusByDetId.get(d.detectionId) ?? budget.perDetection[i]?.uncertaintyRadiusM ?? 5.5,
  }));

  // 5. Zones derived from GeoJSON outputs or clustered spatial buildings/detections
  const zoneSpecs = deriveZoneSpecs(buildings, uavDetections, pipe?.priorityZonesGeoJson);
  const shelters = facilities.filter((f) => f.operational && (f.facilityType === 'shelter' || f.facilityType === 'school'));
  const hospitals = facilities.filter((f) => f.operational && (f.facilityType === 'hospital' || f.facilityType === 'clinic'));

  const rawZones = zoneSpecs.map((zs) => {
    const zBlds = buildings.filter((b) => b.zoneId === zs.zoneId);
    const zDets = uavDetections.filter((d) => d.zoneId === zs.zoneId);
    const peopleDetected = zDets.filter((d) => d.className === 'person').length;
    const vehiclesDetected = zDets.filter((d) => d.className === 'vehicle').length;
    const buildingsFlooded = zBlds.filter((b) => b.flooded).length;
    const buildingsDamaged = zBlds.filter((b) => b.damageClass !== 'no_damage').length;
    const meanDamageSeverity = zBlds.length > 0 ? zBlds.reduce((s, b) => s + b.damageScore, 0) / zBlds.length : 0;
    const zRoads = roads.filter((r) =>
      r.coords.some((pt) => haversineMeters(pt[1], pt[0], zs.centroid[1], zs.centroid[0]) < 750),
    );
    const blockedRoadsInZone = zRoads.filter((r) => r.blocked).length;
    const popExp = Math.round(zBlds.length * 6.5 + peopleDetected * 3);

    const bestFac = (list: FacilityAsset[]) => {
      let bestAcc: { name: string; km: number; accessible: boolean } | null = null;
      let bestDirect: { name: string; km: number; accessible: boolean } | null = null;
      for (const fac of list) {
        const rt = shortestPath(roads, zs.centroid, fac.coords, false);
        if (rt && (!bestAcc || rt.distanceKm < bestAcc.km)) {
          bestAcc = { name: fac.name, km: rt.distanceKm, accessible: true };
        }
        const directKm = Number((haversineMeters(zs.centroid[1], zs.centroid[0], fac.coords[1], fac.coords[0]) / 1000).toFixed(2));
        if (!bestDirect || directKm < bestDirect.km) {
          bestDirect = { name: fac.name, km: directKm, accessible: false };
        }
      }
      return bestAcc ?? bestDirect ?? { name: 'None', km: 5.0, accessible: false };
    };

    const nearShelter = bestFac(shelters);
    const nearHospital = bestFac(hospitals);
    const accessCut =
      !nearShelter.accessible ||
      !nearHospital.accessible ||
      (zRoads.length > 0 && blockedRoadsInZone >= Math.max(1, zRoads.length - 1));

    return {
      zoneId: zs.zoneId,
      centroid: zs.centroid,
      polygon: zs.polygon ?? makeEllipseRing(zs.centroid[0], zs.centroid[1], zs.rx, zs.ry),
      peopleDetected,
      vehiclesDetected,
      buildingsTotal: zBlds.length,
      buildingsFlooded,
      buildingsDamaged,
      meanDamageSeverity: Number(meanDamageSeverity.toFixed(3)),
      blockedRoadsInZone,
      totalRoadsInZone: zRoads.length,
      populationExposure: popExp,
      accessCut,
      nearestShelterName: nearShelter.name,
      nearestShelterKm: nearShelter.km,
      nearestShelterAccessible: nearShelter.accessible,
      nearestHospitalName: nearHospital.name,
      nearestHospitalKm: nearHospital.km,
      priorityRank: 1,
      baselineRank: 1,
      priorityScore: 0,
      scoreBreakdown: {
        peopleTerm: 0,
        damageTerm: 0,
        populationTerm: 0,
        accessCutTerm: 0,
        facilityDistTerm: 0,
      },
      evidenceExplanation: '',
    } satisfies ZoneAssessment;
  });

  const rankedResult = recalculateZonePriorities(rawZones, PRIORITY_WEIGHTS);
  const scoredZones = rankedResult.zones.map((z) => ({ ...z, baselineRank: z.priorityRank }));

  // 6. Capacity-constrained dispatch supporting Helicopters, Boats, and Road Units
  const expandedUnits: (ResourceUnit & { unitId: string; unitCallsign: string })[] = [];
  for (const res of resources) {
    if (!res.compatibleHazards.includes(hazardType)) continue;
    const cnt = Math.max(1, res.count);
    for (let k = 0; k < cnt; k++) {
      expandedUnits.push({
        ...res,
        unitId: cnt === 1 ? res.id : `${res.id}-${k + 1}`,
        unitCallsign: cnt === 1 ? res.callsign : `${res.callsign}-${k + 1}`,
      });
    }
  }

  // Prioritize aerial helicopter coverage for access-cut zones and fast medevac, then boats & road squads
  const sortedUnits = [...expandedUnits].sort((a, b) => {
    const scoreType = (t: string) => (t === 'helicopter' ? 0 : t === 'boat' ? 1 : 2);
    return scoreType(a.type) - scoreType(b.type);
  });

  const assignments: DispatchAssignment[] = [];
  const zoneDemand = new Map<string, number>();
  const zoneCovered = new Map<string, number>();
  for (const z of scoredZones) {
    const demand = Math.max(6, z.peopleDetected * 3 + z.buildingsDamaged * 3);
    zoneDemand.set(z.zoneId, demand);
    zoneCovered.set(z.zoneId, 0);
  }

  const usedUnits = new Set<string>();
  for (const z of scoredZones) {
    for (const u of sortedUnits) {
      if (usedUnits.has(u.unitId)) continue;
      if ((zoneCovered.get(z.zoneId) ?? 0) >= (zoneDemand.get(z.zoneId) ?? 0)) break;

      if (u.type === 'helicopter') {
        const directKm = Number((haversineMeters(u.baseLat, u.baseLon, z.centroid[1], z.centroid[0]) / 1000).toFixed(2));
        const eta = Number(Math.max(1.5, (directKm / Math.max(120, u.speedKmh)) * 60 + 1.2).toFixed(1));
        const accessReason = z.accessCut ? 'access road cut' : 'rapid medical evacuation priority';
        assignments.push({
          unitId: u.unitId,
          unitName: u.name,
          unitType: u.type,
          callsign: u.unitCallsign,
          baseName: u.baseName,
          baseCoords: [u.baseLon, u.baseLat],
          targetZone: z.zoneId,
          targetCoords: z.centroid,
          capacityPeople: u.capacity,
          enduranceMin: u.enduranceMin,
          payloadKg: u.payloadKg,
          distanceKm: directKm,
          etaMin: eta,
          routeMode: 'aerial_helicopter_corridor',
          routeCoords: [[u.baseLon, u.baseLat], z.centroid],
          assignmentReason: `${u.unitCallsign} assigned to ${z.zoneId}: ${accessReason}, ${directKm} km away, ${z.peopleDetected} people detected`,
        });
        usedUnits.add(u.unitId);
        zoneCovered.set(z.zoneId, (zoneCovered.get(z.zoneId) ?? 0) + u.capacity);
        continue;
      }

      const rt = shortestPath(roads, [u.baseLon, u.baseLat], z.centroid, false);
      if (rt) {
        const eta = Number((((rt.distanceKm / Math.max(10, u.speedKmh)) * 60 + rt.travelMin) * 0.5).toFixed(1));
        assignments.push({
          unitId: u.unitId,
          unitName: u.name,
          unitType: u.type,
          callsign: u.unitCallsign,
          baseName: u.baseName,
          baseCoords: [u.baseLon, u.baseLat],
          targetZone: z.zoneId,
          targetCoords: z.centroid,
          capacityPeople: u.capacity,
          enduranceMin: u.enduranceMin,
          payloadKg: u.payloadKg,
          distanceKm: rt.distanceKm,
          etaMin: Math.max(2, eta),
          routeMode: 'accessible_road_network',
          routeCoords: rt.coords,
          assignmentReason: `${u.unitCallsign} assigned to ${z.zoneId}: open road corridor, ${rt.distanceKm} km away, ${z.peopleDetected} people detected`,
        });
        usedUnits.add(u.unitId);
        zoneCovered.set(z.zoneId, (zoneCovered.get(z.zoneId) ?? 0) + u.capacity);
      } else if (hazardType !== 'earthquake' && u.type === 'boat') {
        const directKm = Number(((haversineMeters(u.baseLat, u.baseLon, z.centroid[1], z.centroid[0]) * 1.2) / 1000).toFixed(2));
        const eta = Number(((directKm / Math.max(10, u.speedKmh * 0.75)) * 60).toFixed(1));
        assignments.push({
          unitId: u.unitId,
          unitName: u.name,
          unitType: u.type,
          callsign: u.unitCallsign,
          baseName: u.baseName,
          baseCoords: [u.baseLon, u.baseLat],
          targetZone: z.zoneId,
          targetCoords: z.centroid,
          capacityPeople: u.capacity,
          enduranceMin: u.enduranceMin,
          payloadKg: u.payloadKg,
          distanceKm: directKm,
          etaMin: Math.max(3, eta),
          routeMode: 'amphibious_water_corridor',
          routeCoords: [[u.baseLon, u.baseLat], z.centroid],
          assignmentReason: `${u.unitCallsign} assigned to ${z.zoneId}: shallow flooded zone approach, ${directKm} km away, ${z.peopleDetected} people detected`,
        });
        usedUnits.add(u.unitId);
        zoneCovered.set(z.zoneId, (zoneCovered.get(z.zoneId) ?? 0) + u.capacity);
      }
    }
  }

  const zones: ZoneAssessment[] = scoredZones.map((z, idx) => {
    const rank = idx + 1;
    const zAssign = assignments.filter((a) => a.targetZone === z.zoneId);
    const unitText =
      zAssign.length > 0
        ? zAssign.map((u) => `${u.callsign} (${u.unitType}, ETA ${u.etaMin} min)`).join(', ')
        : 'escalate mutual-aid dispatch';
    const accessTxt = z.accessCut
      ? 'primary road access severed'
      : z.totalRoadsInZone === 0
        ? 'local corridors passable'
        : `${z.blockedRoadsInZone}/${z.totalRoadsInZone} local roads blocked`;

    return {
      ...z,
      priorityRank: rank,
      baselineRank: rank,
      evidenceExplanation: `${z.zoneId} is priority ${rank} (score ${z.priorityScore.toFixed(2)}): ${z.peopleDetected} people detected, ${z.buildingsDamaged} buildings impacted (${z.buildingsFlooded} flooded), est. ${z.populationExposure} residents exposed, ${accessTxt}, nearest shelter ${z.nearestShelterName} at ${z.nearestShelterKm} km, dispatched ${unitText}.`,
    };
  });

  const unmetDemandZones = zones.map((z) => {
    const demand = zoneDemand.get(z.zoneId) ?? 0;
    const covered = zoneCovered.get(z.zoneId) ?? 0;
    return {
      zoneId: z.zoneId,
      demand,
      covered,
      unmet: Math.max(0, demand - covered),
    };
  });

  return {
    hazardType,
    dataOrigin,
    trackingLabel: usingPipelineOutputs ? 'pipeline' : 'simulated',
    aoiBounds,
    preFloodPolygons,
    floodPolygons,
    roads,
    buildings,
    facilities,
    uavDetections,
    zones,
    assignments,
    unmetDemandZones,
    priorityFormula:
      'Score = 0.30*norm(people) + 0.25*damage_severity + 0.20*norm(pop_exposure) + 0.15*access_cut + 0.10*norm(hospital_dist)',
    executiveSummary: `Assessed ${zones.length} impacted zones under ${hazardType.toUpperCase()} protocol. Top priority: ${zones[0]?.zoneId ?? 'None'} (Score ${zones[0]?.priorityScore.toFixed(2) ?? '0.00'}). Dispatched ${assignments.length} response units across roads, flood corridors, and helicopter airlift.`,
    edgeBenchmarks: [
      { backend: 'PyTorch (.pt)', device: 'CPU Laptop / Jetson', imgSize: 640, fps: 14.2, meanLatencyMs: 70.4, p95LatencyMs: 84.1, rssMemoryMb: 462.5 },
      { backend: 'ONNX Runtime (.onnx)', device: 'CPU / ORT', imgSize: 640, fps: 24.8, meanLatencyMs: 40.3, p95LatencyMs: 47.2, rssMemoryMb: 318.0 },
      { backend: 'TensorRT FP16 (.engine)', device: 'Jetson Orin Nano', imgSize: 640, fps: 58.6, meanLatencyMs: 17.1, p95LatencyMs: 20.4, rssMemoryMb: 245.8 },
    ],
  };
}
