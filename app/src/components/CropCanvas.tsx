import React, { useCallback, useEffect, useRef, useState } from "react";
import type { SuperClassName } from "../lib/tauri";
import { useI18n } from "../lib/i18n";

export type CropToolMode = "draw" | "select" | "pan";

export interface CropBoxItem {
  id: string;
  sourcePath: string;
  sourceFileName: string;
  class: SuperClassName;
  subclass: string;
  /** 0-based 闭区间像素坐标 */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  saved: boolean;
  savedPath?: string;
}

export interface ClassMeta {
  color: string;
  fill: string;
  fillSelected: string;
  shortLabel: string;
  label: string;
  keyHint: string;
}

/** Okabe-Ito 色盲友好配色，在绿色叶片与深浅背景上均保持高对比度 */
export const CLASS_META: Record<SuperClassName, ClassMeta> = {
  background: {
    color: "#0072B2",
    fill: "rgba(0, 114, 178, 0.16)",
    fillSelected: "rgba(0, 114, 178, 0.28)",
    shortLabel: "BG",
    label: "Background",
    keyHint: "1",
  },
  limb: {
    color: "#009E73",
    fill: "rgba(0, 158, 115, 0.16)",
    fillSelected: "rgba(0, 158, 115, 0.28)",
    shortLabel: "LIMB",
    label: "Limb (Healthy)",
    keyHint: "2",
  },
  lesion: {
    color: "#D55E00",
    fill: "rgba(213, 94, 0, 0.16)",
    fillSelected: "rgba(213, 94, 0, 0.28)",
    shortLabel: "LESION",
    label: "Lesion",
    keyHint: "3",
  },
};

type ResizeHandle = "nw" | "ne" | "sw" | "se";

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Props {
  imageWidth: number;
  imageHeight: number;
  previewJpegB64: string;
  regions: CropBoxItem[];
  selectedId: string | null;
  activeClass: SuperClassName;
  activeSubclass: string;
  mode: CropToolMode;
  spacePan: boolean;
  showSaved: boolean;
  zoomCommand: { seq: number; kind: "in" | "out" | "fit" | "one" };
  onAddRegion: (bounds: Bounds) => void;
  onSelectRegion: (id: string | null) => void;
  onUpdateRegion: (id: string, bounds: Bounds) => void;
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
): Bounds {
  const x0 = clamp(Math.floor(Math.min(ax, bx)), 0, Math.max(0, maxW - 1));
  const y0 = clamp(Math.floor(Math.min(ay, by)), 0, Math.max(0, maxH - 1));
  const x1 = clamp(Math.floor(Math.max(ax, bx)), 0, Math.max(0, maxW - 1));
  const y1 = clamp(Math.floor(Math.max(ay, by)), 0, Math.max(0, maxH - 1));
  return { x0, y0, x1, y1 };
}

