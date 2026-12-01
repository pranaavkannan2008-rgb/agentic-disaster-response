"""
Module 1: Multimodal Data Ingestion & CRS Normalization (data_ingest.py)

Collects and normalizes heterogeneous, multi-temporal, multisource disaster inputs:
- UAV video + telemetry (.srt / .csv / .json)
- Pre/post optical and Sentinel-1 SAR satellite GeoTIFF rasters
- OpenStreetMap road networks, critical facilities, and building footprints
  (with cached offline GeoJSON fallback)
- Population raster (WorldPop GeoTIFF, with OSM building-density proxy fallback)
- Emergency response resource inventory (resources.yaml)

All vector and raster outputs are normalized to a canonical CRS pair:
- Storage CRS: EPSG:4326 (WGS84 lat/lon)
- Metric CRS:  Local UTM EPSG derived from AOI centroid (or config override)

Outputs a validated `outputs/manifest.json` describing every asset and status.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import geopandas as gpd
import numpy as np
import pandas as pd
import pyproj
import rasterio
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, calculate_default_transform, reproject
from shapely.geometry import box
import yaml

logger = logging.getLogger("disaster_ai.data_ingest")

SUPPORTED_HAZARDS = {"flood", "earthquake", "cyclone"}
REQUIRED_CONFIG_SECTIONS = {
    "project",
    "paths",
    "crs",
    "camera",
    "detection",
    "georef",
    "thresholds",
    "priority_weights",
}


def setup_logging(level: int = logging.INFO) -> None:
    """Configure consistent module logging."""
    if not logging.getLogger().handlers:
        logging.basicConfig(
            level=level,
            format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        )


def load_config(config_path: str | Path) -> dict[str, Any]:
    """Load and validate the central config.yaml file.

    Args:
        config_path: Path to config.yaml.

    Returns:
        Validated configuration dictionary.

    Raises:
        FileNotFoundError: If config file does not exist.
        ValueError: If required sections, hazard_type, or weights are invalid.
    """
    cfg_path = Path(config_path)
    if not cfg_path.exists():
        raise FileNotFoundError(f"Configuration file not found: {cfg_path}")

    with cfg_path.open("r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}

    missing = REQUIRED_CONFIG_SECTIONS - set(cfg.keys())
    if missing:
        raise ValueError(f"Missing required config sections: {sorted(missing)}")

    hazard = str(cfg["project"].get("hazard_type", "")).lower().strip()
    if hazard not in SUPPORTED_HAZARDS:
        raise ValueError(
            f"Unsupported hazard_type '{hazard}'. Must be one of {sorted(SUPPORTED_HAZARDS)}."
        )
    cfg["project"]["hazard_type"] = hazard

    weights = cfg["priority_weights"]
    weight_sum = sum(float(v) for v in weights.values())
    if not math.isclose(weight_sum, 1.0, rel_tol=1e-3, abs_tol=1e-3):
        raise ValueError(
            f"priority_weights must sum to 1.0 (got {weight_sum:.4f})."
        )

    return cfg


def compute_utm_epsg(lon: float, lat: float) -> int:
    """Compute the WGS84 UTM EPSG code for a given longitude/latitude.

    Args:
        lon: Longitude in decimal degrees [-180, 180].
        lat: Latitude in decimal degrees [-80, 84].

    Returns:
        Integer EPSG code (326xx for Northern hemisphere, 327xx for Southern).
    """
    clamped_lon = max(-180.0, min(179.999999, float(lon)))
    zone = int((clamped_lon + 180.0) / 6.0) + 1
    base = 32600 if float(lat) >= 0.0 else 32700
    return base + zone


def resolve_metric_crs(
    aoi_bounds_4326: tuple[float, float, float, float],
    configured_crs: str = "auto",
) -> str:
    """Resolve the metric projected CRS from config or AOI centroid.

    Args:
        aoi_bounds_4326: (min_lon, min_lat, max_lon, max_lat).
        configured_crs: "auto" or an explicit CRS string (e.g. "EPSG:32644").

    Returns:
        Canonical CRS string (e.g. "EPSG:32644").
    """
    if configured_crs and configured_crs.lower() != "auto":
        crs_obj = pyproj.CRS.from_user_input(configured_crs)
        if not crs_obj.is_projected:
            raise ValueError(f"Configured metric_crs '{configured_crs}' must be projected.")
        return crs_obj.to_string()

    min_lon, min_lat, max_lon, max_lat = aoi_bounds_4326
    centroid_lon = 0.5 * (min_lon + max_lon)
    centroid_lat = 0.5 * (min_lat + max_lat)
    epsg = compute_utm_epsg(centroid_lon, centroid_lat)
    return f"EPSG:{epsg}"


def _resolve_path(base_dir: Path, raw_path: str | None) -> Path | None:
    """Resolve a path relative to project root if not already absolute."""
    if not raw_path:
        return None
    p = Path(raw_path)
    return p if p.is_absolute() else (base_dir / p).resolve()


def _reproject_raster(
    src_path: Path,
    dst_path: Path,
    target_crs: str,
    resampling: Resampling = Resampling.bilinear,
) -> dict[str, Any]:
    """Reproject a GeoTIFF raster to target_crs and return metadata."""
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(src_path) as src:
        if src.crs is None:
            raise ValueError(f"Raster has no CRS defined: {src_path}")

        transform, width, height = calculate_default_transform(
            src.crs, target_crs, src.width, src.height, *src.bounds
        )
        profile = src.profile.copy()
        profile.update(
            {
                "crs": target_crs,
                "transform": transform,
                "width": width,
                "height": height,
                "driver": "GTiff",
                "compress": "deflate",
            }
        )

        with rasterio.open(dst_path, "w", **profile) as dst:
            for band_idx in range(1, src.count + 1):
                reproject(
                    source=rasterio.band(src, band_idx),
                    destination=rasterio.band(dst, band_idx),
                    src_transform=src.transform,
                    src_crs=src.crs,
                    dst_transform=transform,
                    dst_crs=target_crs,
                    resampling=resampling,
                )

        with rasterio.open(dst_path) as out_ds:
            bounds = [
                float(out_ds.bounds.left),
                float(out_ds.bounds.bottom),
                float(out_ds.bounds.right),
                float(out_ds.bounds.top),
            ]
            # Also compute EPSG:4326 bounds for AOI alignment
            bounds_4326 = rasterio.warp.transform_bounds(
                out_ds.crs, "EPSG:4326", *out_ds.bounds
            )
            return {
                "source_path": str(src_path),
                "normalized_path": str(dst_path),
                "crs": str(out_ds.crs),
                "bounds": bounds,
                "bounds_4326": [float(x) for x in bounds_4326],
                "width": int(out_ds.width),
                "height": int(out_ds.height),
                "band_count": int(out_ds.count),
                "resolution": [float(abs(out_ds.res[0])), float(abs(out_ds.res[1]))],
                "nodata": out_ds.nodata,
                "status": "available",
            }


def ingest_satellite_rasters(
    raster_specs: dict[str, Path | None],
    out_dir: Path,
    metric_crs: str,
) -> dict[str, dict[str, Any]]:
    """Ingest and reproject pre/post optical and SAR satellite rasters.

    Args:
        raster_specs: Mapping of raster key -> source Path (or None).
        out_dir: Normalized raster output directory.
        metric_crs: Target projected UTM CRS string.

    Returns:
        Dictionary of metadata per raster key.
    """
    results: dict[str, dict[str, Any]] = {}
    for key, src_path in raster_specs.items():
        if src_path is not None and src_path.exists():
            dst_path = out_dir / f"{key}_metric.tif"
            try:
                meta = _reproject_raster(src_path, dst_path, metric_crs)
                results[key] = meta
                logger.info("Ingested satellite raster '%s' -> %s", key, dst_path)
            except Exception as exc:
                logger.warning("Failed to ingest raster '%s' (%s): %s", key, src_path, exc)
                results[key] = {
                    "source_path": str(src_path),
                    "normalized_path": None,
                    "status": "error",
                    "error": str(exc),
                }
        else:
            logger.warning("Satellite raster '%s' missing (%s); downstream fallback enabled.", key, src_path)
            results[key] = {
                "source_path": str(src_path) if src_path else None,
                "normalized_path": None,
                "status": "missing",
            }
    return results


def ingest_uav_assets(
    video_path: Path | None,
    telemetry_path: Path | None,
) -> dict[str, Any]:
    """Validate and summarize UAV video and GNSS/gimbal telemetry inputs.

    Args:
        video_path: Path to UAV MP4/AVI/MOV video.
        telemetry_path: Path to .srt, .csv, or .json telemetry file.

    Returns:
        Metadata dictionary for UAV video and telemetry status.
    """
    video_meta: dict[str, Any] = {
        "source_path": str(video_path) if video_path else None,
        "status": "missing",
    }
    if video_path is not None and video_path.exists():
        cap = cv2.VideoCapture(str(video_path))
        if cap.isOpened():
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
            frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
            duration_s = float(frame_count / fps) if fps > 0 else 0.0
            video_meta = {
                "source_path": str(video_path),
                "status": "available",
                "fps": fps,
                "frame_count": frame_count,
                "width": width,
                "height": height,
                "duration_s": round(duration_s, 3),
            }
            cap.release()
            logger.info(
                "Ingested UAV video: %dx%d @ %.2f FPS (%d frames)",
                width,
                height,
                fps,
                frame_count,
            )
        else:
            cap.release()
            video_meta["status"] = "unreadable"
            logger.warning("UAV video exists but could not be opened: %s", video_path)
    else:
        logger.warning("UAV video missing: %s", video_path)

    telem_exists = telemetry_path is not None and telemetry_path.exists()
    telem_meta = {
        "source_path": str(telemetry_path) if telemetry_path else None,
        "format": telemetry_path.suffix.lower().lstrip(".") if telemetry_path else None,
        "status": "available" if telem_exists else "synthetic_fallback",
    }
    if not telem_exists:
        logger.info("Telemetry file not found (%s); synthetic telemetry fallback will be used.", telemetry_path)

    return {"video": video_meta, "telemetry": telem_meta}


def _fetch_osm_online(
    aoi_bounds_4326: tuple[float, float, float, float],
) -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame, gpd.GeoDataFrame]:
    """Fetch roads, facilities, and buildings from OpenStreetMap via osmnx."""
    import osmnx as ox  # Lazy import so offline runs do not require active network config

    min_lon, min_lat, max_lon, max_lat = aoi_bounds_4326
    bbox_poly = box(min_lon, min_lat, max_lon, max_lat)

    # Roads
    graph = ox.graph_from_polygon(bbox_poly, network_type="all", simplify=True)
    _, edges_gdf = ox.graph_to_gdfs(graph)
    edges_gdf = edges_gdf.reset_index()
    edges_gdf["layer"] = "road"

    # Facilities
    fac_tags = {
        "amenity": ["hospital", "clinic", "shelter", "social_facility", "school", "fire_station", "police"],
        "power": ["substation", "plant", "generator"],
        "bridge": ["yes", "viaduct"],
    }
    fac_gdf = ox.features_from_polygon(bbox_poly, tags=fac_tags).reset_index()
    fac_gdf["layer"] = "facility"

    # Buildings
    bld_gdf = ox.features_from_polygon(bbox_poly, tags={"building": True}).reset_index()
    bld_gdf["layer"] = "building"

    return edges_gdf, fac_gdf, bld_gdf


def _normalize_osm_geodataframes(
    combined_gdf: gpd.GeoDataFrame,
    storage_crs: str,
    metric_crs: str,
) -> dict[str, tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]]:
    """Split a combined OSM GeoDataFrame into roads, facilities, and buildings in both CRSs."""
    if combined_gdf.crs is None:
        combined_gdf = combined_gdf.set_crs(storage_crs)
    else:
        combined_gdf = combined_gdf.to_crs(storage_crs)

    if "layer" not in combined_gdf.columns:
        combined_gdf["layer"] = "unknown"

    # Classify ambiguous features if layer tag is missing
    def _infer_layer(row: Any) -> str:
        lyr = str(row.get("layer", "")).lower()
        if lyr in {"road", "roads"}:
            return "road"
        if lyr in {"facility", "facilities"}:
            return "facility"
        if lyr in {"building", "buildings"}:
            return "building"
        if row.get("highway") is not None and not (isinstance(row.get("highway"), float) and math.isnan(row.get("highway"))):
            return "road"
        if row.get("facility_type") is not None and not (isinstance(row.get("facility_type"), float) and math.isnan(row.get("facility_type"))):
            return "facility"
        if row.get("building") is not None and not (isinstance(row.get("building"), float) and math.isnan(row.get("building"))):
            return "building"
        return "other"

    combined_gdf["norm_layer"] = combined_gdf.apply(_infer_layer, axis=1)

    split_layers: dict[str, tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]] = {}
    for key in ("road", "facility", "building"):
        sub = combined_gdf[combined_gdf["norm_layer"] == key].copy()
        if sub.empty:
            sub_4326 = gpd.GeoDataFrame({"geometry": []}, geometry="geometry", crs=storage_crs)
            sub_metric = gpd.GeoDataFrame({"geometry": []}, geometry="geometry", crs=metric_crs)
        else:
            sub_4326 = sub.to_crs(storage_crs).reset_index(drop=True)
            sub_metric = sub.to_crs(metric_crs).reset_index(drop=True)
            if key == "road":
                sub_metric["length_m"] = sub_metric.geometry.length.astype(float)
                sub_4326["length_m"] = sub_metric["length_m"]
                if "highway" not in sub_4326.columns:
                    sub_4326["highway"] = "unclassified"
                    sub_metric["highway"] = "unclassified"
                if "bridge" not in sub_4326.columns:
                    sub_4326["bridge"] = "no"
                    sub_metric["bridge"] = "no"
            elif key == "facility":
                # Represent facilities cleanly with centroid points for routing while preserving original geom WKT if needed
                if "facility_type" not in sub_4326.columns:
                    sub_4326["facility_type"] = sub_4326.get("amenity", "shelter")
                    sub_metric["facility_type"] = sub_4326["facility_type"]
                if "name" not in sub_4326.columns:
                    sub_4326["name"] = [f"Facility-{i+1}" for i in range(len(sub_4326))]
                    sub_metric["name"] = sub_4326["name"]
            elif key == "building":
                sub_metric["area_m2"] = sub_metric.geometry.area.astype(float)
                sub_4326["area_m2"] = sub_metric["area_m2"]
        split_layers[key] = (sub_4326, sub_metric)

    return split_layers


def ingest_osm_layers(
    aoi_bounds_4326: tuple[float, float, float, float],
    cache_geojson_path: Path | None,
    out_dir: Path,
    storage_crs: str,
    metric_crs: str,
    prefer_online: bool = False,
) -> tuple[dict[str, Any], gpd.GeoDataFrame]:
    """Ingest OSM roads, critical facilities, and buildings with offline GeoJSON fallback.

    Returns:
        Tuple of (manifest_osm_metadata, buildings_metric_gdf).
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    source_used = "none"
    combined_gdf = gpd.GeoDataFrame({"geometry": []}, geometry="geometry", crs=storage_crs)

    if prefer_online:
        try:
            roads_raw, fac_raw, bld_raw = _fetch_osm_online(aoi_bounds_4326)
            combined_gdf = gpd.GeoDataFrame(
                pd.concat([roads_raw, fac_raw, bld_raw], ignore_index=True),
                crs=storage_crs,
            )
            source_used = "osmnx_online"
            logger.info("Fetched OSM vector layers online (%d features).", len(combined_gdf))
        except Exception as exc:
            logger.warning("Online OSMnx fetch failed (%s); falling back to cached GeoJSON.", exc)

    if combined_gdf.empty and cache_geojson_path is not None and cache_geojson_path.exists():
        combined_gdf = gpd.read_file(cache_geojson_path)
        source_used = "offline_geojson_cache"
        logger.info(
            "Loaded offline OSM cache from %s (%d features).",
            cache_geojson_path,
            len(combined_gdf),
        )
    elif combined_gdf.empty:
        logger.warning("No OSM data available online or in cache (%s).", cache_geojson_path)

    split = _normalize_osm_geodataframes(combined_gdf, storage_crs, metric_crs)

    layer_files: dict[str, dict[str, Any]] = {}
    name_map = {"road": "roads", "facility": "facilities", "building": "osm_buildings"}
    for key, (gdf_4326, gdf_metric) in split.items():
        plural = name_map[key]
        path_4326 = out_dir / f"{plural}_4326.geojson"
        path_metric = out_dir / f"{plural}_metric.geojson"
        gdf_4326.to_file(path_4326, driver="GeoJSON")
        gdf_metric.to_file(path_metric, driver="GeoJSON")
        layer_files[plural] = {
            "count": int(len(gdf_4326)),
            "path_4326": str(path_4326),
            "path_metric": str(path_metric),
        }

    meta = {
        "source": source_used,
        "layers": layer_files,
    }
    return meta, split["building"][1]


