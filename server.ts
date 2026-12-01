import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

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

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', projectDirExists: fs.existsSync(PROJECT_DIR) });
  });

  app.get('/api/project-data', (_req, res) => {
    try {
      const osmPath = path.join(PROJECT_DIR, 'sample_data', 'offline_osm_cache.geojson');
      const gcpPath = path.join(PROJECT_DIR, 'sample_data', 'ground_control_points.csv');
      const resPath = path.join(PROJECT_DIR, 'sample_data', 'resources.yaml');
      const cfgPath = path.join(PROJECT_DIR, 'config.yaml');

      const osmGeoJson = fs.existsSync(osmPath)
        ? JSON.parse(fs.readFileSync(osmPath, 'utf-8'))
        : { type: 'FeatureCollection', features: [] };
      const gcpCsv = fs.existsSync(gcpPath) ? fs.readFileSync(gcpPath, 'utf-8') : '';
      const resourcesYaml = fs.existsSync(resPath) ? fs.readFileSync(resPath, 'utf-8') : '';
      const configYaml = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf-8') : '';
      const files = listProjectFiles(PROJECT_DIR, PROJECT_DIR);

      res.json({
        osmGeoJson,
        gcpCsv,
        resourcesYaml,
        configYaml,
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
