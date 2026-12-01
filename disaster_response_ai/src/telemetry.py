"""
Module 3: UAV GNSS & Camera Telemetry Parser & Synthetic Generator (telemetry.py)

Parses DJI `.SRT` (both modern bracket/XML-tag format and legacy GPS() format),
`.CSV`, and `.JSON` telemetry logs into frame-aligned records containing:
  (frame, timestamp_s, lat, lon, altitude_agl_m, yaw_deg, pitch_deg, roll_deg)

Includes:
- Circular-angle and linear GNSS interpolation to align low-rate logs (e.g., 1 Hz)
  to every video frame.
- A deterministic synthetic UAV flight telemetry generator anchored to the AOI in
  `config.yaml`, enabling end-to-end execution with any public flood video.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import math
import re
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from src.data_ingest import load_config, setup_logging

logger = logging.getLogger("disaster_ai.telemetry")


@dataclass
class TelemetryRecord:
    """Normalized per-frame UAV GNSS and orientation record."""

    frame: int
    timestamp_s: float
    timestamp_iso: str
    lat: float
    lon: float
    altitude_agl_m: float
    yaw_deg: float
    pitch_deg: float
    roll_deg: float
    gimbal_yaw_deg: float = 0.0
    gimbal_pitch_deg: float = 0.0
    gimbal_roll_deg: float = 0.0
    source: str = "parsed"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _srt_time_to_seconds(time_str: str) -> float:
    """Convert SRT timestamp 'HH:MM:SS,mmm' or 'HH:MM:SS.mmm' to seconds."""
    norm = time_str.strip().replace(",", ".")
    parts = norm.split(":")
    if len(parts) != 3:
        return 0.0
    hours = float(parts[0])
    minutes = float(parts[1])
    seconds = float(parts[2])
    return hours * 3600.0 + minutes * 60.0 + seconds


def _extract_float(pattern: str, text: str, default: float | None = None) -> float | None:
    match = re.search(pattern, text, flags=re.IGNORECASE)
    if not match:
        return default
    try:
        return float(match.group(1))
    except (ValueError, IndexError):
        return default


def parse_dji_srt(srt_path: str | Path, fps: float = 30.0) -> list[TelemetryRecord]:
    """Parse DJI .SRT subtitle telemetry into TelemetryRecord entries.

    Supports both:
    - Modern DJI tag style: `[latitude: ...] [longitude: ...] [rel_alt: ...] [gb_yaw: ...]`
    - Legacy DJI style: `GPS(lon, lat, alt) ...`
    """
    path = Path(srt_path)
    if not path.exists():
        raise FileNotFoundError(f"SRT file not found: {path}")

    raw_text = path.read_text(encoding="utf-8", errors="replace")
    blocks = re.split(r"\r?\n\s*\r?\n", raw_text.strip())
    records: list[TelemetryRecord] = []
    base_dt = datetime(2026, 11, 30, 6, 0, 0, tzinfo=timezone.utc)

    for block_idx, block in enumerate(blocks):
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if len(lines) < 2:
            continue

        # Locate timestamp line "00:00:00,000 --> 00:00:00,033"
        ts_sec = float(block_idx) / max(1.0, fps)
        body_start = 1
        for i, ln in enumerate(lines[:3]):
            if "-->" in ln:
                start_part = ln.split("-->")[0].strip()
                ts_sec = _srt_time_to_seconds(start_part)
                body_start = i + 1
                break

        payload = " ".join(lines[body_start:])
        frame_val = _extract_float(r"FrameCnt\s*:\s*(\d+)", payload)
        frame_idx = int(frame_val) if frame_val is not None else int(round(ts_sec * fps))

        # Modern DJI bracket tags
        lat = _extract_float(r"\[(?:latitude|lat)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload)
        lon = _extract_float(r"\[(?:longitude|lon|lng)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload)
        alt = _extract_float(r"\[rel_alt\s*:\s*([+-]?\d+(?:\.\d+)?)", payload)
        if alt is None:
            alt = _extract_float(r"\[(?:altitude|alt|abs_alt)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload)

        # Legacy DJI GPS(lon, lat, alt) format fallback
        if lat is None or lon is None:
            gps_match = re.search(
                r"GPS\s*\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)",
                payload,
                flags=re.IGNORECASE,
            )
            if gps_match:
                lon = float(gps_match.group(1))
                lat = float(gps_match.group(2))
                if alt is None:
                    alt = float(gps_match.group(3))

        if lat is None or lon is None:
            continue

        alt = float(alt if alt is not None else 60.0)
        body_yaw = float(_extract_float(r"\[(?:yaw|drone_yaw)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload, 0.0) or 0.0)
        body_pitch = float(_extract_float(r"\[(?:pitch|drone_pitch)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload, 0.0) or 0.0)
        body_roll = float(_extract_float(r"\[(?:roll|drone_roll)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload, 0.0) or 0.0)

        gb_yaw = float(_extract_float(r"\[(?:gb_yaw|gimbal_yaw)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload, 0.0) or 0.0)
        gb_pitch = float(_extract_float(r"\[(?:gb_pitch|gimbal_pitch)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload, -60.0) or -60.0)
        gb_roll = float(_extract_float(r"\[(?:gb_roll|gimbal_roll)\s*:\s*([+-]?\d+(?:\.\d+)?)\]", payload, 0.0) or 0.0)

        # Extract ISO timestamp if embedded (e.g., 2026-11-30 06:15:10.123)
        dt_match = re.search(r"(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?)", payload)
        ts_iso = (
            dt_match.group(1).replace(" ", "T") + "Z"
            if dt_match
            else (base_dt + timedelta(seconds=ts_sec)).isoformat()
        )

        records.append(
            TelemetryRecord(
                frame=frame_idx,
                timestamp_s=round(ts_sec, 4),
                timestamp_iso=ts_iso,
                lat=lat,
                lon=lon,
                altitude_agl_m=max(1.0, alt),
                yaw_deg=body_yaw,
                pitch_deg=body_pitch,
                roll_deg=body_roll,
                gimbal_yaw_deg=gb_yaw,
                gimbal_pitch_deg=gb_pitch,
                gimbal_roll_deg=gb_roll,
                source="dji_srt",
            )
        )

    if not records:
        raise ValueError(f"No valid telemetry records parsed from SRT file: {path}")

    records.sort(key=lambda r: (r.frame, r.timestamp_s))
    logger.info("Parsed %d records from DJI SRT: %s", len(records), path.name)
    return records


def _pick_field(row: dict[str, Any], candidates: list[str], default: float | None = None) -> float | None:
    lowered = {k.lower().strip(): v for k, v in row.items()}
    for cand in candidates:
        if cand in lowered and lowered[cand] not in (None, ""):
            return float(lowered[cand])
    return default


def parse_telemetry_csv(csv_path: str | Path, fps: float = 30.0) -> list[TelemetryRecord]:
    """Parse UAV telemetry from a CSV file into TelemetryRecord entries."""
    path = Path(csv_path)
    if not path.exists():
        raise FileNotFoundError(f"CSV telemetry file not found: {path}")

    records: list[TelemetryRecord] = []
    base_dt = datetime(2026, 11, 30, 6, 0, 0, tzinfo=timezone.utc)

    with path.open("r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for idx, row in enumerate(reader):
            lat = _pick_field(row, ["lat", "latitude", "gnss_lat"])
            lon = _pick_field(row, ["lon", "longitude", "lng", "gnss_lon"])
            if lat is None or lon is None:
                continue

            ts_s = _pick_field(row, ["timestamp_s", "time_s", "elapsed_s", "timestamp"], float(idx) / max(1.0, fps))
            frame_val = _pick_field(row, ["frame", "frame_idx", "frame_id"])
            frame_idx = int(frame_val) if frame_val is not None else int(round(float(ts_s) * fps))
            alt = float(_pick_field(row, ["altitude_agl_m", "altitude_agl", "rel_alt", "altitude", "alt"], 65.0) or 65.0)

            yaw = float(_pick_field(row, ["yaw_deg", "yaw", "heading"], 0.0) or 0.0)
            pitch = float(_pick_field(row, ["pitch_deg", "pitch"], 0.0) or 0.0)
            roll = float(_pick_field(row, ["roll_deg", "roll"], 0.0) or 0.0)

            gb_yaw = float(_pick_field(row, ["gimbal_yaw_deg", "gimbal_yaw", "gb_yaw"], 0.0) or 0.0)
            gb_pitch = float(_pick_field(row, ["gimbal_pitch_deg", "gimbal_pitch", "gb_pitch"], -60.0) or -60.0)
            gb_roll = float(_pick_field(row, ["gimbal_roll_deg", "gimbal_roll", "gb_roll"], 0.0) or 0.0)

            ts_iso = str(row.get("timestamp_iso") or (base_dt + timedelta(seconds=float(ts_s))).isoformat())
            records.append(
                TelemetryRecord(
                    frame=frame_idx,
                    timestamp_s=round(float(ts_s), 4),
                    timestamp_iso=ts_iso,
                    lat=float(lat),
                    lon=float(lon),
                    altitude_agl_m=max(1.0, alt),
                    yaw_deg=yaw,
                    pitch_deg=pitch,
                    roll_deg=roll,
                    gimbal_yaw_deg=gb_yaw,
                    gimbal_pitch_deg=gb_pitch,
                    gimbal_roll_deg=gb_roll,
                    source="csv",
                )
            )

    if not records:
        raise ValueError(f"No valid telemetry records parsed from CSV: {path}")

    records.sort(key=lambda r: (r.frame, r.timestamp_s))
    logger.info("Parsed %d records from CSV telemetry: %s", len(records), path.name)
    return records


def parse_telemetry_json(json_path: str | Path, fps: float = 30.0) -> list[TelemetryRecord]:
    """Parse UAV telemetry from a JSON file (list or dict with 'frames'/'telemetry')."""
    path = Path(json_path)
    if not path.exists():
        raise FileNotFoundError(f"JSON telemetry file not found: {path}")

    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        items = raw.get("frames") or raw.get("telemetry") or raw.get("records") or []
    elif isinstance(raw, list):
        items = raw
    else:
        raise ValueError(f"Unexpected JSON structure in {path}")

    base_dt = datetime(2026, 11, 30, 6, 0, 0, tzinfo=timezone.utc)
    records: list[TelemetryRecord] = []
    for idx, row in enumerate(items):
        lat = _pick_field(row, ["lat", "latitude"])
        lon = _pick_field(row, ["lon", "longitude", "lng"])
        if lat is None or lon is None:
            continue
        ts_s = float(_pick_field(row, ["timestamp_s", "time_s", "timestamp"], float(idx) / max(1.0, fps)) or 0.0)
        frame_val = _pick_field(row, ["frame", "frame_idx"])
        frame_idx = int(frame_val) if frame_val is not None else int(round(ts_s * fps))
        alt = float(_pick_field(row, ["altitude_agl_m", "altitude_agl", "rel_alt", "altitude", "alt"], 65.0) or 65.0)

        records.append(
            TelemetryRecord(
                frame=frame_idx,
                timestamp_s=round(ts_s, 4),
                timestamp_iso=str(row.get("timestamp_iso") or (base_dt + timedelta(seconds=ts_s)).isoformat()),
                lat=float(lat),
                lon=float(lon),
                altitude_agl_m=max(1.0, alt),
                yaw_deg=float(_pick_field(row, ["yaw_deg", "yaw"], 0.0) or 0.0),
                pitch_deg=float(_pick_field(row, ["pitch_deg", "pitch"], 0.0) or 0.0),
                roll_deg=float(_pick_field(row, ["roll_deg", "roll"], 0.0) or 0.0),
                gimbal_yaw_deg=float(_pick_field(row, ["gimbal_yaw_deg", "gimbal_yaw"], 0.0) or 0.0),
                gimbal_pitch_deg=float(_pick_field(row, ["gimbal_pitch_deg", "gimbal_pitch"], -60.0) or -60.0),
                gimbal_roll_deg=float(_pick_field(row, ["gimbal_roll_deg", "gimbal_roll"], 0.0) or 0.0),
                source="json",
            )
        )

    if not records:
        raise ValueError(f"No valid telemetry records parsed from JSON: {path}")

    records.sort(key=lambda r: (r.frame, r.timestamp_s))
    logger.info("Parsed %d records from JSON telemetry: %s", len(records), path.name)
    return records


def _interp_angle_deg(target_frames: np.ndarray, src_frames: np.ndarray, src_angles: np.ndarray) -> np.ndarray:
    """Circular interpolation of angles in degrees via sin/cos decomposition."""
    rad = np.deg2rad(src_angles)
    sin_i = np.interp(target_frames, src_frames, np.sin(rad))
    cos_i = np.interp(target_frames, src_frames, np.cos(rad))
    return np.rad2deg(np.arctan2(sin_i, cos_i))


def align_telemetry_to_frames(
    records: list[TelemetryRecord],
    total_frames: int,
    fps: float,
) -> list[TelemetryRecord]:
    """Interpolate sparse telemetry records so every video frame [0..total_frames-1] has a record."""
    if not records:
        raise ValueError("Cannot align empty telemetry record list.")
    if total_frames <= 0:
        return records

    src_frames = np.asarray([r.frame for r in records], dtype=np.float64)
    # Deduplicate monotonic frame indices
    _, uniq_idx = np.unique(src_frames, return_index=True)
    records = [records[i] for i in uniq_idx]
    src_frames = np.asarray([r.frame for r in records], dtype=np.float64)

    target_frames = np.arange(total_frames, dtype=np.float64)
    lats = np.interp(target_frames, src_frames, [r.lat for r in records])
    lons = np.interp(target_frames, src_frames, [r.lon for r in records])
    alts = np.interp(target_frames, src_frames, [r.altitude_agl_m for r in records])

    yaws = _interp_angle_deg(target_frames, src_frames, np.asarray([r.yaw_deg for r in records]))
    pitches = _interp_angle_deg(target_frames, src_frames, np.asarray([r.pitch_deg for r in records]))
    rolls = _interp_angle_deg(target_frames, src_frames, np.asarray([r.roll_deg for r in records]))

    gb_yaws = _interp_angle_deg(target_frames, src_frames, np.asarray([r.gimbal_yaw_deg for r in records]))
    gb_pitches = _interp_angle_deg(target_frames, src_frames, np.asarray([r.gimbal_pitch_deg for r in records]))
    gb_rolls = _interp_angle_deg(target_frames, src_frames, np.asarray([r.gimbal_roll_deg for r in records]))

    base_dt = datetime(2026, 11, 30, 6, 0, 0, tzinfo=timezone.utc)
    src_label = records[0].source
    aligned: list[TelemetryRecord] = []
    for f_idx in range(total_frames):
        ts_s = f_idx / max(1.0, fps)
        aligned.append(
            TelemetryRecord(
                frame=f_idx,
                timestamp_s=round(ts_s, 4),
                timestamp_iso=(base_dt + timedelta(seconds=ts_s)).isoformat(),
                lat=round(float(lats[f_idx]), 7),
                lon=round(float(lons[f_idx]), 7),
                altitude_agl_m=round(float(alts[f_idx]), 3),
                yaw_deg=round(float(yaws[f_idx]), 3),
                pitch_deg=round(float(pitches[f_idx]), 3),
                roll_deg=round(float(rolls[f_idx]), 3),
                gimbal_yaw_deg=round(float(gb_yaws[f_idx]), 3),
                gimbal_pitch_deg=round(float(gb_pitches[f_idx]), 3),
                gimbal_roll_deg=round(float(gb_rolls[f_idx]), 3),
                source=src_label,
            )
        )
    return aligned


def generate_synthetic_telemetry(
    aoi_bounds_4326: tuple[float, float, float, float],
    total_frames: int = 180,
    fps: float = 30.0,
    altitude_agl_m: float = 70.0,
    gimbal_pitch_deg: float = -58.0,
    save_srt_path: Path | None = None,
) -> list[TelemetryRecord]:
    """Generate realistic synthetic UAV survey telemetry for any public flood video.

    Flies a gentle north-eastward sweep across the central 40% of the AOI with
    stable GNSS altitude and slightly damped gimbal pitch.
    """
    min_lon, min_lat, max_lon, max_lat = aoi_bounds_4326
    center_lon = 0.5 * (min_lon + max_lon)
    center_lat = 0.5 * (min_lat + max_lat)
    span_lon = (max_lon - min_lon) * 0.25
    span_lat = (max_lat - min_lat) * 0.15

    start_lon = center_lon - 0.5 * span_lon
    start_lat = center_lat - 0.5 * span_lat
    end_lon = center_lon + 0.5 * span_lon
    end_lat = center_lat + 0.5 * span_lat

    # Heading from start to end in NED degrees (0=North, 90=East)
    dlon_m = (end_lon - start_lon) * 111_320.0 * math.cos(math.radians(center_lat))
    dlat_m = (end_lat - start_lat) * 110_540.0
    heading_deg = math.degrees(math.atan2(dlon_m, dlat_m))

    base_dt = datetime(2026, 11, 30, 6, 0, 0, tzinfo=timezone.utc)
    records: list[TelemetryRecord] = []

    for f_idx in range(total_frames):
        frac = f_idx / max(1, total_frames - 1)
        ts_s = f_idx / max(1.0, fps)
        lat = start_lat + frac * (end_lat - start_lat)
        lon = start_lon + frac * (end_lon - start_lon)
        alt = altitude_agl_m + 0.6 * math.sin(2.0 * math.pi * frac)
        body_pitch = -2.0 + 0.5 * math.sin(4.0 * math.pi * frac)
        body_roll = 0.4 * math.cos(3.0 * math.pi * frac)

        records.append(
            TelemetryRecord(
                frame=f_idx,
                timestamp_s=round(ts_s, 4),
                timestamp_iso=(base_dt + timedelta(seconds=ts_s)).isoformat(),
                lat=round(lat, 7),
                lon=round(lon, 7),
                altitude_agl_m=round(alt, 3),
                yaw_deg=round(heading_deg, 3),
                pitch_deg=round(body_pitch, 3),
                roll_deg=round(body_roll, 3),
                gimbal_yaw_deg=0.0,
                gimbal_pitch_deg=round(gimbal_pitch_deg, 3),
                gimbal_roll_deg=0.0,
                source="synthetic",
            )
        )

    if save_srt_path is not None:
        save_srt_path.parent.mkdir(parents=True, exist_ok=True)
        srt_lines: list[str] = []
        for idx, rec in enumerate(records, start=1):
            t0 = rec.timestamp_s
            t1 = t0 + (1.0 / max(1.0, fps))
            srt_lines.append(
                f"{idx}\n"
                f"{_sec_to_srt_time(t0)} --> {_sec_to_srt_time(t1)}\n"
                f"FrameCnt: {rec.frame} "
                f"[latitude: {rec.lat:.7f}] [longitude: {rec.lon:.7f}] "
                f"[rel_alt: {rec.altitude_agl_m:.2f}] "
                f"[yaw: {rec.yaw_deg:.2f}] [pitch: {rec.pitch_deg:.2f}] [roll: {rec.roll_deg:.2f}] "
                f"[gb_yaw: {rec.gimbal_yaw_deg:.2f}] [gb_pitch: {rec.gimbal_pitch_deg:.2f}] [gb_roll: {rec.gimbal_roll_deg:.2f}]\n"
            )
        save_srt_path.write_text("\n".join(srt_lines), encoding="utf-8")
        logger.info("Saved synthetic DJI SRT telemetry -> %s", save_srt_path)

    return records


def _sec_to_srt_time(seconds: float) -> str:
    ms_total = int(round(seconds * 1000.0))
    hrs, rem = divmod(ms_total, 3_600_000)
    mins, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1_000)
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def _probe_video_meta(video_path: Path | None) -> tuple[int, float]:
    """Read frame count and FPS from UAV video, or return sensible defaults."""
    if video_path is not None and video_path.exists():
        cap = cv2.VideoCapture(str(video_path))
        if cap.isOpened():
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
            frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 180)
            cap.release()
            return max(1, frames), max(1.0, fps)
        cap.release()
    return 180, 30.0


def load_or_generate_telemetry(
    config_path: str | Path,
    telemetry_path: str | Path | None = None,
    video_path: str | Path | None = None,
) -> list[TelemetryRecord]:
    """Load (.srt/.csv/.json) or synthesize frame-aligned telemetry and save to outputs/.

    Args:
        config_path: Path to config.yaml.
        telemetry_path: Optional override telemetry path.
        video_path: Optional override video path for frame count/FPS alignment.

    Returns:
        List of frame-aligned TelemetryRecord objects.
    """
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    vid = Path(video_path).resolve() if video_path else (base_dir / cfg["paths"]["uav_video"]).resolve()
    total_frames, fps = _probe_video_meta(vid)

    telem = Path(telemetry_path).resolve() if telemetry_path else (base_dir / cfg["paths"]["uav_telemetry"]).resolve()

    if telem.exists():
        ext = telem.suffix.lower()
        if ext == ".srt":
            raw_records = parse_dji_srt(telem, fps=fps)
        elif ext == ".csv":
            raw_records = parse_telemetry_csv(telem, fps=fps)
        elif ext == ".json":
            raw_records = parse_telemetry_json(telem, fps=fps)
        else:
            raise ValueError(f"Unsupported telemetry extension '{ext}'. Use .srt, .csv, or .json.")
        aligned = align_telemetry_to_frames(raw_records, total_frames=total_frames, fps=fps)
    else:
        bounds = tuple(float(x) for x in cfg["aoi"]["bounds_4326"])
        logger.warning(
            "Telemetry file not found (%s); generating synthetic flight telemetry (%d frames @ %.1f FPS).",
            telem,
            total_frames,
            fps,
        )
        aligned = generate_synthetic_telemetry(
            aoi_bounds_4326=(bounds[0], bounds[1], bounds[2], bounds[3]),
            total_frames=total_frames,
            fps=fps,
            save_srt_path=out_dir / "synthetic_uav_telemetry.srt",
        )

    out_json = out_dir / "telemetry_frames.json"
    out_json.write_text(
        json.dumps([r.to_dict() for r in aligned], indent=2),
        encoding="utf-8",
    )
    out_csv = out_dir / "telemetry_frames.csv"
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(aligned[0].to_dict().keys()))
        writer.writeheader()
        for rec in aligned:
            writer.writerow(rec.to_dict())

    logger.info("Saved %d frame-aligned telemetry records -> %s", len(aligned), out_json)
    return aligned


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Parse or synthesize per-frame UAV telemetry.")
    parser.add_argument("--config", type=str, default="config.yaml", help="Path to config.yaml")
    parser.add_argument("--telemetry", type=str, default=None, help="Optional .srt/.csv/.json path")
    parser.add_argument("--video", type=str, default=None, help="Optional UAV video path")
    args = parser.parse_args()
    load_or_generate_telemetry(args.config, telemetry_path=args.telemetry, video_path=args.video)
