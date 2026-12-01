"""
Module 6: Hazard Extent & Multi-Asset Damage Assessment (flood_damage.py)

Detects affected disaster areas and assesses damage across buildings, roads,
and critical facilities:
- Primary Flood Mode: Sentinel-1 SAR VV backscatter change detection (dB drop
  threshold + median speckle filter + morphological cleanup), with an optical
  NDWI / RGB water-index fallback when SAR rasters are absent.
- Multi-Hazard Support: Applies hazard-specific access/closure rules from
  `config.yaml` for `flood`, `earthquake`, and `cyclone`.

Outputs:
- `outputs/flood_mask_metric.tif`
- `outputs/flood_polygons_{metric,4326}.geojson`
- `outputs/buildings_assessed_{metric,4326}.geojson`
- `outputs/roads_assessed_{metric,4326}.geojson`
- `outputs/facilities_assessed_{metric,4326}.geojson`
- `outputs/hazard_assessment_summary.json`
"""

from __future__ import annotations

import argparse
import json
import logging
from pathlib import Path
from typing import Any

import cv2
import geopandas as gpd
import numpy as np
import rasterio
from rasterio.features import shapes
from shapely.geometry import shape

from src.data_ingest import load_config, setup_logging
from src.sat_damage import DAMAGE_CLASSES, DAMAGE_SEVERITY_SCORE

logger = logging.getLogger("disaster_ai.flood_damage")

DAMAGE_RANK = {"no_damage": 0, "minor": 1, "major": 2, "destroyed": 3}


def _to_db_if_linear(arr: np.ndarray) -> np.ndarray:
    """Convert positive linear SAR intensity/amplitude to dB; keep already-dB arrays."""
    valid = arr[np.isfinite(arr)]
    if valid.size == 0:
        return arr.astype(np.float32)
    # Heuristic: linear SAR backscatter values are strictly > 0 and mostly < 5.0 or > 0
    # while calibrated dB values are predominantly negative (e.g. -28 to +2 dB).
    if float(np.percentile(valid, 10)) >= 0.0:
        clipped = np.clip(arr.astype(np.float32), 1e-6, None)
        return 10.0 * np.log10(clipped)
    return arr.astype(np.float32)


