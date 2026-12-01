"""
Module 8: Capacity-Constrained Emergency Resource Optimization (resource_planner.py)

Reads emergency teams, boats, ambulances, and supply units from
`outputs/ingested/resources_normalized.json`, computes road-network travel
times on the hazard-pruned road graph (with amphibious water-corridor routing
for rescue boats when flood cuts road access), and solves optimal allocation
using `scipy.optimize.linear_sum_assignment` + capacity-aware demand matching.

Outputs `outputs/deployment_plan.json` containing team assignments, GeoJSON
routes, ETAs in minutes, demand covered, and unmet-demand flags.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pyproj
from scipy.optimize import linear_sum_assignment

from src.data_ingest import load_config, setup_logging
from src.geo_context import build_road_graph, shortest_accessible_route

logger = logging.getLogger("disaster_ai.resource_planner")


def _compute_unit_to_zone_route(
    unit: dict[str, Any],
    zone: dict[str, Any],
    G_acc: Any,
    hazard_type: str,
    m_to_wgs: pyproj.Transformer,
) -> dict[str, Any]:
    """Compute route and ETA from a unit's staging depot to a zone centroid."""
    src_xy = (float(unit["base_x_m"]), float(unit["base_y_m"]))
    dst_xy = (float(zone["centroid_x_m"]), float(zone["centroid_y_m"]))
    speed_kmh = max(5.0, float(unit.get("speed_kmh", 30.0)))
    unit_type = str(unit.get("type", "rescue_team")).lower()

    # Helicopters fly direct aerial corridors, bypassing blocked roads and floodwater
    if "helicopter" in unit_type:
        direct_km = round(math.hypot(dst_xy[0] - src_xy[0], dst_xy[1] - src_xy[1]) / 1000.0, 3)
        flight_min = round((direct_km / max(120.0, speed_kmh)) * 60.0 + 1.5, 1)  # +1.5 min takeoff/hover
        src_lon, src_lat = m_to_wgs.transform(src_xy[0], src_xy[1])
        dst_lon, dst_lat = m_to_wgs.transform(dst_xy[0], dst_xy[1])
        return {
            "reachable": True,
            "route_mode": "aerial_helicopter_corridor",
            "distance_km": direct_km,
            "eta_min": max(1.5, flight_min),
            "via_roads": ["Direct Aerial Airlift Vector"],
            "geometry_4326": {
                "type": "LineString",
                "coordinates": [[src_lon, src_lat], [dst_lon, dst_lat]],
            },
        }

    road_route = shortest_accessible_route(G_acc, src_xy, dst_xy, m_to_wgs)
    if road_route is not None:
        eta_min = (road_route["distance_km"] / speed_kmh) * 60.0
        # Blend graph speed with unit capability speed
        eta_blended = round(0.5 * eta_min + 0.5 * road_route["travel_time_min"], 1)
        return {
            "reachable": True,
            "route_mode": "accessible_road_network",
            "distance_km": road_route["distance_km"],
            "eta_min": max(1.0, eta_blended),
            "via_roads": road_route["via_roads"],
            "geometry_4326": road_route["geometry_4326"],
        }

    # Boats can traverse flooded corridors directly when road access is cut
    if hazard_type in {"flood", "cyclone"} and "boat" in unit_type:
        direct_km = math.hypot(dst_xy[0] - src_xy[0], dst_xy[1] - src_xy[1]) / 1000.0
        # Water/amphibious detour factor 1.25x
        water_km = round(direct_km * 1.25, 3)
        eta_min = round((water_km / max(8.0, speed_kmh * 0.7)) * 60.0, 1)
        src_lon, src_lat = m_to_wgs.transform(src_xy[0], src_xy[1])
        dst_lon, dst_lat = m_to_wgs.transform(dst_xy[0], dst_xy[1])
        return {
            "reachable": True,
            "route_mode": "amphibious_water_corridor",
            "distance_km": water_km,
            "eta_min": max(2.0, eta_min),
            "via_roads": ["Floodwater Boat Approach"],
            "geometry_4326": {
                "type": "LineString",
                "coordinates": [[src_lon, src_lat], [dst_lon, dst_lat]],
            },
        }

    return {
        "reachable": False,
        "route_mode": "blocked",
        "distance_km": None,
        "eta_min": None,
        "via_roads": [],
        "geometry_4326": None,
    }


