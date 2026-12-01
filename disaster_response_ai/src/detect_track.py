"""
Module 2A: Edge-Optimised UAV Object Detection & ByteTrack Tracking (detect_track.py)

Detects and tracks `person`, `vehicle`, and `building` classes in UAV video using
Ultralytics YOLOv8-nano (PyTorch / ONNX / TensorRT) with built-in ByteTrack for
persistent track IDs. Includes frame skipping, configurable inference resolution,
model export helpers (ONNX / TensorRT), and an annotated video writer.

If fine-tuned aerial weights (`models/yolov8n_aerial.pt`) are absent, falls back
to `yolov8n.pt` (COCO) or an offline morphological/color contour fallback when
running completely airgapped without cached weights.
"""

from __future__ import annotations

import argparse
import json
import logging
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from src.data_ingest import load_config, setup_logging

logger = logging.getLogger("disaster_ai.detect_track")

CLASS_COLORS_BGR: dict[str, tuple[int, int, int]] = {
    "person": (0, 215, 255),    # Amber-Gold
    "vehicle": (255, 191, 0),   # Deep Sky / Cyan-Blue
    "building": (80, 127, 255), # Coral-Orange
}


class SimpleCentroidTracker:
    """Lightweight offline IoU + centroid tracker fallback when ByteTrack is unavailable."""

    def __init__(self, max_lost: int = 12, iou_thresh: float = 0.25) -> None:
        self._next_id = 1
        self._tracks: dict[int, dict[str, Any]] = {}
        self._max_lost = max_lost
        self._iou_thresh = iou_thresh

    @staticmethod
    def _iou(box_a: list[float], box_b: list[float]) -> float:
        x1 = max(box_a[0], box_b[0])
        y1 = max(box_a[1], box_b[1])
        x2 = min(box_a[2], box_b[2])
        y2 = min(box_a[3], box_b[3])
        inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
        if inter <= 0.0:
            return 0.0
        area_a = max(0.0, box_a[2] - box_a[0]) * max(0.0, box_a[3] - box_a[1])
        area_b = max(0.0, box_b[2] - box_b[0]) * max(0.0, box_b[3] - box_b[1])
        return inter / max(1e-6, area_a + area_b - inter)

    def update(self, detections: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Assign persistent track_id values to a frame's detections."""
        used_tracks: set[int] = set()
        for det in detections:
            best_tid = None
            best_iou = self._iou_thresh
            for tid, tinfo in self._tracks.items():
                if tid in used_tracks or tinfo["class_name"] != det["class_name"]:
                    continue
                score = self._iou(det["bbox_xyxy"], tinfo["bbox_xyxy"])
                if score > best_iou:
                    best_iou = score
                    best_tid = tid

            if best_tid is None:
                best_tid = self._next_id
                self._next_id += 1

            used_tracks.add(best_tid)
            det["track_id"] = int(best_tid)
            self._tracks[best_tid] = {
                "bbox_xyxy": det["bbox_xyxy"],
                "class_name": det["class_name"],
                "lost": 0,
            }

        stale = []
        for tid, tinfo in self._tracks.items():
            if tid not in used_tracks:
                tinfo["lost"] += 1
                if tinfo["lost"] > self._max_lost:
                    stale.append(tid)
        for tid in stale:
            del self._tracks[tid]

        return detections


def resolve_model_path(
    cfg: dict[str, Any],
    base_dir: Path,
    backend: str,
) -> Path | None:
    """Resolve the model artifact path for the requested inference backend."""
    paths = cfg["paths"]
    backend_norm = backend.lower().strip()
    key_map = {
        "pytorch": "yolo_weights",
        "onnx": "yolo_onnx",
        "tensorrt": "yolo_trt",
    }
    if backend_norm not in key_map:
        raise ValueError(f"Unsupported backend '{backend}'. Choose pytorch, onnx, or tensorrt.")

    raw = paths.get(key_map[backend_norm])
    candidate = (base_dir / raw).resolve() if raw else None
    if candidate and candidate.exists():
        return candidate

    # If ONNX/TRT requested but missing, check if PyTorch weights exist to fall back cleanly
    pt_raw = paths.get("yolo_weights")
    pt_candidate = (base_dir / pt_raw).resolve() if pt_raw else None
    if pt_candidate and pt_candidate.exists():
        logger.warning(
            "Requested %s artifact (%s) not found; falling back to PyTorch weights %s.",
            backend_norm,
            candidate,
            pt_candidate,
        )
        return pt_candidate

    logger.warning(
        "Fine-tuned aerial weights not found at %s. Place VisDrone/aerial-tuned weights at "
        "'models/yolov8n_aerial.pt' (or export to .onnx/.engine). Attempting standard yolov8n.pt.",
        candidate,
    )
    return None


def export_yolo_model(
    weights_path: str | Path,
    export_format: str = "onnx",
    img_size: int = 640,
    half: bool = False,
) -> Path:
    """Export a PyTorch YOLO model to ONNX or TensorRT engine for edge deployment.

    Args:
        weights_path: Path to source .pt weights.
        export_format: Target format ('onnx' or 'engine').
        img_size: Square inference resolution.
        half: Enable FP16 quantization (recommended for Jetson TensorRT).

    Returns:
        Path to exported model artifact.
    """
    from ultralytics import YOLO

    src = Path(weights_path)
    if not src.exists():
        raise FileNotFoundError(f"Cannot export; weights file not found: {src}")

    model = YOLO(str(src))
    exported = model.export(format=export_format, imgsz=img_size, half=half, simplify=True)
    exported_path = Path(str(exported))
    logger.info("Exported YOLO model to %s", exported_path)
    return exported_path


def _load_yolo_model(
    model_path: Path | None,
) -> tuple[Any | None, str]:
    """Load Ultralytics YOLO model if weights are available, else return None for CV fallback."""
    try:
        from ultralytics import YOLO

        if model_path is not None and model_path.exists():
            return YOLO(str(model_path), task="detect"), str(model_path.name)

        # Try local yolov8n.pt in current directory or models/ before network
        for fallback in (Path("models/yolov8n.pt"), Path("yolov8n.pt")):
            if fallback.exists():
                return YOLO(str(fallback), task="detect"), fallback.name

        # Attempt Ultralytics hub load (works if online; fails gracefully if offline)
        model = YOLO("yolov8n.pt", task="detect")
        return model, "yolov8n.pt"
    except Exception as exc:
        logger.warning(
            "Ultralytics YOLO unavailable/offline without local weights (%s). "
            "Using deterministic OpenCV aerial blob fallback.",
            exc,
        )
        return None, "opencv_offline_fallback"


def _cv_fallback_detect(
    frame_bgr: np.ndarray,
    conf_threshold: float,
) -> list[dict[str, Any]]:
    """Offline deterministic detector for synthetic/airgapped demos without YOLO weights.

    Detects distinct foreground/roof structures via adaptive edge + color-contrast
    contours and classifies them by aspect ratio and pixel area into person,
    vehicle, or building candidates.
    """
    h, w = frame_bgr.shape[:2]
    hsv = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)

    # Combine saturation peaks (high-vis vests, vehicles, roofs) and local contrast
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blur, 45, 130)
    sat_mask = (hsv[:, :, 1] > 70).astype(np.uint8) * 255
    combined = cv2.bitwise_or(edges, sat_mask)

    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    closed = cv2.morphologyEx(combined, cv2.MORPH_CLOSE, kernel, iterations=2)
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    detections: list[dict[str, Any]] = []
    frame_area = float(h * w)
    for cnt in contours:
        x, y, bw, bh = cv2.boundingRect(cnt)
        area = float(bw * bh)
        if area < 0.00025 * frame_area or area > 0.35 * frame_area:
            continue
        aspect = bw / max(1.0, float(bh))
        if area > 0.012 * frame_area and 0.6 <= aspect <= 2.2:
            cls_name = "building"
            conf = 0.72
        elif area > 0.0018 * frame_area and (aspect > 1.2 or area > 0.004 * frame_area):
            cls_name = "vehicle"
            conf = 0.68
        else:
            cls_name = "person"
            conf = 0.64

        if conf < conf_threshold:
            continue
        x1, y1, x2, y2 = float(x), float(y), float(x + bw), float(y + bh)
        detections.append(
            {
                "class_name": cls_name,
                "raw_class": cls_name,
                "confidence": round(conf, 4),
                "bbox_xyxy": [round(x1, 2), round(y1, 2), round(x2, 2), round(y2, 2)],
                "bottom_center_px": [round(0.5 * (x1 + x2), 2), round(y2, 2)],
            }
        )
    return detections


