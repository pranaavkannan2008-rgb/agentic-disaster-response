"""
Module 12: Post-Mission Command Dashboard (dashboard/app.py)

Streamlit + Folium operational visualization dashboard displaying:
- Mission KPI strip (hazard mode, people tracked, flooded ha, blocked roads, GCP error)
- Interactive multi-layer Folium GIS map (detections by class, flood polygons,
  buildings by damage severity, blocked vs passable roads, critical facilities,
  ranked priority zones, and response team routes)
- Annotated UAV video playback (with fallback frame viewer if browser lacks mp4v codec)
- Multi-agent reasoning traces, transparent priority formula & explainable actions
- Evaluation charts (GCP error vs 10 m target, edge benchmark table)
- Download buttons for all GeoJSON, CSV, and JSON exports
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import cv2
import folium
import geopandas as gpd
import pandas as pd
import streamlit as st
import streamlit.components.v1 as components

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = ROOT_DIR / "outputs"

st.set_page_config(
    page_title="ISRO DMSP | Agentic Disaster Assessment & Response",
    page_icon="🛰️",
    layout="wide",
    initial_sidebar_state="expanded",
)


def _read_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def _read_gdf(path: Path) -> gpd.GeoDataFrame:
    if not path.exists():
        return gpd.GeoDataFrame()
    gdf = gpd.read_file(path)
    if not gdf.empty and gdf.crs is not None:
        gdf = gdf.to_crs("EPSG:4326")
    return gdf


def build_mission_map(out_dir: Path, layers_enabled: dict[str, bool]) -> folium.Map:
    """Build multi-layer Folium map of detections, hazard layers, zones, and routes."""
    manifest = _read_json(out_dir / "manifest.json")
    bounds = manifest.get("aoi_bounds_4326", [80.245, 13.035, 80.275, 13.065])
    center_lat = 0.5 * (bounds[1] + bounds[3])
    center_lon = 0.5 * (bounds[0] + bounds[2])

    m = folium.Map(location=[center_lat, center_lon], zoom_start=15, tiles="CartoDB dark_matter")
    folium.TileLayer("OpenStreetMap", name="OpenStreetMap").add_to(m)

    # 1. Flood Polygons
    if layers_enabled.get("flood", True):
        flood_gdf = _read_gdf(out_dir / "flood_polygons_4326.geojson")
        if not flood_gdf.empty:
            fg_flood = folium.FeatureGroup(name="Flood Extent (SAR / NDWI)")
            folium.GeoJson(
                flood_gdf.__geo_interface__,
                style_function=lambda _: {
                    "fillColor": "#0ea5e9",
                    "color": "#38bdf8",
                    "weight": 1.5,
                    "fillOpacity": 0.35,
                },
                tooltip=folium.GeoJsonTooltip(fields=["zone_poly_id", "area_m2"], aliases=["Flood ID", "Area (m²)"]),
            ).add_to(fg_flood)
            fg_flood.add_to(m)

    # 2. Buildings by Damage Severity
    if layers_enabled.get("buildings", True):
        bld_gdf = _read_gdf(out_dir / "buildings_assessed_4326.geojson")
        if not bld_gdf.empty:
            dmg_colors = {
                "no_damage": "#22c55e",
                "minor": "#eab308",
                "major": "#f97316",
                "destroyed": "#ef4444",
            }
            fg_bld = folium.FeatureGroup(name="Buildings by Damage Severity")
            folium.GeoJson(
                bld_gdf.__geo_interface__,
                style_function=lambda feat: {
                    "fillColor": dmg_colors.get(feat["properties"].get("damage_class", "no_damage"), "#94a3b8"),
                    "color": "#0f172a",
                    "weight": 1.0,
                    "fillOpacity": 0.72,
                },
                tooltip=folium.GeoJsonTooltip(
                    fields=[c for c in ["building_id", "damage_class", "damage_score", "status"] if c in bld_gdf.columns]
                ),
            ).add_to(fg_bld)
            fg_bld.add_to(m)

    # 3. Roads (Passable vs Flooded/Blocked)
    if layers_enabled.get("roads", True):
        roads_gdf = _read_gdf(out_dir / "roads_assessed_4326.geojson")
        if not roads_gdf.empty:
            fg_roads = folium.FeatureGroup(name="Road Network (Passable vs Blocked)")
            folium.GeoJson(
                roads_gdf.__geo_interface__,
                style_function=lambda feat: {
                    "color": "#ef4444" if feat["properties"].get("blocked") else "#22c55e",
                    "weight": 4.0 if feat["properties"].get("blocked") else 2.2,
                    "opacity": 0.85,
                    "dashArray": "6, 4" if feat["properties"].get("blocked") else None,
                },
                tooltip=folium.GeoJsonTooltip(
                    fields=[c for c in ["name", "highway", "status", "block_reason"] if c in roads_gdf.columns]
                ),
            ).add_to(fg_roads)
            fg_roads.add_to(m)

    # 4. Priority Zones by Rank
    if layers_enabled.get("zones", True):
        zones_gdf = _read_gdf(out_dir / "priority_zones.geojson")
        if not zones_gdf.empty:
            fg_zones = folium.FeatureGroup(name="Priority Zones (Ranked)")
            rank_palette = ["#dc2626", "#ea580c", "#d97706", "#ca8a04", "#0284c7"]
            folium.GeoJson(
                zones_gdf.__geo_interface__,
                style_function=lambda feat: {
                    "fillColor": rank_palette[min(len(rank_palette) - 1, max(0, int(feat["properties"].get("priority_rank", 1)) - 1))],
                    "color": "#ffffff",
                    "weight": 2.2,
                    "fillOpacity": 0.20,
                    "dashArray": "5, 5",
                },
                tooltip=folium.GeoJsonTooltip(
                    fields=[c for c in ["zone_id", "priority_rank", "priority_score", "people_detected", "assigned_units"] if c in zones_gdf.columns]
                ),
            ).add_to(fg_zones)
            for _, zrow in zones_gdf.iterrows():
                c = zrow.geometry.centroid
                folium.Marker(
                    location=[c.y, c.x],
                    icon=folium.DivIcon(
                        html=(
                            f'<div style="background:#dc2626;color:#fff;font-weight:700;'
                            f'padding:2px 6px;border-radius:4px;border:1px solid #fff;font-size:11px;">'
                            f'P{int(zrow.get("priority_rank", 0))}: {zrow.get("zone_id")}</div>'
                        )
                    ),
                    popup=str(zrow.get("evidence_explanation", "")),
                ).add_to(fg_zones)
            fg_zones.add_to(m)

    # 5. UAV Detections by Class
    if layers_enabled.get("detections", True):
        det_csv = out_dir / "detections.csv"
        if det_csv.exists():
            det_df = pd.read_csv(det_csv)
            uav_df = det_df[det_df["source"] == "uav"]
            if not uav_df.empty:
                fg_det = folium.FeatureGroup(name="UAV Detections (Person / Vehicle / Building)")
                cls_color = {"person": "#facc15", "vehicle": "#38bdf8", "building": "#fb923c"}
                for _, drow in uav_df.iterrows():
                    folium.CircleMarker(
                        location=[float(drow["lat"]), float(drow["lon"])],
                        radius=6,
                        color="#0f172a",
                        weight=1,
                        fill=True,
                        fill_color=cls_color.get(str(drow["class"]), "#e2e8f0"),
                        fill_opacity=0.95,
                        popup=(
                            f"<b>{drow['class']}</b> (Track #{drow['track_id']})<br>"
                            f"Conf: {drow['confidence']:.2f} | Frame: {drow['frame']}"
                        ),
                    ).add_to(fg_det)
                fg_det.add_to(m)

    # 6. Critical Facilities
    if layers_enabled.get("facilities", True):
        fac_gdf = _read_gdf(out_dir / "facilities_assessed_4326.geojson")
        if not fac_gdf.empty:
            fg_fac = folium.FeatureGroup(name="Critical Facilities")
            for _, frow in fac_gdf.iterrows():
                c = frow.geometry.centroid
                op = bool(frow.get("operational", True))
                ftype = str(frow.get("facility_type", "facility")).lower()
                icon_name = "plus-sign" if "hospital" in ftype else ("home" if "shelter" in ftype else "flash")
                folium.Marker(
                    location=[c.y, c.x],
                    icon=folium.Icon(color="green" if op else "red", icon=icon_name),
                    popup=f"<b>{frow.get('name', 'Facility')}</b><br>Type: {ftype}<br>Status: {frow.get('status')}",
                ).add_to(fg_fac)
            fg_fac.add_to(m)

    # 7. Response Team Routes
    if layers_enabled.get("routes", True):
        plan = _read_json(out_dir / "deployment_plan.json")
        assignments = plan.get("assignments", [])
        if assignments:
            fg_routes = folium.FeatureGroup(name="Response Team Routes")
            for asgn in assignments:
                geom = asgn.get("route_geometry_4326")
                if geom and geom.get("coordinates"):
                    latlon_coords = [[pt[1], pt[0]] for pt in geom["coordinates"]]
                    folium.PolyLine(
                        locations=latlon_coords,
                        color="#a855f7" if asgn.get("route_mode") == "amphibious_water_corridor" else "#38bdf8",
                        weight=4,
                        opacity=0.9,
                        tooltip=(
                            f"{asgn['unit_id']} ({asgn['unit_type']}) -> {asgn['target_zone']} | "
                            f"ETA {asgn['eta_min']} min ({asgn['distance_km']} km)"
                        ),
                    ).add_to(fg_routes)
                folium.CircleMarker(
                    location=[float(asgn["base_lat"]), float(asgn["base_lon"])],
                    radius=7,
                    color="#ffffff",
                    fill=True,
                    fill_color="#9333ea",
                    fill_opacity=1.0,
                    popup=f"Depot: {asgn['base_name']} ({asgn['unit_id']})",
                ).add_to(fg_routes)
            fg_routes.add_to(m)

    folium.LayerControl(collapsed=False).add_to(m)
    return m


def _render_annotated_video(video_path: Path) -> None:
    """Display annotated UAV video, with frame-strip preview fallback if codec differs."""
    if not video_path.exists():
        st.info("Annotated UAV video not found yet. Run the pipeline to generate `outputs/uav_annotated.mp4`.")
        return

    st.video(str(video_path))
    # Also offer keyframe inspection slider for instant frame-by-frame review
    cap = cv2.VideoCapture(str(video_path))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    if total > 0:
        with st.expander("Inspect Annotated UAV Keyframe", expanded=False):
            f_idx = st.slider("Frame", 0, max(0, total - 1), min(total // 2, max(0, total - 1)))
            cap.set(cv2.CAP_PROP_POS_FRAMES, f_idx)
            ok, frame = cap.read()
            if ok:
                st.image(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB), caption=f"Annotated Frame #{f_idx}", use_container_width=True)
    cap.release()


def main() -> None:
    st.title("Agentic AI Disaster Assessment & Emergency Response")
    st.caption("ISRO DMSP-Aligned Multimodal Intelligence | UAV + Sentinel-1 SAR + Optical + OSM + Agentic Planner")

    out_dir_str = st.sidebar.text_input("Outputs Directory", value=str(DEFAULT_OUT_DIR))
    out_dir = Path(out_dir_str)

    manifest = _read_json(out_dir / "manifest.json")
    hazard_summary = _read_json(out_dir / "hazard_assessment_summary.json")
    recs = _read_json(out_dir / "recommendations.json")
    plan = _read_json(out_dir / "deployment_plan.json")
    eval_rep = _read_json(out_dir / "evaluation_report.json")
    det_df = pd.read_csv(out_dir / "detections.csv") if (out_dir / "detections.csv").exists() else pd.DataFrame()

    if not manifest:
        st.warning(f"No mission outputs found in `{out_dir}`. Run `python run_pipeline.py --demo` first.")
        return

    st.sidebar.markdown(f"**Active Hazard:** `{manifest.get('hazard_type', 'flood').upper()}`")
    st.sidebar.markdown(f"**Metric CRS:** `{manifest.get('crs', {}).get('metric', 'N/A')}`")
    st.sidebar.markdown(f"**Agent Mode:** `{recs.get('llm_mode', 'N/A')}`")

    st.sidebar.subheader("Map Layers")
    layers_enabled = {
        "detections": st.sidebar.checkbox("UAV Detections", value=True),
        "flood": st.sidebar.checkbox("Flood Polygons", value=True),
        "buildings": st.sidebar.checkbox("Buildings by Severity", value=True),
        "roads": st.sidebar.checkbox("Road Network", value=True),
        "facilities": st.sidebar.checkbox("Critical Facilities", value=True),
        "zones": st.sidebar.checkbox("Priority Zones", value=True),
        "routes": st.sidebar.checkbox("Team Routes", value=True),
    }

    # Top Post-Mission KPI Strip
    uav_people = int(((det_df["source"] == "uav") & (det_df["class"] == "person")).sum()) if not det_df.empty else 0
    flooded_ha = float(hazard_summary.get("flooded_area_ha", 0.0))
    blocked_roads = int(hazard_summary.get("roads", {}).get("blocked_segments", 0))
    total_roads = int(hazard_summary.get("roads", {}).get("total_segments", 0))
    georef_mean = eval_rep.get("georeferencing", {}).get("mean_error_m")
    georef_pass = eval_rep.get("georeferencing", {}).get("passed")

    c1, c2, c3, c4, c5 = st.columns(5)
    c1.metric("UAV People Tracked", uav_people)
    c2.metric("Flooded Area", f"{flooded_ha:.2f} ha")
    c3.metric("Blocked Roads", f"{blocked_roads} / {total_roads}")
    c4.metric("Units Dispatched", len(plan.get("assignments", [])))
    c5.metric(
        "Georef Mean Error",
        f"{georef_mean:.2f} m" if georef_mean is not None else "N/A",
        delta="PASS (<=10m)" if georef_pass else ("FAIL (>10m)" if georef_pass is False else None),
    )

    # Map + Annotated Video Side-by-Side
    col_map, col_vid = st.columns([1.45, 1.0])
    with col_map:
        st.subheader("Tactical Geospatial Situation Map")
        folium_map = build_mission_map(out_dir, layers_enabled)
        components.html(folium_map._repr_html_(), height=540, scrolling=False)

    with col_vid:
        st.subheader("Edge UAV Analytics Video")
        _render_annotated_video(out_dir / "uav_annotated.mp4")

    # Agentic Explanations & Priority Ranking
    st.divider()
    st.subheader("Agentic AI Prioritisation & Explainable Response Plan")
    if recs.get("executive_summary"):
        st.info(recs["executive_summary"])
    if recs.get("priority_formula"):
        st.code(recs["priority_formula"], language="text")

    for rec in recs.get("recommendations", []):
        badge = "UNMET DEMAND" if rec.get("unmet_demand") else "COVERED"
        with st.expander(
            f"Priority {rec['priority_rank']} — {rec['zone_id']} (Score: {rec['priority_score']:.3f}) [{badge}]",
            expanded=(rec["priority_rank"] <= 2),
        ):
            st.markdown(f"**Evidence:** {rec['evidence_explanation']}")
            for act in rec.get("recommended_actions", []):
                st.markdown(f"- {act}")

    # Post-Mission Summary, Accuracy & Benchmark
    st.divider()
    st.subheader("Post-Mission Summary, Georeferencing Verification & Edge Benchmarks")
    tab_eval, tab_deploy, tab_exports = st.tabs(["Accuracy & Benchmarks", "Resource Deployment Table", "Export Downloads"])

    with tab_eval:
        ec1, ec2 = st.columns(2)
        with ec1:
            gcp_plot = out_dir / "georef_error_plot.png"
            if gcp_plot.exists():
                st.image(str(gcp_plot), caption="GCP Georeferencing Error vs 10 m Target", use_container_width=True)
            else:
                st.json(eval_rep.get("georeferencing", {}))
        with ec2:
            st.markdown("**Edge Inference Benchmark (PyTorch vs ONNX vs TensorRT)**")
            bench_rows = eval_rep.get("edge_benchmark", [])
            if bench_rows:
                st.dataframe(pd.DataFrame(bench_rows), use_container_width=True)
            st.markdown("**Building Damage Distribution**")
            st.json(hazard_summary.get("buildings", {}))

    with tab_deploy:
        assignments = plan.get("assignments", [])
        if assignments:
            disp_cols = ["unit_id", "unit_type", "base_name", "target_zone", "capacity_people", "distance_km", "eta_min", "route_mode"]
            st.dataframe(pd.DataFrame(assignments)[disp_cols], use_container_width=True)
        st.markdown("**Zone Demand Coverage**")
        st.dataframe(pd.DataFrame(plan.get("zone_demand_summary", [])), use_container_width=True)

    with tab_exports:
        export_files = [
            ("detections.geojson", "application/geo+json"),
            ("detections.csv", "text/csv"),
            ("damage_assessment.geojson", "application/geo+json"),
            ("priority_zones.geojson", "application/geo+json"),
            ("deployment_plan.json", "application/json"),
            ("recommendations.json", "application/json"),
            ("evaluation_report.json", "application/json"),
        ]
        dl_cols = st.columns(3)
        for idx, (fname, mime) in enumerate(export_files):
            fpath = out_dir / fname
            if fpath.exists():
                dl_cols[idx % 3].download_button(
                    label=f"Download {fname}",
                    data=fpath.read_bytes(),
                    file_name=fname,
                    mime=mime,
                    use_container_width=True,
                )


if __name__ == "__main__":
    main()