def detect_flood_sar(
    pre_sar_path: Path,
    post_sar_path: Path,
    sar_change_db: float = -3.0,
    morph_kernel_px: int = 5,
) -> tuple[np.ndarray, rasterio.Affine, str]:
    """Detect flooded pixels from pre/post Sentinel-1 SAR backscatter change."""
    with rasterio.open(pre_sar_path) as pre_ds, rasterio.open(post_sar_path) as post_ds:
        pre_raw = pre_ds.read(1).astype(np.float32)
        post_raw = post_ds.read(1).astype(np.float32)
        if pre_raw.shape != post_raw.shape:
            post_raw = cv2.resize(
                post_raw,
                (pre_raw.shape[1], pre_raw.shape[0]),
                interpolation=cv2.INTER_LINEAR,
            )

        pre_db = _to_db_if_linear(pre_raw)
        post_db = _to_db_if_linear(post_raw)

        # Mild 3x3 median filter suppresses SAR speckle while preserving edges
        pre_smooth = cv2.medianBlur(pre_db, 3)
        post_smooth = cv2.medianBlur(post_db, 3)

        db_change = post_smooth - pre_smooth
        raw_mask = (db_change <= float(sar_change_db)).astype(np.uint8)
        transform = pre_ds.transform
        crs_str = str(pre_ds.crs)

    k = max(3, int(morph_kernel_px) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    cleaned = cv2.morphologyEx(raw_mask, cv2.MORPH_OPEN, kernel)
    cleaned = cv2.morphologyEx(cleaned, cv2.MORPH_CLOSE, kernel)
    return cleaned, transform, crs_str


def detect_flood_optical_ndwi(
    post_optical_path: Path,
    pre_optical_path: Path | None = None,
    ndwi_threshold: float = 0.25,
    morph_kernel_px: int = 5,
) -> tuple[np.ndarray, rasterio.Affine, str]:
    """Optical NDWI fallback (Green/NIR if >=4 bands, or blue-green water index for RGB)."""
    with rasterio.open(post_optical_path) as ds:
        arr = ds.read().astype(np.float32)
        transform = ds.transform
        crs_str = str(ds.crs)

        if ds.count >= 4:
            # Assume band order [R, G, B, NIR] or [B, G, R, NIR] -> Band 2 is Green, Band 4 is NIR
            green = arr[1]
            nir = arr[3]
            ndwi = (green - nir) / (green + nir + 1e-6)
            raw_mask = (ndwi >= float(ndwi_threshold)).astype(np.uint8)
        elif ds.count >= 3:
            r, g, b = arr[0], arr[1], arr[2]
            scale = 255.0 if np.nanmax(arr) > 1.5 else 1.0
            r, g, b = r / scale, g / scale, b / scale
            water_idx = ((b + g) * 0.5 - r) / ((b + g) * 0.5 + r + 1e-6)
            raw_mask = (water_idx >= max(0.08, float(ndwi_threshold) * 0.5)).astype(np.uint8)
        else:
            raw_mask = np.zeros(arr.shape[1:], dtype=np.uint8)

    if pre_optical_path is not None and pre_optical_path.exists():
        with rasterio.open(pre_optical_path) as pre_ds:
            pre_arr = pre_ds.read(1).astype(np.float32)
            with rasterio.open(post_optical_path) as post_ds:
                post_b1 = post_ds.read(1).astype(np.float32)
            if pre_arr.shape == post_b1.shape:
                # Suppress permanent dark/water pixels that existed pre-disaster
                pre_scale = 255.0 if np.nanmax(pre_arr) > 1.5 else 1.0
                post_scale = 255.0 if np.nanmax(post_b1) > 1.5 else 1.0
                changed = np.abs((post_b1 / post_scale) - (pre_arr / pre_scale)) > 0.05
                raw_mask = (raw_mask & changed.astype(np.uint8))

    k = max(3, int(morph_kernel_px) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    cleaned = cv2.morphologyEx(raw_mask, cv2.MORPH_OPEN, kernel)
    cleaned = cv2.morphologyEx(cleaned, cv2.MORPH_CLOSE, kernel)
    return cleaned, transform, crs_str


def mask_to_polygons_gdf(
    mask: np.ndarray,
    transform: rasterio.Affine,
    crs_str: str,
    metric_crs: str,
    min_area_m2: float = 150.0,
) -> gpd.GeoDataFrame:
    """Vectorize binary flood mask to cleaned polygons in metric_crs."""
    geoms = []
    for geom, val in shapes(mask.astype(np.uint8), mask=(mask == 1), transform=transform):
        if val != 1:
            continue
        poly = shape(geom)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if not poly.is_empty:
            geoms.append(poly)

    if not geoms:
        return gpd.GeoDataFrame(
            {"zone_poly_id": [], "area_m2": [], "geometry": []},
            geometry="geometry",
            crs=metric_crs,
        )

    gdf = gpd.GeoDataFrame({"geometry": geoms}, crs=crs_str).to_crs(metric_crs)
    gdf["area_m2"] = gdf.geometry.area.astype(float)
    gdf = gdf[gdf["area_m2"] >= float(min_area_m2)].reset_index(drop=True)
    gdf["zone_poly_id"] = [f"FLD-{i+1:03d}" for i in range(len(gdf))]
    return gdf


def assess_buildings_with_hazard(
    buildings_gdf: gpd.GeoDataFrame,
    flood_gdf: gpd.GeoDataFrame,
    hazard_type: str,
) -> gpd.GeoDataFrame:
    """Fuse satellite building damage predictions with flood inundation polygons."""
    out = buildings_gdf.copy()
    if out.empty:
        out["flooded"] = []
        out["flood_overlap_ratio"] = []
        out["status"] = []
        return out

    flood_union = flood_gdf.geometry.unary_union if not flood_gdf.empty else None
    flooded_flags: list[bool] = []
    overlap_ratios: list[float] = []
    updated_classes: list[str] = []
    updated_scores: list[float] = []
    statuses: list[str] = []

    for _, row in out.iterrows():
        geom = row.geometry
        cur_cls = str(row.get("damage_class", "no_damage"))
        cur_score = float(row.get("damage_score", DAMAGE_SEVERITY_SCORE.get(cur_cls, 0.0)))

        ratio = 0.0
        if flood_union is not None and geom is not None and not geom.is_empty:
            inter = geom.intersection(flood_union)
            area = max(1e-6, float(geom.area))
            ratio = min(1.0, float(inter.area) / area) if geom.area > 0 else (1.0 if not inter.is_empty else 0.0)

        is_flooded = ratio >= 0.15
        flooded_flags.append(is_flooded)
        overlap_ratios.append(round(ratio, 3))

        # In flood/cyclone hazards, flood inundation upgrades building severity
        if hazard_type in {"flood", "cyclone"} and is_flooded:
            if ratio >= 0.70 and DAMAGE_RANK.get(cur_cls, 0) < DAMAGE_RANK["major"]:
                cur_cls = "major"
                cur_score = max(cur_score, DAMAGE_SEVERITY_SCORE["major"])
            elif ratio >= 0.15 and DAMAGE_RANK.get(cur_cls, 0) < DAMAGE_RANK["minor"]:
                cur_cls = "minor"
                cur_score = max(cur_score, DAMAGE_SEVERITY_SCORE["minor"])

        status = "intact"
        if cur_cls in {"major", "destroyed"}:
            status = "severely_damaged"
        elif is_flooded:
            status = "flooded"
        elif cur_cls == "minor":
            status = "minor_damage"

        updated_classes.append(cur_cls)
        updated_scores.append(round(cur_score, 4))
        statuses.append(status)

    out["flooded"] = flooded_flags
    out["flood_overlap_ratio"] = overlap_ratios
    out["damage_class"] = updated_classes
    out["damage_score"] = updated_scores
    out["status"] = statuses
    return out


def assess_roads_with_hazard(
    roads_gdf: gpd.GeoDataFrame,
    flood_gdf: gpd.GeoDataFrame,
    buildings_gdf: gpd.GeoDataFrame,
    hazard_type: str,
    hazard_rules: dict[str, Any],
    road_buffer_m: float = 5.0,
) -> gpd.GeoDataFrame:
    """Assess road segments as passable, flooded, or debris-blocked per hazard_type."""
    out = roads_gdf.copy()
    if out.empty:
        out["status"] = []
        out["severity"] = []
        out["blocked"] = []
        out["block_reason"] = []
        return out

    rule = hazard_rules.get(hazard_type, {})
    block_on_flood = bool(rule.get("block_on_flooded_road", hazard_type in {"flood", "cyclone"}))
    min_bld_closure = str(rule.get("min_building_damage_for_closure", "destroyed"))
    debris_buf = float(rule.get("debris_buffer_m", 12.0))
    min_rank = DAMAGE_RANK.get(min_bld_closure, 3)

    flood_buf = flood_gdf.geometry.buffer(road_buffer_m).unary_union if not flood_gdf.empty else None

    debris_geoms = []
    if not buildings_gdf.empty:
        for _, brow in buildings_gdf.iterrows():
            if DAMAGE_RANK.get(str(brow.get("damage_class", "no_damage")), 0) >= min_rank:
                debris_geoms.append(brow.geometry.buffer(debris_buf))
    debris_union = gpd.GeoSeries(debris_geoms).unary_union if debris_geoms else None

    statuses: list[str] = []
    severities: list[str] = []
    blocked_flags: list[bool] = []
    reasons: list[str] = []

    for _, row in out.iterrows():
        geom = row.geometry
        is_bridge = str(row.get("bridge", "no")).lower() in {"yes", "true", "1"}
        flooded_hit = flood_buf is not None and geom.intersects(flood_buf)
        debris_hit = debris_union is not None and geom.intersects(debris_union)

        if flooded_hit and block_on_flood:
            statuses.append("flooded_blocked")
            severities.append("critical" if is_bridge else "major")
            blocked_flags.append(True)
            reasons.append("bridge_inundated" if is_bridge else "road_inundated")
        elif debris_hit:
            statuses.append("debris_blocked")
            severities.append("major")
            blocked_flags.append(True)
            reasons.append(f"{hazard_type}_structural_debris")
        elif flooded_hit:
            statuses.append("waterlogged_caution")
            severities.append("minor")
            blocked_flags.append(False)
            reasons.append("shallow_water")
        else:
            statuses.append("passable")
            severities.append("none")
            blocked_flags.append(False)
            reasons.append("clear")

    out["status"] = statuses
    out["severity"] = severities
    out["blocked"] = blocked_flags
    out["block_reason"] = reasons
    return out


def assess_facilities_with_hazard(
    facilities_gdf: gpd.GeoDataFrame,
    flood_gdf: gpd.GeoDataFrame,
    roads_gdf: gpd.GeoDataFrame,
) -> gpd.GeoDataFrame:
    """Assess critical facilities (hospitals, shelters, power, bridges) for operational status."""
    out = facilities_gdf.copy()
    if out.empty:
        out["status"] = []
        out["severity"] = []
        out["operational"] = []
        return out

    flood_union = flood_gdf.geometry.buffer(10.0).unary_union if not flood_gdf.empty else None
    blocked_roads = roads_gdf[roads_gdf["blocked"]] if not roads_gdf.empty and "blocked" in roads_gdf.columns else gpd.GeoDataFrame()
    blocked_road_buf = blocked_roads.geometry.buffer(25.0).unary_union if not blocked_roads.empty else None

    statuses: list[str] = []
    severities: list[str] = []
    op_flags: list[bool] = []

    for _, row in out.iterrows():
        geom = row.geometry
        ftype = str(row.get("facility_type", row.get("amenity", "facility"))).lower()
        inundated = flood_union is not None and geom.intersects(flood_union)
        road_cut_near = blocked_road_buf is not None and geom.intersects(blocked_road_buf)

        if inundated:
            statuses.append("inundated_offline" if "power" in ftype or "bridge" in ftype else "inundated")
            severities.append("critical")
            op_flags.append(False)
        elif road_cut_near:
            statuses.append("access_degraded")
            severities.append("minor")
            op_flags.append(True)
        else:
            statuses.append("operational")
            severities.append("none")
            op_flags.append(True)

    out["status"] = statuses
    out["severity"] = severities
    out["operational"] = op_flags
    return out


def run_flood_damage(config_path: str | Path) -> dict[str, Any]:
    """Run hazard extent extraction and multi-asset damage assessment.

    Reads:
      - `outputs/manifest.json`
      - `outputs/sat_buildings_metric.geojson`
    Writes:
      - `outputs/flood_mask_metric.tif`
      - `outputs/flood_polygons_{metric,4326}.geojson`
      - `outputs/buildings_assessed_{metric,4326}.geojson`
      - `outputs/roads_assessed_{metric,4326}.geojson`
      - `outputs/facilities_assessed_{metric,4326}.geojson`
      - `outputs/hazard_assessment_summary.json`
    """
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    storage_crs = manifest["crs"]["storage"]
    metric_crs = manifest["crs"]["metric"]
    hazard_type = cfg["project"]["hazard_type"]
    thr = cfg["thresholds"]

    pre_sar = manifest["satellite"]["pre_sar"].get("normalized_path")
    post_sar = manifest["satellite"]["post_sar"].get("normalized_path")
    pre_opt = manifest["satellite"]["pre_optical"].get("normalized_path")
    post_opt = manifest["satellite"]["post_optical"].get("normalized_path")

    flood_method = "none"
    flood_gdf = gpd.GeoDataFrame(
        {"zone_poly_id": [], "area_m2": [], "geometry": []},
        geometry="geometry",
        crs=metric_crs,
    )
    mask_tif_path = out_dir / "flood_mask_metric.tif"

    if hazard_type in {"flood", "cyclone"}:
        if pre_sar and post_sar and Path(pre_sar).exists() and Path(post_sar).exists():
            mask, transform, crs_str = detect_flood_sar(
                Path(pre_sar),
                Path(post_sar),
                sar_change_db=float(thr.get("sar_change_db", -3.0)),
                morph_kernel_px=int(thr.get("morph_kernel_px", 5)),
            )
            flood_method = "sentinel1_sar_db_change"
        elif post_opt and Path(post_opt).exists():
            mask, transform, crs_str = detect_flood_optical_ndwi(
                Path(post_opt),
                Path(pre_opt) if pre_opt and Path(pre_opt).exists() else None,
                ndwi_threshold=float(thr.get("ndwi_threshold", 0.25)),
                morph_kernel_px=int(thr.get("morph_kernel_px", 5)),
            )
            flood_method = "optical_ndwi_fallback"
        else:
            mask = None
            transform = None
            crs_str = metric_crs

        if mask is not None and transform is not None:
            with rasterio.open(
                mask_tif_path,
                "w",
                driver="GTiff",
                height=mask.shape[0],
                width=mask.shape[1],
                count=1,
                dtype="uint8",
                crs=crs_str,
                transform=transform,
                nodata=0,
                compress="deflate",
            ) as dst:
                dst.write(mask, 1)

            flood_gdf = mask_to_polygons_gdf(
                mask,
                transform,
                crs_str,
                metric_crs=metric_crs,
                min_area_m2=float(thr.get("min_flood_area_m2", 150.0)),
            )

    flood_metric_path = out_dir / "flood_polygons_metric.geojson"
    flood_4326_path = out_dir / "flood_polygons_4326.geojson"
    flood_gdf.to_file(flood_metric_path, driver="GeoJSON")
    flood_gdf.to_crs(storage_crs).to_file(flood_4326_path, driver="GeoJSON")

    # Load satellite buildings + OSM roads & facilities
    sat_bld_path = out_dir / "sat_buildings_metric.geojson"
    buildings_gdf = gpd.read_file(sat_bld_path).to_crs(metric_crs) if sat_bld_path.exists() else gpd.GeoDataFrame({"geometry": []}, geometry="geometry", crs=metric_crs)
    roads_gdf = gpd.read_file(manifest["osm"]["layers"]["roads"]["path_metric"]).to_crs(metric_crs)
    facilities_gdf = gpd.read_file(manifest["osm"]["layers"]["facilities"]["path_metric"]).to_crs(metric_crs)

    bld_assessed = assess_buildings_with_hazard(buildings_gdf, flood_gdf, hazard_type=hazard_type)
    roads_assessed = assess_roads_with_hazard(
        roads_gdf,
        flood_gdf,
        bld_assessed,
        hazard_type=hazard_type,
        hazard_rules=cfg.get("hazard_rules", {}),
        road_buffer_m=float(thr.get("road_hazard_buffer_m", 5.0)),
    )
    fac_assessed = assess_facilities_with_hazard(facilities_gdf, flood_gdf, roads_assessed)

    bld_m_p = out_dir / "buildings_assessed_metric.geojson"
    bld_w_p = out_dir / "buildings_assessed_4326.geojson"
    rd_m_p = out_dir / "roads_assessed_metric.geojson"
    rd_w_p = out_dir / "roads_assessed_4326.geojson"
    fac_m_p = out_dir / "facilities_assessed_metric.geojson"
    fac_w_p = out_dir / "facilities_assessed_4326.geojson"

    bld_assessed.to_file(bld_m_p, driver="GeoJSON")
    bld_assessed.to_crs(storage_crs).to_file(bld_w_p, driver="GeoJSON")
    roads_assessed.to_file(rd_m_p, driver="GeoJSON")
    roads_assessed.to_crs(storage_crs).to_file(rd_w_p, driver="GeoJSON")
    fac_assessed.to_file(fac_m_p, driver="GeoJSON")
    fac_assessed.to_crs(storage_crs).to_file(fac_w_p, driver="GeoJSON")

    flooded_area_ha = round(float(flood_gdf["area_m2"].sum()) / 10_000.0, 3) if not flood_gdf.empty else 0.0
    summary = {
        "hazard_type": hazard_type,
        "flood_detection_method": flood_method,
        "flood_polygon_count": int(len(flood_gdf)),
        "flooded_area_ha": flooded_area_ha,
        "buildings": {
            "total": int(len(bld_assessed)),
            "flooded": int(bld_assessed["flooded"].sum()) if "flooded" in bld_assessed.columns else 0,
            "by_damage_class": {c: int((bld_assessed["damage_class"] == c).sum()) for c in DAMAGE_CLASSES} if "damage_class" in bld_assessed.columns else {},
        },
        "roads": {
            "total_segments": int(len(roads_assessed)),
            "blocked_segments": int(roads_assessed["blocked"].sum()) if "blocked" in roads_assessed.columns else 0,
            "blocked_length_km": round(float(roads_assessed.loc[roads_assessed["blocked"], "length_m"].sum()) / 1000.0, 3)
            if not roads_assessed.empty and "blocked" in roads_assessed.columns
            else 0.0,
        },
        "facilities": {
            "total": int(len(fac_assessed)),
            "non_operational": int((~fac_assessed["operational"]).sum()) if "operational" in fac_assessed.columns else 0,
        },
    }
    (out_dir / "hazard_assessment_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    logger.info(
        "Hazard assessment (%s | %s): %.2f ha flooded | %d/%d roads blocked | %d/%d facilities offline",
        hazard_type,
        flood_method,
        flooded_area_ha,
        summary["roads"]["blocked_segments"],
        summary["roads"]["total_segments"],
        summary["facilities"]["non_operational"],
        summary["facilities"]["total"],
    )
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="SAR/NDWI flood & multi-hazard asset damage assessment.")
    parser.add_argument("--config", type=str, default="config.yaml")
    args = parser.parse_args()
    run_flood_damage(args.config)