def ingest_population(
    pop_raster_path: Path | None,
    buildings_metric_gdf: gpd.GeoDataFrame,
    aoi_bounds_4326: tuple[float, float, float, float],
    out_dir: Path,
    metric_crs: str,
    people_per_building: float = 4.5,
    grid_res_m: float = 100.0,
) -> dict[str, Any]:
    """Ingest WorldPop population raster or synthesize an OSM building-density proxy.

    Args:
        pop_raster_path: Optional path to WorldPop GeoTIFF.
        buildings_metric_gdf: Building polygons/points in metric_crs for proxy fallback.
        aoi_bounds_4326: AOI bounds in EPSG:4326.
        out_dir: Output directory for normalized GeoTIFF.
        metric_crs: Projected UTM CRS string.
        people_per_building: Multiplier per building footprint for proxy mode.
        grid_res_m: Grid cell size in metres for proxy raster.

    Returns:
        Population metadata dictionary.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    dst_metric = out_dir / "population_metric.tif"

    if pop_raster_path is not None and pop_raster_path.exists():
        meta = _reproject_raster(
            pop_raster_path, dst_metric, metric_crs, resampling=Resampling.sum
        )
        with rasterio.open(dst_metric) as ds:
            arr = ds.read(1).astype(np.float64)
            if ds.nodata is not None:
                arr = np.where(arr == ds.nodata, 0.0, arr)
            total_pop = float(np.nansum(np.clip(arr, 0.0, None)))
        meta["source"] = "worldpop_raster"
        meta["total_population_estimate"] = round(total_pop, 1)
        logger.info("Ingested WorldPop raster (est. population=%.1f).", total_pop)
        return meta

    # Fallback: OSM building-density population proxy rasterized onto metric grid
    transformer = pyproj.Transformer.from_crs("EPSG:4326", metric_crs, always_xy=True)
    min_x, min_y = transformer.transform(aoi_bounds_4326[0], aoi_bounds_4326[1])
    max_x, max_y = transformer.transform(aoi_bounds_4326[2], aoi_bounds_4326[3])

    width = max(4, int(math.ceil((max_x - min_x) / grid_res_m)))
    height = max(4, int(math.ceil((max_y - min_y) / grid_res_m)))
    transform = from_bounds(min_x, min_y, max_x, max_y, width, height)

    pop_grid = np.zeros((height, width), dtype=np.float32)
    if not buildings_metric_gdf.empty:
        shapes = []
        for _, row in buildings_metric_gdf.iterrows():
            geom = row.geometry
            if geom is None or geom.is_empty:
                continue
            area = float(getattr(row, "area_m2", geom.area))
            # Scale occupancy gently by footprint size (baseline ~4.5 per 100 m^2 residential footprint)
            est_people = max(1.0, people_per_building * max(0.5, min(4.0, area / 120.0)))
            shapes.append((geom.centroid, float(est_people)))

        if shapes:
            pop_grid = rasterize(
                shapes=shapes,
                out_shape=(height, width),
                transform=transform,
                fill=0.0,
                merge_alg=rasterio.enums.MergeAlg.add,
                dtype="float32",
            )

    profile = {
        "driver": "GTiff",
        "height": height,
        "width": width,
        "count": 1,
        "dtype": "float32",
        "crs": metric_crs,
        "transform": transform,
        "nodata": -9999.0,
        "compress": "deflate",
    }
    with rasterio.open(dst_metric, "w", **profile) as dst:
        dst.write(pop_grid, 1)

    total_pop = float(np.sum(pop_grid))
    logger.info(
        "WorldPop raster missing; built OSM building-density proxy (%dx%d @ %.0fm, est. pop=%.1f).",
        width,
        height,
        grid_res_m,
        total_pop,
    )
    return {
        "source_path": None,
        "normalized_path": str(dst_metric),
        "source": "osm_building_density_proxy",
        "crs": metric_crs,
        "bounds": [float(min_x), float(min_y), float(max_x), float(max_y)],
        "width": int(width),
        "height": int(height),
        "resolution": [float(grid_res_m), float(grid_res_m)],
        "total_population_estimate": round(total_pop, 1),
        "status": "fallback_generated",
    }


def ingest_resources(
    resources_yaml_path: Path | None,
    out_dir: Path,
    metric_crs: str,
) -> dict[str, Any]:
    """Validate and project emergency response resources from resources.yaml.

    Args:
        resources_yaml_path: Path to resources.yaml.
        out_dir: Directory to write resources_normalized.json.
        metric_crs: Projected UTM CRS string.

    Returns:
        Metadata dictionary with normalized path and unit counts.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    dst_json = out_dir / "resources_normalized.json"

    if resources_yaml_path is None or not resources_yaml_path.exists():
        logger.warning("resources.yaml not found at %s; writing empty inventory.", resources_yaml_path)
        payload = {"crs_storage": "EPSG:4326", "crs_metric": metric_crs, "resources": []}
        dst_json.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return {"source_path": None, "normalized_path": str(dst_json), "unit_count": 0, "status": "missing"}

    with resources_yaml_path.open("r", encoding="utf-8") as f:
        raw = yaml.safe_load(f) or {}

    raw_items = raw.get("resources", raw.get("units", []))
    transformer = pyproj.Transformer.from_crs("EPSG:4326", metric_crs, always_xy=True)

    normalized: list[dict[str, Any]] = []
    for idx, item in enumerate(raw_items):
        lat = float(item["base_lat"])
        lon = float(item["base_lon"])
        x_m, y_m = transformer.transform(lon, lat)
        normalized.append(
            {
                "id": str(item.get("id", f"RES-{idx+1:02d}")),
                "name": str(item.get("name", item.get("id", f"Resource {idx+1}"))),
                "type": str(item.get("type", "rescue_team")).lower(),
                "base_name": str(item.get("base_name", "Staging Depot")),
                "base_lat": lat,
                "base_lon": lon,
                "base_x_m": round(float(x_m), 3),
                "base_y_m": round(float(y_m), 3),
                "capacity": int(item.get("capacity", 10)),
                "speed_kmh": float(item.get("speed_kmh", 35.0)),
                "count": int(item.get("count", 1)),
                "compatible_hazards": [
                    str(h).lower() for h in item.get("compatible_hazards", ["flood", "earthquake", "cyclone"])
                ],
                "supplies": item.get("supplies", {}),
            }
        )

    payload = {
        "crs_storage": "EPSG:4326",
        "crs_metric": metric_crs,
        "resources": normalized,
    }
    dst_json.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    logger.info("Ingested %d response resource entries -> %s", len(normalized), dst_json)
    return {
        "source_path": str(resources_yaml_path),
        "normalized_path": str(dst_json),
        "unit_count": len(normalized),
        "status": "available",
    }


