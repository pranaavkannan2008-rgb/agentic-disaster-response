"""
Module 11: Quantitative System Evaluation & Diagnostics (evaluate.py)

Computes and visualizes all required quantitative metrics:
(a) Georeferencing accuracy from `ground_control_points.csv`:
    mean error, median, RMSE, and CEP90 in metres, plus `georef_error_plot.png`
    with an explicit 10 m target pass/fail threshold line.
(b) Object detection Precision, Recall, and mAP@0.50.
(c) Building damage classification per-class F1 and 4x4 confusion matrix.
(d) Edge inference benchmark summary table (PyTorch vs ONNX vs TensorRT).

Writes `outputs/evaluation_report.json` and `outputs/evaluation_report.md`.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
from pathlib import Path
from typing import Any

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pyproj

from src.benchmark import format_benchmark_table, run_benchmark
from src.data_ingest import load_config, setup_logging
from src.georef import build_camera_intrinsics, georeference_pixel
from src.sat_damage import DAMAGE_CLASSES

logger = logging.getLogger("disaster_ai.evaluate")


# ---------------------------------------------------------------------------
# (a) Georeferencing Accuracy Evaluation (<= 10 m Target)
# ---------------------------------------------------------------------------


def evaluate_georef_gcps(
    gcp_csv_path: Path,
    camera_cfg: dict[str, Any],
    target_mean_error_m: float = 10.0,
    plot_out_path: Path | None = None,
) -> dict[str, Any]:
    """Evaluate pixel-to-ground georeferencing accuracy against survey GCPs."""
    if not gcp_csv_path.exists():
        return {
            "status": "missing_gcp_file",
            "gcp_count": 0,
            "mean_error_m": None,
            "median_error_m": None,
            "rmse_m": None,
            "cep90_m": None,
            "target_m": target_mean_error_m,
            "passed": False,
        }

    K, dist = build_camera_intrinsics(camera_cfg)
    geod = pyproj.Geod(ellps="WGS84")

    rows_eval: list[dict[str, Any]] = []
    with gcp_csv_path.open("r", encoding="utf-8") as f:
        for idx, row in enumerate(csv.DictReader(f), start=1):
            gcp_id = row.get("gcp_id") or f"GCP-{idx:02d}"
            true_lat = float(row["true_lat"])
            true_lon = float(row["true_lon"])

            if row.get("pred_lat") and row.get("pred_lon"):
                pred_lat = float(row["pred_lat"])
                pred_lon = float(row["pred_lon"])
            else:
                res = georeference_pixel(
                    u=float(row["pixel_u"]),
                    v=float(row["pixel_v"]),
                    uav_lat=float(row["uav_lat"]),
                    uav_lon=float(row["uav_lon"]),
                    altitude_agl_m=float(row["altitude_agl_m"]),
                    yaw_deg=float(row["yaw_deg"]),
                    pitch_deg=float(row["pitch_deg"]),
                    roll_deg=float(row.get("roll_deg", 0.0)),
                    K=K,
                    dist_coeffs=dist,
                )
                pred_lat = res["lat"]
                pred_lon = res["lon"]

            _, _, err_m = geod.inv(true_lon, true_lat, pred_lon, pred_lat)
            rows_eval.append(
                {
                    "gcp_id": gcp_id,
                    "true_lat": true_lat,
                    "true_lon": true_lon,
                    "pred_lat": pred_lat,
                    "pred_lon": pred_lon,
                    "error_m": round(float(err_m), 3),
                }
            )

    if not rows_eval:
        return {"status": "empty_gcp_file", "gcp_count": 0, "passed": False}

    errs = np.asarray([r["error_m"] for r in rows_eval], dtype=np.float64)
    mean_err = float(np.mean(errs))
    median_err = float(np.median(errs))
    rmse_err = float(np.sqrt(np.mean(errs ** 2)))
    cep90_err = float(np.percentile(errs, 90))
    max_err = float(np.max(errs))
    passed = mean_err <= float(target_mean_error_m)

    if plot_out_path is not None:
        plot_out_path.parent.mkdir(parents=True, exist_ok=True)
        fig, ax = plt.subplots(figsize=(8.5, 4.4), dpi=130)
        labels = [r["gcp_id"] for r in rows_eval]
        colors = ["#22c55e" if e <= target_mean_error_m else "#ef4444" for e in errs]
        ax.bar(labels, errs, color=colors, edgecolor="#0f172a", linewidth=0.7, alpha=0.9)
        ax.axhline(
            target_mean_error_m,
            color="#ef4444",
            linestyle="--",
            linewidth=2.0,
            label=f"Target Threshold ({target_mean_error_m:.1f} m)",
        )
        ax.axhline(
            mean_err,
            color="#38bdf8",
            linestyle="-.",
            linewidth=1.8,
            label=f"Mean Error ({mean_err:.2f} m)",
        )
        status_txt = "PASS" if passed else "FAIL"
        ax.set_title(
            f"UAV Georeferencing Error vs Ground Control Points [{status_txt}]",
            fontsize=12,
            fontweight="bold",
        )
        ax.set_ylabel("Horizontal Positional Error (m)")
        ax.set_xlabel("Ground Control Point ID")
        ax.set_ylim(0, max(target_mean_error_m * 1.25, max_err * 1.2))
        ax.grid(axis="y", linestyle=":", alpha=0.5)
        ax.legend(loc="upper right")
        summary_box = (
            f"Mean:   {mean_err:.2f} m\n"
            f"Median: {median_err:.2f} m\n"
            f"RMSE:   {rmse_err:.2f} m\n"
            f"CEP90:  {cep90_err:.2f} m"
        )
        ax.text(
            0.02,
            0.95,
            summary_box,
            transform=ax.transAxes,
            verticalalignment="top",
            fontsize=9,
            bbox={"boxstyle": "round", "facecolor": "#f8fafc", "edgecolor": "#94a3b8"},
        )
        plt.xticks(rotation=25, ha="right")
        plt.tight_layout()
        fig.savefig(plot_out_path)
        plt.close(fig)

    return {
        "status": "evaluated",
        "gcp_count": len(rows_eval),
        "mean_error_m": round(mean_err, 3),
        "median_error_m": round(median_err, 3),
        "rmse_m": round(rmse_err, 3),
        "cep90_m": round(cep90_err, 3),
        "max_error_m": round(max_err, 3),
        "target_m": float(target_mean_error_m),
        "passed": bool(passed),
        "plot_path": str(plot_out_path) if plot_out_path else None,
        "per_gcp": rows_eval,
    }


# ---------------------------------------------------------------------------
# (b) Object Detection Precision, Recall & mAP@0.50
# ---------------------------------------------------------------------------


def _bbox_iou(a: list[float], b: list[float]) -> float:
    x1 = max(a[0], b[0])
    y1 = max(a[1], b[1])
    x2 = min(a[2], b[2])
    y2 = min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    area_b = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    return inter / max(1e-6, area_a + area_b - inter)


def evaluate_detections(
    predictions: list[dict[str, Any]],
    ground_truths: list[dict[str, Any]],
    iou_threshold: float = 0.50,
    classes: tuple[str, ...] = ("person", "vehicle", "building"),
) -> dict[str, Any]:
    """Compute per-class Precision, Recall, AP@0.50, and overall mAP@0.50."""
    per_class: dict[str, dict[str, float | int]] = {}
    aps: list[float] = []
    tot_tp, tot_fp, tot_fn = 0, 0, 0

    for cls_name in classes:
        cls_preds = sorted(
            [p for p in predictions if str(p.get("class_name", p.get("class"))) == cls_name],
            key=lambda x: float(x.get("confidence", 0.0)),
            reverse=True,
        )
        cls_gts = [g for g in ground_truths if str(g.get("class_name", g.get("class"))) == cls_name]
        matched_gt: set[int] = set()

        tp_flags = np.zeros(len(cls_preds), dtype=np.float64)
        fp_flags = np.zeros(len(cls_preds), dtype=np.float64)

        for i, pred in enumerate(cls_preds):
            best_iou = 0.0
            best_gi = -1
            for gi, gt in enumerate(cls_gts):
                if gi in matched_gt:
                    continue
                if int(pred.get("frame", 0)) != int(gt.get("frame", 0)):
                    continue
                iou = _bbox_iou(pred["bbox_xyxy"], gt["bbox_xyxy"])
                if iou >= iou_threshold and iou > best_iou:
                    best_iou = iou
                    best_gi = gi
            if best_gi >= 0:
                matched_gt.add(best_gi)
                tp_flags[i] = 1.0
            else:
                fp_flags[i] = 1.0

        tp_sum = int(np.sum(tp_flags))
        fp_sum = int(np.sum(fp_flags))
        fn_sum = max(0, len(cls_gts) - tp_sum)
        tot_tp += tp_sum
        tot_fp += fp_sum
        tot_fn += fn_sum

        precision = tp_sum / max(1, tp_sum + fp_sum)
        recall = tp_sum / max(1, len(cls_gts))

        # 11-point / all-point interpolated AP
        if len(cls_gts) > 0 and len(cls_preds) > 0:
            cum_tp = np.cumsum(tp_flags)
            cum_fp = np.cumsum(fp_flags)
            recalls = cum_tp / len(cls_gts)
            precisions = cum_tp / np.maximum(1.0, cum_tp + cum_fp)
            mrec = np.concatenate(([0.0], recalls, [1.0]))
            mpre = np.concatenate(([0.0], precisions, [0.0]))
            for k in range(len(mpre) - 1, 0, -1):
                mpre[k - 1] = max(mpre[k - 1], mpre[k])
            idx = np.where(mrec[1:] != mrec[:-1])[0]
            ap = float(np.sum((mrec[idx + 1] - mrec[idx]) * mpre[idx + 1]))
        else:
            ap = 0.0

        if len(cls_gts) > 0:
            aps.append(ap)
        per_class[cls_name] = {
            "gt_count": len(cls_gts),
            "pred_count": len(cls_preds),
            "tp": tp_sum,
            "fp": fp_sum,
            "fn": fn_sum,
            "precision": round(precision, 4),
            "recall": round(recall, 4),
            "ap50": round(ap, 4),
        }

    overall_p = tot_tp / max(1, tot_tp + tot_fp)
    overall_r = tot_tp / max(1, tot_tp + tot_fn)
    map50 = float(np.mean(aps)) if aps else 0.0
    return {
        "iou_threshold": iou_threshold,
        "precision": round(overall_p, 4),
        "recall": round(overall_r, 4),
        "mAP50": round(map50, 4),
        "per_class": per_class,
    }


# ---------------------------------------------------------------------------
# (c) Damage Classification Per-Class F1 & Confusion Matrix
# ---------------------------------------------------------------------------


def evaluate_damage_classification(
    y_true: list[str],
    y_pred: list[str],
    labels: list[str] | None = None,
    plot_out_path: Path | None = None,
) -> dict[str, Any]:
    """Compute per-class Precision/Recall/F1, macro F1, and confusion matrix."""
    cls_labels = labels or list(DAMAGE_CLASSES)
    n = len(cls_labels)
    idx_map = {c: i for i, c in enumerate(cls_labels)}
    cm = np.zeros((n, n), dtype=int)

    for t, p in zip(y_true, y_pred):
        if t in idx_map and p in idx_map:
            cm[idx_map[t], idx_map[p]] += 1

    per_class: dict[str, dict[str, float | int]] = {}
    f1s: list[float] = []
    for i, lbl in enumerate(cls_labels):
        tp = int(cm[i, i])
        fp = int(np.sum(cm[:, i]) - tp)
        fn = int(np.sum(cm[i, :]) - tp)
        prec = tp / max(1, tp + fp)
        rec = tp / max(1, tp + fn)
        f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
        support = int(np.sum(cm[i, :]))
        if support > 0:
            f1s.append(f1)
        per_class[lbl] = {
            "support": support,
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
        }

    total = int(np.sum(cm))
    acc = float(np.trace(cm) / max(1, total))
    macro_f1 = float(np.mean(f1s)) if f1s else 0.0

    if plot_out_path is not None and total > 0:
        plot_out_path.parent.mkdir(parents=True, exist_ok=True)
        fig, ax = plt.subplots(figsize=(5.6, 4.8), dpi=130)
        im = ax.imshow(cm, cmap="Blues")
        ax.set_xticks(range(n))
        ax.set_yticks(range(n))
        ax.set_xticklabels(cls_labels, rotation=25, ha="right")
        ax.set_yticklabels(cls_labels)
        ax.set_xlabel("Predicted Damage Class")
        ax.set_ylabel("Ground Truth Class")
        ax.set_title(f"Building Damage Confusion Matrix (Macro F1={macro_f1:.3f})")
        for r in range(n):
            for c in range(n):
                ax.text(c, r, str(cm[r, c]), ha="center", va="center", color="white" if cm[r, c] > cm.max() * 0.5 else "black")
        fig.colorbar(im, ax=ax, fraction=0.046, pad=0.04)
        plt.tight_layout()
        fig.savefig(plot_out_path)
        plt.close(fig)

    return {
        "total_samples": total,
        "accuracy": round(acc, 4),
        "macro_f1": round(macro_f1, 4),
        "labels": cls_labels,
        "confusion_matrix": cm.tolist(),
        "per_class": per_class,
        "plot_path": str(plot_out_path) if (plot_out_path and total > 0) else None,
    }


def run_evaluation(config_path: str | Path, skip_benchmark: bool = False) -> dict[str, Any]:
    """Run all 4 evaluation suites and write evaluation_report.{json,md}."""
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)
    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    # (a) Georeferencing GCP evaluation
    gcp_csv = (base_dir / cfg["paths"]["gcp_csv"]).resolve()
    georef_eval = evaluate_georef_gcps(
        gcp_csv_path=gcp_csv,
        camera_cfg=cfg["camera"],
        target_mean_error_m=float(cfg["georef"].get("target_mean_error_m", 10.0)),
        plot_out_path=out_dir / "georef_error_plot.png",
    )

    # (b) Detection evaluation (uses sample_data/det_ground_truth.json if present)
    raw_det_path = out_dir / "uav_detections_raw.json"
    preds = json.loads(raw_det_path.read_text(encoding="utf-8")).get("detections", []) if raw_det_path.exists() else []
    det_gt_path = base_dir / "sample_data" / "det_ground_truth.json"
    if det_gt_path.exists():
        gts = json.loads(det_gt_path.read_text(encoding="utf-8"))
        det_eval = {"status": "evaluated_against_gt", **evaluate_detections(preds, gts)}
    else:
        counts_by_cls: dict[str, int] = {}
        for p in preds:
            c = str(p.get("class_name", "unknown"))
            counts_by_cls[c] = counts_by_cls.get(c, 0) + 1
        det_eval = {
            "status": "no_gt_file_summary_only",
            "note": "Place labeled frame annotations at sample_data/det_ground_truth.json for mAP@0.50.",
            "total_raw_detections": len(preds),
            "by_class": counts_by_cls,
        }

    # (c) Damage classification evaluation (uses sample_data/damage_ground_truth.csv if present)
    dmg_gt_csv = base_dir / "sample_data" / "damage_ground_truth.csv"
    sat_bld_path = out_dir / "buildings_assessed_4326.geojson"
    if dmg_gt_csv.exists() and sat_bld_path.exists():
        import geopandas as gpd

        bld_gdf = gpd.read_file(sat_bld_path)
        pred_map = dict(zip(bld_gdf["building_id"].astype(str), bld_gdf["damage_class"].astype(str)))
        y_true, y_pred = [], []
        with dmg_gt_csv.open("r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                bid = str(row["building_id"])
                if bid in pred_map:
                    y_true.append(str(row["true_damage_class"]).strip())
                    y_pred.append(pred_map[bid])
        dmg_eval = {
            "status": "evaluated_against_gt",
            **evaluate_damage_classification(y_true, y_pred, plot_out_path=out_dir / "damage_confusion_matrix.png"),
        }
    else:
        hz_sum = json.loads((out_dir / "hazard_assessment_summary.json").read_text(encoding="utf-8")) if (out_dir / "hazard_assessment_summary.json").exists() else {}
        dmg_eval = {
            "status": "no_gt_file_distribution_only",
            "note": "Place labeled building damage CSV at sample_data/damage_ground_truth.csv for per-class F1 & confusion matrix.",
            "predicted_distribution": hz_sum.get("buildings", {}).get("by_damage_class", {}),
        }

    # (d) Edge benchmark table
    bench_path = out_dir / "edge_benchmark.json"
    if bench_path.exists():
        bench_rows = json.loads(bench_path.read_text(encoding="utf-8")).get("results", [])
    elif not skip_benchmark:
        bench_rows = run_benchmark(cfg_file, iterations=12)
    else:
        bench_rows = []

    report = {
        "georeferencing": georef_eval,
        "detection": det_eval,
        "damage_classification": dmg_eval,
        "edge_benchmark": bench_rows,
    }
    (out_dir / "evaluation_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    md_lines = [
        "# Evaluation Report",
        "",
        "## (a) Georeferencing Accuracy (Target: Mean Error <= 10.0 m)",
        f"- **Status**: `{georef_eval.get('status')}` | **Result**: **{'PASS' if georef_eval.get('passed') else 'FAIL'}**",
        f"- **Mean Error**: {georef_eval.get('mean_error_m')} m | **Median**: {georef_eval.get('median_error_m')} m | "
        f"**RMSE**: {georef_eval.get('rmse_m')} m | **CEP90**: {georef_eval.get('cep90_m')} m",
        "",
        "## (b) UAV Object Detection",
        f"- `{json.dumps(det_eval)}`",
        "",
        "## (c) Building Damage Classification",
        f"- `{json.dumps(dmg_eval)}`",
        "",
        "## (d) Edge Inference Benchmark",
        "```text",
        format_benchmark_table(bench_rows) if bench_rows else "No benchmark results recorded.",
        "```",
    ]
    (out_dir / "evaluation_report.md").write_text("\n".join(md_lines), encoding="utf-8")
    logger.info(
        "Evaluation complete | Georef mean=%.2fm (PASS=%s)",
        georef_eval.get("mean_error_m") or -1.0,
        georef_eval.get("passed"),
    )
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Evaluate georef, detection, damage F1 & edge benchmarks.")
    parser.add_argument("--config", type=str, default="config.yaml")
    parser.add_argument("--skip-benchmark", action="store_true")
    args = parser.parse_args()
    run_evaluation(args.config, skip_benchmark=args.skip_benchmark)
