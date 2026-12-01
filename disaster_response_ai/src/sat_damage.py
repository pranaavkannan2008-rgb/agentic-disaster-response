"""
Module 5: Satellite Building Segmentation & Pre/Post Damage Classification (sat_damage.py)

Provides satellite-side deep learning models, training routines, and offline
fallbacks:
1. Building footprint segmentation via `LightweightUNet` (PyTorch) from optical
   imagery, falling back to ingested OSM building footprints when U-Net weights
   (`models/unet_buildings.pt`) or high-res optical imagery are unavailable.
2. Pre/post building damage classification (`no_damage`, `minor`, `major`,
   `destroyed` — xBD taxonomy) via `SiameseDamageNet`, with a lightweight
   radiometric + structural edge-change heuristic fallback when trained weights
   (`models/siamese_damage_xbd.pt`) do not exist.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
from pathlib import Path
from typing import Any

import cv2
import geopandas as gpd
import numpy as np
import rasterio
from rasterio.features import shapes
from rasterio.windows import from_bounds
from shapely.geometry import shape
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, Dataset

from src.data_ingest import load_config, setup_logging

logger = logging.getLogger("disaster_ai.sat_damage")

DAMAGE_CLASSES = ["no_damage", "minor", "major", "destroyed"]
DAMAGE_SEVERITY_SCORE = {
    "no_damage": 0.0,
    "minor": 0.33,
    "major": 0.67,
    "destroyed": 1.0,
}


# ---------------------------------------------------------------------------
# 1. PyTorch Architectures (U-Net & Siamese Damage Classifier)
# ---------------------------------------------------------------------------


class _ConvBlock(nn.Module):
    def __init__(self, in_ch: int, out_ch: int) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(in_ch, out_ch, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU(inplace=True),
            nn.Conv2d(out_ch, out_ch, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU(inplace=True),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


class LightweightUNet(nn.Module):
    """Compact 4-stage U-Net for edge/CPU satellite building footprint segmentation."""

    def __init__(self, in_channels: int = 3, out_channels: int = 1, base_ch: int = 32) -> None:
        super().__init__()
        self.enc1 = _ConvBlock(in_channels, base_ch)
        self.enc2 = _ConvBlock(base_ch, base_ch * 2)
        self.enc3 = _ConvBlock(base_ch * 2, base_ch * 4)
        self.bottleneck = _ConvBlock(base_ch * 4, base_ch * 8)

        self.pool = nn.MaxPool2d(2)
        self.up3 = nn.ConvTranspose2d(base_ch * 8, base_ch * 4, kernel_size=2, stride=2)
        self.dec3 = _ConvBlock(base_ch * 8, base_ch * 4)
        self.up2 = nn.ConvTranspose2d(base_ch * 4, base_ch * 2, kernel_size=2, stride=2)
        self.dec2 = _ConvBlock(base_ch * 4, base_ch * 2)
        self.up1 = nn.ConvTranspose2d(base_ch * 2, base_ch, kernel_size=2, stride=2)
        self.dec1 = _ConvBlock(base_ch * 2, base_ch)
        self.head = nn.Conv2d(base_ch, out_channels, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        e1 = self.enc1(x)
        e2 = self.enc2(self.pool(e1))
        e3 = self.enc3(self.pool(e2))
        b = self.bottleneck(self.pool(e3))

        d3 = self.up3(b)
        d3 = self.dec3(torch.cat([d3, e3], dim=1))
        d2 = self.up2(d3)
        d2 = self.dec2(torch.cat([d2, e2], dim=1))
        d1 = self.up1(d2)
        d1 = self.dec1(torch.cat([d1, e1], dim=1))
        return self.head(d1)


class SiameseDamageNet(nn.Module):
    """Shared-encoder Siamese CNN for pre/post xBD 4-class building damage grading."""

    def __init__(self, in_channels: int = 3, num_classes: int = 4, base_ch: int = 32) -> None:
        super().__init__()
        self.encoder = nn.Sequential(
            _ConvBlock(in_channels, base_ch),
            nn.MaxPool2d(2),
            _ConvBlock(base_ch, base_ch * 2),
            nn.MaxPool2d(2),
            _ConvBlock(base_ch * 2, base_ch * 4),
            nn.AdaptiveAvgPool2d((4, 4)),
        )
        feat_dim = base_ch * 4 * 16
        # Fuse [pre, post, |post - pre|] embeddings
        self.classifier = nn.Sequential(
            nn.Flatten(),
            nn.Linear(feat_dim * 3, 256),
            nn.ReLU(inplace=True),
            nn.Dropout(0.25),
            nn.Linear(256, num_classes),
        )

    def forward(self, pre_img: torch.Tensor, post_img: torch.Tensor) -> torch.Tensor:
        f_pre = self.encoder(pre_img)
        f_post = self.encoder(post_img)
        f_diff = torch.abs(f_post - f_pre)
        fused = torch.cat([f_pre, f_post, f_diff], dim=1)
        return self.classifier(fused)


# ---------------------------------------------------------------------------
# 2. Datasets & Training Pipelines (xBD / SpaceNet-compatible)
# ---------------------------------------------------------------------------


class _SegmentationPairDataset(Dataset):
    """Loads (image, mask) PNG/TIF pairs from `<root>/images` and `<root>/masks`."""

    def __init__(self, root_dir: Path, patch_size: int = 256) -> None:
        self.images = sorted((root_dir / "images").glob("*.*"))
        self.masks_dir = root_dir / "masks"
        self.patch_size = patch_size
        if not self.images:
            raise FileNotFoundError(f"No training images found in {root_dir / 'images'}")

    def __len__(self) -> int:
        return len(self.images)

    def __getitem__(self, idx: int) -> tuple[torch.Tensor, torch.Tensor]:
        img_path = self.images[idx]
        mask_path = self.masks_dir / img_path.name
        img = cv2.imread(str(img_path), cv2.IMREAD_COLOR)
        img = cv2.cvtColor(cv2.resize(img, (self.patch_size, self.patch_size)), cv2.COLOR_BGR2RGB)
        mask = cv2.imread(str(mask_path), cv2.IMREAD_GRAYSCALE)
        mask = cv2.resize(mask, (self.patch_size, self.patch_size), interpolation=cv2.INTER_NEAREST)
        img_t = torch.from_numpy(img.transpose(2, 0, 1)).float() / 255.0
        mask_t = torch.from_numpy((mask > 127).astype(np.float32)).unsqueeze(0)
        return img_t, mask_t


class _DamagePairDataset(Dataset):
    """Loads pre/post building crops from CSV (`pre_path,post_path,label`)."""

    def __init__(self, csv_path: Path, patch_size: int = 64) -> None:
        self.rows: list[tuple[Path, Path, int]] = []
        self.patch_size = patch_size
        base = csv_path.parent
        with csv_path.open("r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                lbl = row["label"].strip().lower()
                cls_idx = DAMAGE_CLASSES.index(lbl) if lbl in DAMAGE_CLASSES else int(lbl)
                self.rows.append((base / row["pre_path"], base / row["post_path"], cls_idx))
        if not self.rows:
            raise ValueError(f"No rows found in damage training CSV: {csv_path}")

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, idx: int) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        pre_p, post_p, cls_idx = self.rows[idx]
        pre = cv2.cvtColor(cv2.resize(cv2.imread(str(pre_p)), (self.patch_size, self.patch_size)), cv2.COLOR_BGR2RGB)
        post = cv2.cvtColor(cv2.resize(cv2.imread(str(post_p)), (self.patch_size, self.patch_size)), cv2.COLOR_BGR2RGB)
        return (
            torch.from_numpy(pre.transpose(2, 0, 1)).float() / 255.0,
            torch.from_numpy(post.transpose(2, 0, 1)).float() / 255.0,
            torch.tensor(cls_idx, dtype=torch.long),
        )


def train_unet(
    data_dir: str | Path,
    weights_out: str | Path,
    epochs: int = 15,
    batch_size: int = 8,
    lr: float = 1e-3,
    patch_size: int = 256,
) -> Path:
    """Train LightweightUNet on building footprint segmentation masks."""
    setup_logging()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ds = _SegmentationPairDataset(Path(data_dir), patch_size=patch_size)
    loader = DataLoader(ds, batch_size=batch_size, shuffle=True)

    model = LightweightUNet().to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    bce = nn.BCEWithLogitsLoss()

    best_loss = float("inf")
    out_path = Path(weights_out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    for epoch in range(1, epochs + 1):
        model.train()
        running = 0.0
        for imgs, masks in loader:
            imgs, masks = imgs.to(device), masks.to(device)
            logits = model(imgs)
            probs = torch.sigmoid(logits)
            dice_loss = 1.0 - (2.0 * (probs * masks).sum() + 1e-5) / (probs.sum() + masks.sum() + 1e-5)
            loss = 0.5 * bce(logits, masks) + 0.5 * dice_loss
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
            running += float(loss.item())

        epoch_loss = running / max(1, len(loader))
        logger.info("[U-Net] Epoch %d/%d | loss=%.4f", epoch, epochs, epoch_loss)
        if epoch_loss < best_loss:
            best_loss = epoch_loss
            torch.save(model.state_dict(), out_path)

    logger.info("Saved best U-Net weights -> %s (loss=%.4f)", out_path, best_loss)
    return out_path


def train_siamese_damage(
    index_csv: str | Path,
    weights_out: str | Path,
    epochs: int = 20,
    batch_size: int = 16,
    lr: float = 1e-3,
    patch_size: int = 64,
) -> Path:
    """Train SiameseDamageNet on pre/post xBD-style building damage crops."""
    setup_logging()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ds = _DamagePairDataset(Path(index_csv), patch_size=patch_size)
    loader = DataLoader(ds, batch_size=batch_size, shuffle=True)

    model = SiameseDamageNet().to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    criterion = nn.CrossEntropyLoss()

    best_loss = float("inf")
    out_path = Path(weights_out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    for epoch in range(1, epochs + 1):
        model.train()
        running = 0.0
        for pre_img, post_img, labels in loader:
            pre_img, post_img, labels = pre_img.to(device), post_img.to(device), labels.to(device)
            logits = model(pre_img, post_img)
            loss = criterion(logits, labels)
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
            running += float(loss.item())

        epoch_loss = running / max(1, len(loader))
        logger.info("[SiameseDamageNet] Epoch %d/%d | loss=%.4f", epoch, epochs, epoch_loss)
        if epoch_loss < best_loss:
            best_loss = epoch_loss
            torch.save(model.state_dict(), out_path)

    logger.info("Saved best SiameseDamageNet weights -> %s (loss=%.4f)", out_path, best_loss)
    return out_path


# ---------------------------------------------------------------------------
# 3. Inference Helpers & Lightweight Heuristic Fallbacks
# ---------------------------------------------------------------------------


def _read_rgb_raster(raster_path: Path) -> tuple[np.ndarray, rasterio.Affine, str]:
    """Read an optical GeoTIFF as uint8/float32 3-band RGB [H, W, 3]."""
    with rasterio.open(raster_path) as ds:
        count = ds.count
        if count >= 3:
            arr = ds.read([1, 2, 3]).transpose(1, 2, 0)
        else:
            band = ds.read(1)
            arr = np.stack([band, band, band], axis=-1)
        arr_f = arr.astype(np.float32)
        if np.nanmax(arr_f) > 1.5:
            scale = 255.0 if np.nanmax(arr_f) <= 255.0 else float(np.nanmax(arr_f))
            arr_f = arr_f / max(scale, 1e-6)
        arr_f = np.nan_to_num(arr_f, nan=0.0, posinf=1.0, neginf=0.0)
        return np.clip(arr_f, 0.0, 1.0), ds.transform, str(ds.crs)


def extract_building_footprints(
    optical_raster_path: Path | None,
    unet_weights_path: Path | None,
    osm_buildings_metric_path: Path | None,
    metric_crs: str,
    tile_size: int = 256,
    prob_thresh: float = 0.5,
) -> tuple[gpd.GeoDataFrame, str]:
    """Extract building footprints via U-Net or fall back to OSM building polygons."""
    if (
        optical_raster_path is not None
        and optical_raster_path.exists()
        and unet_weights_path is not None
        and unet_weights_path.exists()
    ):
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        model = LightweightUNet().to(device)
        model.load_state_dict(torch.load(unet_weights_path, map_location=device))
        model.eval()

        img, transform, crs_str = _read_rgb_raster(optical_raster_path)
        h, w, _ = img.shape
        prob_map = np.zeros((h, w), dtype=np.float32)
        count_map = np.zeros((h, w), dtype=np.float32)

        with torch.no_grad():
            for y0 in range(0, h, tile_size):
                for x0 in range(0, w, tile_size):
                    y1 = min(h, y0 + tile_size)
                    x1 = min(w, x0 + tile_size)
                    patch = np.zeros((tile_size, tile_size, 3), dtype=np.float32)
                    patch[: y1 - y0, : x1 - x0] = img[y0:y1, x0:x1]
                    ten = torch.from_numpy(patch.transpose(2, 0, 1)).unsqueeze(0).to(device)
                    pred = torch.sigmoid(model(ten))[0, 0].cpu().numpy()
                    prob_map[y0:y1, x0:x1] += pred[: y1 - y0, : x1 - x0]
                    count_map[y0:y1, x0:x1] += 1.0

        mask = (prob_map / np.maximum(count_map, 1.0) >= prob_thresh).astype(np.uint8)
        polys = [
            shape(geom)
            for geom, val in shapes(mask, mask=(mask == 1), transform=transform)
            if val == 1 and shape(geom).area >= 12.0
        ]
        if polys:
            gdf = gpd.GeoDataFrame(
                {
                    "building_id": [f"BLD-{i+1:04d}" for i in range(len(polys))],
                    "geometry": polys,
                },
                crs=crs_str,
            ).to_crs(metric_crs)
            logger.info("Extracted %d building footprints via LightweightUNet.", len(gdf))
            return gdf, "unet_segmentation"

    # Fallback: OSM building footprints
    if osm_buildings_metric_path is not None and osm_buildings_metric_path.exists():
        gdf = gpd.read_file(osm_buildings_metric_path)
        if not gdf.empty:
            gdf = gdf.to_crs(metric_crs).reset_index(drop=True)
            if "building_id" not in gdf.columns:
                gdf["building_id"] = [f"BLD-{i+1:04d}" for i in range(len(gdf))]
            logger.info("Using OSM building footprints fallback (%d buildings).", len(gdf))
            return gdf, "osm_footprints_fallback"

    logger.warning("No building footprints available from U-Net or OSM.")
    return gpd.GeoDataFrame({"building_id": [], "geometry": []}, geometry="geometry", crs=metric_crs), "none"


def _crop_patch_from_raster(
    ds: rasterio.io.DatasetReader,
    bounds: tuple[float, float, float, float],
    patch_size: int = 64,
) -> np.ndarray:
    """Read and resize a 3-band normalized [0,1] RGB crop around building bounds."""
    minx, miny, maxx, maxy = bounds
    pad_x = max(5.0, (maxx - minx) * 0.35)
    pad_y = max(5.0, (maxy - miny) * 0.35)
    win = from_bounds(minx - pad_x, miny - pad_y, maxx + pad_x, maxy + pad_y, ds.transform)
    bands = [1, 2, 3] if ds.count >= 3 else [1]
    arr = ds.read(bands, window=win, boundless=True, fill_value=0).astype(np.float32)
    if arr.shape[0] == 1:
        arr = np.repeat(arr, 3, axis=0)
    rgb = arr.transpose(1, 2, 0)
    if np.nanmax(rgb) > 1.5:
        scale = 255.0 if np.nanmax(rgb) <= 255.0 else float(np.nanmax(rgb))
        rgb = rgb / max(scale, 1e-6)
    rgb = np.clip(np.nan_to_num(rgb, nan=0.0), 0.0, 1.0)
    if rgb.shape[0] == 0 or rgb.shape[1] == 0:
        return np.zeros((patch_size, patch_size, 3), dtype=np.float32)
    return cv2.resize(rgb, (patch_size, patch_size), interpolation=cv2.INTER_LINEAR)


def heuristic_building_damage(pre_patch: np.ndarray, post_patch: np.ndarray) -> tuple[str, float, float]:
    """Lightweight radiometric + structural edge-change heuristic when no weights exist.

    Combines:
    - Spectral L1 difference between pre and post patches
    - Structural Sobel edge loss (collapse / inundation blurs crisp roof edges)
    - Water-hue / darkening cue in post image (blue-green > red or sharp darkening)

    Returns:
        Tuple of (damage_class, severity_score [0..1], confidence [0..1]).
    """
    spectral_diff = float(np.mean(np.abs(post_patch - pre_patch)))

    pre_gray = cv2.cvtColor((pre_patch * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
    post_gray = cv2.cvtColor((post_patch * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0

    pre_edges = float(np.mean(np.abs(cv2.Sobel(pre_gray, cv2.CV_32F, 1, 0)) + np.abs(cv2.Sobel(pre_gray, cv2.CV_32F, 0, 1))))
    post_edges = float(np.mean(np.abs(cv2.Sobel(post_gray, cv2.CV_32F, 1, 0)) + np.abs(cv2.Sobel(post_gray, cv2.CV_32F, 0, 1))))
    edge_loss = max(0.0, (pre_edges - post_edges) / max(pre_edges, 1e-4))

    # Floodwater/muddy debris cue: dark or blue-cyan shift relative to pre-disaster roof
    post_r, post_g, post_b = post_patch[:, :, 0], post_patch[:, :, 1], post_patch[:, :, 2]
    water_cue = float(np.mean(np.clip((post_b + post_g) * 0.5 - post_r, 0.0, 1.0)))

    composite = min(1.0, 1.8 * spectral_diff + 0.45 * edge_loss + 0.55 * water_cue)

    if composite >= 0.62:
        return "destroyed", round(composite, 4), 0.78
    if composite >= 0.40:
        return "major", round(composite, 4), 0.74
    if composite >= 0.20:
        return "minor", round(composite, 4), 0.70
    return "no_damage", round(composite, 4), 0.80


def classify_building_damage(
    buildings_gdf: gpd.GeoDataFrame,
    pre_optical_path: Path | None,
    post_optical_path: Path | None,
    damage_weights_path: Path | None,
    patch_size: int = 64,
) -> tuple[gpd.GeoDataFrame, str]:
    """Classify pre/post damage for each building footprint using SiameseDamageNet or heuristic fallback."""
    out_gdf = buildings_gdf.copy()
    if out_gdf.empty:
        out_gdf["damage_class"] = []
        out_gdf["damage_score"] = []
        out_gdf["damage_confidence"] = []
        out_gdf["damage_model"] = []
        return out_gdf, "none"

    has_pre_post = (
        pre_optical_path is not None
        and pre_optical_path.exists()
        and post_optical_path is not None
        and post_optical_path.exists()
    )

    if not has_pre_post:
        logger.warning("Pre/post optical rasters missing; initializing buildings as 'no_damage' pending hazard overlay.")
        out_gdf["damage_class"] = "no_damage"
        out_gdf["damage_score"] = 0.0
        out_gdf["damage_confidence"] = 0.50
        out_gdf["damage_model"] = "pending_hazard_overlay"
        return out_gdf, "pending_hazard_overlay"

    use_nn = damage_weights_path is not None and damage_weights_path.exists()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model: SiameseDamageNet | None = None
    if use_nn:
        model = SiameseDamageNet().to(device)
        model.load_state_dict(torch.load(damage_weights_path, map_location=device))
        model.eval()
        model_label = "siamese_damage_net"
    else:
        logger.info(
            "Siamese damage weights not found (%s); using radiometric+structural heuristic fallback.",
            damage_weights_path,
        )
        model_label = "radiometric_structural_heuristic"

    classes: list[str] = []
    scores: list[float] = []
    confs: list[float] = []

    with rasterio.open(pre_optical_path) as pre_ds, rasterio.open(post_optical_path) as post_ds:
        for _, row in out_gdf.iterrows():
            bounds = row.geometry.bounds
            pre_patch = _crop_patch_from_raster(pre_ds, bounds, patch_size=patch_size)
            post_patch = _crop_patch_from_raster(post_ds, bounds, patch_size=patch_size)

            if model is not None:
                with torch.no_grad():
                    t_pre = torch.from_numpy(pre_patch.transpose(2, 0, 1)).unsqueeze(0).to(device)
                    t_post = torch.from_numpy(post_patch.transpose(2, 0, 1)).unsqueeze(0).to(device)
                    probs = F.softmax(model(t_pre, t_post), dim=1)[0].cpu().numpy()
                cls_idx = int(np.argmax(probs))
                cls_name = DAMAGE_CLASSES[cls_idx]
                classes.append(cls_name)
                scores.append(DAMAGE_SEVERITY_SCORE[cls_name])
                confs.append(round(float(probs[cls_idx]), 4))
            else:
                cls_name, score, conf = heuristic_building_damage(pre_patch, post_patch)
                classes.append(cls_name)
                scores.append(score)
                confs.append(conf)

    out_gdf["damage_class"] = classes
    out_gdf["damage_score"] = scores
    out_gdf["damage_confidence"] = confs
    out_gdf["damage_model"] = model_label
    return out_gdf, model_label


def run_sat_damage(config_path: str | Path) -> dict[str, Any]:
    """Run satellite building footprint extraction and pre/post damage inference.

    Reads:
      - `outputs/manifest.json`
    Writes:
      - `outputs/sat_buildings_metric.geojson`
      - `outputs/sat_buildings_4326.geojson`
      - `outputs/sat_damage_summary.json`
    """
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    manifest_path = out_dir / "manifest.json"
    if not manifest_path.exists():
        raise FileNotFoundError(f"Ingestion manifest not found: {manifest_path}. Run data_ingest.py first.")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    storage_crs = manifest["crs"]["storage"]
    metric_crs = manifest["crs"]["metric"]

    pre_opt = manifest["satellite"]["pre_optical"].get("normalized_path")
    post_opt = manifest["satellite"]["post_optical"].get("normalized_path")
    osm_bld = manifest["osm"]["layers"]["osm_buildings"].get("path_metric")

    unet_w = (base_dir / cfg["paths"]["unet_weights"]).resolve()
    dmg_w = (base_dir / cfg["paths"]["damage_weights"]).resolve()

    buildings_gdf, footprint_src = extract_building_footprints(
        optical_raster_path=Path(post_opt) if post_opt else None,
        unet_weights_path=unet_w,
        osm_buildings_metric_path=Path(osm_bld) if osm_bld else None,
        metric_crs=metric_crs,
    )
    buildings_gdf["footprint_source"] = footprint_src

    assessed_metric, damage_model = classify_building_damage(
        buildings_gdf=buildings_gdf,
        pre_optical_path=Path(pre_opt) if pre_opt else None,
        post_optical_path=Path(post_opt) if post_opt else None,
        damage_weights_path=dmg_w,
    )

    metric_out = out_dir / "sat_buildings_metric.geojson"
    wgs84_out = out_dir / "sat_buildings_4326.geojson"
    assessed_metric.to_file(metric_out, driver="GeoJSON")
    assessed_metric.to_crs(storage_crs).to_file(wgs84_out, driver="GeoJSON")

    counts = {cls: int((assessed_metric["damage_class"] == cls).sum()) for cls in DAMAGE_CLASSES}
    summary = {
        "building_count": int(len(assessed_metric)),
        "footprint_source": footprint_src,
        "damage_model": damage_model,
        "damage_counts": counts,
        "buildings_metric_path": str(metric_out),
        "buildings_4326_path": str(wgs84_out),
    }
    (out_dir / "sat_damage_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    logger.info(
        "Satellite damage assessment complete: %d buildings | %s | counts=%s",
        len(assessed_metric),
        damage_model,
        counts,
    )
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Satellite building segmentation & pre/post damage AI.")
    parser.add_argument("--mode", choices=["infer", "train-unet", "train-damage"], default="infer")
    parser.add_argument("--config", type=str, default="config.yaml")
    parser.add_argument("--data", type=str, default=None, help="Training directory (U-Net) or CSV index (Siamese)")
    parser.add_argument("--weights-out", type=str, default=None, help="Output checkpoint path for training")
    parser.add_argument("--epochs", type=int, default=15)
    args = parser.parse_args()

    if args.mode == "infer":
        run_sat_damage(args.config)
    elif args.mode == "train-unet":
        if not args.data:
            raise ValueError("--data directory containing images/ and masks/ is required for train-unet.")
        train_unet(args.data, args.weights_out or "models/unet_buildings.pt", epochs=args.epochs)
    elif args.mode == "train-damage":
        if not args.data:
            raise ValueError("--data CSV index (pre_path,post_path,label) is required for train-damage.")
        train_siamese_damage(args.data, args.weights_out or "models/siamese_damage_xbd.pt", epochs=args.epochs)
