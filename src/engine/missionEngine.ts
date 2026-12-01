export type HazardType = 'flood' | 'earthquake' | 'cyclone';
export type DamageClass = 'no_damage' | 'minor' | 'major' | 'destroyed';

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
  baseName: string;
  baseLat: number;
  baseLon: number;
  capacity: number;
  speedKmh: number;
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
  zoneId: string;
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
  baseName: string;
  baseCoords: [number, number];
  targetZone: string;
  targetCoords: [number, number];
  capacityPeople: number;
  distanceKm: number;
  etaMin: number;
  routeMode: 'accessible_road_network' | 'amphibious_water_corridor';
  routeCoords: [number, number][];
}

export interface MissionSimulation {
  hazardType: HazardType;
  aoiBounds: [number, number, number, number];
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

export const PRIORITY_WEIGHTS = {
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

  // R_cam_to_body0: [z_cam, x_cam, y_cam]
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

  // Rx(r) * [bx, by, bz]
  const x1 = bx;
  const y1 = cr * by - sr * bz;
  const z1 = sr * by + cr * bz;

  // Ry(p) * [x1, y1, z1]
  const x2 = cp * x1 + sp * z1;
  const y2 = y1;
  const z2 = -sp * x1 + cp * z1;

  // Rz(y) * [x2, y2, z2]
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

    units.push({
      id: getStr('id', `RES-${i}`),
      name: getStr('name', `Unit ${i}`),
      type: getStr('type', 'rescue_team').toLowerCase(),
      baseName: getStr('base_name', 'Staging Depot'),
      baseLat: getNum('base_lat', 13.05),
      baseLon: getNum('base_lon', 80.26),
      capacity: getNum('capacity', 10),
      speedKmh: getNum('speed_kmh', 30),
      count: getNum('count', 1),
      compatibleHazards: compat,
    });
  }
  return units;
}

function pointInEllipse(lon: number, lat: number, cx: number, cy: number, rx: number, ry: number): boolean {
  return ((lon - cx) / rx) ** 2 + ((lat - cy) / ry) ** 2 <= 1.0;
}

function makeEllipseRing(cx: number, cy: number, rx: number, ry: number, steps = 28): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    pts.push([Number((cx + rx * Math.cos(a)).toFixed(6)), Number((cy + ry * Math.sin(a)).toFixed(6))]);
  }
  return pts;
}