def _derive_aoi_bounds(
    cfg: dict[str, Any],
    base_dir: Path,
) -> tuple[float, float, float, float]:
    """Derive EPSG:4326 AOI bounds from config or available satellite/OSM inputs."""
    cfg_bounds = cfg.get("aoi", {}).get("bounds_4326")
    if cfg_bounds and len(cfg_bounds) == 4:
        return (float(cfg_bounds[0]), float(cfg_bounds[1]), float(cfg_bounds[2]), float(cfg_bounds[3]))

    # Attempt to infer from satellite rasters
    for key in ("post_optical", "pre_optical", "post_sar", "pre_sar"):
        p = _resolve_path(base_dir, cfg["paths"].get(key))
        if p and p.exists():
            with rasterio.open(p) as src:
                b = rasterio.warp.transform_bounds(src.crs, "EPSG:4326", *src.bounds)
                return (float(b[0]), float(b[1]), float(b[2]), float(b[3]))

    # Attempt to infer from cached OSM GeoJSON
    osm_cache = _resolve_path(base_dir, cfg["paths"].get("osm_cache_geojson"))
    if osm_cache and osm_cache.exists():
        gdf = gpd.read_file(osm_cache).to_crs("EPSG:4326")
        if not gdf.empty:
            b = gdf.total_bounds
            return (float(b[0]), float(b[1]), float(b[2]), float(b[3]))

    raise ValueError("Unable to determine AOI bounds from config.yaml or input datasets.")


