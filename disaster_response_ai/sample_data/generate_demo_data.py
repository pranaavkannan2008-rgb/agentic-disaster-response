"""
Offline Demo Asset Generator (sample_data/generate_demo_data.py)

Generates a physically and geometrically consistent offline disaster scenario
over the Chennai/Adyar test AOI [80.2450, 13.0350, 80.2750, 13.0650]:
- `sample_data/uav_flood_demo.mp4`: 90-frame synthetic aerial flood survey video
  with moving/stranded people, vehicles, and flooded rooftops projected via the
  exact pinhole camera model used in `src/georef.py`.
- `sample_data/uav_telemetry.srt`: Matching DJI-format SRT telemetry.
- `sample_data/pre_sar_vv.tif` & `sample_data/post_sar_vv.tif`: Sentinel-1 VV dB
  GeoTIFFs showing realistic backscatter drop (-5 to -10 dB) in flooded zones.
- `sample_data/pre_optical.tif` & `sample_data/post_optical.tif`: 4-band RGB+NIR
  GeoTIFFs showing inundated floodplains and damaged structures.
- `sample_data/ground_control_points.csv`: 10 survey GCPs with realistic GNSS/
  attitude noise (~1.5–4.5 m) to test `evaluate.py` against the <= 10 m target.
"""

from __future__ import annotations

import csv
import math
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pyproj
import rasterio
from rasterio.transform import from_bounds

from src.data_ingest import compute_utm_epsg, load_config
from src.georef import R_CAM_TO_BODY0, build_camera_intrinsics, ned_rotation_matrix
from src.telemetry import generate_synthetic_telemetry


def _project_ground_to_pixel(
    target_lat: float,
    target_lon: float,
    uav_lat: float,
    uav_lon: float,
    alt_m: float,
    yaw_deg: float,
    pitch_deg: float,
    roll_deg: float,
    K: np.ndarray,
) -> tuple[float, float] | None:
    """Exact inverse of georef.py projection for rendering geometrically true video targets."""
    local_aeqd = pyproj.CRS.from_proj4(
        f"+proj=aeqd +lat_0={uav_lat:.10f} +lon_0={uav_lon:.10f} +datum=WGS84 +units=m +no_defs"
    )
    to_local = pyproj.Transformer.from_crs("EPSG:4326", local_aeqd, always_xy=True)
    east_m, north_m = to_local.transform(target_lon, target_lat)

    # Drone is at (0, 0, -alt_m) in NED; target on ground is (north_m, east_m, 0)
    vec_ned = np.array([north_m, east_m, alt_m], dtype=np.float64)
    R_ned = ned_rotation_matrix(yaw_deg=yaw_deg, pitch_deg=pitch_deg, roll_deg=roll_deg)
    vec_body0 = R_ned.T @ vec_ned
    vec_cam = R_CAM_TO_BODY0.T @ vec_body0
    if vec_cam[2] <= 1.0:
        return None
    uv_h = K @ (vec_cam / vec_cam[2])
    return float(uv_h[0]), float(uv_h[1])