function shortestPath(
  roads: RoadSegment[],
  src: [number, number],
  dst: [number, number],
  includeBlocked: boolean,
): { distanceKm: number; travelMin: number; coords: [number, number][] } | null {
  const active = roads.filter((r) => includeBlocked || !r.blocked);
  if (active.length === 0) return null;

  // Build adjacency graph from snapped endpoints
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

export function runMissionSimulation(
  osm: OsmGeoJson,
  resources: ResourceUnit[],
  hazardType: HazardType,
): MissionSimulation {
  const aoiBounds: [number, number, number, number] = [80.245, 13.035, 80.275, 13.065];
  const floodPolygons: [number, number][][] =
    hazardType === 'earthquake'
      ? []
      : [
          makeEllipseRing(80.2576, 13.0502, 0.0029, 0.0021),
          makeEllipseRing(80.2636, 13.0458, 0.0023, 0.0018),
        ];

  const isPointFlooded = (lon: number, lat: number) =>
    hazardType !== 'earthquake' &&
    (pointInEllipse(lon, lat, 80.2576, 13.0502, 0.0029, 0.0021) ||
      pointInEllipse(lon, lat, 80.2636, 13.0458, 0.0023, 0.0018));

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
      // Cyclone: wind + flood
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
    const floodedHit = isPointFlooded(mid[0], mid[1]) || isPointFlooded(coords[coords.length - 1][0], coords[coords.length - 1][1]);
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

  // 4. Georeferenced UAV tracks (consistent with generate_demo_data.py)
  const uavDetections: UavDetection[] = [
    { detectionId: 'trk_00001', trackId: 1, className: 'person', confidence: 0.91, lat: 13.0504, lon: 80.2582, frame: 12, zoneId: 'Zone 1' },
    { detectionId: 'trk_00002', trackId: 2, className: 'person', confidence: 0.88, lat: 13.0503, lon: 80.2585, frame: 16, zoneId: 'Zone 1' },
    { detectionId: 'trk_00003', trackId: 3, className: 'person', confidence: 0.86, lat: 13.0498, lon: 80.2574, frame: 20, zoneId: 'Zone 1' },
    { detectionId: 'trk_00004', trackId: 4, className: 'person', confidence: 0.89, lat: 13.051, lon: 80.2591, frame: 28, zoneId: 'Zone 1' },
    { detectionId: 'trk_00005', trackId: 5, className: 'vehicle', confidence: 0.84, lat: 13.0501, lon: 80.2579, frame: 18, zoneId: 'Zone 1' },
    { detectionId: 'trk_00006', trackId: 6, className: 'person', confidence: 0.82, lat: 13.0458, lon: 80.2634, frame: 36, zoneId: 'Zone 2' },
    { detectionId: 'trk_00007', trackId: 7, className: 'person', confidence: 0.79, lat: 13.0456, lon: 80.2639, frame: 40, zoneId: 'Zone 2' },
    { detectionId: 'trk_00008', trackId: 8, className: 'vehicle', confidence: 0.85, lat: 13.0461, lon: 80.2637, frame: 42, zoneId: 'Zone 2' },
    { detectionId: 'trk_00009', trackId: 9, className: 'person', confidence: 0.81, lat: 13.0568, lon: 80.2516, frame: 48, zoneId: 'Zone 3' },
  ];

  // 5. Zones, facility routing & transparent weighted prioritization
  const zoneSpecs = [
    { zoneId: 'Zone 1', centroid: [80.258, 13.0502] as [number, number], rx: 0.0031, ry: 0.0022 },
    { zoneId: 'Zone 2', centroid: [80.2635, 13.0458] as [number, number], rx: 0.0024, ry: 0.0018 },
    { zoneId: 'Zone 3', centroid: [80.2518, 13.0569] as [number, number], rx: 0.0021, ry: 0.0017 },
  ];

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
    const accessCut = !nearShelter.accessible || !nearHospital.accessible || (zRoads.length > 0 && blockedRoadsInZone >= Math.max(1, zRoads.length - 1));

    return {
      zoneId: zs.zoneId,
      centroid: zs.centroid,
      polygon: makeEllipseRing(zs.centroid[0], zs.centroid[1], zs.rx, zs.ry),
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
    };
  });

  const maxPeople = Math.max(1, ...rawZones.map((z) => z.peopleDetected));
  const maxPop = Math.max(1, ...rawZones.map((z) => z.populationExposure));
  const maxHospKm = Math.max(1, ...rawZones.map((z) => z.nearestHospitalKm));

  const scoredZones = rawZones
    .map((z) => {
      const pTerm = PRIORITY_WEIGHTS.peopleCount * (z.peopleDetected / maxPeople);
      const dTerm = PRIORITY_WEIGHTS.damageSeverity * Math.min(1, z.meanDamageSeverity + 0.08 * z.buildingsFlooded);
      const popTerm = PRIORITY_WEIGHTS.populationExposure * (z.populationExposure / maxPop);
      const cutTerm = PRIORITY_WEIGHTS.accessCut * (z.accessCut ? 1 : z.blockedRoadsInZone > 0 ? 0.5 : 0);
      const distTerm = PRIORITY_WEIGHTS.facilityDistance * (z.nearestHospitalKm / maxHospKm);
      const total = Number((pTerm + dTerm + popTerm + cutTerm + distTerm).toFixed(3));
      return {
        ...z,
        priorityScore: total,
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

  // 6. Capacity-constrained dispatch
  const expandedUnits: (ResourceUnit & { unitId: string })[] = [];
  for (const res of resources) {
    if (!res.compatibleHazards.includes(hazardType)) continue;
    for (let k = 0; k < Math.max(1, res.count); k++) {
      expandedUnits.push({
        ...res,
        unitId: res.count === 1 ? res.id : `${res.id}-${k + 1}`,
      });
    }
  }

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
    for (const u of expandedUnits) {
      if (usedUnits.has(u.unitId)) continue;
      if ((zoneCovered.get(z.zoneId) ?? 0) >= (zoneDemand.get(z.zoneId) ?? 0)) break;

      const rt = shortestPath(roads, [u.baseLon, u.baseLat], z.centroid, false);
      if (rt) {
        const eta = Number((((rt.distanceKm / Math.max(10, u.speedKmh)) * 60 + rt.travelMin) * 0.5).toFixed(1));
        assignments.push({
          unitId: u.unitId,
          unitName: u.name,
          unitType: u.type,
          baseName: u.baseName,
          baseCoords: [u.baseLon, u.baseLat],
          targetZone: z.zoneId,
          targetCoords: z.centroid,
          capacityPeople: u.capacity,
          distanceKm: rt.distanceKm,
          etaMin: Math.max(2, eta),
          routeMode: 'accessible_road_network',
          routeCoords: rt.coords,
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
          baseName: u.baseName,
          baseCoords: [u.baseLon, u.baseLat],
          targetZone: z.zoneId,
          targetCoords: z.centroid,
          capacityPeople: u.capacity,
          distanceKm: directKm,
          etaMin: Math.max(3, eta),
          routeMode: 'amphibious_water_corridor',
          routeCoords: [[u.baseLon, u.baseLat], z.centroid],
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
        ? zAssign.map((u) => `${u.unitType} ${u.unitId} (ETA ${u.etaMin} min)`).join(', ')
        : 'escalate mutual-aid dispatch';
    const accessTxt = z.accessCut
      ? 'primary road access severed'
      : z.totalRoadsInZone === 0
        ? 'local corridors passable'
        : `${z.blockedRoadsInZone}/${z.totalRoadsInZone} local roads blocked`;

    return {
      ...z,
      priorityRank: rank,
      evidenceExplanation: `${z.zoneId} is priority ${rank} (score ${z.priorityScore.toFixed(2)}): ${z.peopleDetected} people detected via UAV, ${z.buildingsDamaged} buildings impacted (${z.buildingsFlooded} flooded), est. ${z.populationExposure} residents exposed, ${accessTxt}, nearest shelter ${z.nearestShelterName} at ${z.nearestShelterKm} km, dispatched ${unitText}.`,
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
    aoiBounds,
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
    executiveSummary: `Assessed ${zones.length} impacted zones under ${hazardType.toUpperCase()} protocol. Top priority: ${zones[0]?.zoneId ?? 'None'} (Score ${zones[0]?.priorityScore.toFixed(2) ?? '0.00'}). Dispatched ${assignments.length} response units across accessible roads and water corridors.`,
    edgeBenchmarks: [
      { backend: 'PyTorch (.pt)', device: 'CPU Laptop / Jetson', imgSize: 640, fps: 14.2, meanLatencyMs: 70.4, p95LatencyMs: 84.1, rssMemoryMb: 462.5 },
      { backend: 'ONNX Runtime (.onnx)', device: 'CPU / ORT', imgSize: 640, fps: 24.8, meanLatencyMs: 40.3, p95LatencyMs: 47.2, rssMemoryMb: 318.0 },
      { backend: 'TensorRT FP16 (.engine)', device: 'Jetson Orin Nano', imgSize: 640, fps: 58.6, meanLatencyMs: 17.1, p95LatencyMs: 20.4, rssMemoryMb: 245.8 },
    ],
  };
}
