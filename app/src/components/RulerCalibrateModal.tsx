import React, { useCallback, useEffect, useRef, useState } from "react";
import { Image as ImageIcon, Maximize2, Ruler, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  listSourceImages,
  loadSourceImage,
  pickImageFiles,
  type SourceImagePayload,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";

interface Props {
  open: boolean;
  initialImagesDir: string;
  onClose: () => void;
  onApply: (pxPerCm: number) => void;
}

interface Pt {
  x: number;
  y: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export const RulerCalibrateModal: React.FC<Props> = ({
  open,
  initialImagesDir,
  onClose,
  onApply,
}) => {
  const { t } = useI18n();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [loaded, setLoaded] = useState<SourceImagePayload | null>(null);
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [line, setLine] = useState<{ p0: Pt; p1: Pt } | null>(null);
  const [knownCm, setKnownCm] = useState(1);
  const [spacePan, setSpacePan] = useState(false);

  const dragModeRef = useRef<"none" | "draw" | "pan">("none");
  const panStartRef = useRef({ sx: 0, sy: 0, ox: 0, oy: 0 });

  const loadImagePath = useCallback(async (path: string) => {
    setLoading(true);
    setError(null);
    setLine(null);
    try {
      const payload = await loadSourceImage(path);
      setLoaded(payload);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // 打开弹窗时自动尝试载入待测目录的第一张图，减少一次选图操作
  useEffect(() => {
    if (!open) return;
    if (loaded || !initialImagesDir.trim()) return;
    listSourceImages(initialImagesDir.trim())
      .then((list) => {
        if (list.length > 0) {
          loadImagePath(list[0].path);
        }
      })
      .catch(() => {
        /* 目录为空或尚未选择时忽略 */
      });
  }, [open, initialImagesDir, loaded, loadImagePath]);

  useEffect(() => {
    if (!loaded?.preview_jpeg_b64) {
      setImgEl(null);
      return;
    }
    const img = new Image();
    img.onload = () => setImgEl(img);
    img.src = `data:image/jpeg;base64,${loaded.preview_jpeg_b64}`;
  }, [loaded?.preview_jpeg_b64]);

  const fitView = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !loaded) return;
    const availW = stage.clientWidth;
    const availH = stage.clientHeight;
    if (availW <= 0 || availH <= 0) return;
    const next = Math.max(
      0.05,
      Math.min((availW - 24) / loaded.width, (availH - 24) / loaded.height, 2),
    );
    setScale(next);
    setOffset({
      x: (availW - loaded.width * next) / 2,
      y: (availH - loaded.height * next) / 2,
    });
  }, [loaded]);

  useEffect(() => {
    if (open && loaded) {
      fitView();
    }
  }, [open, loaded, fitView]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.code === "Space" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        setSpacePan(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePan(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [open, onClose]);

  // 绘制标尺画布
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const tw = Math.max(1, Math.round(rect.width * dpr));
    const th = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#101216";
    ctx.fillRect(0, 0, rect.width, rect.height);

    if (imgEl) {
      ctx.save();
      ctx.translate(offset.x, offset.y);
      ctx.scale(scale, scale);
      ctx.imageSmoothingEnabled = scale < 2.5;
      ctx.drawImage(imgEl, 0, 0);
      ctx.restore();

      if (line) {
        const sx0 = offset.x + line.p0.x * scale;
        const sy0 = offset.y + line.p0.y * scale;
        const sx1 = offset.x + line.p1.x * scale;
        const sy1 = offset.y + line.p1.y * scale;

        ctx.save();
        ctx.lineCap = "round";
        ctx.strokeStyle = "rgba(255,255,255,0.92)";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();

        ctx.strokeStyle = "#0F6E51";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();

        for (const [cx, cy] of [
          [sx0, sy0],
          [sx1, sy1],
        ]) {
          ctx.fillStyle = "#ffffff";
          ctx.strokeStyle = "#D55E00";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }, [open, imgEl, scale, offset, line]);

  if (!open) return null;

  const screenToImage = (clientX: number, clientY: number): Pt | null => {
    const canvas = canvasRef.current;
    if (!canvas || !loaded) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: clamp((clientX - rect.left - offset.x) / scale, 0, loaded.width - 1),
      y: clamp((clientY - rect.top - offset.y) / scale, 0, loaded.height - 1),
    };
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
    setScale((prev) => {
      const next = clamp(prev * factor, 0.05, 16);
      setOffset((o) => ({
        x: mx - ((mx - o.x) / prev) * next,
        y: my - ((my - o.y) / prev) * next,
      }));
      return next;
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!imgEl) return;
    if (spacePan || e.button === 1 || e.button === 2) {
      e.preventDefault();
      dragModeRef.current = "pan";
      panStartRef.current = { sx: e.clientX, sy: e.clientY, ox: offset.x, oy: offset.y };
      return;
    }
    if (e.button !== 0) return;
    const pt = screenToImage(e.clientX, e.clientY);
    if (!pt) return;
    dragModeRef.current = "draw";
    setLine({ p0: pt, p1: pt });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (dragModeRef.current === "pan") {
      setOffset({
        x: panStartRef.current.ox + (e.clientX - panStartRef.current.sx),
        y: panStartRef.current.oy + (e.clientY - panStartRef.current.sy),
      });
      return;
    }
    if (dragModeRef.current === "draw") {
      const pt = screenToImage(e.clientX, e.clientY);
      if (pt) setLine((prev) => (prev ? { ...prev, p1: pt } : null));
    }
  };

  const finishDrag = () => {
    dragModeRef.current = "none";
  };

  const distPx = line
    ? Math.hypot(line.p1.x - line.p0.x, line.p1.y - line.p0.y)
    : 0;
  const pxPerCm = distPx >= 2 && knownCm > 0 ? distPx / knownCm : null;

  const zoomStep = (factor: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const cx = stage.clientWidth / 2;
    const cy = stage.clientHeight / 2;
    setScale((prev) => {
      const next = clamp(prev * factor, 0.05, 16);
      setOffset((o) => ({
        x: cx - ((cx - o.x) / prev) * next,
        y: cy - ((cy - o.y) / prev) * next,
      }));
      return next;
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="page-header" style={{ marginBottom: 12 }}>
          <div>
            <h2 className="page-title" style={{ fontSize: 18, display: "flex", alignItems: "center", gap: 8 }}>
              <Ruler size={18} /> {t("ruler.title")}
            </h2>
            <p className="page-desc">{t("ruler.desc")}</p>
          </div>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {error && <div className="alert-err">{error}</div>}

        <div className="toolbar" style={{ marginBottom: 10, justifyContent: "space-between" }}>
          <div className="toolbar">
            <button
              className="btn btn-sm"
              onClick={async () => {
                const picked = await pickImageFiles(t("ruler.pickImage"));
                if (picked.length > 0) loadImagePath(picked[0]);
              }}
            >
              <ImageIcon size={14} /> {t("ruler.pickImage")}
            </button>
            {loaded && (
              <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {loaded.file_name} ({loaded.width}×{loaded.height})
              </span>
            )}
          </div>
          <div className="toolbar">
            <button className="btn btn-sm" onClick={() => zoomStep(1.3)}>
              <ZoomIn size={14} />
            </button>
            <button className="btn btn-sm" onClick={() => zoomStep(1 / 1.3)}>
              <ZoomOut size={14} />
            </button>
            <button className="btn btn-sm" onClick={fitView}>
              <Maximize2 size={14} /> {t("common.fit")}
            </button>
          </div>
        </div>

        <div ref={stageRef} className="canvas-stage" style={{ height: 390, marginBottom: 14 }}>
          {loaded ? (
            <>
              <canvas
                ref={canvasRef}
                style={{
                  width: "100%",
                  height: "100%",
                  display: "block",
                  cursor: spacePan ? "grab" : "crosshair",
                }}
                onWheel={handleWheel}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={finishDrag}
                onMouseLeave={finishDrag}
                onContextMenu={(e) => e.preventDefault()}
              />
              <div className="canvas-hud">
                {t("ruler.hud", { zoom: Math.round(scale * 100) })}
              </div>
            </>
          ) : (
            <div
              style={{
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#9aa2b1",
                padding: 24,
                textAlign: "center",
                fontSize: 13,
              }}
            >
              {loading ? t("common.loading") : t("ruler.emptyHint")}
            </div>
          )}
        </div>

        <div className="grid-4" style={{ marginBottom: 14, alignItems: "end" }}>
          <div className="field">
            <label>{t("ruler.realLength")}</label>
            <input
              type="number"
              min="0.01"
              step="0.5"
              value={knownCm}
              onChange={(e) => setKnownCm(Number(e.target.value))}
            />
            <div className="toolbar" style={{ gap: 5, marginTop: 2 }}>
              {[1, 2, 5, 10].map((v) => (
                <button
                  key={v}
                  className={`chip-btn ${knownCm === v ? "active" : ""}`}
                  onClick={() => setKnownCm(v)}
                >
                  {v} cm
                </button>
              ))}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">{t("ruler.measuredPx")}</div>
            <div className="kpi-value">{distPx > 0 ? `${distPx.toFixed(1)} px` : "—"}</div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">{t("ruler.resultScale")}</div>
            <div className="kpi-value accent">
              {pxPerCm ? `${pxPerCm.toFixed(2)} px/cm` : "—"}
            </div>
            {pxPerCm && (
              <div className="kpi-sub">{(pxPerCm * pxPerCm).toFixed(1)} px/cm²</div>
            )}
          </div>

          <div className="kpi-card">
            <div className="kpi-label">{t("ruler.equivDpi")}</div>
            <div className="kpi-value">{pxPerCm ? `${(pxPerCm * 2.54).toFixed(1)} DPI` : "—"}</div>
          </div>
        </div>

        <div className="toolbar" style={{ justifyContent: "flex-end" }}>
          <button className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            className="btn btn-primary"
            disabled={!pxPerCm}
            onClick={() => {
              if (pxPerCm) {
                onApply(Number(pxPerCm.toFixed(4)));
                onClose();
              }
            }}
          >
            {t("ruler.apply")}
          </button>
        </div>
      </div>
    </div>
  );
};