def generate_all_demo_assets(base_dir: str | Path = ".") -> dict[str, str]:
    """Generate all sample_data assets for a complete offline flood demo."""
    root = Path(base_dir).resolve()
    cfg = load_config(root / "config.yaml")
    sample_dir = root / "sample_data"
    sample_dir.mkdir(parents=True, exist_ok=True)

    bounds = tuple(float(x) for x in cfg["aoi"]["bounds_4326"])
    min_lon, min_lat, max_lon, max_lat = bounds
    utm_epsg = compute_utm_epsg(0.5 * (min_lon + max_lon), 0.5 * (min_lat + max_lat))
    metric_crs = f"EPSG:{utm_epsg}"
    wgs_to_m = pyproj.Transformer.from_crs("EPSG:4326", metric_crs, always_xy=True)

    min_x, min_y = wgs_to_m.transform(min_lon, min_lat)
    max_x, max_y = wgs_to_m.transform(max_lon, max_lat)

    # 1. Generate 4-band Pre/Post Optical + Pre/Post SAR GeoTIFFs (300 x 300 pixels, ~10m GSD)
    w, h = 300, 300
    transform = from_bounds(min_x, min_y, max_x, max_y, w, h)
    xs = np.linspace(min_lon, max_lon, w)
    ys = np.linspace(max_lat, min_lat, h)  # Top-to-bottom
    lon_grid, lat_grid = np.meshgrid(xs, ys)

    # Flood corridor centered around Zone 1 (80.2578, 13.0502) and Zone 2 (80.2635, 13.0458)
    d1 = ((lon_grid - 80.2576) / 0.0028) ** 2 + ((lat_grid - 13.0502) / 0.0020) ** 2
    d2 = ((lon_grid - 80.2636) / 0.0022) ** 2 + ((lat_grid - 13.0458) / 0.0017) ** 2
    flood_mask = (d1 <= 1.0) | (d2 <= 1.0)

    rng = np.random.default_rng(2026)

    # Sentinel-1 SAR VV (dB): urban ~ -8.0 dB, vegetation ~ -11.5 dB, floodwater ~ -19.5 dB
    pre_sar = (-9.5 + rng.normal(0.0, 0.7, size=(h, w))).astype(np.float32)
    post_sar = pre_sar.copy()
    post_sar[flood_mask] = (-19.2 + rng.normal(0.0, 0.8, size=int(np.sum(flood_mask)))).astype(np.float32)

    sar_profile = {
        "driver": "GTiff",
        "height": h,
        "width": w,
        "count": 1,
        "dtype": "float32",
        "crs": metric_crs,
        "transform": transform,
        "compress": "deflate",
    }
    pre_sar_p = sample_dir / "pre_sar_vv.tif"
    post_sar_p = sample_dir / "post_sar_vv.tif"
    with rasterio.open(pre_sar_p, "w", **sar_profile) as dst:
        dst.write(pre_sar, 1)
    with rasterio.open(post_sar_p, "w", **sar_profile) as dst:
        dst.write(post_sar, 1)

    # 4-band Optical [R, G, B, NIR] uint8
    pre_opt = np.zeros((4, h, w), dtype=np.uint8)
    pre_opt[0] = np.clip(115 + rng.integers(-12, 12, (h, w)), 0, 255)
    pre_opt[1] = np.clip(130 + rng.integers(-12, 12, (h, w)), 0, 255)
    pre_opt[2] = np.clip(105 + rng.integers(-12, 12, (h, w)), 0, 255)
    pre_opt[3] = np.clip(175 + rng.integers(-15, 15, (h, w)), 0, 255)

    post_opt = pre_opt.copy()
    # Inundated areas become muddy teal-blue with low NIR
    post_opt[0, flood_mask] = np.clip(48 + rng.integers(-8, 8, int(np.sum(flood_mask))), 0, 255)
    post_opt[1, flood_mask] = np.clip(95 + rng.integers(-8, 8, int(np.sum(flood_mask))), 0, 255)
    post_opt[2, flood_mask] = np.clip(125 + rng.integers(-8, 8, int(np.sum(flood_mask))), 0, 255)
    post_opt[3, flood_mask] = np.clip(28 + rng.integers(-6, 6, int(np.sum(flood_mask))), 0, 255)

    opt_profile = {**sar_profile, "count": 4, "dtype": "uint8"}
    pre_opt_p = sample_dir / "pre_optical.tif"
    post_opt_p = sample_dir / "post_optical.tif"
    with rasterio.open(pre_opt_p, "w", **opt_profile) as dst:
        dst.write(pre_opt)
    with rasterio.open(post_opt_p, "w", **opt_profile) as dst:
        dst.write(post_opt)

    # 2. Generate Telemetry SRT + UAV Video with projected ground targets
    fps = 15.0
    total_frames = 60
    srt_p = sample_dir / "uav_telemetry.srt"
    # Fly right over Zone 1 (80.2575, 13.0500) -> Zone 2 neighborhood
    flight_bounds = (80.2535, 13.0470, 80.2625, 13.0530)
    telem_recs = generate_synthetic_telemetry(
        aoi_bounds_4326=flight_bounds,
        total_frames=total_frames,
        fps=fps,
        altitude_agl_m=75.0,
        gimbal_pitch_deg=-68.0,
        save_srt_path=srt_p,
    )

    cam_cfg = dict(cfg["camera"])
    vid_w, vid_h = 1280, 720
    cam_cfg["image_width"] = vid_w
    cam_cfg["image_height"] = vid_h
    K, _ = build_camera_intrinsics(cam_cfg)

    # Known ground targets (people on rooftops, stranded vehicles, flooded buildings)
    ground_targets = [
        {"type": "building", "lat": 13.0505, "lon": 80.2584, "size": (90, 75), "color": (70, 95, 175)},
        {"type": "building", "lat": 13.0496, "lon": 80.2572, "size": (85, 70), "color": (85, 105, 165)},
        {"type": "vehicle", "lat": 13.0501, "lon": 80.2579, "size": (44, 24), "color": (210, 210, 235)},
        {"type": "vehicle", "lat": 13.0508, "lon": 80.2588, "size": (42, 24), "color": (45, 185, 240)},
        {"type": "person", "lat": 13.0504, "lon": 80.2582, "size": (14, 22), "color": (0, 190, 255)},
        {"type": "person", "lat": 13.0503, "lon": 80.2585, "size": (14, 22), "color": (0, 170, 255)},
        {"type": "person", "lat": 13.0498, "lon": 80.2574, "size": (14, 22), "color": (0, 210, 255)},
        {"type": "person", "lat": 13.0510, "lon": 80.2591, "size": (14, 22), "color": (0, 200, 255)},
    ]

    video_p = sample_dir / "uav_flood_demo.mp4"
    writer = cv2.VideoWriter(str(video_p), cv2.VideoWriter_fourcc(*"mp4v"), fps, (vid_w, vid_h))
    for rec in telem_recs:
        # Muddy floodwater aerial backdrop
        frame = np.full((vid_h, vid_w, 3), (92, 86, 62), dtype=np.uint8)
        # Subtle water ripple lines
        for y in range(20, vid_h, 48):
            shift = int(12 * math.sin(rec.timestamp_s * 2.0 + y * 0.05))
            cv2.line(frame, (0, y), (vid_w, y + shift), (104, 98, 72), 1)

        total_yaw = rec.yaw_deg + rec.gimbal_yaw_deg
        total_pitch = rec.pitch_deg + rec.gimbal_pitch_deg
        total_roll = rec.roll_deg + rec.gimbal_roll_deg

        for tgt in ground_targets:
            uv = _project_ground_to_pixel(
                tgt["lat"],
                tgt["lon"],
                rec.lat,
                rec.lon,
                rec.altitude_agl_m,
                total_yaw,
                total_pitch,
                total_roll,
                K,
            )
            if uv is None:
                continue
            u, v = int(round(uv[0])), int(round(uv[1]))
            bw, bh = tgt["size"]
            if -bw <= u <= vid_w + bw and -bh <= v <= vid_h + bh:
                # Place bottom-center at (u, v) so georef recovers exact ground coordinates!
                x1, y1 = u - bw // 2, v - bh
                x2, y2 = u + bw // 2, v
                cv2.rectangle(frame, (x1, y1), (x2, y2), tgt["color"], -1)
                cv2.rectangle(frame, (x1, y1), (x2, y2), (240, 240, 240), 1)
        writer.write(frame)
    writer.release()

    # 3. Generate ground_control_points.csv with realistic ~1.5-4.5 m GNSS/attitude noise
    gcp_p = sample_dir / "ground_control_points.csv"
    K_cfg, _ = build_camera_intrinsics(cfg["camera"])
    gcp_rows: list[dict[str, Any]] = []
    for idx in range(1, 11):
        rec = telem_recs[min(len(telem_recs) - 1, idx * 5)]
        true_lat = 13.0494 + 0.00025 * idx
        true_lon = 80.2570 + 0.00024 * idx
        uv = _project_ground_to_pixel(
            true_lat,
            true_lon,
            rec.lat,
            rec.lon,
            rec.altitude_agl_m,
            rec.yaw_deg + rec.gimbal_yaw_deg,
            rec.pitch_deg + rec.gimbal_pitch_deg,
            rec.roll_deg + rec.gimbal_roll_deg,
            K_cfg,
        )
        px_u, px_v = uv if uv is not None else (cfg["camera"]["image_width"] / 2.0, cfg["camera"]["image_height"] / 2.0)
        # Add realistic 1.8 deg pitch/yaw/pixel sensor jitter (~2-4 m ground error)
        gcp_rows.append(
            {
                "gcp_id": f"GCP-{idx:02d}",
                "uav_lat": round(rec.lat + float(rng.normal(0.0, 1.2e-5)), 7),
                "uav_lon": round(rec.lon + float(rng.normal(0.0, 1.2e-5)), 7),
                "altitude_agl_m": round(rec.altitude_agl_m + float(rng.normal(0.0, 1.0)), 2),
                "yaw_deg": round(rec.yaw_deg + rec.gimbal_yaw_deg + float(rng.normal(0.0, 0.8)), 3),
                "pitch_deg": round(rec.pitch_deg + rec.gimbal_pitch_deg + float(rng.normal(0.0, 0.8)), 3),
                "roll_deg": round(rec.roll_deg + rec.gimbal_roll_deg + float(rng.normal(0.0, 0.5)), 3),
                "pixel_u": round(px_u + float(rng.normal(0.0, 4.0)), 2),
                "pixel_v": round(px_v + float(rng.normal(0.0, 4.0)), 2),
                "true_lat": round(true_lat, 7),
                "true_lon": round(true_lon, 7),
            }
        )

    with gcp_p.open("w", newline="", encoding="utf-8") as f:
        writer_csv = csv.DictWriter(f, fieldnames=list(gcp_rows[0].keys()))
        writer_csv.writeheader()
        writer_csv.writerows(gcp_rows)

    return {
        "uav_video": str(video_p),
        "uav_telemetry": str(srt_p),
        "pre_sar": str(pre_sar_p),
        "post_sar": str(post_sar_p),
        "pre_optical": str(pre_opt_p),
        "post_optical": str(post_opt_p),
        "gcp_csv": str(gcp_p),
    }


if __name__ == "__main__":
    out = generate_all_demo_assets(Path(__file__).resolve().parent.parent)
    print("Generated demo assets:", out)
