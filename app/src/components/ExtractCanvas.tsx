import React, { useCallback, useEffect, useRef, useState } from "react";
import type { GridExtractConfig } from "../lib/tauri";
import { useI18n } from "../lib/i18n";

export type ExtractMode = "freeform" | "grid";
export type ExtractToolMode = "draw" | "select" | "pan";

export interface ExtractBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ExtractBoxItem extends ExtractBounds {
  id: string;
  sourcePath: string;
  sourceFileName: string;
  sampleName: string;
  saved: boolean;
  savedPath?: string;
}

type ResizeHandle = "nw" | "ne" | "sw" | "se";

interface Props {
  imageWidth: number;
  imageHeight: number;
  previewJpegB64: string;
  extractMode: ExtractMode;
  regions: ExtractBoxItem[];
  selectedId: string | null;
  toolMode: ExtractToolMode;
  spacePan: boolean;
  showSaved: boolean;
  gridConfig: GridExtractConfig;
  zoomCommand: { seq: number; kind: "in" | "out" | "fit" | "one" };
  onAddRegion: (bounds: ExtractBounds) => void;
  onSelectRegion: (id: string | null) => void;
  onUpdateRegion: (id: string, bounds: ExtractBounds) => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function normalizeBounds(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  maxW: number,
  maxH: number,
): ExtractBounds {
  const x0 = clamp(Math.floor(Math.min(ax, bx)), 0, Math.max(0, maxW - 1));
  const y0 = clamp(Math.floor(Math.min(ay, by)), 0, Math.max(0, maxH - 1));
  const x1 = clamp(Math.floor(Math.max(ax, bx)), 0, Math.max(0, maxW - 1));
  const y1 = clamp(Math.floor(Math.max(ay, by)), 0, Math.max(0, maxH - 1));
  return { x0, y0, x1, y1 };
}

/** 与 Rust `compute_grid_boxes` 保持 1:1 像素一致的网格计算 */
export function computeGridBoxes(
  width: number,
  height: number,
  cfg: GridExtractConfig,
): { valid: boolean; active: ExtractBounds | null; boxes: ExtractBounds[] } {
  const cols = Math.max(1, Math.floor(cfg.cols || 1));
  const rows = Math.max(1, Math.floor(cfg.rows || 1));
  const ax0 = Math.max(0, Math.floor(cfg.outer_left || 0));
  const ay0 = Math.max(0, Math.floor(cfg.outer_top || 0));
  const ax1Excl = Math.max(0, width - Math.max(0, Math.floor(cfg.outer_right || 0)));
  const ay1Excl = Math.max(0, height - Math.max(0, Math.floor(cfg.outer_bottom || 0)));
  if (ax0 >= ax1Excl || ay0 >= ay1Excl) {
    return { valid: false, active: null, boxes: [] };
  }

  const activeW = ax1Excl - ax0;
  const activeH = ay1Excl - ay0;
  const cellW = activeW / cols;
  const cellH = activeH / rows;
  const pad = Math.max(0, Math.floor(cfg.cell_padding || 0));

  const tiles: [number, number][] = [];
  if (cfg.num_order === "right") {
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        tiles.push([c, r]);
      }
    }
  } else {
    for (let c = 0; c < cols; c += 1) {
      for (let r = 0; r < rows; r += 1) {
        tiles.push([c, r]);
      }
    }
  }

  const boxes: ExtractBounds[] = tiles.map(([col, row]) => {
    const rawX0 = ax0 + Math.floor(col * cellW);
    const rawX1Excl = ax0 + Math.floor((col + 1) * cellW);
    const x0 = Math.min(rawX0 + pad, ax1Excl - 1);
    const x1 = Math.min(Math.max(rawX1Excl - pad - 1, x0), ax1Excl - 1);

    const rawY0 = ay0 + Math.floor(row * cellH);
    const rawY1Excl = ay0 + Math.floor((row + 1) * cellH);
    const y0 = Math.min(rawY0 + pad, ay1Excl - 1);
    const y1 = Math.min(Math.max(rawY1Excl - pad - 1, y0), ay1Excl - 1);

    return { x0, y0, x1, y1 };
  });

  return {
    valid: true,
    active: { x0: ax0, y0: ay0, x1: ax1Excl - 1, y1: ay1Excl - 1 },
    boxes,
  };
}