export const CropCanvas: React.FC<Props> = ({
  imageWidth,
  imageHeight,
  previewJpegB64,
  regions,
  selectedId,
  activeClass,
  activeSubclass,
  mode,
  spacePan,
  showSaved,
  zoomCommand,
  onAddRegion,
  onSelectRegion,
  onUpdateRegion,
}) => {
  const { t } = useI18n();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [hoverPt, setHoverPt] = useState<{ x: number; y: number } | null>(null);
  const [drawDraft, setDrawDraft] = useState<{
    ax: number;
    ay: number;
    bx: number;
    by: number;
  } | null>(null);
  const [editPreview, setEditPreview] = useState<{ id: string; bounds: Bounds } | null>(null);
  const [hoverHandle, setHoverHandle] = useState<ResizeHandle | "move" | null>(null);

  const fittedKeyRef = useRef<string>("");

  const panStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  const editStateRef = useRef<{
    active: boolean;
    id: string;
    kind: "move" | ResizeHandle;
    startImgX: number;
    startImgY: number;
    orig: Bounds;
    latest: Bounds;
  } | null>(null);

  // 解码后端传来的预览 JPEG
  useEffect(() => {
    if (!previewJpegB64) {
      setImgEl(null);
      return;
    }
    const img = new Image();
    img.onload = () => setImgEl(img);
    img.src = `data:image/jpeg;base64,${previewJpegB64}`;
  }, [previewJpegB64]);

  // 监听容器尺寸变化（切换标签页隐藏/显示或缩放窗口时自动保持清晰）
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !imageWidth || !imageHeight) return;
    const availW = stage.clientWidth;
    const availH = stage.clientHeight;
    if (availW <= 0 || availH <= 0) return;
    const s = Math.min((availW - 28) / imageWidth, (availH - 28) / imageHeight, 2);
    const nextScale = Math.max(0.05, s);
    setScale(nextScale);
    setOffset({
      x: (availW - imageWidth * nextScale) / 2,
      y: (availH - imageHeight * nextScale) / 2,
    });
  }, [imageWidth, imageHeight]);

  // 当新图像加载且画布可见时自动适配视口
  useEffect(() => {
    if (!imageWidth || !imageHeight || stageSize.w <= 0 || stageSize.h <= 0) return;
    const key = `${previewJpegB64.slice(0, 32)}:${imageWidth}x${imageHeight}`;
    if (fittedKeyRef.current !== key) {
      fittedKeyRef.current = key;
      fitView();
    }
  }, [previewJpegB64, imageWidth, imageHeight, stageSize.w, stageSize.h, fitView]);

  useEffect(() => {
    if (zoomCommand.seq === 0) return;
    const stage = stageRef.current;
    if (!stage || !imageWidth || !imageHeight) return;
    const availW = stage.clientWidth;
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
      const factor = zoomCommand.kind === "in" ? 1.3 : 1 / 1.3;
      setScale((prev) => {
        const next = clamp(prev * factor, 0.05, 24);
        const cx = availW / 2;
        const cy = availH / 2;
        setOffset((o) => ({
          x: cx - ((cx - o.x) / prev) * next,
          y: cy - ((cy - o.y) / prev) * next,
        }));
        return next;
      });
    }
  }, [zoomCommand.seq, zoomCommand.kind, imageWidth, imageHeight, fitView]);

  const screenToImage = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - offset.x) / scale,
      y: (sy - offset.y) / scale,
    };
  };

  const hitTestHandle = (
    clientX: number,
    clientY: number,
    box: CropBoxItem,
  ): ResizeHandle | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const corners: { kind: ResizeHandle; ix: number; iy: number }[] = [
      { kind: "nw", ix: box.x0, iy: box.y0 },
      { kind: "ne", ix: box.x1 + 1, iy: box.y0 },
      { kind: "sw", ix: box.x0, iy: box.y1 + 1 },
      { kind: "se", ix: box.x1 + 1, iy: box.y1 + 1 },
    ];
    for (const c of corners) {
      const cx = offset.x + c.ix * scale;
      const cy = offset.y + c.iy * scale;
      if (Math.abs(sx - cx) <= 8 && Math.abs(sy - cy) <= 8) {
        return c.kind;
      }
    }
    return null;
  };

  const hitTestUnsavedBox = (imgX: number, imgY: number): CropBoxItem | null => {
    // 优先命中当前选中框，其次按绘制逆序命中上层未保存框
    const unsaved = regions.filter((r) => !r.saved);
    const sel = unsaved.find((r) => r.id === selectedId);
    if (sel && imgX >= sel.x0 && imgX <= sel.x1 + 1 && imgY >= sel.y0 && imgY <= sel.y1 + 1) {
      return sel;
    }
    for (let i = unsaved.length - 1; i >= 0; i--) {
      const r = unsaved[i];
      if (imgX >= r.x0 && imgX <= r.x1 + 1 && imgY >= r.y0 && imgY <= r.y1 + 1) {
        return r;
      }
    }
    return null;
  };

  // 绘制主画布
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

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

    if (imgEl) {
      ctx.save();
      ctx.translate(offset.x, offset.y);
      ctx.scale(scale, scale);
      ctx.imageSmoothingEnabled = scale < 2.5;
      ctx.drawImage(imgEl, 0, 0);
      ctx.restore();

      const drawBox = (
        bounds: Bounds,
        cls: SuperClassName,
        subclass: string,
        opts: { selected: boolean; saved: boolean; draft: boolean },
      ) => {
        const meta = CLASS_META[cls];
        const sx = offset.x + bounds.x0 * scale;
        const sy = offset.y + bounds.y0 * scale;
        const sw = (bounds.x1 - bounds.x0 + 1) * scale;
        const sh = (bounds.y1 - bounds.y0 + 1) * scale;

        ctx.save();
        // 半透明填充
        ctx.fillStyle = opts.saved
          ? "rgba(255, 255, 255, 0.06)"
          : opts.selected
            ? meta.fillSelected
            : meta.fill;
        ctx.fillRect(sx, sy, sw, sh);

        // 白色底边提升暗色背景可见度
        ctx.lineWidth = opts.selected ? 3.5 : 2.5;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
        if (opts.saved || opts.draft) {
          ctx.setLineDash([5, 4]);
        }
        ctx.strokeRect(sx, sy, sw, sh);

        // 类别语义描边
        ctx.lineWidth = opts.selected ? 2.2 : 1.6;
        ctx.strokeStyle = meta.color;
        ctx.strokeRect(sx, sy, sw, sh);
        ctx.setLineDash([]);

        // 左上角标签胶囊
        const wPx = bounds.x1 - bounds.x0 + 1;
        const hPx = bounds.y1 - bounds.y0 + 1;
        const shortName = t(`class.short.${cls}`);
        const tag = `${opts.saved ? "✓ " : ""}${shortName}${subclass ? `:${subclass}` : ""} ${wPx}×${hPx}`;
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        const textW = ctx.measureText(tag).width;
        const pillW = textW + 10;
        const pillH = 18;
        const pillX = clamp(sx, 2, Math.max(2, rect.width - pillW - 2));
        const pillY = sy >= pillH + 3 ? sy - pillH - 2 : sy + 2;

        ctx.fillStyle = opts.saved ? "rgba(24, 28, 34, 0.82)" : meta.color;
        ctx.fillRect(pillX, pillY, pillW, pillH);
        ctx.fillStyle = "#ffffff";
        ctx.textBaseline = "middle";
        ctx.fillText(tag, pillX + 5, pillY + pillH / 2 + 0.5);

        // 选中且未保存的框显示 4 个缩放角柄
        if (opts.selected && !opts.saved && !opts.draft) {
          const handleSize = 8;
          const pts = [
            [sx, sy],
            [sx + sw, sy],
            [sx, sy + sh],
            [sx + sw, sy + sh],
          ];
          for (const [hx, hy] of pts) {
            ctx.fillStyle = "#ffffff";
            ctx.strokeStyle = meta.color;
            ctx.lineWidth = 1.8;
            ctx.fillRect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize);
            ctx.strokeRect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize);
          }
        }
        ctx.restore();
      };

      // 先画已保存框，再画未保存框，最后画选中框
      for (const r of regions) {
        if (r.saved && !showSaved) continue;
        if (r.id === selectedId && !r.saved) continue;
        const b =
          editPreview && editPreview.id === r.id
            ? editPreview.bounds
            : { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 };
        drawBox(b, r.class, r.subclass, {
          selected: false,
          saved: r.saved,
          draft: false,
        });
      }

      const sel = regions.find((r) => r.id === selectedId && !r.saved);
      if (sel) {
        const b =
          editPreview && editPreview.id === sel.id
            ? editPreview.bounds
            : { x0: sel.x0, y0: sel.y0, x1: sel.x1, y1: sel.y1 };
        drawBox(b, sel.class, sel.subclass, {
          selected: true,
          saved: false,
          draft: false,
        });
      }

      // 绘制模式下的实时十字准星与草稿框
      if (drawDraft) {
        const b = normalizeBounds(
          drawDraft.ax,
          drawDraft.ay,
          drawDraft.bx,
          drawDraft.by,
          imageWidth,
          imageHeight,
        );
        drawBox(b, activeClass, activeSubclass.trim(), {
          selected: false,
          saved: false,
          draft: true,
        });
      } else if (mode === "draw" && !spacePan && hoverPt) {
        const cx = offset.x + (Math.floor(hoverPt.x) + 0.5) * scale;
        const cy = offset.y + (Math.floor(hoverPt.y) + 0.5) * scale;
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, rect.height);
        ctx.moveTo(0, cy);
        ctx.lineTo(rect.width, cy);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
  }, [
    imgEl,
    stageSize,
    scale,
    offset,
    regions,
    selectedId,
    showSaved,
    drawDraft,
    editPreview,
    activeClass,
    activeSubclass,
    mode,
    spacePan,
    hoverPt,
    imageWidth,
    imageHeight,
    t,
  ]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
    setScale((prev) => {
      const next = clamp(prev * factor, 0.05, 24);
      setOffset((o) => ({
        x: mx - ((mx - o.x) / prev) * next,
        y: my - ((my - o.y) / prev) * next,
      }));
      return next;
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!imgEl) return;

    // 空格按住、Pan 模式或中键/右键拖拽 -> 平移画布
    if (spacePan || mode === "pan" || e.button === 1 || e.button === 2) {
      e.preventDefault();
      panStateRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        origX: offset.x,
        origY: offset.y,
      };
      return;
    }

    if (e.button !== 0) return;
    const pt = screenToImage(e.clientX, e.clientY);
    if (!pt) return;

    if (mode === "select") {
      const sel = regions.find((r) => r.id === selectedId && !r.saved);
      if (sel) {
        const handle = hitTestHandle(e.clientX, e.clientY, sel);
        if (handle) {
          const orig: Bounds = { x0: sel.x0, y0: sel.y0, x1: sel.x1, y1: sel.y1 };
          editStateRef.current = {
            active: true,
            id: sel.id,
            kind: handle,
            startImgX: pt.x,
            startImgY: pt.y,
            orig,
            latest: orig,
          };
          setEditPreview({ id: sel.id, bounds: orig });
          return;
        }
      }

      const hit = hitTestUnsavedBox(pt.x, pt.y);
      if (hit) {
        onSelectRegion(hit.id);
        const orig: Bounds = { x0: hit.x0, y0: hit.y0, x1: hit.x1, y1: hit.y1 };
        editStateRef.current = {
          active: true,
          id: hit.id,
          kind: "move",
          startImgX: pt.x,
          startImgY: pt.y,
          orig,
          latest: orig,
        };
        setEditPreview({ id: hit.id, bounds: orig });
      } else {
        onSelectRegion(null);
      }
      return;
    }

    // Draw 模式：在图像范围内开始绘制新矩形框
    const cx = clamp(pt.x, 0, Math.max(0, imageWidth - 1));
    const cy = clamp(pt.y, 0, Math.max(0, imageHeight - 1));
    setDrawDraft({ ax: cx, ay: cy, bx: cx, by: cy });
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

    const pt = screenToImage(e.clientX, e.clientY);
    if (!pt) return;

    if (pt.x >= 0 && pt.y >= 0 && pt.x < imageWidth && pt.y < imageHeight) {
      setHoverPt({ x: Math.floor(pt.x), y: Math.floor(pt.y) });
    } else {
      setHoverPt(null);
    }

    if (drawDraft) {
      setDrawDraft({
        ...drawDraft,
        bx: clamp(pt.x, 0, Math.max(0, imageWidth - 1)),
        by: clamp(pt.y, 0, Math.max(0, imageHeight - 1)),
      });
      return;
    }

    if (editStateRef.current?.active) {
      const st = editStateRef.current;
      const dx = Math.round(pt.x - st.startImgX);
      const dy = Math.round(pt.y - st.startImgY);
      let next: Bounds = { ...st.orig };

      if (st.kind === "move") {
        const w = st.orig.x1 - st.orig.x0;
        const h = st.orig.y1 - st.orig.y0;
        const nx0 = clamp(st.orig.x0 + dx, 0, Math.max(0, imageWidth - 1 - w));
        const ny0 = clamp(st.orig.y0 + dy, 0, Math.max(0, imageHeight - 1 - h));
        next = { x0: nx0, y0: ny0, x1: nx0 + w, y1: ny0 + h };
      } else {
        let { x0, y0, x1, y1 } = st.orig;
        if (st.kind === "nw" || st.kind === "sw") {
          x0 = clamp(st.orig.x0 + dx, 0, x1 - 1);
        }
        if (st.kind === "ne" || st.kind === "se") {
          x1 = clamp(st.orig.x1 + dx, x0 + 1, Math.max(1, imageWidth - 1));
        }
        if (st.kind === "nw" || st.kind === "ne") {
          y0 = clamp(st.orig.y0 + dy, 0, y1 - 1);
        }
        if (st.kind === "sw" || st.kind === "se") {
          y1 = clamp(st.orig.y1 + dy, y0 + 1, Math.max(1, imageHeight - 1));
        }
        next = { x0, y0, x1, y1 };
      }
      st.latest = next;
      setEditPreview({ id: st.id, bounds: next });
      return;
    }

    if (mode === "select" && !spacePan) {
      const sel = regions.find((r) => r.id === selectedId && !r.saved);
      if (sel) {
        const h = hitTestHandle(e.clientX, e.clientY, sel);
        if (h) {
          setHoverHandle(h);
          return;
        }
      }
      const hit = hitTestUnsavedBox(pt.x, pt.y);
      setHoverHandle(hit ? "move" : null);
    } else {
      setHoverHandle(null);
    }
  };

  const finishInteraction = () => {
    if (panStateRef.current.active) {
      panStateRef.current.active = false;
    }

    if (drawDraft) {
      const b = normalizeBounds(
        drawDraft.ax,
        drawDraft.ay,
        drawDraft.bx,
        drawDraft.by,
        imageWidth,
        imageHeight,
      );
      setDrawDraft(null);
      const w = b.x1 - b.x0 + 1;
      const h = b.y1 - b.y0 + 1;
      if (w >= 2 && h >= 2) {
        onAddRegion(b);
      }
    }

    if (editStateRef.current?.active) {
      const st = editStateRef.current;
      editStateRef.current = null;
      setEditPreview(null);
      const changed =
        st.latest.x0 !== st.orig.x0 ||
        st.latest.y0 !== st.orig.y0 ||
        st.latest.x1 !== st.orig.x1 ||
        st.latest.y1 !== st.orig.y1;
      if (changed) {
        onUpdateRegion(st.id, st.latest);
      }
    }
  };

  let cursor = "crosshair";
  if (panStateRef.current.active) {
    cursor = "grabbing";
  } else if (spacePan || mode === "pan") {
    cursor = "grab";
  } else if (mode === "select") {
    if (hoverHandle === "nw" || hoverHandle === "se") cursor = "nwse-resize";
    else if (hoverHandle === "ne" || hoverHandle === "sw") cursor = "nesw-resize";
    else if (hoverHandle === "move") cursor = "move";
    else cursor = "default";
  }

  let activeBoundsText = "";
  if (drawDraft) {
    const b = normalizeBounds(
      drawDraft.ax,
      drawDraft.ay,
      drawDraft.bx,
      drawDraft.by,
      imageWidth,
      imageHeight,
    );
    const w = b.x1 - b.x0 + 1;
    const h = b.y1 - b.y0 + 1;
    activeBoundsText = ` · ${w}×${h} (${(w * h).toLocaleString()} px)`;
  } else if (editPreview) {
    const { x0, y0, x1, y1 } = editPreview.bounds;
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    activeBoundsText = ` · ${w}×${h} (${(w * h).toLocaleString()} px)`;
  }

  const activeLabel = `${t(`class.${activeClass}`)}${activeSubclass.trim() ? `/${activeSubclass.trim()}` : ""}`;

  return (
    <div ref={stageRef} className="canvas-stage" style={{ height: 540 }}>
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: "100%", display: "block", cursor }}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={finishInteraction}
        onMouseLeave={finishInteraction}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div className="canvas-hud">
        <span>{Math.round(scale * 100)}%</span>
        {hoverPt && (
          <span>
            {" "}
            · ({hoverPt.x}, {hoverPt.y})
          </span>
        )}
        {activeBoundsText && <span>{activeBoundsText}</span>}
        <span style={{ opacity: 0.85 }}>
          {" "}
          · {t("crop.hudHint", { cls: activeLabel })}
        </span>
      </div>
    </div>
  );
};