def _map_class_name(raw_name: str, class_mapping: dict[str, str], target_classes: set[str]) -> str | None:
    """Map model-specific class name (COCO/VisDrone) to canonical system class."""
    key = raw_name.lower().strip()
    mapped = class_mapping.get(key, key)
    return mapped if mapped in target_classes else None


def draw_annotations(
    frame_bgr: np.ndarray,
    detections: list[dict[str, Any]],
    frame_idx: int,
    fps_est: float,
    backend_label: str,
    hazard_type: str,
) -> np.ndarray:
    """Render bounding boxes, track IDs, class labels, confidence, and HUD onto a frame."""
    annotated = frame_bgr.copy()
    for det in detections:
        x1, y1, x2, y2 = [int(round(v)) for v in det["bbox_xyxy"]]
        cls_name = det["class_name"]
        tid = det.get("track_id", -1)
        conf = float(det["confidence"])
        color = CLASS_COLORS_BGR.get(cls_name, (200, 200, 200))

        cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
        # Mark bottom-center georeferencing anchor pixel
        bc_x, bc_y = [int(round(v)) for v in det["bottom_center_px"]]
        cv2.circle(annotated, (bc_x, bc_y), 4, (0, 0, 255), -1)

        label = f"#{tid} {cls_name} {conf:.2f}" if tid >= 0 else f"{cls_name} {conf:.2f}"
        (tw, th), baseline = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        ty = max(th + 6, y1)
        cv2.rectangle(annotated, (x1, ty - th - 6), (x1 + tw + 6, ty + baseline - 2), color, -1)
        cv2.putText(
            annotated,
            label,
            (x1 + 3, ty - 4),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (15, 15, 15),
            1,
            cv2.LINE_AA,
        )

    hud = f"HAZARD: {hazard_type.upper()} | FRAME: {frame_idx} | MODEL: {backend_label} | PROC FPS: {fps_est:.1f} | DETS: {len(detections)}"
    cv2.rectangle(annotated, (8, 8), (min(annotated.shape[1] - 8, 920), 36), (18, 22, 28), -1)
    cv2.putText(
        annotated,
        hud,
        (16, 28),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.55,
        (240, 244, 248),
        1,
        cv2.LINE_AA,
    )
    return annotated


