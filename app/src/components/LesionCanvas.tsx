import React, { useEffect, useMemo, useRef, useState } from "react";
import type { EditLeafMaskMeta, LesionRow } from "../lib/tauri";
import { useI18n } from "../lib/i18n";

export type InteractionMode = "click" | "box" | "pan";

export interface DecodedLeafMask {
  meta: EditLeafMaskMeta;
  labels: Uint32Array;
}

interface Props {
  imageWidth: number;
  imageHeight: number;
  originalJpegB64: string;
  leafMask: Uint32Array;
  leaves: DecodedLeafMask[];
  lesions: LesionRow[];
  selectedKeys: Set<string>;
  mode: InteractionMode;
  splitView: boolean;
  showIds: boolean;
  hideRemoved: boolean;
  lesionBorderHex: string;
  lesionBorderAlpha: number;
  lesionBodyHex: string;
  lesionBodyAlpha: number;
  leafBorderHex: string;
  leafBorderAlpha: number;
  zoomCommand: { seq: number; kind: "in" | "out" | "fit" | "one" };
  onToggleLesions: (keys: string[]) => void;
}

export function lesionKey(leafNumber: number, lesionNumber: number): string {
  return `${leafNumber}:${lesionNumber}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length < 6) return [0, 0, 255];
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

export const LesionCanvas: React.FC<Props> = ({
  imageWidth,
  imageHeight,
  originalJpegB64,
  leafMask,
  leaves,
  lesions,
  selectedKeys,
  mode,
  splitView,
  showIds,
  hideRemoved,
  lesionBorderHex,
  lesionBorderAlpha,
  lesionBodyHex,
  lesionBodyAlpha,
  leafBorderHex,
  leafBorderAlpha,
  zoomCommand,
  onToggleLesions,
}) => {
  const { t } = useI18n();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const rightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const leftCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [hoverInfo, setHoverInfo] = useState<LesionRow | null>(null);
  const [hoverImgPt, setHoverImgPt] = useState<{ x: number; y: number } | null>(null);
  const [dragBox, setDragBox] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);

  const panStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  // 解码原图
  useEffect(() => {
    const img = new Image();
    img.onload = () => setImgEl(img);
    img.src = `data:image/jpeg;base64,${originalJpegB64}`;
  }, [originalJpegB64]);

  const fitView = () => {
    const stage = stageRef.current;
    if (!stage || !imageWidth || !imageHeight) return;
    const availW = splitView ? stage.clientWidth / 2 : stage.clientWidth;
    const availH = stage.clientHeight;
    const s = Math.min((availW - 24) / imageWidth, (availH - 24) / imageHeight, 2);
    const nextScale = Math.max(0.05, s);
    setScale(nextScale);
    setOffset({
      x: (availW - imageWidth * nextScale) / 2,
      y: (availH - imageHeight * nextScale) / 2,
    });
  };

  useEffect(() => {
    fitView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageWidth, imageHeight, splitView]);

  useEffect(() => {
    if (zoomCommand.seq === 0) return;
    const stage = stageRef.current;
    if (!stage) return;
    const availW = splitView ? stage.clientWidth / 2 : stage.clientWidth;
    const availH = stage.clientHeight;
    if (zoomCommand.kind === "fit") {
      fitView();
    } else if (zoomCommand.kind === "one") {
      setScale(1);
      setOffset({
        x: (availW - imageWidth) / 2,
        y: (availH - imageHeight) / 2,
      });
    } else {
      const factor = zoomCommand.kind === "in" ? 1.25 : 0.8;
      setScale((prev) => {
        const next = Math.min(16, Math.max(0.1, prev * factor));
        const cx = availW / 2;
        const cy = availH / 2;
        setOffset((o) => ({
          x: cx - ((cx - o.x) / prev) * next,
          y: cy - ((cy - o.y) / prev) * next,
        }));
        return next;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomCommand.seq]);

  const lesionMap = useMemo(() => {
    const m = new Map<string, LesionRow>();
    for (const r of lesions) {
      if (r.lesion_number > 0) {
        m.set(lesionKey(r.leaf_number, r.lesion_number), r);
      }
    }
    return m;
  }, [lesions]);

  // 离屏生成病斑/叶片透明叠加层（纯内存操作，无硬盘 I/O，<8ms 完成）
  const overlayCanvas = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = imageWidth;
    c.height = imageHeight;
    const ctx = c.getContext("2d");
    if (!ctx || imageWidth === 0 || imageHeight === 0) return c;

    const imgData = ctx.createImageData(imageWidth, imageHeight);
    const data = imgData.data;

    const [lbR, lbG, lbB] = hexToRgb(leafBorderHex);
    const lbA = Math.round(leafBorderAlpha * 255);
    if (lbA > 0 && leafMask.length === imageWidth * imageHeight) {
      for (let y = 0; y < imageHeight; y++) {
        const row = y * imageWidth;
        for (let x = 0; x < imageWidth; x++) {
          const idx = row + x;
          const lbl = leafMask[idx];
          if (lbl === 0) continue;
          const isEdge =
            x === 0 ||
            y === 0 ||
            x + 1 === imageWidth ||
            y + 1 === imageHeight ||
            leafMask[idx - 1] !== lbl ||
            leafMask[idx + 1] !== lbl ||
            leafMask[idx - imageWidth] !== lbl ||
            leafMask[idx + imageWidth] !== lbl;
          if (isEdge) {
            const p = idx * 4;
            data[p] = lbR;
            data[p + 1] = lbG;
            data[p + 2] = lbB;
            data[p + 3] = lbA;
          }
        }
      }
    }

    const [kBrR, kBrG, kBrB] = hexToRgb(lesionBorderHex);
    const kBrA = Math.round(lesionBorderAlpha * 255);
    const [kBdR, kBdG, kBdB] = hexToRgb(lesionBodyHex);
    const kBdA = Math.round(lesionBodyAlpha * 255);

    for (const lf of leaves) {
      const { x_min, y_min, mask_width: mw, mask_height: mh, leaf_number } = lf.meta;
      const labels = lf.labels;
      for (let dy = 0; dy < mh; dy++) {
        const lRow = dy * mw;
        const gRow = (y_min + dy) * imageWidth + x_min;
        for (let dx = 0; dx < mw; dx++) {
          const lbl = labels[lRow + dx];
          if (lbl === 0) continue;
          const key = lesionKey(leaf_number, lbl);
          const rowInfo = lesionMap.get(key);
          if (!rowInfo) continue;

          const isRemoved = rowInfo.lesion_status === "remove";
          if (isRemoved && hideRemoved) continue;

          const isSel = selectedKeys.has(key);
          const isEdge =
            dx === 0 ||
            dy === 0 ||
            dx + 1 === mw ||
            dy + 1 === mh ||
            labels[lRow + dx - 1] !== lbl ||
            labels[lRow + dx + 1] !== lbl ||
            labels[lRow + dx - mw] !== lbl ||
            labels[lRow + dx + mw] !== lbl;

          const p = (gRow + dx) * 4;
          if (isSel) {
            data[p] = 186;
            data[p + 1] = 85;
            data[p + 2] = 211;
            data[p + 3] = isEdge ? 240 : 120;
          } else if (isRemoved) {
            if (isEdge) {
              data[p] = 235;
              data[p + 1] = 64;
              data[p + 2] = 52;
              data[p + 3] = 210;
            } else {
              data[p] = 235;
              data[p + 1] = 64;
              data[p + 2] = 52;
              data[p + 3] = 45;
            }
          } else if (isEdge && kBrA > 0) {
            data[p] = kBrR;
            data[p + 1] = kBrG;
            data[p + 2] = kBrB;
            data[p + 3] = kBrA;
          } else if (!isEdge && kBdA > 0) {
            data[p] = kBdR;
            data[p + 1] = kBdG;
            data[p + 2] = kBdB;
            data[p + 3] = kBdA;
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return c;
  }, [
    imageWidth,
    imageHeight,
    leafMask,
    leaves,
    lesionMap,
    selectedKeys,
    hideRemoved,
    lesionBorderHex,
    lesionBorderAlpha,
    lesionBodyHex,
    lesionBodyAlpha,
    leafBorderHex,
    leafBorderAlpha,
  ]);

  // 绘制主画布（及分屏左侧原图画布）
  useEffect(() => {
    const drawTarget = (canvas: HTMLCanvasElement | null, withOverlay: boolean) => {
      if (!canvas || !imgEl) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = "#111317";
      ctx.fillRect(0, 0, rect.width, rect.height);

      ctx.translate(offset.x, offset.y);
      ctx.scale(scale, scale);
      ctx.imageSmoothingEnabled = scale < 3;
      ctx.drawImage(imgEl, 0, 0);

      if (withOverlay) {
        ctx.drawImage(overlayCanvas, 0, 0);
      }

      if (showIds) {
        ctx.font = `${Math.max(10, 12 / scale)}px -apple-system, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (const r of lesions) {
          if (r.lesion_number === 0) continue;
          if (r.lesion_status === "remove" && hideRemoved) continue;
          const x = r.m_cx - 1;
          const y = r.m_cy - 1;
          ctx.fillStyle = r.lesion_status === "remove" ? "#ff6b6b" : "#7CFFB2";
          ctx.fillText(String(r.lesion_number), x, y);
        }
      }

      // 悬停高亮十字准星（分屏两侧同步显示）
      if (hoverImgPt) {
        const s = 8 / scale;
        ctx.strokeStyle = "#ff6347";
        ctx.lineWidth = 1.5 / scale;
        ctx.beginPath();
        ctx.moveTo(hoverImgPt.x - s, hoverImgPt.y);
        ctx.lineTo(hoverImgPt.x + s, hoverImgPt.y);
        ctx.moveTo(hoverImgPt.x, hoverImgPt.y - s);
        ctx.lineTo(hoverImgPt.x, hoverImgPt.y + s);
        ctx.stroke();
      }

      // 框选矩形
      if (withOverlay && dragBox) {
        const bx = Math.min(dragBox.x0, dragBox.x1);
        const by = Math.min(dragBox.y0, dragBox.y1);
        const bw = Math.abs(dragBox.x1 - dragBox.x0);
        const bh = Math.abs(dragBox.y1 - dragBox.y0);
        ctx.strokeStyle = "#3fa97e";
        ctx.fillStyle = "rgba(63, 169, 126, 0.16)";
        ctx.lineWidth = 1.5 / scale;
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeRect(bx, by, bw, bh);
      }

      ctx.restore();
    };

    drawTarget(rightCanvasRef.current, true);
    if (splitView) {
      drawTarget(leftCanvasRef.current, false);
    }
  }, [imgEl, overlayCanvas, offset, scale, showIds, hideRemoved, lesions, hoverImgPt, dragBox, splitView]);

  const clientToImage = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    return {
      cx,
      cy,
      ix: (cx - offset.x) / scale,
      iy: (cy - offset.y) / scale,
    };
  };

  // 像素级精确命中测试 + 12px 质心回退
  const hitTestLesion = (ix: number, iy: number): LesionRow | null => {
    const px = Math.floor(ix);
    const py = Math.floor(iy);
    for (const lf of leaves) {
      const m = lf.meta;
      if (px >= m.x_min && px <= m.x_max && py >= m.y_min && py <= m.y_max) {
        const lbl = lf.labels[(py - m.y_min) * m.mask_width + (px - m.x_min)];
        if (lbl > 0) {
          const hit = lesionMap.get(lesionKey(m.leaf_number, lbl));
          if (hit) return hit;
        }
      }
    }
    let best: LesionRow | null = null;
    let bestDist = 12 / Math.min(scale, 1);
    for (const r of lesions) {
      if (r.lesion_number === 0) continue;
      const d = Math.hypot(r.m_cx - 1 - ix, r.m_cy - 1 - iy);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return best;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setScale((prev) => {
      const next = Math.min(16, Math.max(0.1, prev * factor));
      setOffset((o) => ({
        x: cx - ((cx - o.x) / prev) * next,
        y: cy - ((cy - o.y) / prev) * next,
      }));
      return next;
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { ix, iy } = clientToImage(e);
    if (mode === "pan" || e.button === 1 || e.altKey) {
      panStateRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        origX: offset.x,
        origY: offset.y,
      };
      return;
    }
    if (mode === "box") {
      setDragBox({ x0: ix, y0: iy, x1: ix, y1: iy });
      return;
    }
    if (mode === "click") {
      const hit = hitTestLesion(ix, iy);
      if (hit) {
        onToggleLesions([lesionKey(hit.leaf_number, hit.lesion_number)]);
      }
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (panStateRef.current.active) {
      const dx = e.clientX - panStateRef.current.startX;
      const dy = e.clientY - panStateRef.current.startY;
      setOffset({
        x: panStateRef.current.origX + dx,
        y: panStateRef.current.origY + dy,
      });
      return;
    }
    const { ix, iy } = clientToImage(e);
    setHoverImgPt({ x: ix, y: iy });
    if (dragBox) {
      setDragBox((prev) => (prev ? { ...prev, x1: ix, y1: iy } : null));
    } else {
      setHoverInfo(hitTestLesion(ix, iy));
    }
  };

  const handleMouseUp = () => {
    if (panStateRef.current.active) {
      panStateRef.current.active = false;
      return;
    }
    if (dragBox) {
      const minX = Math.min(dragBox.x0, dragBox.x1);
      const maxX = Math.max(dragBox.x0, dragBox.x1);
      const minY = Math.min(dragBox.y0, dragBox.y1);
      const maxY = Math.max(dragBox.y0, dragBox.y1);
      const keys: string[] = [];
      for (const r of lesions) {
        if (r.lesion_number === 0) continue;
        const cx = r.m_cx - 1;
        const cy = r.m_cy - 1;
        if (cx >= minX && cx <= maxX && cy >= minY && cy <= maxY) {
          keys.push(lesionKey(r.leaf_number, r.lesion_number));
        }
      }
      setDragBox(null);
      if (keys.length > 0) {
        onToggleLesions(keys);
      }
    }
  };

  const cursorStyle =
    mode === "pan" ? "grab" : mode === "box" ? "crosshair" : "pointer";

  return (
    <div
      ref={stageRef}
      className="canvas-stage"
      style={{ display: "grid", gridTemplateColumns: splitView ? "1fr 1fr" : "1fr" }}
    >
      {splitView && (
        <canvas
          ref={leftCanvasRef}
          style={{
            width: "100%",
            height: "100%",
            display: "block",
            borderRight: "1px solid var(--border)",
            cursor: cursorStyle,
          }}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            panStateRef.current.active = false;
            setHoverImgPt(null);
            setHoverInfo(null);
          }}
        />
      )}
      <canvas
        ref={rightCanvasRef}
        style={{ width: "100%", height: "100%", display: "block", cursor: cursorStyle }}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          panStateRef.current.active = false;
          setHoverImgPt(null);
          setHoverInfo(null);
        }}
      />
      <div className="canvas-hud">
        {Math.round(scale * 100)}%
        {hoverInfo
          ? `  |  ${t("edit.hud.lesion", {
              leaf: hoverInfo.leaf_number,
              id: hoverInfo.lesion_number,
              area: hoverInfo.lesion_surface,
              status: hoverInfo.lesion_status.toUpperCase(),
            })}`
          : hoverImgPt
            ? `  |  (${Math.round(hoverImgPt.x)}, ${Math.round(hoverImgPt.y)})`
            : `  |  ${t("edit.hud.hint")}`}
      </div>
    </div>
  );
};
