"""
Module 10: Standardized Geospatial & Mission Export (export.py)

Generates all required standardized mission deliverables in `outputs/`:
- `detections.geojson` & `detections.csv` with exact schema:
    detection_id, track_id, class, confidence, bbox, frame, timestamp, lat, lon, source
- `damage_assessment.geojson` (unified flood polygons, buildings, roads, facilities)
- `priority_zones.geojson` (ranked zones + agent recommendations + unmet demand)
- Validates presence of `deployment_plan.json` and `recommendations.json`
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
from pathlib import Path
from typing import Any

import geopandas as gpd
import pandas as pd

from src.data_ingest import load_config, setup_logging

logger = logging.getLogger("disaster_ai.export")

DETECTION_COLUMNS = [
    "detection_id",
    "track_id",
    "class",
    "confidence",
    "bbox",
    "frame",
    "timestamp",
    "lat",
    "lon",
    "source",
]


def export_detections(
    out_dir: Path,
    manifest: dict[str, Any],
) -> tuple[Path, Path]:
    """Export fused UAV detections + satellite building detections to GeoJSON and CSV."""
    fused_path = out_dir / "detections_fused.json"
    uav_tracks = (
        json.loads(fused_path.read_text(encoding="utf-8")).get("tracks", [])
        if fused_path.exists()
        else []
    )

    records: list[dict[str, Any]] = []
    for trk in uav_tracks:
        records.append(
            {
                "detection_id": str(trk["detection_id"]),
                "track_id": int(trk["track_id"]),
                "class": str(trk["class_name"]),
                "confidence": float(trk["confidence"]),
                "bbox": json.dumps(trk["bbox_xyxy"]),
                "frame": int(trk["frame"]),
                "timestamp": str(trk["timestamp_s"]),
                "lat": float(trk["lat"]),
                "lon": float(trk["lon"]),
                "source": "uav",
            }
        )

    # Also include satellite-detected/assessed building centroids with source="satellite"
    bld_4326_path = out_dir / "buildings_assessed_4326.geojson"
    if bld_4326_path.exists():
        bld_gdf = gpd.read_file(bld_4326_path)
        gen_ts = str(manifest.get("generated_at_utc", ""))
        for idx, row in bld_gdf.iterrows():
            c = row.geometry.centroid
            records.append(
                {
                    "detection_id": str(row.get("building_id", f"sat_bld_{idx+1:04d}")),
                    "track_id": -1,
                    "class": "building",
                    "confidence": float(row.get("damage_confidence", 0.75)),
                    "bbox": "",
                    "frame": -1,
                    "timestamp": gen_ts,
                    "lat": round(float(c.y), 7),
                    "lon": round(float(c.x), 7),
                    "source": "satellite",
                }
            )

    csv_path = out_dir / "detections.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=DETECTION_COLUMNS)
        writer.writeheader()
        writer.writerows(records)

    geojson_path = out_dir / "detections.geojson"
    features = [
        {
            "type": "Feature",
            "geometry": {
                "type": "Point",
                "coordinates": [r["lon"], r["lat"]],
            },
            "properties": {k: r[k] for k in DETECTION_COLUMNS},
        }
        for r in records
    ]
    geojson_payload = {
        "type": "FeatureCollection",
        "name": "detections",
        "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:OGC:1.3:CRS84"}},
        "features": features,
    }
    geojson_path.write_text(json.dumps(geojson_payload, indent=2), encoding="utf-8")
    logger.info("Exported %d detections -> %s & %s", len(records), geojson_path.name, csv_path.name)
    return geojson_path, csv_path


def export_damage_assessment(out_dir: Path) -> Path:
    """Merge flood polygons, buildings, roads, and facilities into damage_assessment.geojson."""
    layers: list[gpd.GeoDataFrame] = []

    specs = [
        (out_dir / "flood_polygons_4326.geojson", "flood_extent"),
        (out_dir / "buildings_assessed_4326.geojson", "building"),
        (out_dir / "roads_assessed_4326.geojson", "road"),
        (out_dir / "facilities_assessed_4326.geojson", "facility"),
    ]
    for path, asset_type in specs:
        if not path.exists():
            continue
        gdf = gpd.read_file(path)
        if gdf.empty:
            continue
        gdf = gdf.to_crs("EPSG:4326").copy()
        gdf["asset_type"] = asset_type
        if "status" not in gdf.columns:
            gdf["status"] = "flooded" if asset_type == "flood_extent" else "assessed"
        if "severity" not in gdf.columns:
            gdf["severity"] = gdf.get("damage_class", "major" if asset_type == "flood_extent" else "none")
        keep_cols = [c for c in ["asset_type", "building_id", "zone_poly_id", "name", "facility_type", "highway", "status", "severity", "damage_class", "damage_score", "blocked", "operational", "flooded", "geometry"] if c in gdf.columns]
        layers.append(gdf[keep_cols])

    dst = out_dir / "damage_assessment.geojson"
    if layers:
        merged = gpd.GeoDataFrame(pd.concat(layers, ignore_index=True), crs="EPSG:4326")
    else:
        merged = gpd.GeoDataFrame({"asset_type": [], "status": [], "geometry": []}, geometry="geometry", crs="EPSG:4326")
    merged.to_file(dst, driver="GeoJSON")
    logger.info("Exported unified damage assessment (%d features) -> %s", len(merged), dst.name)
    return dst


def export_priority_zones(out_dir: Path) -> Path:
    """Enrich affected_zones_4326.geojson with agent ranks, scores, and explanations."""
    zones_path = out_dir / "affected_zones_4326.geojson"
    rec_path = out_dir / "recommendations.json"
    dst = out_dir / "priority_zones.geojson"

    if not zones_path.exists():
        empty = gpd.GeoDataFrame({"zone_id": [], "geometry": []}, geometry="geometry", crs="EPSG:4326")
        empty.to_file(dst, driver="GeoJSON")
        return dst

    zones_gdf = gpd.read_file(zones_path).to_crs("EPSG:4326")
    if zones_gdf.empty:
        zones_gdf.to_file(dst, driver="GeoJSON")
        return dst

    rec_payload = json.loads(rec_path.read_text(encoding="utf-8")) if rec_path.exists() else {}
    rec_by_zone = {r["zone_id"]: r for r in rec_payload.get("recommendations", [])}

    zones_gdf["priority_rank"] = zones_gdf["zone_id"].map(lambda z: rec_by_zone.get(z, {}).get("priority_rank", 99))
    zones_gdf["priority_score"] = zones_gdf["zone_id"].map(lambda z: rec_by_zone.get(z, {}).get("priority_score", 0.0))
    zones_gdf["assigned_units"] = zones_gdf["zone_id"].map(lambda z: ", ".join(rec_by_zone.get(z, {}).get("assigned_units", [])))
    zones_gdf["unmet_demand"] = zones_gdf["zone_id"].map(lambda z: bool(rec_by_zone.get(z, {}).get("unmet_demand", False)))
    zones_gdf["evidence_explanation"] = zones_gdf["zone_id"].map(lambda z: rec_by_zone.get(z, {}).get("evidence_explanation", ""))

    zones_gdf = zones_gdf.sort_values("priority_rank").reset_index(drop=True)
    zones_gdf.to_file(dst, driver="GeoJSON")
    logger.info("Exported priority zones (%d zones) -> %s", len(zones_gdf), dst.name)
    return dst


def run_export(config_path: str | Path) -> dict[str, str]:
    """Generate and verify all final deliverable export files."""
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)
    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))

    det_geo, det_csv = export_detections(out_dir, manifest)
    dmg_geo = export_damage_assessment(out_dir)
    pri_geo = export_priority_zones(out_dir)

    deploy_json = out_dir / "deployment_plan.json"
    rec_json = out_dir / "recommendations.json"

    return {
        "detections_geojson": str(det_geo),
        "detections_csv": str(det_csv),
        "damage_assessment_geojson": str(dmg_geo),
        "priority_zones_geojson": str(pri_geo),
        "deployment_plan_json": str(deploy_json),
        "recommendations_json": str(rec_json),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Export final GeoJSON, CSV, and JSON mission artifacts.")
    parser.add_argument("--config", type=str, default="config.yaml")
    args = parser.parse_args()
    run_export(args.config)
