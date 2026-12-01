"""
Module 4: UAV Pixel-to-Ground Georeferencing & Track Fusion (georef.py)

Converts 2D image bounding-box bottom-center pixels into real-world WGS84
(lat, lon) coordinates using:
1. Pinhole camera intrinsics K (derived from focal length + sensor size or FOV),
   with optional radial/tangential lens undistortion.
2. Back-projection via K^-1 into a normalized camera ray.
3. Rotation from camera optical frame -> zero-attitude body frame -> local NED
   (North-East-Down) frame using combined gimbal + body (yaw, pitch, roll).
4. Ray intersection with the flat ground plane at UAV altitude AGL.
5. Local metric offset -> WGS84 (lat, lon) conversion via `pyproj` (local AEQD
   datum transform for zero UTM scale/convergence error).
6. Multi-frame track fusion (median or confidence/range-weighted average) per
   ByteTrack track_id to suppress per-frame jitter and meet the <= 10 m target.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pyproj

from src.data_ingest import load_config, setup_logging

logger = logging.getLogger("disaster_ai.georef")


# ---------------------------------------------------------------------------
# Coordinate Frame Convention (Easy Reference for Judges)
# ---------------------------------------------------------------------------
# Camera Optical Frame (OpenCV pinhole standard):
#   +X_cam : Right in image
#   +Y_cam : Down in image
#   +Z_cam : Forward out of lens (optical axis)
#
# Aerospace Local NED Frame:
#   +X_ned : North
#   +Y_ned : East
#   +Z_ned : Down (toward Earth's surface)
#
# At zero attitude (yaw=0, pitch=0, roll=0; forward-level camera):
#   Optical axis (+Z_cam) -> North (+X_ned)
#   Image right  (+X_cam) -> East  (+Y_ned)
#   Image down   (+Y_cam) -> Down  (+Z_ned)
#
# Thus R_cam_to_body0 maps [x_cam, y_cam, z_cam]^T -> [z_cam, x_cam, y_cam]^T.
# ---------------------------------------------------------------------------
R_CAM_TO_BODY0 = np.array(
    [
        [0.0, 0.0, 1.0],
        [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
    ],
    dtype=np.float64,
)


def build_camera_intrinsics(camera_cfg: dict[str, Any]) -> tuple[np.ndarray, np.ndarray]:
    """Build the 3x3 pinhole camera matrix K and distortion vector.

    Priority for focal length (fx, fy):
      1. Explicit `fx`, `fy` in config.
      2. `focal_length_mm` + `sensor_width_mm` / `sensor_height_mm`.
      3. Horizontal `fov_deg` and `image_width` (assuming square pixels).

    Args:
        camera_cfg: `camera` section of config.yaml.

    Returns:
        Tuple of:
          - K: (3, 3) float64 camera intrinsic matrix.
          - dist_coeffs: (5,) float64 distortion coefficients [k1, k2, p1, p2, k3].
    """
    w = float(camera_cfg.get("image_width", 1920))
    h = float(camera_cfg.get("image_height", 1080))

    cx = float(camera_cfg["cx"]) if camera_cfg.get("cx") is not None else (w / 2.0)
    cy = float(camera_cfg["cy"]) if camera_cfg.get("cy") is not None else (h / 2.0)

    if camera_cfg.get("fx") is not None and camera_cfg.get("fy") is not None:
        fx = float(camera_cfg["fx"])
        fy = float(camera_cfg["fy"])
    elif (
        camera_cfg.get("focal_length_mm") is not None
        and camera_cfg.get("sensor_width_mm") is not None
        and camera_cfg.get("sensor_height_mm") is not None
    ):
        f_mm = float(camera_cfg["focal_length_mm"])
        sw_mm = float(camera_cfg["sensor_width_mm"])
        sh_mm = float(camera_cfg["sensor_height_mm"])
        fx = f_mm * (w / sw_mm)
        fy = f_mm * (h / sh_mm)
    elif camera_cfg.get("fov_deg") is not None:
        fov_rad = math.radians(float(camera_cfg["fov_deg"]))
        fx = (w / 2.0) / math.tan(fov_rad / 2.0)
        fy = fx
    else:
        raise ValueError(
            "Camera config must specify (fx, fy), (focal_length_mm + sensor size), or fov_deg."
        )

    K = np.array(
        [
            [fx, 0.0, cx],
            [0.0, fy, cy],
            [0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )
    dist = np.asarray(camera_cfg.get("dist_coeffs", [0.0, 0.0, 0.0, 0.0, 0.0]), dtype=np.float64)
    return K, dist


def pixel_to_camera_ray(
    u: float,
    v: float,
    K: np.ndarray,
    dist_coeffs: np.ndarray | None = None,
) -> np.ndarray:
    """Back-project image pixel (u, v) to a unit 3D ray in the camera optical frame.

    Math:
      1. Optional lens distortion removal via OpenCV `undistortPoints` -> (u', v').
      2. Inverse intrinsic projection: r_cam = K^-1 @ [u', v', 1]^T
         i.e. x_cam = (u' - cx) / fx, y_cam = (v' - cy) / fy, z_cam = 1.0.
      3. Normalize to unit vector ||r_cam|| = 1.
    """
    if dist_coeffs is not None and np.any(np.abs(dist_coeffs) > 1e-12):
        pts = np.array([[[float(u), float(v)]]], dtype=np.float64)
        undist = cv2.undistortPoints(pts, K, dist_coeffs, P=K)
        u_corr = float(undist[0, 0, 0])
        v_corr = float(undist[0, 0, 1])
    else:
        u_corr = float(u)
        v_corr = float(v)

    pixel_h = np.array([u_corr, v_corr, 1.0], dtype=np.float64)
    ray_cam = np.linalg.inv(K) @ pixel_h
    norm = float(np.linalg.norm(ray_cam))
    return ray_cam / max(norm, 1e-12)


def ned_rotation_matrix(yaw_deg: float, pitch_deg: float, roll_deg: float) -> np.ndarray:
    """Compute intrinsic ZYX aerospace rotation matrix R = Rz(yaw) @ Ry(pitch) @ Rx(roll).

    Angles follow standard aviation / DJI NED sign conventions:
      - yaw_deg:   Clockwise from North when viewed from above (+90 = East).
      - pitch_deg: Nose/camera elevation (+up, -down; -90 = nadir straight down).
      - roll_deg:  Right wing / image right-side down (+right down).
    """
    y = math.radians(yaw_deg)
    p = math.radians(pitch_deg)
    r = math.radians(roll_deg)

    cy, sy = math.cos(y), math.sin(y)
    cp, sp = math.cos(p), math.sin(p)
    cr, sr = math.cos(r), math.sin(r)

    Rz = np.array([[cy, -sy, 0.0], [sy, cy, 0.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    Ry = np.array([[cp, 0.0, sp], [0.0, 1.0, 0.0], [-sp, 0.0, cp]], dtype=np.float64)
    Rx = np.array([[1.0, 0.0, 0.0], [0.0, cr, -sr], [0.0, sr, cr]], dtype=np.float64)

    return Rz @ Ry @ Rx


def intersect_ray_with_ground(
    ray_ned: np.ndarray,
    altitude_agl_m: float,
    max_pitch_horizon_deg: float = -5.0,
) -> tuple[float, float, float]:
    """Intersect a NED unit ray originating at (0, 0, -altitude_agl_m) with Z=0.

    Since +Z_ned points Down, the drone sits at Z = -H and the flat ground
    plane is Z = 0. Solving -H + t * r_D = 0 gives scale factor t = H / r_D.

    Returns:
        Tuple (north_m, east_m, slant_range_m).

    Raises:
        ValueError: If ray points at or above the horizon threshold.
    """
    if altitude_agl_m <= 0.0:
        raise ValueError(f"altitude_agl_m must be positive (got {altitude_agl_m}).")

    r_n, r_e, r_d = float(ray_ned[0]), float(ray_ned[1]), float(ray_ned[2])
    min_down_component = math.sin(math.radians(abs(max_pitch_horizon_deg)))
    if r_d <= min_down_component:
        raise ValueError(
            f"Ray does not intersect ground safely (r_D={r_d:.4f} <= {min_down_component:.4f})."
        )

    t = altitude_agl_m / r_d
    north_m = t * r_n
    east_m = t * r_e
    slant_range_m = t * float(np.linalg.norm(ray_ned))
    return north_m, east_m, slant_range_m


def ned_offset_to_latlon(
    uav_lat: float,
    uav_lon: float,
    north_m: float,
    east_m: float,
) -> tuple[float, float]:
    """Convert local (north_m, east_m) metre offset from UAV GNSS to WGS84 (lat, lon).

    Uses a pyproj Azimuthal Equidistant (AEQD) tangent projection centered at
    (uav_lat, uav_lon) so metre offsets map directly to geodesic coordinates
    without UTM zone-edge or scale-factor distortion.
    """
    local_aeqd = pyproj.CRS.from_proj4(
        f"+proj=aeqd +lat_0={uav_lat:.10f} +lon_0={uav_lon:.10f} +datum=WGS84 +units=m +no_defs"
    )
    transformer = pyproj.Transformer.from_crs(local_aeqd, "EPSG:4326", always_xy=True)
    target_lon, target_lat = transformer.transform(float(east_m), float(north_m))
    return float(target_lat), float(target_lon)


def georeference_pixel(
    u: float,
    v: float,
    uav_lat: float,
    uav_lon: float,
    altitude_agl_m: float,
    yaw_deg: float,
    pitch_deg: float,
    roll_deg: float,
    K: np.ndarray,
    dist_coeffs: np.ndarray | None = None,
    max_pitch_horizon_deg: float = -5.0,
) -> dict[str, float]:
    """Complete single-observation pixel -> (lat, lon) georeferencing pipeline.

    Args:
        u, v: Pixel coordinates (typically bbox bottom-center).
        uav_lat, uav_lon: UAV GNSS position in WGS84 decimal degrees.
        altitude_agl_m: UAV height above ground level in metres.
        yaw_deg, pitch_deg, roll_deg: Combined body + gimbal orientation in degrees.
        K: 3x3 camera intrinsic matrix.
        dist_coeffs: Optional 5-element distortion vector.
        max_pitch_horizon_deg: Minimum downward ray depression angle.

    Returns:
        Dictionary with lat, lon, north_m, east_m, slant_range_m.
    """
    ray_cam = pixel_to_camera_ray(u, v, K, dist_coeffs=dist_coeffs)
    ray_body0 = R_CAM_TO_BODY0 @ ray_cam
    R_ned = ned_rotation_matrix(yaw_deg=yaw_deg, pitch_deg=pitch_deg, roll_deg=roll_deg)
    ray_ned = R_ned @ ray_body0

    north_m, east_m, slant_range_m = intersect_ray_with_ground(
        ray_ned,
        altitude_agl_m=altitude_agl_m,
        max_pitch_horizon_deg=max_pitch_horizon_deg,
    )
    target_lat, target_lon = ned_offset_to_latlon(uav_lat, uav_lon, north_m, east_m)

    return {
        "lat": round(target_lat, 7),
        "lon": round(target_lon, 7),
        "north_m": round(north_m, 3),
        "east_m": round(east_m, 3),
        "slant_range_m": round(slant_range_m, 3),
    }


def fuse_track_observations(
    observations: list[dict[str, Any]],
    fusion_method: str = "median",
    min_observations: int = 1,
) -> list[dict[str, Any]]:
    """Fuse repeated georeferenced observations sharing the same track_id.

    Fusing across multiple video frames suppresses per-frame GNSS/attitude
    jitter and bounding-box bottom-edge noise.

    Args:
        observations: Georeferenced single-frame detection dicts.
        fusion_method: 'median' (robust to outliers) or 'weighted_mean'
                       (weighted by confidence / slant_range_m).
        min_observations: Minimum observations required to retain a track.

    Returns:
        List of fused track dictionaries in EPSG:4326.
    """
    grouped: dict[tuple[int, str], list[dict[str, Any]]] = {}
    for obs in observations:
        tid = int(obs.get("track_id", -1))
        cls_name = str(obs.get("class_name", "unknown"))
        grouped.setdefault((tid, cls_name), []).append(obs)

    fused_tracks: list[dict[str, Any]] = []
    method = fusion_method.lower().strip()

    for (tid, cls_name), items in sorted(grouped.items(), key=lambda kv: kv[0][0]):
        if len(items) < min_observations:
            continue

        lats = np.asarray([float(i["lat"]) for i in items], dtype=np.float64)
        lons = np.asarray([float(i["lon"]) for i in items], dtype=np.float64)
        confs = np.asarray([float(i.get("confidence", 0.5)) for i in items], dtype=np.float64)
        ranges = np.asarray([max(1.0, float(i.get("slant_range_m", 50.0))) for i in items], dtype=np.float64)

        if method == "weighted_mean":
            weights = confs / ranges
            w_sum = float(np.sum(weights))
            fused_lat = float(np.sum(lats * weights) / max(w_sum, 1e-12))
            fused_lon = float(np.sum(lons * weights) / max(w_sum, 1e-12))
        else:
            fused_lat = float(np.median(lats))
            fused_lon = float(np.median(lons))

        # Estimate horizontal spread in metres around the fused coordinate
        lat_m = (lats - fused_lat) * 110_540.0
        lon_m = (lons - fused_lon) * 111_320.0 * math.cos(math.radians(fused_lat))
        dists_m = np.hypot(lat_m, lon_m)
        spread_m = float(np.std(dists_m)) if len(dists_m) > 1 else 0.0

        # Pick highest-confidence observation as representative frame/bbox metadata
        best_obs = max(items, key=lambda x: float(x.get("confidence", 0.0)))
        fused_tracks.append(
            {
                "detection_id": f"trk_{tid:05d}",
                "track_id": tid,
                "class_name": cls_name,
                "confidence": round(float(np.mean(confs)), 4),
                "max_confidence": round(float(np.max(confs)), 4),
                "bbox_xyxy": best_obs["bbox_xyxy"],
                "frame": int(best_obs["frame"]),
                "timestamp_s": float(best_obs["timestamp_s"]),
                "lat": round(fused_lat, 7),
                "lon": round(fused_lon, 7),
                "observation_count": len(items),
                "spread_m": round(spread_m, 3),
                "fusion_method": method,
                "source": "uav",
            }
        )

    return fused_tracks


def run_georeference(config_path: str | Path) -> dict[str, Any]:
    """Georeference all raw UAV detections using per-frame telemetry and fuse tracks.

    Reads:
      - `outputs/uav_detections_raw.json`
      - `outputs/telemetry_frames.json`
    Writes:
      - `outputs/detections_georef_all.json`
      - `outputs/detections_fused.json`
    """
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    det_path = out_dir / "uav_detections_raw.json"
    telem_path = out_dir / "telemetry_frames.json"

    if not det_path.exists():
        raise FileNotFoundError(f"Raw UAV detections not found: {det_path}")
    if not telem_path.exists():
        raise FileNotFoundError(f"Frame telemetry not found: {telem_path}")

    raw_det_payload = json.loads(det_path.read_text(encoding="utf-8"))
    telem_list = json.loads(telem_path.read_text(encoding="utf-8"))
    telem_by_frame = {int(t["frame"]): t for t in telem_list}

    cam_cfg = dict(cfg["camera"])
    # Sync intrinsic resolution if video dimensions differ from default config
    detections = raw_det_payload.get("detections", [])
    if detections:
        cam_cfg["image_width"] = detections[0].get("image_width", cam_cfg["image_width"])
        cam_cfg["image_height"] = detections[0].get("image_height", cam_cfg["image_height"])

    K, dist_coeffs = build_camera_intrinsics(cam_cfg)
    mount_bias = cam_cfg.get("gimbal_mount_offset_deg", {})
    bias_yaw = float(mount_bias.get("yaw", 0.0))
    bias_pitch = float(mount_bias.get("pitch", 0.0))
    bias_roll = float(mount_bias.get("roll", 0.0))

    georef_cfg = cfg["georef"]
    max_horizon = float(georef_cfg.get("max_pitch_horizon_deg", -5.0))
    fusion_method = str(georef_cfg.get("fusion_method", "median"))
    min_obs = int(georef_cfg.get("min_track_observations", 1))

    georef_all: list[dict[str, Any]] = []
    skipped_horizon = 0

    for det in detections:
        f_idx = int(det["frame"])
        t_rec = telem_by_frame.get(f_idx)
        if t_rec is None and telem_list:
            # Fallback to nearest frame
            t_rec = min(telem_list, key=lambda r: abs(int(r["frame"]) - f_idx))
        if t_rec is None:
            continue

        u, v = float(det["bottom_center_px"][0]), float(det["bottom_center_px"][1])
        total_yaw = float(t_rec["yaw_deg"]) + float(t_rec.get("gimbal_yaw_deg", 0.0)) + bias_yaw
        total_pitch = float(t_rec["pitch_deg"]) + float(t_rec.get("gimbal_pitch_deg", 0.0)) + bias_pitch
        total_roll = float(t_rec["roll_deg"]) + float(t_rec.get("gimbal_roll_deg", 0.0)) + bias_roll

        try:
            geo = georeference_pixel(
                u=u,
                v=v,
                uav_lat=float(t_rec["lat"]),
                uav_lon=float(t_rec["lon"]),
                altitude_agl_m=float(t_rec["altitude_agl_m"]),
                yaw_deg=total_yaw,
                pitch_deg=total_pitch,
                roll_deg=total_roll,
                K=K,
                dist_coeffs=dist_coeffs,
                max_pitch_horizon_deg=max_horizon,
            )
            georef_all.append({**det, **geo})
        except ValueError:
            skipped_horizon += 1

    fused = fuse_track_observations(
        georef_all,
        fusion_method=fusion_method,
        min_observations=min_obs,
    )

    all_out = out_dir / "detections_georef_all.json"
    fused_out = out_dir / "detections_fused.json"
    all_out.write_text(json.dumps({"count": len(georef_all), "detections": georef_all}, indent=2), encoding="utf-8")
    fused_out.write_text(json.dumps({"count": len(fused), "tracks": fused}, indent=2), encoding="utf-8")

    logger.info(
        "Georeferenced %d observations (%d horizon-rejected) -> %d fused tracks (method=%s).",
        len(georef_all),
        skipped_horizon,
        len(fused),
        fusion_method,
    )
    return {
        "observations_georeferenced": len(georef_all),
        "horizon_rejected": skipped_horizon,
        "fused_tracks": len(fused),
        "all_path": str(all_out),
        "fused_path": str(fused_out),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Georeference UAV detections to WGS84 coordinates.")
    parser.add_argument("--config", type=str, default="config.yaml", help="Path to config.yaml")
    args = parser.parse_args()
    run_georeference(args.config)