def _build_assignment_reason(unit: dict[str, Any], zone: dict[str, Any], rt: dict[str, Any]) -> str:
    """Create a concise human-readable dispatch explanation for UI & audit logs."""
    callsign = unit.get("callsign") or unit.get("unit_id")
    people = int(zone.get("people_detected", 0))
    dist = rt.get("distance_km", 0.0)
    access_text = "access road cut" if zone.get("access_cut") else "corridor active"
    mode_text = (
        "airlift/medevac corridor"
        if rt.get("route_mode") == "aerial_helicopter_corridor"
        else "shallow floodwater approach"
        if rt.get("route_mode") == "amphibious_water_corridor"
        else "accessible road network"
    )
    return (
        f"{callsign} assigned to {zone['zone_id']}: {access_text}, "
        f"{dist} km via {mode_text}, {people} people detected"
    )


def _estimate_zone_rescue_demand(zone: dict[str, Any]) -> int:
    """Compute people needing immediate evacuation/assistance in a zone."""
    detected = int(zone.get("people_detected", 0))
    damaged_bld = int(zone.get("buildings_flooded", 0)) + int(zone.get("buildings_major_destroyed", 0))
    pop_exp = float(zone.get("population_exposure", 0.0))
    return max(detected + damaged_bld * 2, int(round(pop_exp * 0.25)), 1)


