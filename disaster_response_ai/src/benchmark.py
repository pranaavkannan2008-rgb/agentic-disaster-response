"""
Module 2B: Edge Inference Benchmark (benchmark.py)

Benchmarks UAV object detection runtime performance across:
- PyTorch (.pt)
- ONNX Runtime (.onnx)
- TensorRT (.engine, when CUDA + TensorRT are available)

Reports FPS, mean/P50/P95 latency (ms), process RSS memory (MB), and GPU VRAM
usage (MB). Writes JSON and CSV tables to `outputs/` for `evaluate.py` and the
Streamlit dashboard.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import os
import resource
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import torch

from src.data_ingest import load_config, setup_logging

logger = logging.getLogger("disaster_ai.benchmark")


def _get_process_rss_mb() -> float:
    """Return current process resident memory in megabytes."""
    try:
        import psutil  # Optional dependency

        return float(psutil.Process(os.getpid()).memory_info().rss / (1024.0 * 1024.0))
    except ImportError:
        # ru_maxrss is in kilobytes on Linux
        return float(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0)


def _load_sample_frames(
    video_path: Path | None,
    img_size: int,
    num_frames: int,
) -> list[np.ndarray]:
    """Load frames from UAV video or generate synthetic frames for repeatable benchmarking."""
    frames: list[np.ndarray] = []
    if video_path is not None and video_path.exists():
        cap = cv2.VideoCapture(str(video_path))
        while cap.isOpened() and len(frames) < num_frames:
            ok, frame = cap.read()
            if not ok:
                break
            frames.append(frame)
        cap.release()

    if not frames:
        rng = np.random.default_rng(42)
        base_frame = rng.integers(30, 220, size=(img_size, img_size, 3), dtype=np.uint8)
        frames = [base_frame]

    # Cycle frames to reach requested iteration count
    return [frames[i % len(frames)] for i in range(num_frames)]


def _benchmark_ultralytics_artifact(
    backend_name: str,
    artifact_path: Path,
    frames: list[np.ndarray],
    img_size: int,
    warmup: int = 3,
) -> dict[str, Any]:
    """Run timed inference benchmark for a single YOLO model artifact."""
    if not artifact_path.exists():
        return {
            "backend": backend_name,
            "artifact": str(artifact_path),
            "status": "unavailable",
            "reason": f"Artifact not found: {artifact_path.name}",
            "fps": None,
            "mean_latency_ms": None,
            "p50_latency_ms": None,
            "p95_latency_ms": None,
            "rss_memory_mb": None,
            "gpu_vram_mb": None,
        }

    if backend_name == "tensorrt" and not torch.cuda.is_available():
        return {
            "backend": backend_name,
            "artifact": str(artifact_path),
            "status": "unavailable",
            "reason": "CUDA GPU not available on host for TensorRT execution.",
            "fps": None,
            "mean_latency_ms": None,
            "p50_latency_ms": None,
            "p95_latency_ms": None,
            "rss_memory_mb": None,
            "gpu_vram_mb": None,
        }

    try:
        from ultralytics import YOLO

        model = YOLO(str(artifact_path), task="detect")
        device = "cuda:0" if torch.cuda.is_available() else "cpu"

        if torch.cuda.is_available():
            torch.cuda.reset_peak_memory_stats()

        # Warmup pass
        for i in range(min(warmup, len(frames))):
            model.predict(source=frames[i], imgsz=img_size, device=device, verbose=False)

        if torch.cuda.is_available():
            torch.cuda.synchronize()

        latencies_ms: list[float] = []
        for frame in frames:
            t0 = time.perf_counter()
            model.predict(source=frame, imgsz=img_size, device=device, verbose=False)
            if torch.cuda.is_available():
                torch.cuda.synchronize()
            latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        lat_arr = np.asarray(latencies_ms, dtype=np.float64)
        mean_ms = float(np.mean(lat_arr))
        fps = 1000.0 / mean_ms if mean_ms > 0 else 0.0
        vram_mb = (
            float(torch.cuda.max_memory_allocated() / (1024.0 * 1024.0))
            if torch.cuda.is_available()
            else 0.0
        )

        return {
            "backend": backend_name,
            "artifact": str(artifact_path),
            "device": device,
            "status": "ok",
            "reason": "",
            "iterations": len(frames),
            "img_size": img_size,
            "fps": round(fps, 2),
            "mean_latency_ms": round(mean_ms, 2),
            "p50_latency_ms": round(float(np.percentile(lat_arr, 50)), 2),
            "p95_latency_ms": round(float(np.percentile(lat_arr, 95)), 2),
            "rss_memory_mb": round(_get_process_rss_mb(), 1),
            "gpu_vram_mb": round(vram_mb, 1),
        }
    except Exception as exc:
        logger.warning("Benchmark failed for %s (%s): %s", backend_name, artifact_path, exc)
        return {
            "backend": backend_name,
            "artifact": str(artifact_path),
            "status": "error",
            "reason": str(exc),
            "fps": None,
            "mean_latency_ms": None,
            "p50_latency_ms": None,
            "p95_latency_ms": None,
            "rss_memory_mb": round(_get_process_rss_mb(), 1),
            "gpu_vram_mb": None,
        }


def run_benchmark(
    config_path: str | Path,
    iterations: int = 20,
    img_size: int | None = None,
) -> list[dict[str, Any]]:
    """Run edge runtime benchmark for PyTorch, ONNX, and TensorRT backends.

    Args:
        config_path: Path to config.yaml.
        iterations: Number of timed frames per backend.
        img_size: Override square inference size.

    Returns:
        List of benchmark result dictionaries (one per backend).
    """
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    eff_imgsz = int(img_size or cfg["detection"].get("img_size", 640))
    video_path = (base_dir / cfg["paths"]["uav_video"]).resolve()
    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    frames = _load_sample_frames(video_path, eff_imgsz, iterations)

    pt_path = (base_dir / cfg["paths"]["yolo_weights"]).resolve()
    if not pt_path.exists() and Path("yolov8n.pt").exists():
        pt_path = Path("yolov8n.pt").resolve()

    artifacts = [
        ("pytorch", pt_path),
        ("onnx", (base_dir / cfg["paths"]["yolo_onnx"]).resolve()),
        ("tensorrt", (base_dir / cfg["paths"]["yolo_trt"]).resolve()),
    ]

    results = [
        _benchmark_ultralytics_artifact(name, path, frames, eff_imgsz)
        for name, path in artifacts
    ]

    json_path = out_dir / "edge_benchmark.json"
    json_path.write_text(json.dumps({"img_size": eff_imgsz, "results": results}, indent=2), encoding="utf-8")

    csv_path = out_dir / "edge_benchmark.csv"
    fieldnames = [
        "backend",
        "status",
        "device",
        "img_size",
        "fps",
        "mean_latency_ms",
        "p50_latency_ms",
        "p95_latency_ms",
        "rss_memory_mb",
        "gpu_vram_mb",
        "reason",
    ]
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(results)

    logger.info("Edge benchmark saved -> %s & %s", json_path, csv_path)
    return results


def format_benchmark_table(results: list[dict[str, Any]]) -> str:
    """Format benchmark rows into a human-readable ASCII summary table."""
    header = f"{'Backend':<10} | {'Status':<11} | {'FPS':>7} | {'Mean(ms)':>8} | {'P95(ms)':>8} | {'RSS(MB)':>8} | {'VRAM(MB)':>8}"
    sep = "-" * len(header)
    lines = [header, sep]
    for r in results:
        fps_s = f"{r['fps']:.2f}" if r.get("fps") is not None else "N/A"
        mean_s = f"{r['mean_latency_ms']:.2f}" if r.get("mean_latency_ms") is not None else "N/A"
        p95_s = f"{r['p95_latency_ms']:.2f}" if r.get("p95_latency_ms") is not None else "N/A"
        rss_s = f"{r['rss_memory_mb']:.1f}" if r.get("rss_memory_mb") is not None else "N/A"
        vram_s = f"{r['gpu_vram_mb']:.1f}" if r.get("gpu_vram_mb") is not None else "N/A"
        lines.append(
            f"{r['backend']:<10} | {r['status']:<11} | {fps_s:>7} | {mean_s:>8} | {p95_s:>8} | {rss_s:>8} | {vram_s:>8}"
        )
    return "\n".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Benchmark PyTorch vs ONNX vs TensorRT edge inference.")
    parser.add_argument("--config", type=str, default="config.yaml", help="Path to config.yaml")
    parser.add_argument("--iterations", type=int, default=20, help="Frames per backend")
    parser.add_argument("--imgsz", type=int, default=None, help="Override inference resolution")
    args = parser.parse_args()
    rows = run_benchmark(args.config, iterations=args.iterations, img_size=args.imgsz)
    print(format_benchmark_table(rows))
