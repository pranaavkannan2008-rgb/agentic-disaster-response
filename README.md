# Agentic AI-Powered Disaster Assessment & Emergency Response System

**PromptWars x TechSpark | Aligned with ISRO's Disaster Management Support Programme (DMSP)**

An offline-capable, edge-ready multimodal geospatial AI prototype combining UAV aerial imagery & telemetry, multi-temporal Sentinel-1 SAR & optical imagery, OpenStreetMap road networks/facilities, WorldPop density proxies, Monte Carlo georeferencing uncertainty quantification, and multi-agent emergency response planning—paired with a dark GIS command dashboard and simulated RescueLink operations UI.

---

## Architecture Overview

```mermaid
flowchart LR
  subgraph Inputs["Multimodal Inputs"]
    UAV["UAV Video + SRT/CSV Telemetry"]
    SAT["Pre/Post Optical & Sentinel-1 SAR"]
    OSM["OSM Roads, Buildings, Hospitals & Shelters"]
    RES["resources.yaml (Boats, Helicopters, Squads, Ambulances)"]
  end

  subgraph Python["Edge Python Geospatial & AI Pipeline (disaster_response_ai/)"]
    ING["data_ingest.py -> CRS EPSG:4326 / UTM"]
    DET["detect_track.py -> YOLOv8n + ByteTrack"]
    GEO["georef.py + error_budget.py -> K^-1 NED + Monte Carlo CEP90"]
    DMG["sat_damage.py + flood_damage.py -> xBD + SAR Flood Mask"]
    CTX["geo_context.py + resource_planner.py -> NetworkX + Hungarian Dispatch"]
    EXP["agents.py + export.py -> agent_trace.json & GeoJSON/CSV"]
  end

  subgraph Web["Express + React GIS Command Dashboard"]
    API["server.ts (/api/project-data, /api/export/cap, /api/situation-report)"]
    MAP["react-leaflet Interactive Disaster Map + Flood Swipe + Live Teams"]
    RL["RescueLink Contact Column (SimulatedProvider)"]
    DEMO["Launch Flood Demo (T+0..T+24h Command View)"]
    TRUST["Trust & Analytics (CEP90, Weight Sensitivity, Responsible AI)"]
  end

  Inputs --> ING --> DET --> GEO --> CTX --> EXP --> API
  SAT --> DMG --> CTX
  RES --> CTX
  API --> MAP
  API --> RL
  API --> DEMO
  API --> TRUST
```

---

## Deliverable Traceability Matrix

| Problem Statement Deliverable | Primary Code Module(s) | Generated Output / UI View |
|---|---|---|
| Multimodal ingestion & CRS normalization | `disaster_response_ai/src/data_ingest.py` | `outputs/manifest.json` |
| Edge UAV detection, tracking & FPS benchmark | `disaster_response_ai/src/detect_track.py`, `src/benchmark.py` | `outputs/uav_annotated.mp4`, `outputs/detections_fused.json` |
| UAV camera-to-ground georeferencing (`<= 10 m`) | `disaster_response_ai/src/georef.py`, `src/engine/missionEngine.ts` | `outputs/detections.geojson`, `outputs/detections.csv` |
| Monte Carlo georeferencing error budget (CEP90) | `disaster_response_ai/src/error_budget.py`, `src/components/TrustAnalyticsPanel.tsx` | `outputs/error_budget.json`, Trust & Analytics tab |
| Pre/post building & SAR/NDWI flood assessment | `disaster_response_ai/src/sat_damage.py`, `src/flood_damage.py` | `outputs/damage_assessment.geojson` |
| Road pruning, zone ranking & explainable dispatch | `disaster_response_ai/src/geo_context.py`, `src/resource_planner.py`, `src/agents.py` | `outputs/deployment_plan.json`, `outputs/agent_trace.json` |
| Interactive post-mission GIS map & operations UI | `src/components/DisasterLeafletMap.tsx`, `src/components/RescueLinkColumn.tsx`, `src/components/FloodDemoOverlay.tsx` | Dark GIS Command Dashboard (`http://localhost:3000`) |
| CAP 1.2 XML alerts & EN/TA situation report | `server.ts` (`/api/export/cap`, `/api/situation-report`) | Downloadable `cap-zone-*.xml`, Bilingual SITREP |

---

## Quick Start

### 1. Run the GIS Command Web App (Node.js 22+)
```bash
npm install
npm run dev
# Open http://localhost:3000
```

Optional: set `GEMINI_API_KEY` in the server environment to enable Gemini-backed bilingual English/Tamil situation reports via `POST /api/situation-report`. When absent or offline, the server automatically uses a deterministic rule-based English + Tamil template fallback.

### 2. Run Unit Tests & Build Verification
```bash
npm run lint
npx tsx --test src/engine/missionEngine.test.ts
PYTHONPATH=disaster_response_ai python3 -m unittest discover -s disaster_response_ai/tests -p "test_error_budget.py" -v
npm run build
```

### 3. Run the Full Offline Python Geospatial Pipeline
```bash
cd disaster_response_ai
pip install -r requirements.txt
python3 run_pipeline.py --demo --hazard flood
python3 -m unittest discover -s tests -v
```

### 4. Containerized Edge Build
```bash
docker build -t disaster-dmsp-edge .
docker run -p 3000:3000 disaster-dmsp-edge
```

---

## Real vs. Simulated Data Disclosure

| Component | Real Pipeline Mode | Default Demo / Offline Fallback Mode |
|---|---|---|
| **UAV Detections & Tracks** | `outputs/detections.geojson` from `detect_track.py` (YOLOv8n + ByteTrack) | Labeled `"simulated tracks"` with amber `SIMULATED DEMONSTRATION DATA` badge |
| **Flood Extents & SAR Mask** | `outputs/flood_polygons_4326.geojson` from Sentinel-1 SAR / NDWI | Deterministic seeded polygons (`T+0` to `T+24h` in Flood Demo) |
| **Rescue Team GPS & Comms** | Replaceable `CommsProvider` interface (`src/services/commsProvider.ts`) | `SimulatedProvider` with 1s simulated position updates & fictional `555` numbers |
| **Situation Report (EN/TA)** | Server-side Gemini API when `GEMINI_API_KEY` is configured | Deterministic bilingual English & Tamil fallback template |

---

## Known Limitations
- Flat-earth ground-plane ray intersection (`altitude_agl_m / r_D`) assumes locally planar terrain; steep mountain slopes require DEM elevation ray-marching.
- Optical building segmentation degrades under dense monsoon cloud cover (mitigated by Sentinel-1 SAR VV dB thresholding).
- RescueLink phone numbers, battery/signal telemetry, and live team coordinates are simulated demonstration feeds and do not place real calls or SMS messages.
- AI recommendations are advisory only and require human operator confirmation before authorizing dispatch.