def optimize_resource_allocation(
    zones: list[dict[str, Any]],
    resources: list[dict[str, Any]],
    G_acc: Any,
    hazard_type: str,
    hazard_rules: dict[str, Any],
    m_to_wgs: pyproj.Transformer,
) -> dict[str, Any]:
    """Allocate response units to priority zones using linear_sum_assignment + capacity fill."""
    preferred_types = [
        t.lower() for t in hazard_rules.get(hazard_type, {}).get("preferred_resources", [])
    ]

    # Expand multi-count resource entries into individual deployable unit slots
    expanded_units: list[dict[str, Any]] = []
    for res in resources:
        compat = [c.lower() for c in res.get("compatible_hazards", ["flood", "earthquake", "cyclone"])]
        if hazard_type not in compat:
            continue
        cnt = max(1, int(res.get("count", 1)))
        for k in range(cnt):
            slot = dict(res)
            slot["unit_id"] = res["id"] if cnt == 1 else f"{res['id']}-{k+1}"
            expanded_units.append(slot)

    if not zones or not expanded_units:
        return {
            "hazard_type": hazard_type,
            "assignments": [],
            "zone_demand_summary": [
                {
                    "zone_id": z["zone_id"],
                    "estimated_demand_people": _estimate_zone_rescue_demand(z),
                    "assigned_capacity": 0,
                    "unmet_demand": True,
                    "unmet_people": _estimate_zone_rescue_demand(z),
                }
                for z in zones
            ],
            "unallocated_units": [u["unit_id"] for u in expanded_units],
        }

    # Precompute routes and cost matrix C[unit, zone]
    n_u = len(expanded_units)
    n_z = len(zones)
    cost_matrix = np.full((n_u, n_z), 1e6, dtype=np.float64)
    route_cache: dict[tuple[int, int], dict[str, Any]] = {}

    # Estimate relative urgency per zone for cost weighting
    zone_urgencies = [
        max(
            0.2,
            0.4 * float(z.get("people_detected", 0))
            + 0.35 * float(z.get("buildings_major_destroyed", 0) + z.get("buildings_flooded", 0))
            + (2.0 if z.get("access_cut") else 0.0),
        )
        for z in zones
    ]
    max_urg = max(zone_urgencies) if zone_urgencies else 1.0

    for ui, unit in enumerate(expanded_units):
        utype = str(unit.get("type", "")).lower()
        pref_bonus = 0.0 if any(p in utype or utype in p for p in preferred_types) or "helicopter" in utype else 15.0
        for zi, zone in enumerate(zones):
            rt = _compute_unit_to_zone_route(unit, zone, G_acc, hazard_type, m_to_wgs)
            route_cache[(ui, zi)] = rt
            if rt["reachable"] and rt["eta_min"] is not None:
                urg_norm = zone_urgencies[zi] / max(1e-6, max_urg)
                heli_cut_bonus = -5.0 if ("helicopter" in utype and zone.get("access_cut")) else 0.0
                # Prefer lower ETA, matching hazard capability, helicopter airlift on cut zones, and higher-urgency zones
                cost_matrix[ui, zi] = float(rt["eta_min"]) + pref_bonus + heli_cut_bonus - 10.0 * urg_norm

    # Phase 1: Global optimal 1-to-1 matching via Hungarian algorithm (scipy linear_sum_assignment)
    row_ind, col_ind = linear_sum_assignment(cost_matrix)
    assigned_units: set[int] = set()
    zone_covered: dict[str, int] = {z["zone_id"]: 0 for z in zones}
    zone_demands: dict[str, int] = {z["zone_id"]: _estimate_zone_rescue_demand(z) for z in zones}
    assignments: list[dict[str, Any]] = []

    for ui, zi in zip(row_ind, col_ind):
        if cost_matrix[ui, zi] >= 1e5:
            continue
        unit = expanded_units[ui]
        zone = zones[zi]
        rt = route_cache[(ui, zi)]
        assigned_units.add(ui)
        cap = int(unit.get("capacity", 10))
        zone_covered[zone["zone_id"]] += cap
        assignments.append(
            {
                "unit_id": unit["unit_id"],
                "unit_name": unit["name"],
                "unit_type": unit["type"],
                "callsign": unit.get("callsign", unit["unit_id"]),
                "base_name": unit["base_name"],
                "base_lat": unit["base_lat"],
                "base_lon": unit["base_lon"],
                "target_zone": zone["zone_id"],
                "target_lat": zone["centroid_lat"],
                "target_lon": zone["centroid_lon"],
                "capacity_people": cap,
                "endurance_min": unit.get("endurance_min", 180),
                "payload_kg": unit.get("payload_kg", 800),
                "supplies": unit.get("supplies", {}),
                "eta_min": rt["eta_min"],
                "distance_km": rt["distance_km"],
                "route_mode": rt["route_mode"],
                "via_roads": rt["via_roads"],
                "route_geometry_4326": rt["geometry_4326"],
                "assignment_reason": _build_assignment_reason(unit, zone, rt),
            }
        )

    # Phase 2: Greedy capacity top-up for remaining units to zones with unmet demand
    remaining_units = [ui for ui in range(n_u) if ui not in assigned_units]
    zones_by_need = sorted(
        range(n_z),
        key=lambda zi: (zone_demands[zones[zi]["zone_id"]] - zone_covered[zones[zi]["zone_id"]], zone_urgencies[zi]),
        reverse=True,
    )
    for ui in remaining_units:
        best_zi = None
        best_cost = 1e5
        for zi in zones_by_need:
            zid = zones[zi]["zone_id"]
            if zone_covered[zid] >= zone_demands[zid]:
                continue
            if cost_matrix[ui, zi] < best_cost:
                best_cost = cost_matrix[ui, zi]
                best_zi = zi
        if best_zi is not None:
            unit = expanded_units[ui]
            zone = zones[best_zi]
            rt = route_cache[(ui, best_zi)]
            assigned_units.add(ui)
            cap = int(unit.get("capacity", 10))
            zone_covered[zone["zone_id"]] += cap
            assignments.append(
                {
                    "unit_id": unit["unit_id"],
                    "unit_name": unit["name"],
                    "unit_type": unit["type"],
                    "callsign": unit.get("callsign", unit["unit_id"]),
                    "base_name": unit["base_name"],
                    "base_lat": unit["base_lat"],
                    "base_lon": unit["base_lon"],
                    "target_zone": zone["zone_id"],
                    "target_lat": zone["centroid_lat"],
                    "target_lon": zone["centroid_lon"],
                    "capacity_people": cap,
                    "endurance_min": unit.get("endurance_min", 180),
                    "payload_kg": unit.get("payload_kg", 800),
                    "supplies": unit.get("supplies", {}),
                    "eta_min": rt["eta_min"],
                    "distance_km": rt["distance_km"],
                    "route_mode": rt["route_mode"],
                    "via_roads": rt["via_roads"],
                    "route_geometry_4326": rt["geometry_4326"],
                    "assignment_reason": _build_assignment_reason(unit, zone, rt),
                }
            )

    zone_demand_summary: list[dict[str, Any]] = []
    for z in zones:
        zid = z["zone_id"]
        dem = zone_demands[zid]
        cov = zone_covered[zid]
        unmet = max(0, dem - cov)
        reason = ""
        if unmet > 0:
            if cov == 0 and z.get("access_cut"):
                reason = "All road approaches blocked and no amphibious/compatible unit within range."
            else:
                reason = f"Assigned capacity ({cov}) below estimated demand ({dem}); request mutual-aid units."
        zone_demand_summary.append(
            {
                "zone_id": zid,
                "estimated_demand_people": dem,
                "assigned_capacity": cov,
                "unmet_demand": unmet > 0,
                "unmet_people": unmet,
                "unmet_reason": reason,
            }
        )

    unallocated = [expanded_units[ui]["unit_id"] for ui in range(n_u) if ui not in assigned_units]
    return {
        "hazard_type": hazard_type,
        "assignments": sorted(assignments, key=lambda a: (a["target_zone"], a["eta_min"] or 999.0)),
        "zone_demand_summary": zone_demand_summary,
        "unallocated_units": unallocated,
    }


