# Agentic AI-Powered Disaster Assessment & Emergency Response System

**PromptWars × TechSpark | Aligned with ISRO's Disaster Management Support Programme (DMSP)**

An edge-optimised, offline-capable multimodal geospatial AI system combining **UAV video + GNSS/gimbal telemetry**, **multi-temporal optical & Sentinel-1 SAR satellite imagery**, **OpenStreetMap networks**, **population exposure**, and **multi-agent reasoning** to detect affected people/vehicles/buildings, assess damage, verify **≤ 10 m** georeferencing accuracy, and generate explainable emergency dispatch plans.

---

## 1. Quick Start (100% Offline Demo)

```bash
cd disaster_response_ai
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 1. Run unit tests for georeferencing math
python -m unittest tests/test_georef.py -v

# 2. Run complete end-to-end demo pipeline (auto-generates synthetic UAV + SAR + Optical demo assets)
python run_pipeline.py --config config.yaml --demo

# 3. Launch post-mission Streamlit + Folium command dashboard
streamlit run dashboard/app.py
```

### Switch Hazard Scenario (`flood` | `earthquake` | `cyclone`)
Edit `project.hazard_type` in `config.yaml` or override from CLI:
```bash
python run_pipeline.py --config config.yaml --demo --hazard earthquake
python run_pipeline.py --config config.yaml --demo --hazard cyclone
```

### Optional Gemini 2.5 Flash Agent Reasoning
Set `GEMINI_API_KEY` in your environment to enable structured-JSON LLM synthesis via `gemini-2.5-flash`. Without an API key or internet connection, `src/agents.py` automatically runs the deterministic rule-based reasoning fallback.
```bash
export GEMINI_API_KEY="your-api-key"
python -m src.agents --config config.yaml
```

---

## 2. Architecture & Modules

| Module | Purpose |
| :--- | :--- |
| `src/data_ingest.py` | Normalizes UAV, optical/SAR GeoTIFFs, OSM vectors, WorldPop (or building proxy), and `resources.yaml` into EPSG:4326 + local UTM; writes `outputs/manifest.json`. |
| `src/telemetry.py` | Parses DJI `.SRT`, `.CSV`, `.JSON` logs with circular-angle interpolation and synthetic flight generation. |
| `src/detect_track.py` | Runs YOLOv8-nano (PyTorch / ONNX / TensorRT) + ByteTrack (`person`, `vehicle`, `building`) with `frame_skip` and `img_size` edge controls. |
| `src/benchmark.py` | Benchmarks FPS, mean/P50/P95 latency, RSS RAM, and GPU VRAM across PyTorch, ONNX, and TensorRT. |
| `src/georef.py` | Camera intrinsics `K^-1`, gimbal+body NED rotation, ground-plane intersection, `pyproj` AEQD projection, and multi-frame track fusion. |
| `src/sat_damage.py` | `LightweightUNet` footprint segmentation (OSM fallback) + `SiameseDamageNet` xBD 4-class damage grading (radiometric/edge heuristic fallback), with training CLI. |
| `src/flood_damage.py` | Sentinel-1 SAR dB change detection (optical NDWI fallback) + hazard-specific damage overlay on buildings, roads, and critical facilities. |
| `src/geo_context.py` | Spatial zone clustering, NetworkX road-graph pruning, shortest accessible shelter/hospital routing, and population exposure. |
| `src/resource_planner.py` | Capacity-constrained `scipy.optimize.linear_sum_assignment` dispatch planner with road/amphibious routing, ETAs, and unmet-demand flags. |
| `src/agents.py` | 5-agent orchestrator (Image Interpretation, Damage Analysis, Spatial Reasoning, Prioritisation, Response Explainer). |
| `src/export.py` | Writes `detections.geojson`, `detections.csv`, `damage_assessment.geojson`, `priority_zones.geojson`. |
| `src/evaluate.py` | Evaluates GCP accuracy (mean, median, RMSE, CEP90 vs 10 m target + plot), detection mAP, damage F1/confusion matrix, and edge benchmark table. |
| `dashboard/app.py` | Streamlit + Folium post-mission command dashboard with interactive map, annotated video, agent explanations, and export downloads. |

---

## 3. NVIDIA Jetson Edge Deployment Notes

1. **JetPack & TensorRT**: Flash JetPack 6.x (CUDA + TensorRT + cuDNN). Install PyTorch/TorchVision wheels matching JetPack from NVIDIA's Jetson AI Lab index.
2. **Export YOLOv8-nano to FP16 TensorRT Engine** directly on the Jetson target:
   ```bash
   python -c "from src.detect_track import export_yolo_model; export_yolo_model('models/yolov8n_aerial.pt', export_format='engine', img_size=640, half=True)"
   ```
3. **Select Edge Backend in `config.yaml`**:
   - Set `detection.backend: "tensorrt"` (or `"onnx"` on CPU laptops), `detection.img_size: 416`, and `detection.frame_skip: 2` for real-time UAV stream throughput.
   - Verify throughput & memory footprint via:
     ```bash
     python -m src.benchmark --config config.yaml --iterations 50
     ```

---

## 4. Datasets & Pretrained Weights

See `sample_data/DATASET_INSTRUCTIONS.md` for exact download instructions and target paths for VisDrone, xView, FloodNet, xBD, Sentinel-1/2, and WorldPop.
