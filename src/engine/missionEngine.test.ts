import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildInitialRescueTeams,
  computeDashboardKpis,
  computeMonteCarloErrorBudget,
  evaluateGcps,
  georeferencePixel,
  haversineMeters,
  parseAgentTrace,
  parseConfigBounds4326,
  parseGcpCsv,
  parseResourcesYaml,
  recalculateZonePriorities,
  runMissionSimulation,
  stepRescueTeams,
  type OsmGeoJson,
} from './missionEngine';
import { generateFloodTimelineFrame } from './floodDemoEngine';
import { SimulatedProvider } from '../services/commsProvider';

test('georeferencePixel projects nadir principal point directly beneath UAV', () => {
  const res = georeferencePixel({
    u: 960,
    v: 540,
    uavLat: 13.05,
    uavLon: 80.26,
    altitudeAglM: 100,
    yawDeg: 35,
    pitchDeg: -90,
    rollDeg: 0,
  });
  assert.ok(Math.abs(res.northM) < 0.01);
  assert.ok(Math.abs(res.eastM) < 0.01);
  assert.ok(haversineMeters(13.05, 80.26, res.lat, res.lon) < 0.05);
});

test('georeferencePixel oblique 45 deg East hits 100 m East at 100 m AGL', () => {
  const res = georeferencePixel({
    u: 960,
    v: 540,
    uavLat: 13.05,
    uavLon: 80.26,
    altitudeAglM: 100,
    yawDeg: 90,
    pitchDeg: -45,
    rollDeg: 0,
  });
  assert.ok(Math.abs(res.eastM - 100) < 0.1);
  assert.ok(Math.abs(res.northM) < 0.1);
});

test('sample ground_control_points.csv achieves <= 10 m mean georeferencing error', () => {
  const csvPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/ground_control_points.csv');
  const csvText = fs.readFileSync(csvPath, 'utf-8');
  const rows = parseGcpCsv(csvText);
  const summary = evaluateGcps(rows, 10.0);
  assert.equal(summary.count, 8);
  assert.equal(summary.passed, true);
  assert.ok(summary.meanErrorM <= 10.0, `Expected <= 10m, got ${summary.meanErrorM}`);
});

test('runMissionSimulation adapts road closures and assigns boats + helicopters', () => {
  const osmPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/offline_osm_cache.geojson');
  const resPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/resources.yaml');
  const osm = JSON.parse(fs.readFileSync(osmPath, 'utf-8')) as OsmGeoJson;
  const resources = parseResourcesYaml(fs.readFileSync(resPath, 'utf-8'));

  assert.ok(resources.some((r) => r.type === 'helicopter' && r.speedKmh >= 170));

  const floodSim = runMissionSimulation(osm, resources, 'flood');
  const quakeSim = runMissionSimulation(osm, resources, 'earthquake');

  assert.equal(floodSim.hazardType, 'flood');
  assert.ok(floodSim.floodPolygons.length > 0);
  assert.equal(quakeSim.floodPolygons.length, 0);
  assert.ok(floodSim.assignments.some((a) => a.unitType === 'helicopter' && a.routeMode === 'aerial_helicopter_corridor'));
  assert.ok(floodSim.assignments.every((a) => a.assignmentReason.includes('assigned to Zone')));
  assert.ok(quakeSim.assignments.every((a) => a.unitType !== 'boat'));
});

test('parseConfigBounds4326, parseAgentTrace, and computeDashboardKpis derive values from data', () => {
  const cfgPath = path.resolve(process.cwd(), 'disaster_response_ai/config.yaml');
  const tracePath = path.resolve(process.cwd(), 'disaster_response_ai/outputs/agent_trace.json');
  const osmPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/offline_osm_cache.geojson');
  const resPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/resources.yaml');

  const bounds = parseConfigBounds4326(fs.readFileSync(cfgPath, 'utf-8'));
  assert.deepEqual(bounds, [80.245, 13.035, 80.275, 13.065]);

  const trace = parseAgentTrace(JSON.parse(fs.readFileSync(tracePath, 'utf-8')));
  assert.equal(trace.completedSteps, 7);
  assert.equal(trace.totalSteps, 7);
  assert.equal(trace.agents.length, 6);
  assert.ok(!trace.agents[1].description.includes('ByteTrack'));

  const osm = JSON.parse(fs.readFileSync(osmPath, 'utf-8')) as OsmGeoJson;
  const resources = parseResourcesYaml(fs.readFileSync(resPath, 'utf-8'));
  const sim = runMissionSimulation(osm, resources, 'flood', { aoiBounds: bounds });
  const kpis = computeDashboardKpis(sim, trace);

  assert.equal(kpis.assets, 29);
  assert.equal(kpis.detectedObjects, 9);
  assert.ok(kpis.affectedAreaKm2 > 0.2 && kpis.affectedAreaKm2 < 1.0);
  assert.equal(kpis.buildingsFlagged, 8);
  assert.equal(kpis.buildingsTotal, 12);
  assert.equal(kpis.priorityAlerts, 2);
  assert.equal(kpis.aiPipelineStatus, 'Completed 7/7');
});

