"""
Module 7: Geospatial Road-Graph Routing, Facility Access & Population Exposure (geo_context.py)

Clusters affected detections and damaged buildings into spatial Priority Zones,
constructs a routable NetworkX road graph, prunes flooded/debris-blocked edges
according to the active `hazard_type`, computes accessible routes/distances/ETAs
to the nearest operational hospital and shelter, and attaches WorldPop (or OSM
building-density proxy) population exposure per zone.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
from pathlib import Path
from typing import Any

import geopandas as gpd
import networkx as nx
import numpy as np
import pyproj
import rasterio
from rasterio.mask import mask as rasterio_mask
from scipy.cluster.hierarchy import fcluster, linkage
from shapely.geometry import LineString, MultiLineString, Point, Polygon, mapping

from src.data_ingest import load_config, setup_logging

logger = logging.getLogger("disaster_ai.geo_context")

HIGHWAY_SPEED_KMH = {
    "motorway": 65.0,
    "trunk": 55.0,
    "primary": 45.0,
    "secondary": 35.0,
    "tertiary": 30.0,
    "residential": 22.0,
    "service": 18.0,
    "unclassified": 25.0,
}


def _extract_linestrings(geom: Any) -> list[LineString]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom]
    if isinstance(geom, MultiLineString):
        return list(geom.geoms)
    return []


def build_road_graph(
    roads_metric_gdf: gpd.GeoDataFrame,
    include_blocked: bool = False,
    snap_tolerance_m: float = 4.0,
) -> nx.Graph:
    """Build an undirected metric NetworkX road graph with travel-time edge weights.

    Snaps nearly-coincident segment endpoints within `snap_tolerance_m` so
    GeoJSON road caches form a clean connected graph.
    """
    G = nx.Graph()
    if roads_metric_gdf.empty:
        return G

    # Registry of snapped node coordinates
    nodes_xy: list[tuple[float, float]] = []

    def _get_or_create_node(pt: tuple[float, float]) -> int:
        px, py = pt
        for idx, (nx_x, nx_y) in enumerate(nodes_xy):
            if math.hypot(px - nx_x, py - nx_y) <= snap_tolerance_m:
                return idx
        idx = len(nodes_xy)
        nodes_xy.append((px, py))
        G.add_node(idx, x=px, y=py)
        return idx

    for row_idx, row in roads_metric_gdf.iterrows():
        is_blocked = bool(row.get("blocked", False))
        if is_blocked and not include_blocked:
            continue

        hw = str(row.get("highway", "unclassified")).lower()
        speed_kmh = HIGHWAY_SPEED_KMH.get(hw, 25.0)
        road_name = str(row.get("name", f"Road-{row_idx + 1}"))

        for ls in _extract_linestrings(row.geometry):
            coords = list(ls.coords)
            if len(coords) < 2:
                continue
            # Split multi-vertex LineStrings at intersections/endpoints cleanly
            u = _get_or_create_node((float(coords[0][0]), float(coords[0][1])))
            v = _get_or_create_node((float(coords[-1][0]), float(coords[-1][1])))
            if u == v:
                continue
            length_m = float(ls.length)
            travel_min = (length_m / 1000.0) / max(1.0, speed_kmh) * 60.0
            existing = G.get_edge_data(u, v)
            if existing is None or travel_min < existing["travel_time_min"]:
                G.add_edge(
                    u,
                    v,
                    length_m=length_m,
                    travel_time_min=travel_min,
                    highway=hw,
                    name=road_name,
                    blocked=is_blocked,
                    coords=[(float(c[0]), float(c[1])) for c in coords],
                )
    return G


def nearest_graph_node(G: nx.Graph, x: float, y: float, max_snap_m: float = 600.0) -> int | None:
    """Find the closest graph node to metric coordinate (x, y)."""
    best_node = None
    best_dist = float("inf")
    for nid, data in G.nodes(data=True):
        d = math.hypot(x - float(data["x"]), y - float(data["y"]))
        if d < best_dist:
            best_dist = d
            best_node = nid
    if best_node is not None and best_dist <= max_snap_m:
        return int(best_node)
    return None


def shortest_accessible_route(
    G: nx.Graph,
    src_xy: tuple[float, float],
    dst_xy: tuple[float, float],
    metric_to_4326: pyproj.Transformer,
) -> dict[str, Any] | None:
    """Compute shortest accessible route between two metric points on G."""
    if G.number_of_nodes() == 0 or G.number_of_edges() == 0:
        return None
    u = nearest_graph_node(G, src_xy[0], src_xy[1])
    v = nearest_graph_node(G, dst_xy[0], dst_xy[1])
    if u is None or v is None:
        return None
    try:
        node_path = nx.shortest_path(G, source=u, target=v, weight="travel_time_min")
    except nx.NetworkXNoPath:
        return None

    total_m = 0.0
    total_min = 0.0
    route_coords_m: list[tuple[float, float]] = []
    road_names: list[str] = []

    if len(node_path) == 1:
        nd = G.nodes[node_path[0]]
        route_coords_m = [(float(nd["x"]), float(nd["y"])), dst_xy]
    else:
        for a, b in zip(node_path[:-1], node_path[1:]):
            edata = G[a][b]
            total_m += float(edata["length_m"])
            total_min += float(edata["travel_time_min"])
            rname = str(edata.get("name", ""))
            if rname and (not road_names or road_names[-1] != rname):
                road_names.append(rname)
            seg_coords = edata.get("coords") or [
                (G.nodes[a]["x"], G.nodes[a]["y"]),
                (G.nodes[b]["x"], G.nodes[b]["y"]),
            ]
            # Orient segment from a -> b
            da = math.hypot(seg_coords[0][0] - G.nodes[a]["x"], seg_coords[0][1] - G.nodes[a]["y"])
            db = math.hypot(seg_coords[-1][0] - G.nodes[a]["x"], seg_coords[-1][1] - G.nodes[a]["y"])
            ordered = seg_coords if da <= db else list(reversed(seg_coords))
            route_coords_m.extend(ordered)

    # Include short connector distances from origin/destination to road nodes
    snap_in_m = math.hypot(src_xy[0] - G.nodes[u]["x"], src_xy[1] - G.nodes[u]["y"])
    snap_out_m = math.hypot(dst_xy[0] - G.nodes[v]["x"], dst_xy[1] - G.nodes[v]["y"])
    total_m += snap_in_m + snap_out_m
    total_min += ((snap_in_m + snap_out_m) / 1000.0) / 20.0 * 60.0

    route_coords_4326 = [list(metric_to_4326.transform(cx, cy)) for cx, cy in route_coords_m]
    return {
        "distance_km": round(total_m / 1000.0, 3),
        "travel_time_min": round(total_min, 2),
        "via_roads": road_names[:4],
        "geometry_4326": {
            "type": "LineString",
            "coordinates": route_coords_4326,
        },
    }


def cluster_affected_zones(
    uav_tracks: list[dict[str, Any]],
    buildings_metric_gdf: gpd.GeoDataFrame,
    flood_metric_gdf: gpd.GeoDataFrame,
    metric_crs: str,
    cluster_eps_m: float = 200.0,
) -> list[dict[str, Any]]:
    """Cluster impacted detections, damaged buildings, and flood hotspots into zones."""
    wgs_to_m = pyproj.Transformer.from_crs("EPSG:4326", metric_crs, always_xy=True)

    points_xy: list[tuple[float, float]] = []
    if not buildings_metric_gdf.empty:
        affected_bld = buildings_metric_gdf[
            (buildings_metric_gdf.get("damage_class", "no_damage") != "no_damage")
            | (buildings_metric_gdf.get("flooded", False) == True)  # noqa: E712
        ]
        for _, row in affected_bld.iterrows():
            c = row.geometry.centroid
            points_xy.append((float(c.x), float(c.y)))

    for trk in uav_tracks:
        xm, ym = wgs_to_m.transform(float(trk["lon"]), float(trk["lat"]))
        points_xy.append((float(xm), float(ym)))

    if not points_xy and not flood_metric_gdf.empty:
        for _, row in flood_metric_gdf.iterrows():
            c = row.geometry.centroid
            points_xy.append((float(c.x), float(c.y)))

    if not points_xy:
        return []

    coords = np.asarray(points_xy, dtype=np.float64)
    if len(coords) == 1:
        labels = np.array([1], dtype=int)
    else:
        Z = linkage(coords, method="single", metric="euclidean")
        labels = fcluster(Z, t=float(cluster_eps_m), criterion="distance")

    zones: list[dict[str, Any]] = []
    for cid in sorted(set(int(x) for x in labels)):
        pts = coords[labels == cid]
        cx = float(np.mean(pts[:, 0]))
        cy = float(np.mean(pts[:, 1]))
        if len(pts) >= 3:
            poly = gpd.GeoSeries([Point(x, y) for x, y in pts]).unary_union.convex_hull.buffer(75.0)
        else:
            poly = gpd.GeoSeries([Point(x, y) for x, y in pts]).unary_union.buffer(90.0)
        zones.append(
            {
                "zone_num": cid,
                "centroid_x_m": cx,
                "centroid_y_m": cy,
                "geometry": poly,
            }
        )
    return zones


def estimate_zone_population(
    zone_geom: Polygon,
    pop_raster_path: Path | None,
) -> float:
    """Integrate WorldPop or proxy population raster values inside zone polygon."""
    if pop_raster_path is None or not pop_raster_path.exists():
        return 0.0
    try:
        with rasterio.open(pop_raster_path) as ds:
            out_img, _ = rasterio_mask(ds, [mapping(zone_geom)], crop=True, filled=True, nodata=0.0)
            arr = out_img[0].astype(np.float64)
            if ds.nodata is not None:
                arr = np.where(arr == ds.nodata, 0.0, arr)
            return round(float(np.nansum(np.clip(arr, 0.0, None))), 1)
    except Exception:
        return 0.0


def run_geo_context(config_path: str | Path) -> dict[str, Any]:
    """Build Priority Zones, accessible road routes to facilities, and population exposure.

    Reads:
      - `outputs/manifest.json`
      - `outputs/detections_fused.json` (optional if no UAV video)
      - `outputs/buildings_assessed_metric.geojson`
      - `outputs/roads_assessed_metric.geojson`
      - `outputs/facilities_assessed_metric.geojson`
      - `outputs/flood_polygons_metric.geojson`
    Writes:
      - `outputs/affected_zones_metric.geojson`
      - `outputs/affected_zones_4326.geojson`
      - `outputs/geo_context.json`
    """
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    storage_crs = manifest["crs"]["storage"]
    metric_crs = manifest["crs"]["metric"]
    wgs_to_m = pyproj.Transformer.from_crs(storage_crs, metric_crs, always_xy=True)
    m_to_wgs = pyproj.Transformer.from_crs(metric_crs, storage_crs, always_xy=True)

    fused_path = out_dir / "detections_fused.json"
    uav_tracks = json.loads(fused_path.read_text(encoding="utf-8")).get("tracks", []) if fused_path.exists() else []
    for trk in uav_tracks:
        xm, ym = wgs_to_m.transform(float(trk["lon"]), float(trk["lat"]))
        trk["x_m"] = float(xm)
        trk["y_m"] = float(ym)

    buildings_gdf = gpd.read_file(out_dir / "buildings_assessed_metric.geojson").to_crs(metric_crs)
    roads_gdf = gpd.read_file(out_dir / "roads_assessed_metric.geojson").to_crs(metric_crs)
    facilities_gdf = gpd.read_file(out_dir / "facilities_assessed_metric.geojson").to_crs(metric_crs)
    flood_gdf = gpd.read_file(out_dir / "flood_polygons_metric.geojson").to_crs(metric_crs)

    pop_raster = manifest["population"].get("normalized_path")
    pop_path = Path(pop_raster) if pop_raster else None

    G_full = build_road_graph(roads_gdf, include_blocked=True)
    G_acc = build_road_graph(roads_gdf, include_blocked=False)

    cluster_eps_m = float(cfg["thresholds"].get("zone_cluster_eps_m", 200.0))
    raw_zones = cluster_affected_zones(
        uav_tracks=uav_tracks,
        buildings_metric_gdf=buildings_gdf,
        flood_metric_gdf=flood_gdf,
        metric_crs=metric_crs,
        cluster_eps_m=cluster_eps_m,
    )

    op_hospitals = facilities_gdf[
        facilities_gdf["operational"]
        & facilities_gdf["facility_type"].astype(str).str.lower().str.contains("hospital|clinic")
    ]
    op_shelters = facilities_gdf[
        facilities_gdf["operational"]
        & facilities_gdf["facility_type"].astype(str).str.lower().str.contains("shelter|school|social")
    ]

    enriched_zones: list[dict[str, Any]] = []
    zone_geoms: list[Polygon] = []

    for idx, z in enumerate(raw_zones, start=1):
        zone_id = f"Zone {idx}"
        z_geom = z["geometry"]
        cx, cy = z["centroid_x_m"], z["centroid_y_m"]
        c_lon, c_lat = m_to_wgs.transform(cx, cy)

        # Count UAV detections in zone
        z_tracks = [t for t in uav_tracks if z_geom.contains(Point(t["x_m"], t["y_m"]))]
        people_det = sum(1 for t in z_tracks if t["class_name"] == "person")
        vehicles_det = sum(1 for t in z_tracks if t["class_name"] == "vehicle")
        uav_bld_det = sum(1 for t in z_tracks if t["class_name"] == "building")

        # Count satellite buildings in zone
        if not buildings_gdf.empty:
            z_bld = buildings_gdf[buildings_gdf.geometry.centroid.within(z_geom)]
        else:
            z_bld = buildings_gdf

        bld_total = int(len(z_bld))
        bld_flooded = int(z_bld["flooded"].sum()) if not z_bld.empty and "flooded" in z_bld.columns else 0
        bld_damaged = int((z_bld["damage_class"] != "no_damage").sum()) if not z_bld.empty else 0
        bld_major_destroyed = int(z_bld["damage_class"].isin(["major", "destroyed"]).sum()) if not z_bld.empty else 0
        mean_dmg = float(z_bld["damage_score"].mean()) if not z_bld.empty else 0.0

        # Blocked roads intersecting zone
        if not roads_gdf.empty and "blocked" in roads_gdf.columns:
            z_roads = roads_gdf[roads_gdf.geometry.intersects(z_geom)]
            blocked_road_cnt = int(z_roads["blocked"].sum())
            total_road_cnt = int(len(z_roads))
        else:
            blocked_road_cnt = 0
            total_road_cnt = 0

        pop_exp = estimate_zone_population(z_geom, pop_path)
        if pop_exp <= 0.0 and bld_total > 0:
            pop_exp = round(bld_total * float(cfg["aoi"].get("population_proxy_per_building", 4.5)), 1)

        # Find nearest accessible hospital & shelter
        def _nearest_fac(fac_df: gpd.GeoDataFrame) -> dict[str, Any]:
            best_acc: dict[str, Any] | None = None
            best_base: dict[str, Any] | None = None
            for _, frow in fac_df.iterrows():
                fc = frow.geometry.centroid
                fx, fy = float(fc.x), float(fc.y)
                fname = str(frow.get("name", frow.get("facility_type", "Facility")))
                route_acc = shortest_accessible_route(G_acc, (cx, cy), (fx, fy), m_to_wgs)
                if route_acc is not None:
                    if best_acc is None or route_acc["travel_time_min"] < best_acc["travel_time_min"]:
                        best_acc = {"name": fname, "accessible": True, **route_acc}
                route_base = shortest_accessible_route(G_full, (cx, cy), (fx, fy), m_to_wgs)
                if route_base is not None:
                    if best_base is None or route_base["travel_time_min"] < best_base["travel_time_min"]:
                        best_base = {"name": fname, "accessible": False, **route_base}
            if best_acc is not None:
                return best_acc
            if best_base is not None:
                return best_base
            # Fallback Euclidean if road graph disconnected
            if not fac_df.empty:
                dists = fac_df.geometry.centroid.distance(Point(cx, cy))
                min_i = dists.idxmin()
                frow = fac_df.loc[min_i]
                return {
                    "name": str(frow.get("name", "Facility")),
                    "accessible": False,
                    "distance_km": round(float(dists.loc[min_i]) / 1000.0, 3),
                    "travel_time_min": None,
                    "via_roads": [],
                    "geometry_4326": None,
                }
            return {"name": "None available", "accessible": False, "distance_km": 99.9, "travel_time_min": None, "via_roads": [], "geometry_4326": None}

        nearest_shelter = _nearest_fac(op_shelters)
        nearest_hospital = _nearest_fac(op_hospitals)

        access_cut = (not nearest_shelter["accessible"]) or (not nearest_hospital["accessible"]) or (
            total_road_cnt > 0 and blocked_road_cnt == total_road_cnt
        )

        zone_geoms.append(z_geom)
        enriched_zones.append(
            {
                "zone_id": zone_id,
                "centroid_lat": round(float(c_lat), 6),
                "centroid_lon": round(float(c_lon), 6),
                "centroid_x_m": round(cx, 2),
                "centroid_y_m": round(cy, 2),
                "people_detected": int(people_det),
                "vehicles_detected": int(vehicles_det),
                "uav_buildings_detected": int(uav_bld_det),
                "buildings_total": bld_total,
                "buildings_flooded": bld_flooded,
                "buildings_damaged": bld_damaged,
                "buildings_major_destroyed": bld_major_destroyed,
                "mean_damage_severity": round(mean_dmg, 4),
                "blocked_roads_in_zone": blocked_road_cnt,
                "total_roads_in_zone": total_road_cnt,
                "population_exposure": round(pop_exp, 1),
                "access_cut": bool(access_cut),
                "nearest_shelter": nearest_shelter,
                "nearest_hospital": nearest_hospital,
                "polygon_area_ha": round(float(z_geom.area) / 10_000.0, 3),
            }
        )

    zones_metric_gdf = gpd.GeoDataFrame(
        [
            {k: v for k, v in z.items() if k not in {"nearest_shelter", "nearest_hospital"}}
            | {
                "nearest_shelter_name": z["nearest_shelter"]["name"],
                "nearest_shelter_km": z["nearest_shelter"]["distance_km"],
                "nearest_hospital_name": z["nearest_hospital"]["name"],
                "nearest_hospital_km": z["nearest_hospital"]["distance_km"],
            }
            for z in enriched_zones
        ],
        geometry=zone_geoms,
        crs=metric_crs,
    )
    if not zones_metric_gdf.empty:
        zones_metric_gdf.to_file(out_dir / "affected_zones_metric.geojson", driver="GeoJSON")
        zones_metric_gdf.to_crs(storage_crs).to_file(out_dir / "affected_zones_4326.geojson", driver="GeoJSON")
    else:
        empty_gdf = gpd.GeoDataFrame({"zone_id": [], "geometry": []}, geometry="geometry", crs=metric_crs)
        empty_gdf.to_file(out_dir / "affected_zones_metric.geojson", driver="GeoJSON")
        empty_gdf.to_crs(storage_crs).to_file(out_dir / "affected_zones_4326.geojson", driver="GeoJSON")

    context_payload = {
        "hazard_type": cfg["project"]["hazard_type"],
        "crs_metric": metric_crs,
        "crs_storage": storage_crs,
        "road_graph_stats": {
            "full_nodes": G_full.number_of_nodes(),
            "full_edges": G_full.number_of_edges(),
            "accessible_nodes": G_acc.number_of_nodes(),
            "accessible_edges": G_acc.number_of_edges(),
        },
        "zones": enriched_zones,
    }
    (out_dir / "geo_context.json").write_text(json.dumps(context_payload, indent=2), encoding="utf-8")
    logger.info(
        "Geospatial context built: %d affected zones | accessible road edges %d/%d",
        len(enriched_zones),
        G_acc.number_of_edges(),
        G_full.number_of_edges(),
    )
    return context_payload


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build road graph, accessible routes & zone exposure.")
    parser.add_argument("--config", type=str, default="config.yaml")
    args = parser.parse_args()
    run_geo_context(args.config)
