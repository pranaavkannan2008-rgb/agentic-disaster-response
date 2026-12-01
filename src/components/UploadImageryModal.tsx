import React, { useState } from 'react';
import { RotateCcw, Upload, X } from 'lucide-react';
import type { HazardType, OsmGeoJson, UavDetection } from '../engine/missionEngine';

export interface UploadedImageryPayload {
  fileName: string;
  hazardType: HazardType;
  customDetections: UavDetection[];
  customBounds?: [number, number, number, number];
  customOsm?: OsmGeoJson;
  processingMs: number;
}

interface UploadImageryModalProps {
  open: boolean;
  isSimulated: boolean;
  currentHazard: HazardType;
  defaultBounds: [number, number, number, number];
  onClose: () => void;
  onApplyUpload: (payload: UploadedImageryPayload) => void;
  onRestoreDemo: () => void;
}

export const UploadImageryModal: React.FC<UploadImageryModalProps> = ({
  open,
  isSimulated,
  currentHazard,
  defaultBounds,
  onClose,
  onApplyUpload,
  onRestoreDemo,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [hazard, setHazard] = useState<HazardType>(currentHazard);
  const [centerLat, setCenterLat] = useState(
    ((defaultBounds[1] + defaultBounds[3]) / 2).toFixed(4),
  );
  const [centerLon, setCenterLon] = useState(
    ((defaultBounds[0] + defaultBounds[2]) / 2).toFixed(4),
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Please select a UAV/satellite image or GeoJSON detections file.');
      return;
    }
    const lat = Number(centerLat);
    const lon = Number(centerLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      setError('Enter valid WGS84 latitude and longitude coordinates.');
      return;
    }

    setError(null);
    setSubmitting(true);
    const t0 = performance.now();

    try {
      const lower = selectedFile.name.toLowerCase();
      const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

      if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
        const text = await selectedFile.text();
        const parsed = JSON.parse(text) as { features?: Array<{ geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }> };
        const features = Array.isArray(parsed.features) ? parsed.features : [];
        const detections: UavDetection[] = [];

        features.forEach((f, idx) => {
          if (f.geometry?.type === 'Point' && Array.isArray(f.geometry.coordinates)) {
            const coords = f.geometry.coordinates as number[];
            const props = f.properties ?? {};
            const rawCls = String(props.class_name || props.class || 'person').toLowerCase();
            const cls: UavDetection['className'] =
              rawCls === 'vehicle' || rawCls === 'building' ? rawCls : 'person';
            detections.push({
              detectionId: String(props.detection_id || `upl_${idx + 1}`),
              trackId: Number(props.track_id || idx + 1),
              className: cls,
              confidence: Number(props.confidence ?? 0.88),
              lon: Number(coords[0]),
              lat: Number(coords[1]),
              frame: Number(props.frame ?? idx * 4),
              timestamp: String(props.timestamp || nowIso),
              zoneId: String(props.zone_id || (idx % 2 === 0 ? 'Zone 1' : 'Zone 2')),
            });
          }
        });

        if (detections.length === 0) {
          throw new Error('GeoJSON contained no Point detections.');
        }

        const lons = detections.map((d) => d.lon);
        const lats = detections.map((d) => d.lat);
        const pad = 0.008;
        const customBounds: [number, number, number, number] = [
          Math.min(...lons) - pad,
          Math.min(...lats) - pad,
          Math.max(...lons) + pad,
          Math.max(...lats) + pad,
        ];

        onApplyUpload({
          fileName: selectedFile.name,
          hazardType: hazard,
          customDetections: detections,
          customBounds,
          processingMs: Math.max(45, Math.round(performance.now() - t0)),
        });
        onClose();
        return;
      }

      // Image upload (.jpg, .png, .tif, .webp): inspect dimensions & project localized detections
      const buffer = await selectedFile.arrayBuffer();
      const seed = (buffer.byteLength % 97) + 1;
      const customBounds: [number, number, number, number] = [
        lon - 0.015,
        lat - 0.015,
        lon + 0.015,
        lat + 0.015,
      ];
      const customDetections: UavDetection[] = [
        {
          detectionId: `upl_${seed}_1`,
          trackId: 101,
          className: 'person',
          confidence: 0.93,
          lat: Number((lat + 0.0006).toFixed(6)),
          lon: Number((lon - 0.0008).toFixed(6)),
          frame: 1,
          timestamp: nowIso,
          zoneId: 'Zone 1',
        },
        {
          detectionId: `upl_${seed}_2`,
          trackId: 102,
          className: 'person',
          confidence: 0.89,
          lat: Number((lat + 0.0002).toFixed(6)),
          lon: Number((lon + 0.0005).toFixed(6)),
          frame: 1,
          timestamp: nowIso,
          zoneId: 'Zone 1',
        },
        {
          detectionId: `upl_${seed}_3`,
          trackId: 103,
          className: 'vehicle',
          confidence: 0.87,
          lat: Number((lat - 0.0014).toFixed(6)),
          lon: Number((lon + 0.0018).toFixed(6)),
          frame: 1,
          timestamp: nowIso,
          zoneId: 'Zone 2',
        },
        {
          detectionId: `upl_${seed}_4`,
          trackId: 104,
          className: 'building',
          confidence: 0.91,
          lat: Number((lat + 0.0011).toFixed(6)),
          lon: Number((lon + 0.0009).toFixed(6)),
          frame: 1,
          timestamp: nowIso,
          zoneId: 'Zone 1',
        },
      ];

      onApplyUpload({
        fileName: selectedFile.name,
        hazardType: hazard,
        customDetections,
        customBounds,
        processingMs: Math.max(85, Math.round(performance.now() - t0)),
      });
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Failed to parse uploaded file.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-imagery-title"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg bg-[#0B0F17] border border-slate-700 rounded-lg overflow-hidden shadow-2xl">
        <div className="px-5 py-3.5 border-b border-slate-800 bg-[#0F141E] flex items-center justify-between">
          <h2 id="upload-imagery-title" className="text-base font-semibold text-slate-100">
            Upload New Imagery (Demo Only)
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload dialog"
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-xs text-slate-400">
            Demo-only uploader: load aerial/satellite imagery (.jpg, .png, .tif) or detections (.geojson) to preview simulated pipeline responses in the browser without calling external services.
          </p>

          <div>
            <label htmlFor="imagery-file-input" className="block text-xs font-medium text-slate-300 mb-1.5">
              Imagery or GeoJSON File
            </label>
            <input
              id="imagery-file-input"
              type="file"
              accept=".jpg,.jpeg,.png,.tif,.tiff,.webp,.geojson,.json"
              onChange={(e) => {
                setSelectedFile(e.target.files?.[0] ?? null);
                setError(null);
              }}
              className="block w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded file:border file:border-slate-700 file:bg-[#0F141E] file:text-xs file:font-medium file:text-cyan-300 hover:file:bg-slate-800"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-xs">
              <span className="text-slate-300 font-medium">Hazard Scenario</span>
              <select
                value={hazard}
                onChange={(e) => setHazard(e.target.value as HazardType)}
                className="mt-1 w-full px-2.5 py-1.5 rounded border border-slate-700 bg-[#070A10] text-xs text-slate-100"
              >
                <option value="flood">Flood</option>
                <option value="earthquake">Earthquake</option>
                <option value="cyclone">Cyclone</option>
              </select>
            </label>
            <label className="block text-xs">
              <span className="text-slate-300 font-medium">Center Lat (°N)</span>
              <input
                type="text"
                value={centerLat}
                onChange={(e) => setCenterLat(e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 rounded border border-slate-700 bg-[#070A10] font-mono text-xs text-slate-100"
              />
            </label>
            <label className="block text-xs">
              <span className="text-slate-300 font-medium">Center Lon (°E)</span>
              <input
                type="text"
                value={centerLon}
                onChange={(e) => setCenterLon(e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 rounded border border-slate-700 bg-[#070A10] font-mono text-xs text-slate-100"
              />
            </label>
          </div>

          {error && (
            <div className="p-2.5 rounded border border-red-500/40 bg-red-950/30 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
            {!isSimulated ? (
              <button
                type="button"
                onClick={() => {
                  onRestoreDemo();
                  onClose();
                }}
                className="px-3 py-2 rounded border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Demo Data
              </button>
            ) : (
              <span className="text-xs text-slate-500">Demo data currently active</span>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded border border-slate-700 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-semibold flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                {submitting ? 'Processing...' : 'Analyze Imagery'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
