"""
Module 13: One-Command End-to-End Pipeline Orchestrator (run_pipeline.py)

Runs the complete Agentic Disaster Assessment & Emergency Response pipeline:
  1. Optional synthetic demo dataset generation (`--demo`)
  2. data_ingest.py       -> outputs/manifest.json
  3. telemetry.py         -> outputs/telemetry_frames.json
  4. detect_track.py      -> outputs/uav_annotated.mp4 + uav_detections_raw.json
  5. georef.py            -> outputs/detections_fused.json
  6. sat_damage.py        -> outputs/sat_buildings_*.geojson
  7. flood_damage.py      -> outputs/flood_polygons_*.geojson + asset assessments
  8. geo_context.py       -> outputs/geo_context.json + affected_zones_*.geojson
  9. resource_planner.py  -> outputs/deployment_plan.json
 10. agents.py            -> outputs/recommendations.json + agent_trace.json
 11. export.py            -> outputs/detections.{geojson,csv}, damage_assessment.geojson, priority_zones.geojson
 12. evaluate.py          -> outputs/evaluation_report.{json,md} + georef_error_plot.png
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path
import time

import yaml

from src.agents import run_agents
from src.data_ingest import load_config, run_ingest, setup_logging
from src.detect_track import run_detect_track
from src.error_budget import run_error_budget
from src.evaluate import run_evaluation
from src.export import run_export
from src.flood_damage import run_flood_damage
from src.geo_context import run_geo_context
from src.georef import run_georeference
from src.resource_planner import run_resource_planner
from src.sat_damage import run_sat_damage
from src.telemetry import load_or_generate_telemetry

logger = logging.getLogger("disaster_ai.pipeline")


def run_full_pipeline(
    config_path: str | Path = "config.yaml",
    demo: bool = False,
    hazard_override: str | None = None,
    backend_override: str | None = None,
    skip_benchmark: bool = False,
) -> dict:
    """Execute all 12 stages end-to-end and return evaluation + export summary."""
    setup_logging()
    t_start = time.perf_counter()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent

    if hazard_override:
        raw_cfg = yaml.safe_load(cfg_file.read_text(encoding="utf-8"))
        raw_cfg["project"]["hazard_type"] = hazard_override.lower().strip()
        cfg_file.write_text(yaml.safe_dump(raw_cfg, sort_keys=False), encoding="utf-8")
        logger.info("Updated config.yaml hazard_type -> %s", hazard_override)

    cfg = load_config(cfg_file)
    video_p = (base_dir / cfg["paths"]["uav_video"]).resolve()

    if demo or not video_p.exists():
        logger.info("Generating self-contained offline demo dataset in sample_data/...")
        from sample_data.generate_demo_data import generate_all_demo_assets

        generate_all_demo_assets(base_dir)

    logger.info("=== [1/10] Data Ingestion & CRS Normalization ===")
    manifest = run_ingest(cfg_file)

    logger.info("=== [2/10] UAV Telemetry Alignment ===")
    load_or_generate_telemetry(cfg_file)

    logger.info("=== [3/10] Edge UAV Detection & ByteTrack Tracking ===")
    run_detect_track(cfg_file, backend=backend_override)

    logger.info("=== [4/10] UAV Georeferencing & Track Fusion ===")
    run_georeference(cfg_file)

    logger.info("=== [5/10] Satellite Building Segmentation & Pre/Post Damage ===")
    run_sat_damage(cfg_file)

    logger.info("=== [6/10] Hazard Extent (SAR/NDWI) & Asset Damage Overlay ===")
    run_flood_damage(cfg_file)

    logger.info("=== [7/10] Geospatial Road Graph, Routing & Population Exposure ===")
    run_geo_context(cfg_file)

    logger.info("=== [8/10] Emergency Resource Optimization ===")
    run_resource_planner(cfg_file)

    logger.info("=== [9/10] Multi-Agent Reasoning & Explainable Recommendations ===")
    rec_payload = run_agents(cfg_file)

    logger.info("=== [10/10] Standardized Exports & Quantitative Evaluation ===")
    exports = run_export(cfg_file)
    run_error_budget(cfg_file)
    eval_report = run_evaluation(cfg_file, skip_benchmark=skip_benchmark)

    elapsed = round(time.perf_counter() - t_start, 2)
    logger.info(
        "Pipeline finished in %.2fs | Hazard=%s | Georef Mean Error=%sm (PASS=%s)",
        elapsed,
        manifest["hazard_type"],
        eval_report["georeferencing"].get("mean_error_m"),
        eval_report["georeferencing"].get("passed"),
    )
    return {
        "elapsed_s": elapsed,
        "hazard_type": manifest["hazard_type"],
        "exports": exports,
        "executive_summary": rec_payload.get("executive_summary"),
        "evaluation": eval_report,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run full Agentic Disaster Assessment pipeline.")
    parser.add_argument("--config", type=str, default="config.yaml", help="Path to config.yaml")
    parser.add_argument("--demo", action="store_true", help="Generate offline demo data before running")
    parser.add_argument("--hazard", type=str, choices=["flood", "earthquake", "cyclone"], default=None)
    parser.add_argument("--backend", type=str, choices=["pytorch", "onnx", "tensorrt"], default=None)
    parser.add_argument("--skip-benchmark", action="store_true", help="Skip multi-backend FPS benchmark")
    args = parser.parse_args()

    run_full_pipeline(
        config_path=args.config,
        demo=args.demo,
        hazard_override=args.hazard,
        backend_override=args.backend,
        skip_benchmark=args.skip_benchmark,
    )
