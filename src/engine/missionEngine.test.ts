import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateGcps,
  georeferencePixel,
  haversineMeters,
  parseGcpCsv,
  parseResourcesYaml,
  runMissionSimulation,
  type OsmGeoJson,
} from './missionEngine';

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

test('runMissionSimulation adapts road closures and dispatch across flood vs earthquake', () => {
  const osmPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/offline_osm_cache.geojson');
  const resPath = path.resolve(process.cwd(), 'disaster_response_ai/sample_data/resources.yaml');
  const osm = JSON.parse(fs.readFileSync(osmPath, 'utf-8')) as OsmGeoJson;
  const resources = parseResourcesYaml(fs.readFileSync(resPath, 'utf-8'));

  const floodSim = runMissionSimulation(osm, resources, 'flood');
  const quakeSim = runMissionSimulation(osm, resources, 'earthquake');

  assert.equal(floodSim.hazardType, 'flood');
  assert.ok(floodSim.floodPolygons.length > 0);
  assert.equal(quakeSim.floodPolygons.length, 0);
  assert.ok(floodSim.assignments.some((a) => a.unitType === 'boat'));
  assert.ok(quakeSim.assignments.every((a) => a.unitType !== 'boat'));
});