def run_ingest(
    config_path: str | Path,
    prefer_online_osm: bool | None = None,
) -> dict[str, Any]:
    """Execute end-to-end multimodal ingestion and write manifest.json.

    Args:
        config_path: Path to config.yaml.
        prefer_online_osm: Override config.aoi.prefer_online_osm if provided.

    Returns:
        The complete manifest dictionary written to `<outputs_dir>/manifest.json`.
    """
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    paths_cfg = cfg["paths"]
    out_dir = _resolve_path(base_dir, paths_cfg.get("outputs_dir", "outputs")) or (base_dir / "outputs")
    ingest_dir = out_dir / "ingested"
    ingest_dir.mkdir(parents=True, exist_ok=True)

    storage_crs = str(cfg["crs"].get("storage_crs", "EPSG:4326"))
    aoi_bounds_4326 = _derive_aoi_bounds(cfg, base_dir)
    metric_crs = resolve_metric_crs(
        aoi_bounds_4326, str(cfg["crs"].get("metric_crs", "auto"))
    )
    logger.info("Canonical CRS pair: storage=%s | metric=%s", storage_crs, metric_crs)

    # 1. UAV video & telemetry
    uav_meta = ingest_uav_assets(
        _resolve_path(base_dir, paths_cfg.get("uav_video")),
        _resolve_path(base_dir, paths_cfg.get("uav_telemetry")),
    )

    # 2. Multi-temporal satellite rasters (optical + SAR)
    sat_specs = {
        "pre_optical": _resolve_path(base_dir, paths_cfg.get("pre_optical")),
        "post_optical": _resolve_path(base_dir, paths_cfg.get("post_optical")),
        "pre_sar": _resolve_path(base_dir, paths_cfg.get("pre_sar")),
        "post_sar": _resolve_path(base_dir, paths_cfg.get("post_sar")),
    }
    sat_meta = ingest_satellite_rasters(sat_specs, ingest_dir / "rasters", metric_crs)

    # 3. OSM roads, critical facilities & buildings
    online_flag = (
        prefer_online_osm
        if prefer_online_osm is not None
        else bool(cfg.get("aoi", {}).get("prefer_online_osm", False))
    )
    osm_meta, buildings_metric_gdf = ingest_osm_layers(
        aoi_bounds_4326=aoi_bounds_4326,
        cache_geojson_path=_resolve_path(base_dir, paths_cfg.get("osm_cache_geojson")),
        out_dir=ingest_dir / "vectors",
        storage_crs=storage_crs,
        metric_crs=metric_crs,
        prefer_online=online_flag,
    )

    # 4. Population raster (WorldPop or OSM building-density proxy)
    aoi_cfg = cfg.get("aoi", {})
    pop_meta = ingest_population(
        pop_raster_path=_resolve_path(base_dir, paths_cfg.get("population_raster")),
        buildings_metric_gdf=buildings_metric_gdf,
        aoi_bounds_4326=aoi_bounds_4326,
        out_dir=ingest_dir / "rasters",
        metric_crs=metric_crs,
        people_per_building=float(aoi_cfg.get("population_proxy_per_building", 4.5)),
        grid_res_m=float(aoi_cfg.get("population_grid_res_m", 100.0)),
    )

    # 5. Emergency resources
    res_meta = ingest_resources(
        resources_yaml_path=_resolve_path(base_dir, paths_cfg.get("resources_yaml")),
        out_dir=ingest_dir,
        metric_crs=metric_crs,
    )

    # 6. GCP reference check
    gcp_path = _resolve_path(base_dir, paths_cfg.get("gcp_csv"))
    gcp_meta = {
        "source_path": str(gcp_path) if gcp_path else None,
        "status": "available" if (gcp_path and gcp_path.exists()) else "missing",
    }

    manifest: dict[str, Any] = {
        "schema_version": "1.0",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "config_path": str(cfg_file),
        "hazard_type": cfg["project"]["hazard_type"],
        "crs": {
            "storage": storage_crs,
            "metric": metric_crs,
        },
        "aoi_bounds_4326": [round(float(x), 6) for x in aoi_bounds_4326],
        "uav": uav_meta,
        "satellite": sat_meta,
        "osm": osm_meta,
        "population": pop_meta,
        "resources": res_meta,
        "ground_control_points": gcp_meta,
    }

    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    logger.info("Wrote ingestion manifest -> %s", manifest_path)
    return manifest


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Multimodal disaster data ingestion and CRS normalization."
    )
    parser.add_argument(
        "--config",
        type=str,
        default="config.yaml",
        help="Path to central config.yaml",
    )
    parser.add_argument(
        "--online-osm",
        action="store_true",
        help="Attempt online OpenStreetMap download via osmnx before falling back to cache.",
    )
    return parser.parse_args()


if __name__ == "__main__":
    args = _parse_args()
    run_ingest(config_path=args.config, prefer_online_osm=True if args.online_osm else None)
