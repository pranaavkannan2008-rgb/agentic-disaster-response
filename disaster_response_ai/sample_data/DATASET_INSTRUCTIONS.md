# Dataset & Pretrained Weights Placement Guide

This prototype runs **100% offline** with built-in synthetic demo generation (`python run_pipeline.py --demo`) and heuristic/OSM fallbacks. To plug in real satellite/UAV datasets and trained weights, place files at the paths configured in `config.yaml`:

## 1. UAV Object Detection Models (`models/`)
- **Primary**: Fine-tuned YOLOv8-nano aerial checkpoint -> `models/yolov8n_aerial.pt`
  - **VisDrone2019-DET**: Download from https://github.com/VisDrone/VisDrone-Dataset (`pedestrian`, `people`, `car`, `van`, `truck`, `bus`, `motor`).
  - **xView**: Download from https://challenge.xviewdataset.org/ (`Building`, `Passenger Vehicle`, `Truck`).
  - Train with Ultralytics: `yolo detect train data=visdrone_aerial.yaml model=yolov8n.pt imgsz=640 epochs=50`
  - Export for edge speed:
    - ONNX: `models/yolov8n_aerial.onnx`
    - TensorRT (on Jetson): `models/yolov8n_aerial.engine`

## 2. Satellite Building Segmentation & Damage Models (`models/`)
- **U-Net Building Footprint Weights**: `models/unet_buildings.pt`
  - Train using `python -m src.sat_damage --mode train-unet --data <path_to_images_and_masks>`
- **Siamese Pre/Post Damage Classifier**: `models/siamese_damage_xbd.pt`
  - **xBD Dataset**: Download from https://xview2.org/dataset (`no-damage`, `minor-damage`, `major-damage`, `destroyed`).
  - Train using `python -m src.sat_damage --mode train-damage --data <path_to_xbd_crops.csv>`

## 3. Multi-Temporal Satellite & GIS Inputs (`sample_data/`)
- **Pre/Post Optical GeoTIFFs** (Sentinel-2 L2A / PlanetScope / Maxar):
  - `sample_data/pre_optical.tif` (4-band `[R, G, B, NIR]` or 3-band RGB GeoTIFF)
  - `sample_data/post_optical.tif`
  - Source: Copernicus Data Space (https://dataspace.copernicus.eu/) or ISRO Bhuvan / NRSC.
- **Pre/Post Sentinel-1 SAR GeoTIFFs** (IW GRD VV backscatter in dB or linear):
  - `sample_data/pre_sar_vv.tif`
  - `sample_data/post_sar_vv.tif`
  - Source: Copernicus Data Space / ASF Vertex (https://search.asf.alaska.edu/).
- **FloodNet (UAV Flood Benchmark)**: https://github.com/BinaLab/FloodNet-Supervised_v1.0
- **WorldPop Population GeoTIFF**:
  - `sample_data/worldpop_aoi.tif` (100 m unconstrained/constrained UN-adjusted count)
  - Source: https://hub.worldpop.org/
- **UAV Video & Telemetry**:
  - `sample_data/uav_flood_demo.mp4`
  - `sample_data/uav_telemetry.srt` (DJI `.SRT`, `.CSV`, or `.JSON`)
- **Ground Control Points (for <= 10 m Accuracy Verification)**:
  - `sample_data/ground_control_points.csv`