def run_detect_track(
    config_path: str | Path,
    video_path: str | Path | None = None,
    backend: str | None = None,
    img_size: int | None = None,
    frame_skip: int | None = None,
    max_frames: int | None = None,
) -> dict[str, Any]:
    """Run edge-optimised object detection and ByteTrack tracking on UAV video.

    Args:
        config_path: Path to config.yaml.
        video_path: Optional override path to UAV video.
        backend: Optional override ('pytorch', 'onnx', 'tensorrt').
        img_size: Optional override inference resolution (e.g. 640, 416).
        frame_skip: Process every Nth frame (default from config.yaml).
        max_frames: Optional cap on video frames to process (useful for quick tests).

    Returns:
        Summary dictionary with detection records, annotated video path, and runtime stats.
    """
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    det_cfg = cfg["detection"]
    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    src_video = Path(video_path).resolve() if video_path else (base_dir / cfg["paths"]["uav_video"]).resolve()
    if not src_video.exists():
        raise FileNotFoundError(f"UAV video not found: {src_video}")

    eff_backend = (backend or str(det_cfg.get("backend", "pytorch"))).lower()
    eff_imgsz = int(img_size or det_cfg.get("img_size", 640))
    eff_skip = max(1, int(frame_skip or det_cfg.get("frame_skip", 1)))
    conf_thr = float(det_cfg.get("conf_threshold", 0.28))
    iou_thr = float(det_cfg.get("iou_threshold", 0.45))
    tracker_cfg = str(det_cfg.get("tracker_config", "bytetrack.yaml"))
    target_classes = {str(c).lower() for c in det_cfg.get("target_classes", ["person", "vehicle", "building"])}
    class_mapping = {str(k).lower(): str(v).lower() for k, v in det_cfg.get("class_mapping", {}).items()}
    hazard_type = str(cfg["project"]["hazard_type"])

    model_path = resolve_model_path(cfg, base_dir, eff_backend)
    model, model_label = _load_yolo_model(model_path)
    cv_tracker = SimpleCentroidTracker()

    cap = cv2.VideoCapture(str(src_video))
    if not cap.isOpened():
        raise RuntimeError(f"Failed to open UAV video: {src_video}")

    src_fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 1920)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 1080)

    annotated_video_path = out_dir / "uav_annotated.mp4"
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(annotated_video_path), fourcc, src_fps, (width, height))

    all_records: list[dict[str, Any]] = []
    last_frame_dets: list[dict[str, Any]] = []
    frame_idx = 0
    processed_frames = 0
    det_counter = 0
    t_infer_total = 0.0

    logger.info(
        "Starting UAV detection+tracking: video=%s (%dx%d @ %.1f FPS) | backend=%s (%s) | imgsz=%d | frame_skip=%d",
        src_video.name,
        width,
        height,
        src_fps,
        eff_backend,
        model_label,
        eff_imgsz,
        eff_skip,
    )

    try:
        while True:
            ok, frame_bgr = cap.read()
            if not ok:
                break
            if max_frames is not None and frame_idx >= max_frames:
                break

            timestamp_s = frame_idx / src_fps if src_fps > 0 else 0.0

            if frame_idx % eff_skip == 0:
                t0 = time.perf_counter()
                frame_dets: list[dict[str, Any]] = []

                if model is not None:
                    results = model.track(
                        source=frame_bgr,
                        persist=True,
                        tracker=tracker_cfg,
                        imgsz=eff_imgsz,
                        conf=conf_thr,
                        iou=iou_thr,
                        verbose=False,
                    )
                    if results and len(results) > 0 and results[0].boxes is not None:
                        boxes = results[0].boxes
                        names = results[0].names or {}
                        xyxy_arr = boxes.xyxy.cpu().numpy()
                        conf_arr = boxes.conf.cpu().numpy()
                        cls_arr = boxes.cls.cpu().numpy().astype(int)
                        id_arr = (
                            boxes.id.cpu().numpy().astype(int)
                            if boxes.id is not None
                            else np.full(len(xyxy_arr), -1, dtype=int)
                        )

                        for box_coords, score, cls_id, tid in zip(xyxy_arr, conf_arr, cls_arr, id_arr):
                            raw_name = str(names.get(int(cls_id), str(cls_id)))
                            mapped_cls = _map_class_name(raw_name, class_mapping, target_classes)
                            if mapped_cls is None:
                                continue
                            x1, y1, x2, y2 = [float(v) for v in box_coords]
                            frame_dets.append(
                                {
                                    "class_name": mapped_cls,
                                    "raw_class": raw_name,
                                    "confidence": round(float(score), 4),
                                    "track_id": int(tid),
                                    "bbox_xyxy": [round(x1, 2), round(y1, 2), round(x2, 2), round(y2, 2)],
                                    "bottom_center_px": [round(0.5 * (x1 + x2), 2), round(y2, 2)],
                                }
                            )
                else:
                    frame_dets = cv_tracker.update(_cv_fallback_detect(frame_bgr, conf_thr))

                # Assign fallback IDs if ByteTrack returned -1 on single-frame detections
                missing_ids = [d for d in frame_dets if d.get("track_id", -1) < 0]
                if missing_ids:
                    cv_tracker.update(missing_ids)

                dt = time.perf_counter() - t0
                t_infer_total += dt
                processed_frames += 1

                for d in frame_dets:
                    det_counter += 1
                    all_records.append(
                        {
                            "detection_id": f"uav_{det_counter:06d}",
                            "track_id": int(d["track_id"]),
                            "class_name": d["class_name"],
                            "raw_class": d["raw_class"],
                            "confidence": d["confidence"],
                            "bbox_xyxy": d["bbox_xyxy"],
                            "bottom_center_px": d["bottom_center_px"],
                            "frame": int(frame_idx),
                            "timestamp_s": round(float(timestamp_s), 3),
                            "image_width": width,
                            "image_height": height,
                            "source": "uav",
                        }
                    )
                last_frame_dets = frame_dets

            inst_fps = (processed_frames / t_infer_total) if t_infer_total > 0 else 0.0
            annotated = draw_annotations(
                frame_bgr,
                last_frame_dets,
                frame_idx=frame_idx,
                fps_est=inst_fps,
                backend_label=model_label,
                hazard_type=hazard_type,
            )
            writer.write(annotated)
            frame_idx += 1
    finally:
        cap.release()
        writer.release()

    avg_fps = (processed_frames / t_infer_total) if t_infer_total > 0 else 0.0
    avg_latency_ms = (1000.0 * t_infer_total / processed_frames) if processed_frames > 0 else 0.0

    raw_json_path = out_dir / "uav_detections_raw.json"
    output_payload = {
        "video_path": str(src_video),
        "annotated_video_path": str(annotated_video_path),
        "backend": eff_backend,
        "model_artifact": model_label,
        "img_size": eff_imgsz,
        "frame_skip": eff_skip,
        "total_frames_read": frame_idx,
        "processed_frames": processed_frames,
        "inference_fps": round(avg_fps, 2),
        "mean_latency_ms": round(avg_latency_ms, 2),
        "detection_count": len(all_records),
        "unique_track_count": len({r["track_id"] for r in all_records}),
        "detections": all_records,
    }
    raw_json_path.write_text(json.dumps(output_payload, indent=2), encoding="utf-8")
    logger.info(
        "UAV detection complete: %d detections (%d unique tracks) | %.2f FPS (%.1f ms/frame) -> %s",
        len(all_records),
        output_payload["unique_track_count"],
        avg_fps,
        avg_latency_ms,
        annotated_video_path,
    )
    return output_payload


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="UAV YOLO + ByteTrack edge inference.")
    parser.add_argument("--config", type=str, default="config.yaml", help="Path to config.yaml")
    parser.add_argument("--video", type=str, default=None, help="Override UAV video path")
    parser.add_argument("--backend", type=str, default=None, choices=["pytorch", "onnx", "tensorrt"])
    parser.add_argument("--imgsz", type=int, default=None, help="Inference image resolution (e.g. 640, 416)")
    parser.add_argument("--frame-skip", type=int, default=None, help="Process every Nth frame")
    parser.add_argument("--max-frames", type=int, default=None, help="Optional frame limit")
    parser.add_argument("--export-onnx", action="store_true", help="Export PyTorch weights to ONNX before running")
    return parser.parse_args()


if __name__ == "__main__":
    args = _parse_args()
    if args.export_onnx:
        cfg = load_config(args.config)
        export_yolo_model(cfg["paths"]["yolo_weights"], export_format="onnx", img_size=args.imgsz or cfg["detection"]["img_size"])
    run_detect_track(
        config_path=args.config,
        video_path=args.video,
        backend=args.backend,
        img_size=args.imgsz,
        frame_skip=args.frame_skip,
        max_frames=args.max_frames,
    )
