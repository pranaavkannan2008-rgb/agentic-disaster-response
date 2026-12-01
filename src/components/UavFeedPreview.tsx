import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { HazardType } from '../engine/missionEngine';

interface UavFeedPreviewProps {
  hazardType: HazardType;
}

interface SimTrack {
  id: number;
  cls: 'person' | 'vehicle' | 'building';
  conf: number;
  baseX: number;
  baseY: number;
  w: number;
  h: number;
  color: string;
}

const TRACKS: SimTrack[] = [
  { id: 1, cls: 'building', conf: 0.94, baseX: 112, baseY: 74, w: 124, h: 68, color: '#fb923c' },
  { id: 2, cls: 'building', conf: 0.91, baseX: 292, baseY: 96, w: 102, h: 62, color: '#fb923c' },
  { id: 3, cls: 'vehicle', conf: 0.87, baseX: 205, baseY: 180, w: 48, h: 22, color: '#38bdf8' },
  { id: 4, cls: 'person', conf: 0.92, baseX: 122, baseY: 112, w: 16, h: 22, color: '#facc15' },
  { id: 5, cls: 'person', conf: 0.89, baseX: 216, baseY: 118, w: 16, h: 22, color: '#facc15' },
  { id: 6, cls: 'person', conf: 0.85, baseX: 332, baseY: 128, w: 16, h: 22, color: '#facc15' },
  { id: 7, cls: 'vehicle', conf: 0.83, baseX: 378, baseY: 174, w: 46, h: 20, color: '#38bdf8' },
];

export const UavFeedPreview: React.FC<UavFeedPreviewProps> = ({ hazardType }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [frame, setFrame] = useState(14);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setFrame((f) => (f + 1) % 120);
    }, 110);
    return () => window.clearInterval(timer);
  }, [playing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const driftX = Math.sin(frame * 0.06) * 14 - (frame - 60) * 0.25;
    const driftY = Math.cos(frame * 0.05) * 6;

    // Terrain / Floodwater / Debris backdrop based on active hazard
    ctx.fillStyle = hazardType === 'earthquake' ? '#2c2b28' : '#26383b';
    ctx.fillRect(0, 0, W, H);

    // Subtle aerial road & ripple grid
    ctx.strokeStyle = hazardType === 'earthquake' ? '#47433d' : '#355156';
    ctx.lineWidth = 1;
    for (let y = 18; y < H; y += 28) {
      ctx.beginPath();
      ctx.moveTo(0, y + (driftY % 12));
      ctx.lineTo(W, y + (driftY % 12) + 4);
      ctx.stroke();
    }

    // Road corridor strip
    ctx.fillStyle = hazardType === 'flood' ? '#364d52' : '#3b3f47';
    ctx.fillRect(0, 170 + driftY * 0.5, W, 36);

    // Draw structures, vehicles, and people + YOLO/ByteTrack annotations
    for (const trk of TRACKS) {
      const x = trk.baseX + driftX;
      const y = trk.baseY + driftY;

      // Ground object silhouette
      if (trk.cls === 'building') {
        ctx.fillStyle = hazardType === 'earthquake' ? '#6b5349' : '#64748b';
        ctx.fillRect(x, y, trk.w, trk.h);
        ctx.fillStyle = '#475569';
        ctx.fillRect(x + 8, y + 8, trk.w - 16, trk.h - 16);
      } else if (trk.cls === 'vehicle') {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(x, y, trk.w, trk.h);
      } else {
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(x + 2, y + 2, trk.w - 4, trk.h - 4);
      }

      // YOLO bounding box
      ctx.strokeStyle = trk.color;
      ctx.lineWidth = 1.8;
      ctx.strokeRect(x - 2, y - 2, trk.w + 4, trk.h + 4);

      // Bottom-center georeferencing pixel anchor (u, v)
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(x + trk.w / 2, y + trk.h + 2, 3, 0, Math.PI * 2);
      ctx.fill();

      // Label tag
      const label = `#${trk.id} ${trk.cls} ${trk.conf.toFixed(2)}`;
      ctx.font = '10px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = trk.color;
      ctx.fillRect(x - 2, Math.max(0, y - 16), tw + 6, 14);
      ctx.fillStyle = '#090d16';
      ctx.fillText(label, x + 1, Math.max(10, y - 5));
    }

    // Edge HUD Bar
    ctx.fillStyle = 'rgba(11, 15, 23, 0.85)';
    ctx.fillRect(8, 8, W - 16, 22);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillText(
      `YOLOv8n+ByteTrack | FRAME ${String(frame).padStart(3, '0')} | AGL 75.0m | PITCH -68.0°`,
      14,
      22,
    );
  }, [frame, hazardType]);

  return (
    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg overflow-hidden flex flex-col">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 bg-[#0F141E]">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">Edge UAV Analytics Feed</h3>
          <p className="text-xs text-slate-400">Red anchor dots mark bottom-center pixels projected by georef.py</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? 'Pause UAV preview' : 'Play UAV preview'}
            className="px-2.5 py-1.5 rounded border border-slate-700 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-1.5"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {playing ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            onClick={() => setFrame(0)}
            aria-label="Reset UAV frame"
            className="p-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-3 bg-[#070A10]">
        <canvas
          ref={canvasRef}
          width={480}
          height={236}
          className="w-full h-auto rounded border border-slate-800/80 block"
        />
        <div className="mt-2.5 flex items-center gap-3">
          <label htmlFor="uav-frame-slider" className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap">
            Frame {frame}/119
          </label>
          <input
            id="uav-frame-slider"
            type="range"
            min={0}
            max={119}
            value={frame}
            onChange={(e) => {
              setPlaying(false);
              setFrame(Number(e.target.value));
            }}
            className="w-full accent-cyan-500"
          />
        </div>
      </div>
    </div>
  );
};
