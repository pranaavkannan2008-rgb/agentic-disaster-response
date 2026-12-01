import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_DIR = path.resolve(__dirname, 'disaster_response_ai');

interface FileEntry {
  path: string;
  name: string;
  category: 'core' | 'dashboard' | 'tests' | 'sample_data' | 'config';
  bytes: number;
  lines: number;
}

function readJsonIfExists(filePath: string): unknown | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

function listProjectFiles(dir: string, root: string): FileEntry[] {
  if (!fs.existsSync(dir)) return [];
  const entries: FileEntry[] = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.name === '__pycache__' || item.name === '.gitkeep' || item.name.startsWith('.')) {
      continue;
    }
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      entries.push(...listProjectFiles(full, root));
    } else {
      const rel = path.relative(root, full).replace(/\\/g, '/');
      const ext = path.extname(item.name).toLowerCase();
      if (!['.py', '.yaml', '.yml', '.md', '.txt', '.csv', '.geojson', '.json'].includes(ext)) {
        continue;
      }
      const stat = fs.statSync(full);
      const text = fs.readFileSync(full, 'utf-8');
      const lineCount = text.split(/\r?\n/).length;
      let category: FileEntry['category'] = 'config';
      if (rel.startsWith('src/')) category = 'core';
      else if (rel.startsWith('dashboard/')) category = 'dashboard';
      else if (rel.startsWith('tests/')) category = 'tests';
      else if (rel.startsWith('sample_data/')) category = 'sample_data';
      entries.push({
        path: rel,
        name: item.name,
        category,
        bytes: stat.size,
        lines: lineCount,
      });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

function escapeXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildCapXml(params: {
  zoneId: string;
  hazardType: string;
  priorityRank: number;
  priorityScore: number;
  peopleDetected: number;
  buildingsDamaged: number;
  affectedAreaKm2: number;
  centroidLat: number;
  centroidLon: number;
  reason: string;
}): string {
  const sent = new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');
  const identifier = `ISRO-DMSP-${params.zoneId.replace(/\s+/g, '-')}-${Date.now()}`;
  const severity = params.priorityScore >= 0.75 ? 'Extreme' : params.priorityScore >= 0.45 ? 'Severe' : 'Moderate';
  const urgency = params.priorityRank <= 2 ? 'Immediate' : 'Expected';
  const eventLabel =
    params.hazardType === 'earthquake'
      ? 'Earthquake Structural Emergency'
      : params.hazardType === 'cyclone'
        ? 'Cyclone Surge and Wind Impact'
        : 'Severe Urban Flooding';

  return `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>${escapeXml(identifier)}</identifier>
  <sender>dmsp-command@isro-prototype.local</sender>
  <sent>${escapeXml(sent)}</sent>
  <status>Exercise</status>
  <msgType>Alert</msgType>
  <scope>Public</scope>
  <info>
    <language>en-IN</language>
    <category>Met</category>
    <category>Rescue</category>
    <event>${escapeXml(eventLabel)}</event>
    <urgency>${escapeXml(urgency)}</urgency>
    <severity>${escapeXml(severity)}</severity>
    <certainty>Observed</certainty>
    <headline>Priority ${escapeXml(params.priorityRank)} Alert: ${escapeXml(params.zoneId)} (${escapeXml(params.hazardType.toUpperCase())})</headline>
    <description>${escapeXml(params.reason)} Affected extent ~${escapeXml(params.affectedAreaKm2)} km², ${escapeXml(params.peopleDetected)} detections, ${escapeXml(params.buildingsDamaged)} impacted structures.</description>
    <instruction>Deploy assigned rescue boat/helicopter teams and evacuate residents to nearest operational shelter via accessible corridors.</instruction>
    <area>
      <areaDesc>${escapeXml(params.zoneId)}, Tamil Nadu Operational Sector</areaDesc>
      <circle>${params.centroidLat.toFixed(5)},${params.centroidLon.toFixed(5)} 0.45</circle>
    </area>
  </info>
</alert>
`;
}

function buildDeterministicSituationReport(input: {
  regionName: string;
  hazardType: string;
  severity: string;
  simHour: number;
  affectedAreaKm2: number;
  affectedPopulation: number;
  buildingsFlooded: number;
  buildingsDamaged: number;
  roadsBlocked: number;
  operationalHospitals: number;
  operationalShelters: number;
  topZoneText: string;
  activeTeamsSummary: string;
}): { english: string; tamil: string } {
  const english = [
    `SITUATION REPORT (T+${input.simHour}h) — ${input.regionName.toUpperCase()}`,
    `Hazard: ${input.hazardType.toUpperCase()} | Severity: ${input.severity}`,
    `Impact Summary: ${input.affectedAreaKm2.toFixed(2)} km² affected, ~${input.affectedPopulation} residents exposed, ${input.buildingsFlooded} buildings inundated (${input.buildingsDamaged} damaged), ${input.roadsBlocked} road corridors blocked.`,
    `Critical Infrastructure: ${input.operationalHospitals} hospitals and ${input.operationalShelters} relief shelters operational.`,
    `Priority Assessment: ${input.topZoneText}.`,
    `Active Response Deployment: ${input.activeTeamsSummary}.`,
    `Recommended Action: Prioritize airlift and boat evacuations for road-isolated zones and validate CAP alerts before dispatch confirmation.`,
  ].join('\n');

  const tamil = [
    `நிலைமை அறிக்கை (T+${input.simHour} மணி) — ${input.regionName}`,
    `பேரிடர் வகை: ${input.hazardType.toUpperCase()} | தீவிரம்: ${input.severity}`,
    `பாதிப்பு சுருக்கம்: ${input.affectedAreaKm2.toFixed(2)} ச.கி.மீ பகுதி பாதிக்கப்பட்டுள்ளது; சுமார் ${input.affectedPopulation} மக்கள் பாதிக்கப்பட்டுள்ளனர்; ${input.buildingsFlooded} கட்டிடங்கள் வெள்ளத்தில் மூழ்கியுள்ளன (${input.buildingsDamaged} சேதம்); ${input.roadsBlocked} சாலைகள் தடைபட்டுள்ளன.`,
    `அத்தியாவசிய வசதிகள்: ${input.operationalHospitals} மருத்துவமனைகள் மற்றும் ${input.operationalShelters} நிவாரண முகாம்கள் செயல்படுகின்றன.`,
    `முன்னுரிமை மண்டலம்: ${input.topZoneText}.`,
    `மீட்புப் படை நடவடிக்கை: ${input.activeTeamsSummary}.`,
    `பரிந்துரை: சாலை துண்டிக்கப்பட்ட பகுதிகளுக்கு படகு மற்றும் ஹெலிகாப்டர் மீட்புப் பணிகளை உடனடியாகத் தொடரவும்.`,
  ].join('\n');

  return { english, tamil };
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', projectDirExists: fs.existsSync(PROJECT_DIR) });
  });

  app.get('/api/project-data', (_req, res) => {
    try {
      const osmPath = path.join(PROJECT_DIR, 'sample_data', 'offline_osm_cache.geojson');
      const gcpPath = path.join(PROJECT_DIR, 'sample_data', 'ground_control_points.csv');
      const resPath = path.join(PROJECT_DIR, 'sample_data', 'resources.yaml');
      const cfgPath = path.join(PROJECT_DIR, 'config.yaml');
      const outputsDir = path.join(PROJECT_DIR, 'outputs');

      const osmGeoJson = fs.existsSync(osmPath)
        ? JSON.parse(fs.readFileSync(osmPath, 'utf-8'))
        : { type: 'FeatureCollection', features: [] };
      const gcpCsv = fs.existsSync(gcpPath) ? fs.readFileSync(gcpPath, 'utf-8') : '';
      const resourcesYaml = fs.existsSync(resPath) ? fs.readFileSync(resPath, 'utf-8') : '';
      const configYaml = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf-8') : '';

      const agentTrace = readJsonIfExists(path.join(outputsDir, 'agent_trace.json'));
      const errorBudget = readJsonIfExists(path.join(outputsDir, 'error_budget.json'));

      const pipelineOutputs = {
        detectionsGeoJson: readJsonIfExists(path.join(outputsDir, 'detections.geojson')),
        floodExtentGeoJson: readJsonIfExists(path.join(outputsDir, 'flood_polygons_4326.geojson')),
        damageAssessmentGeoJson: readJsonIfExists(path.join(outputsDir, 'damage_assessment.geojson')),
        priorityZonesGeoJson: readJsonIfExists(path.join(outputsDir, 'priority_zones.geojson')),
        geoContext: readJsonIfExists(path.join(outputsDir, 'geo_context.json')),
        deploymentPlan: readJsonIfExists(path.join(outputsDir, 'deployment_plan.json')),
      };

      const files = listProjectFiles(PROJECT_DIR, PROJECT_DIR);

      res.json({
        osmGeoJson,
        gcpCsv,
        resourcesYaml,
        configYaml,
        agentTrace,
        errorBudget,
        pipelineOutputs,
        files,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/source-file', (req, res) => {
    const rawRel = String(req.query.path || '');
    if (!rawRel) {
      res.status(400).json({ error: 'Missing path query parameter' });
      return;
    }
    const resolved = path.resolve(PROJECT_DIR, rawRel);
    if (!resolved.startsWith(PROJECT_DIR + path.sep)) {
      res.status(403).json({ error: 'Access outside disaster_response_ai is forbidden' });
      return;
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.status(404).json({ error: `File not found: ${rawRel}` });
      return;
    }
    const content = fs.readFileSync(resolved, 'utf-8');
    res.json({
      path: rawRel,
      bytes: Buffer.byteLength(content, 'utf-8'),
      lines: content.split(/\r?\n/).length,
      content,
    });
  });

  app.get('/api/export/cap', (req, res) => {
    const zoneId = String(req.query.zoneId || 'Zone 1');
    const hazardType = String(req.query.hazardType || 'flood');
    const priorityRank = Number(req.query.priorityRank || 1);
    const priorityScore = Number(req.query.priorityScore || 0.85);
    const peopleDetected = Number(req.query.peopleDetected || 0);
    const buildingsDamaged = Number(req.query.buildingsDamaged || 0);
    const affectedAreaKm2 = Number(req.query.affectedAreaKm2 || 0.38);
    const centroidLat = Number(req.query.centroidLat || 13.0502);
    const centroidLon = Number(req.query.centroidLon || 80.258);
    const reason = String(req.query.reason || `Automated CAP alert for ${zoneId}.`);

    const xml = buildCapXml({
      zoneId,
      hazardType,
      priorityRank: Number.isFinite(priorityRank) ? priorityRank : 1,
      priorityScore: Number.isFinite(priorityScore) ? priorityScore : 0.85,
      peopleDetected: Number.isFinite(peopleDetected) ? peopleDetected : 0,
      buildingsDamaged: Number.isFinite(buildingsDamaged) ? buildingsDamaged : 0,
      affectedAreaKm2: Number.isFinite(affectedAreaKm2) ? affectedAreaKm2 : 0.38,
      centroidLat: Number.isFinite(centroidLat) ? centroidLat : 13.0502,
      centroidLon: Number.isFinite(centroidLon) ? centroidLon : 80.258,
      reason,
    });

    const safeFile = `cap-${zoneId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.xml`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
    res.send(xml);
  });

  app.post('/api/situation-report', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const input = {
      regionName: String(body.regionName || 'Chennai Velachery, Tamil Nadu'),
      hazardType: String(body.hazardType || 'flood'),
      severity: String(body.severity || 'HIGH'),
      simHour: Number(body.simHour ?? 6),
      affectedAreaKm2: Number(body.affectedAreaKm2 ?? 0.38),
      affectedPopulation: Number(body.affectedPopulation ?? 180),
      buildingsFlooded: Number(body.buildingsFlooded ?? 6),
      buildingsDamaged: Number(body.buildingsDamaged ?? 8),
      roadsBlocked: Number(body.roadsBlocked ?? 4),
      operationalHospitals: Number(body.operationalHospitals ?? 2),
      operationalShelters: Number(body.operationalShelters ?? 2),
      topZoneText: String(body.topZoneText || 'Zone 1 Rank #1'),
      activeTeamsSummary: String(body.activeTeamsSummary || 'Boat & Helicopter teams dispatched'),
    };

    const fallback = buildDeterministicSituationReport(input);
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.json({
        ...fallback,
        source: 'deterministic_offline_fallback',
        generatedAt: new Date().toISOString(),
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      const prompt = [
        'Write a concise, factual emergency Situation Report (SITREP) in both English and Tamil based strictly on these disaster telemetry metrics.',
        'Do not invent numbers or phone numbers.',
        `Telemetry: ${JSON.stringify(input)}`,
      ].join('\n');

      const geminiPromise = ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are an emergency operations officer for Tamil Nadu Disaster Management. Output structured JSON with english and tamil sitrep strings.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              english: { type: Type.STRING, description: 'Concise operational SITREP in English.' },
              tamil: { type: Type.STRING, description: 'Equivalent operational SITREP in Tamil.' },
            },
          },
        },
      });

      const timeoutPromise = new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), 5000),
      );
      const response = await Promise.race([geminiPromise, timeoutPromise]);

      if (!response) {
        res.json({
          ...fallback,
          source: 'deterministic_offline_fallback',
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const parsed = JSON.parse((response.text ?? '{}').trim()) as { english?: string; tamil?: string };
      if (parsed.english && parsed.tamil) {
        res.json({
          english: parsed.english,
          tamil: parsed.tamil,
          source: 'gemini_server_api',
          generatedAt: new Date().toISOString(),
        });
        return;
      }
      res.json({
        ...fallback,
        source: 'deterministic_offline_fallback',
        generatedAt: new Date().toISOString(),
      });
    } catch {
      res.json({
        ...fallback,
        source: 'deterministic_offline_fallback',
        generatedAt: new Date().toISOString(),
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Disaster AI Project Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