export const ExtractCanvas: React.FC<Props> = ({
  imageWidth,
  imageHeight,
  previewJpegB64,
  extractMode,
  regions,
  selectedId,
  toolMode,
  spacePan,
  showSaved,
  gridConfig,
  zoomCommand,
  onAddRegion,
  onSelectRegion,
  onUpdateRegion,
}) => {
  const { t } = useI18n();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [cursorImg, setCursorImg] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<ExtractBounds | null>(null);

  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  const dragRef = useRef<
    | { kind: "none" }
    | { kind: "pan"; startX: number; startY: number; origOx: number; origOy: number }
    | { kind: "draw"; startImgX: number; startImgY: number }
    | {
        kind: "move";
        id: string;
        startImgX: number;
        startImgY: number;
        orig: ExtractBounds;
      }
    | {
        kind: "resize";
        id: string;
        handle: ResizeHandle;
        orig: ExtractBounds;
      }
  >({ kind: "none" });

  useEffect(() => {
    if (!previewJpegB64) {
      setImgEl(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setImgEl(img);
    };
    img.src = `data:image/jpeg;base64,${previewJpegB64}`;
    return () => {
      cancelled = true;
    };
  }, [previewJpegB64]);

  const fitView = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || imageWidth <= 0 || imageHeight <= 0) return;
    const availW = stage.clientWidth;
    const availH = stage.clientHeight;
    if (availW <= 0 || availH <= 0) return;
    const next = clamp(Math.min((availW - 28) / imageWidth, (availH - 28) / imageHeight, 2), 0.05, 24);
    setScale(next);
    setOffset({
      x: (availW - imageWidth * next) / 2,
      y: (availH - imageHeight * next) / 2,
    });
  }, [imageWidth, imageHeight]);

  useEffect(() => {
    fitView();
  }, [fitView, previewJpegB64, imgEl]);

  useEffect(() => {
    if (zoomCommand.seq === 0) return;
    const stage = stageRef.current;
    if (!stage) return;
    const cx = stage.clientWidth / 2;
    const cy = stage.clientHeight / 2;
    if (zoomCommand.kind === "fit") {
      fitView();
      return;
    }
    const prev = scaleRef.current;
    const target =
      zoomCommand.kind === "one"
        ? 1
        : zoomCommand.kind === "in"
          ? clamp(prev * 1.35, 0.05, 24)
          : clamp(prev / 1.35, 0.05, 24);
    const curOff = offsetRef.current;
    const imgX = (cx - curOff.x) / prev;
    const imgY = (cy - curOff.y) / prev;
    setScale(target);
    setOffset({ x: cx - imgX * target, y: cy - imgY * target });
  }, [zoomCommand, fitView]);

  const screenToImg = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - offsetRef.current.x) / scaleRef.current,
      y: (sy - offsetRef.current.y) / scaleRef.current,
    };
  }, []);

  const visibleRegions = regions.filter((r) => showSaved || !r.saved);

  const hitTestHandle = useCallback(
    (box: ExtractBoxItem, sx: number, sy: number): ResizeHandle | null => {
      const s = scaleRef.current;
      const ox = offsetRef.current.x;
      const oy = offsetRef.current.y;
      const x0 = ox + box.x0 * s;
      const y0 = oy + box.y0 * s;
      const x1 = ox + (box.x1 + 1) * s;
      const y1 = oy + (box.y1 + 1) * s;
      const corners: [ResizeHandle, number, number][] = [
        ["nw", x0, y0],
        ["ne", x1, y0],
        ["sw", x0, y1],
        ["se", x1, y1],
      ];
      for (const [h, cx, cy] of corners) {
        if (Math.hypot(sx - cx, sy - cy) <= 10) return h;
      }
      return null;
    },
    [],
  );

  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const dpr = window.devicePixelRatio || 1;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (w <= 0 || h <= 0) return;

    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!imgEl) return;

    const s = scale;
    const ox = offset.x;
    const oy = offset.y;
    const imgDrawW = imageWidth * s;
    const imgDrawH = imageHeight * s;

    ctx.save();
    ctx.imageSmoothingEnabled = s < 2.5;
    ctx.drawImage(imgEl, ox, oy, imgDrawW, imgDrawH);
    ctx.restore();

    // 边框轮廓
    ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oy + 0.5, imgDrawW, imgDrawH);

    if (extractMode === "grid") {
      const grid = computeGridBoxes(imageWidth, imageHeight, gridConfig);
      if (grid.valid && grid.active) {
        const ax0 = ox + grid.active.x0 * s;
        const ay0 = oy + grid.active.y0 * s;
        const ax1 = ox + (grid.active.x1 + 1) * s;
        const ay1 = oy + (grid.active.y1 + 1) * s;

        // 半透明遮罩标示被剔除的 4 边无效扫描区域
        ctx.fillStyle = "rgba(15, 23, 42, 0.50)";
        if (ay0 > oy) ctx.fillRect(ox, oy, imgDrawW, ay0 - oy);
        if (ay1 < oy + imgDrawH) ctx.fillRect(ox, ay1, imgDrawW, oy + imgDrawH - ay1);
        if (ax0 > ox) ctx.fillRect(ox, ay0, ax0 - ox, ay1 - ay0);
        if (ax1 < ox + imgDrawW) ctx.fillRect(ax1, ay0, ox + imgDrawW - ax1, ay1 - ay0);

        // 有效裁剪外框
        ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
        ctx.setLineDash([]);

        // 绘制每个网格单元与编号徽标
        grid.boxes.forEach((b, idx) => {
          const rx = ox + b.x0 * s;
          const ry = oy + b.y0 * s;
          const rw = (b.x1 - b.x0 + 1) * s;
          const rh = (b.y1 - b.y0 + 1) * s;

          ctx.fillStyle = "rgba(15, 110, 81, 0.14)";
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = "#10B981";
          ctx.lineWidth = 2;
          ctx.strokeRect(rx, ry, rw, rh);

          // 居中序号圆徽标
          const badgeR = clamp(Math.min(rw, rh) * 0.14, 11, 22);
          const cx = rx + rw / 2;
          const cy = ry + rh / 2;
          ctx.fillStyle = "rgba(15, 110, 81, 0.90)";
          ctx.beginPath();
          ctx.arc(cx, cy, badgeR, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.fillStyle = "#FFFFFF";
          ctx.font = `700 ${Math.round(badgeR * 0.95)}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(`#${idx + 1}`, cx, cy + 0.5);
        });
      }
      return;
    }

    // Freeform ROI 绘制
    visibleRegions.forEach((r, idx) => {
      const isSelected = r.id === selectedId;
      const rx = ox + r.x0 * s;
      const ry = oy + r.y0 * s;
      const rw = (r.x1 - r.x0 + 1) * s;
      const rh = (r.y1 - r.y0 + 1) * s;

      const strokeColor = isSelected ? "#D55E00" : r.saved ? "#0072B2" : "#0F6E51";
      const fillColor = isSelected
        ? "rgba(213, 94, 0, 0.22)"
        : r.saved
          ? "rgba(0, 114, 178, 0.14)"
          : "rgba(15, 110, 81, 0.16)";

      ctx.fillStyle = fillColor;
      ctx.fillRect(rx, ry, rw, rh);

      ctx.save();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = isSelected ? 2.5 : 1.75;
      if (r.saved) ctx.setLineDash([5, 4]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();

      const label = r.sampleName.trim() ? r.sampleName.trim() : `#${idx + 1}`;
      const bw = r.x1 - r.x0 + 1;
      const bh = r.y1 - r.y0 + 1;
      const tag = `${label} · ${bw}×${bh}`;

      ctx.font = "600 11px -apple-system, BlinkMacSystemFont, sans-serif";
      const textW = ctx.measureText(tag).width;
      const pillW = textW + 12;
      const pillH = 19;
      const pillX = rx;
      const pillY = Math.max(4, ry - pillH - 3);

      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 5);
      ctx.fill();

      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, pillX + 6, pillY + pillH / 2 + 0.5);

      if (isSelected && !r.saved) {
        const handles: [number, number][] = [
          [rx, ry],
          [rx + rw, ry],
          [rx, ry + rh],
          [rx + rw, ry + rh],
        ];
        ctx.fillStyle = "#FFFFFF";
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 2;
        for (const [hx, hy] of handles) {
          ctx.beginPath();
          ctx.arc(hx, hy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    });

    if (draft) {
      const rx = ox + draft.x0 * s;
      const ry = oy + draft.y0 * s;
      const rw = (draft.x1 - draft.x0 + 1) * s;
      const rh = (draft.y1 - draft.y0 + 1) * s;
      ctx.fillStyle = "rgba(15, 110, 81, 0.22)";
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = "#10B981";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
    }
  }, [imgEl, scale, offset, imageWidth, imageHeight, extractMode, gridConfig, visibleRegions, selectedId, draft]);

  useEffect(() => {
    const id = requestAnimationFrame(drawCanvas);
    return () => cancelAnimationFrame(id);
  }, [drawCanvas]);

  const hadSizeRef = useRef(false);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const ro = new ResizeObserver(() => {
      if (stage.clientWidth > 0 && stage.clientHeight > 0) {
        if (!hadSizeRef.current) {
          hadSizeRef.current = true;
          fitView();
          return;
        }
        drawCanvas();
      } else {
        hadSizeRef.current = false;
      }
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, [drawCanvas, fitView]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const prev = scaleRef.current;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const next = clamp(prev * factor, 0.05, 24);
    const imgX = (sx - offsetRef.current.x) / prev;
    const imgY = (sy - offsetRef.current.y) / prev;
    setScale(next);
    setOffset({ x: sx - imgX * next, y: sy - imgY * next });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);

    if (extractMode === "grid" || spacePan || toolMode === "pan" || e.button === 1) {
      dragRef.current = {
        kind: "pan",
        startX: e.clientX,
        startY: e.clientY,
        origOx: offsetRef.current.x,
        origOy: offsetRef.current.y,
      };
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const imgPt = screenToImg(e.clientX, e.clientY);

    // 优先命中当前选中未保存框的缩放手柄
    const sel = visibleRegions.find((r) => r.id === selectedId && !r.saved);
    if (sel) {
      const handle = hitTestHandle(sel, sx, sy);
      if (handle) {
        dragRef.current = {
          kind: "resize",
          id: sel.id,
          handle,
          orig: { x0: sel.x0, y0: sel.y0, x1: sel.x1, y1: sel.y1 },
        };
        return;
      }
    }

    if (toolMode === "select") {
      for (let i = visibleRegions.length - 1; i >= 0; i -= 1) {
        const r = visibleRegions[i];
        if (imgPt.x >= r.x0 && imgPt.x <= r.x1 + 1 && imgPt.y >= r.y0 && imgPt.y <= r.y1 + 1) {
          onSelectRegion(r.id);
          if (!r.saved) {
            dragRef.current = {
              kind: "move",
              id: r.id,
              startImgX: imgPt.x,
              startImgY: imgPt.y,
              orig: { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 },
            };
          }
          return;
        }
      }
      onSelectRegion(null);
      return;
    }

    // draw 模式：拖拽创建新样本框
    dragRef.current = { kind: "draw", startImgX: imgPt.x, startImgY: imgPt.y };
    const b = normalizeBounds(imgPt.x, imgPt.y, imgPt.x, imgPt.y, imageWidth, imageHeight);
    setDraft(b);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const imgPt = screenToImg(e.clientX, e.clientY);
    if (imgPt.x >= 0 && imgPt.x < imageWidth && imgPt.y >= 0 && imgPt.y < imageHeight) {
      setCursorImg({ x: Math.floor(imgPt.x), y: Math.floor(imgPt.y) });
    } else {
      setCursorImg(null);
    }

    const d = dragRef.current;
    if (d.kind === "none") return;
    if (d.kind === "pan") {
      setOffset({
        x: d.origOx + (e.clientX - d.startX),
        y: d.origOy + (e.clientY - d.startY),
      });
      return;
    }
    if (d.kind === "draw") {
      setDraft(normalizeBounds(d.startImgX, d.startImgY, imgPt.x, imgPt.y, imageWidth, imageHeight));
      return;
    }
    if (d.kind === "move") {
      const dx = Math.round(imgPt.x - d.startImgX);
      const dy = Math.round(imgPt.y - d.startImgY);
      const bw = d.orig.x1 - d.orig.x0;
      const bh = d.orig.y1 - d.orig.y0;
      const nx0 = clamp(d.orig.x0 + dx, 0, Math.max(0, imageWidth - 1 - bw));
      const ny0 = clamp(d.orig.y0 + dy, 0, Math.max(0, imageHeight - 1 - bh));
      onUpdateRegion(d.id, { x0: nx0, y0: ny0, x1: nx0 + bw, y1: ny0 + bh });
      return;
    }
    if (d.kind === "resize") {
      const px = clamp(Math.floor(imgPt.x), 0, Math.max(0, imageWidth - 1));
      const py = clamp(Math.floor(imgPt.y), 0, Math.max(0, imageHeight - 1));
      let { x0, y0, x1, y1 } = d.orig;
      if (d.handle === "nw") {
        x0 = px;
        y0 = py;
      } else if (d.handle === "ne") {
        x1 = px;
        y0 = py;
      } else if (d.handle === "sw") {
        x0 = px;
        y1 = py;
      } else {
        x1 = px;
        y1 = py;
      }
      onUpdateRegion(d.id, normalizeBounds(x0, y0, x1, y1, imageWidth, imageHeight));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    const d = dragRef.current;
    dragRef.current = { kind: "none" };
    if (d.kind === "draw") {
      const imgPt = screenToImg(e.clientX, e.clientY);
      const b = normalizeBounds(d.startImgX, d.startImgY, imgPt.x, imgPt.y, imageWidth, imageHeight);
      setDraft(null);
      if (b.x1 - b.x0 + 1 >= 4 && b.y1 - b.y0 + 1 >= 4) {
        onAddRegion(b);
      }
    }
  };

  const cursorStyle =
    extractMode === "grid" || spacePan || toolMode === "pan"
      ? "grab"
      : toolMode === "select"
        ? "default"
        : "crosshair";

  return (
    <div ref={stageRef} className="crop-stage" style={{ height: 560, cursor: cursorStyle }}>
      <canvas
        ref={canvasRef}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
      <div className="crop-hud-pill">
        <span>{Math.round(scale * 100)}%</span>
        <span>·</span>
        <span>
          {imageWidth}×{imageHeight} px
        </span>
        {cursorImg && (
          <>
            <span>·</span>
            <span>
              ({cursorImg.x}, {cursorImg.y})
            </span>
          </>
        )}
        <span>·</span>
        <span>{extractMode === "grid" ? t("extract.hudGrid") : t("extract.hudFreeform")}</span>
      </div>
    </div>
  );
};