test('stepRescueTeams advances team coordinates and SimulatedProvider handles chat/broadcast', () => {
  const osmPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/offline_osm_cache.geojson');
  const resPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/resources.yaml');
  const osm = JSON.parse(fs.readFileSync(osmPath, 'utf-8')) as OsmGeoJson;
  const resources = parseResourcesYaml(fs.readFileSync(resPath, 'utf-8'));
  const sim = runMissionSimulation(osm, resources, 'flood');

  const teams0 = buildInitialRescueTeams(resources, sim.assignments, '2026-11-30T08:15:00Z');
  const enRouteTeam = teams0.find((t) => t.status === 'En route');
  assert.ok(enRouteTeam);
  const teams1 = stepRescueTeams(teams0, 2, '2026-11-30T08:15:02Z');
  const stepped = teams1.find((t) => t.teamId === enRouteTeam.teamId);
  assert.ok(stepped);
  assert.ok(stepped.progress >= enRouteTeam.progress);
  assert.equal(stepped.lastUpdatedIso, '2026-11-30T08:15:02Z');

  const provider = new SimulatedProvider();
  const { outgoing, reply } = provider.sendMessage(stepped, 'Proceed to Zone 2');
  assert.equal(outgoing.simulated, true);
  assert.ok(reply.text.includes('Zone 2'));
  const bcast = provider.broadcastMessage(teams1, 'Status check');
  assert.equal(bcast.outgoing.teamId, 'BROADCAST');
  assert.ok(bcast.replies.length > 0);
});

test('floodDemoEngine grows flooded extent deterministically across T+0..T+16h', () => {
  const f0 = generateFloodTimelineFrame('chennai_velachery', 0);
  const f14 = generateFloodTimelineFrame('chennai_velachery', 14);
  const f14Repeat = generateFloodTimelineFrame('chennai_velachery', 14);
  assert.deepEqual(f14, f14Repeat);
  assert.ok(f14.affectedAreaKm2 > f0.affectedAreaKm2);
  assert.ok(f14.affectedPopulation > f0.affectedPopulation);

  const thoot = generateFloodTimelineFrame('thoothukudi', 12);
  assert.ok(thoot.capAlerts.some((a) => a.headline.includes('Thoothukudi')));
});

test('recalculateZonePriorities & computeMonteCarloErrorBudget compute stability and CEP90', () => {
  const osmPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/offline_osm_cache.geojson');
  const resPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/resources.yaml');
  const osm = JSON.parse(fs.readFileSync(osmPath, 'utf-8')) as OsmGeoJson;
  const resources = parseResourcesYaml(fs.readFileSync(resPath, 'utf-8'));
  const sim = runMissionSimulation(osm, resources, 'flood');

  const resensitized = recalculateZonePriorities(sim.zones, {
    peopleCount: 0.05,
    damageSeverity: 0.1,
    populationExposure: 0.1,
    accessCut: 0.15,
    facilityDistance: 0.6,
  });
  assert.equal(resensitized.zones.length, sim.zones.length);
  assert.ok(resensitized.rankStabilityPct >= 0 && resensitized.rankStabilityPct <= 100);

  const budget = computeMonteCarloErrorBudget(sim.uavDetections, null, { nTrials: 80, seed: 42 });
  assert.equal(budget.perDetection.length, sim.uavDetections.length);
  assert.ok(budget.cep90M >= budget.meanErrorM);
  assert.equal(budget.passed, true);
});