def run_resource_planner(config_path: str | Path) -> dict[str, Any]:
    """Run emergency resource optimization and write outputs/deployment_plan.json."""
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    geo_ctx = json.loads((out_dir / "geo_context.json").read_text(encoding="utf-8"))
    resources_payload = json.loads(Path(manifest["resources"]["normalized_path"]).read_text(encoding="utf-8"))

    metric_crs = manifest["crs"]["metric"]
    storage_crs = manifest["crs"]["storage"]
    m_to_wgs = pyproj.Transformer.from_crs(metric_crs, storage_crs, always_xy=True)

    roads_gdf = gpd.read_file(out_dir / "roads_assessed_metric.geojson").to_crs(metric_crs)
    G_acc = build_road_graph(roads_gdf, include_blocked=False)

    plan = optimize_resource_allocation(
        zones=geo_ctx.get("zones", []),
        resources=resources_payload.get("resources", []),
        G_acc=G_acc,
        hazard_type=cfg["project"]["hazard_type"],
        hazard_rules=cfg.get("hazard_rules", {}),
        m_to_wgs=m_to_wgs,
    )

    plan_path = out_dir / "deployment_plan.json"
    plan_path.write_text(json.dumps(plan, indent=2), encoding="utf-8")
    logger.info(
        "Resource plan complete: %d deployments | %d zones with unmet demand",
        len(plan["assignments"]),
        sum(1 for z in plan["zone_demand_summary"] if z["unmet_demand"]),
    )
    return plan


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Optimize emergency resource allocation and routes.")
    parser.add_argument("--config", type=str, default="config.yaml")
    args = parser.parse_args()
    run_resource_planner(args.config)
