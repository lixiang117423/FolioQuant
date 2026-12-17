import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FolderOpen,
  Grid2x2,
  Hand,
  Images,
  Layers,
  Maximize2,
  MousePointer2,
  Save,
  Scissors,
  Trash2,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  exportGridSamples,
  exportSampleCrops,
  listSourceImages,
  loadSourceImage,
  pickFolder,
  pickImageFiles,
  type GridExtractConfig,
  type SourceImageEntry,
  type SourceImagePayload,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";
import {
  computeGridBoxes,
  ExtractCanvas,
  type ExtractBounds,
  type ExtractBoxItem,
  type ExtractMode,
  type ExtractToolMode,
} from "../components/ExtractCanvas";

interface Props {
  active: boolean;
  initialSampleDir: string;
  workerThreads: number;
  maxCores: number;
  onSampleDirChange: (dir: string) => void;
  onGoToTrainingPatches: (sampleDir: string) => void;
  onGoToAnalysis: (sampleDir: string) => void;
}

function fileNameFromPath(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function stemFromFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function makeSampleId(): string {
  return `smp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isTypingElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export const ExtractPage: React.FC<Props> = ({
  active,
  initialSampleDir,
  workerThreads,
  onSampleDirChange,
  onGoToTrainingPatches,
  onGoToAnalysis,
}) => {
  const { t } = useI18n();
  const [sourceDir, setSourceDir] = useState("");
  const [sourceImages, setSourceImages] = useState<SourceImageEntry[]>([]);
  const [activeImagePath, setActiveImagePath] = useState("");
  const [loadedImage, setLoadedImage] = useState<SourceImagePayload | null>(null);
  const [loadingImage, setLoadingImage] = useState(false);

  const [outputDir, setOutputDir] = useState(initialSampleDir);
  const [outputSampleCount, setOutputSampleCount] = useState(0);

  const [extractMode, setExtractMode] = useState<ExtractMode>("freeform");
  const [toolMode, setToolMode] = useState<ExtractToolMode>("draw");
  const [spacePan, setSpacePan] = useState(false);
  const [showSaved, setShowSaved] = useState(true);
  const [zoomCmd, setZoomCmd] = useState<{ seq: number; kind: "in" | "out" | "fit" | "one" }>({
    seq: 0,
    kind: "fit",
  });

  const [regions, setRegions] = useState<ExtractBoxItem[]>([]);
  const [undoStack, setUndoStack] = useState<ExtractBoxItem[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listScope, setListScope] = useState<"current" | "all">("current");

  const [gridConfig, setGridConfig] = useState<GridExtractConfig>({
    cols: 2,
    rows: 2,
    outer_top: 0,
    outer_right: 0,
    outer_bottom: 0,
    outer_left: 0,
    cell_padding: 0,
    num_order: "bottom",
  });

  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeImageRef = useRef(activeImagePath);
  activeImageRef.current = activeImagePath;

  const refreshOutputCount = useCallback(async (dir: string) => {
    const trimmed = dir.trim();
    if (!trimmed) {
      setOutputSampleCount(0);
      return;
    }
    try {
      const list = await listSourceImages(trimmed);
      setOutputSampleCount(list.length);
    } catch {
      setOutputSampleCount(0);
    }
  }, []);

  useEffect(() => {
    if (initialSampleDir && initialSampleDir !== outputDir) {
      setOutputDir(initialSampleDir);
      refreshOutputCount(initialSampleDir);
    }
  }, [initialSampleDir, outputDir, refreshOutputCount]);

  useEffect(() => {
    if (!activeImagePath) {
      setLoadedImage(null);
      return;
    }
    let cancelled = false;
    setLoadingImage(true);
    setError(null);
    loadSourceImage(activeImagePath)
      .then((payload) => {
        if (!cancelled) setLoadedImage(payload);
      })
      .catch((e) => {
        if (!cancelled) {
          setLoadedImage(null);
          setError(String(e));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingImage(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeImagePath]);

  const handleBrowseSourceFolder = async () => {
    const dir = await pickFolder(t("extract.sourceImages"));
    if (!dir) return;
    setError(null);
    setNotice(null);
    try {
      const list = await listSourceImages(dir);
      setSourceDir(dir);
      setSourceImages(list);
      setActiveImagePath(list.length > 0 ? list[0].path : "");
      if (list.length === 0) {
        setError(t("extract.noImagesFound"));
      }
      if (!outputDir.trim()) {
        const clean = dir.replace(/[\\/]+$/, "");
        const suggested = `${clean}_samples`;
        setOutputDir(suggested);
        onSampleDirChange(suggested);
        refreshOutputCount(suggested);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const handlePickSourceFiles = async () => {
    const files = await pickImageFiles(t("extract.pickImages"));
    if (!files.length) return;
    setError(null);
    setNotice(null);
    const entries: SourceImageEntry[] = files.map((p) => {
      const file_name = fileNameFromPath(p);
      return { path: p, file_name, stem: stemFromFileName(file_name) };
    });
    setSourceImages((prev) => {
      const seen = new Set(prev.map((x) => x.path));
      const merged = [...prev];
      for (const e of entries) {
        if (!seen.has(e.path)) {
          seen.add(e.path);
          merged.push(e);
        }
      }
      return merged;
    });
    if (!activeImagePath && entries.length > 0) {
      setActiveImagePath(entries[0].path);
    }
  };

  const handleBrowseOutputDir = async () => {
    const dir = await pickFolder(t("extract.targetDir"));
    if (!dir) return;
    setOutputDir(dir);
    onSampleDirChange(dir);
    refreshOutputCount(dir);
  };

  const pushUndo = useCallback((snapshot: ExtractBoxItem[]) => {
    setUndoStack((prev) => [...prev.slice(-29), snapshot]);
  }, []);

  const handleAddRegion = useCallback(
    (bounds: ExtractBounds) => {
      const imgPath = activeImageRef.current;
      if (!imgPath) return;
      const item: ExtractBoxItem = {
        id: makeSampleId(),
        sourcePath: imgPath,
        sourceFileName: fileNameFromPath(imgPath),
        sampleName: "",
        ...bounds,
        saved: false,
      };
      setRegions((prev) => {
        pushUndo(prev);
        return [...prev, item];
      });
      setSelectedId(item.id);
      setNotice(null);
    },
    [pushUndo],
  );

  const handleUpdateRegion = useCallback((id: string, bounds: ExtractBounds) => {
    setRegions((prev) => prev.map((r) => (r.id === id ? { ...r, ...bounds } : r)));
  }, []);

  const handleUpdateSampleName = useCallback((id: string, sampleName: string) => {
    setRegions((prev) => prev.map((r) => (r.id === id ? { ...r, sampleName } : r)));
  }, []);

  const handleDeleteRegion = useCallback(
    (id: string) => {
      setRegions((prev) => {
        const target = prev.find((r) => r.id === id);
        if (!target || target.saved) return prev;
        pushUndo(prev);
        return prev.filter((r) => r.id !== id);
      });
      setSelectedId((prev) => (prev === id ? null : prev));
    },
    [pushUndo],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRegions(last);
      return prev.slice(0, -1);
    });
  }, []);

  const pendingRegions = useMemo(() => regions.filter((r) => !r.saved), [regions]);
  const currentImageRegions = useMemo(
    () => regions.filter((r) => r.sourcePath === activeImagePath),
    [regions, activeImagePath],
  );
  const displayedRegions = listScope === "current" ? currentImageRegions : regions;

  const boxCountBySource = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of regions) {
      map.set(r.sourcePath, (map.get(r.sourcePath) || 0) + 1);
    }
    return map;
  }, [regions]);

  const handleExportFreeform = useCallback(async () => {
    const out = outputDir.trim();
    if (!out || pendingRegions.length === 0) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await exportSampleCrops(
        out,
        pendingRegions.map((r) => ({
          id: r.id,
          source_path: r.sourcePath,
          sample_name: r.sampleName.trim() || null,
          x0: r.x0,
          y0: r.y0,
          x1: r.x1,
          y1: r.y1,
        })),
        workerThreads,
      );
      const savedMap = new Map(res.saved.map((s) => [s.id, s.saved_path]));
      setRegions((prev) =>
        prev.map((r) =>
          savedMap.has(r.id) ? { ...r, saved: true, savedPath: savedMap.get(r.id) } : r,
        ),
      );
      setOutputSampleCount(res.total_images_in_dir);
      onSampleDirChange(res.output_dir);
      setNotice(
        t("extract.exportedNotice", {
          n: res.saved.length,
          total: res.total_images_in_dir,
        }),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  }, [outputDir, pendingRegions, workerThreads, onSampleDirChange, t]);

  const handleConvertGridToBoxes = () => {
    if (!loadedImage || !activeImagePath) return;
    const grid = computeGridBoxes(loadedImage.width, loadedImage.height, gridConfig);
    if (!grid.valid || grid.boxes.length === 0) {
      setError(t("extract.gridInvalidMargins"));
      return;
    }
    setError(null);
    const fname = fileNameFromPath(activeImagePath);
    const newItems: ExtractBoxItem[] = grid.boxes.map((b) => ({
      id: makeSampleId(),
      sourcePath: activeImagePath,
      sourceFileName: fname,
      sampleName: "",
      ...b,
      saved: false,
    }));
    setRegions((prev) => {
      pushUndo(prev);
      return [...prev, ...newItems];
    });
    setExtractMode("freeform");
    setToolMode("select");
    setSelectedId(newItems[0]?.id ?? null);
    setNotice(t("extract.convertedNotice", { n: newItems.length }));
  };

  const handleExportGrid = async (scope: "current" | "all") => {
    const out = outputDir.trim();
    if (!out) {
      setError(t("extract.needOutputDir"));
      return;
    }
    const paths =
      scope === "current"
        ? activeImagePath
          ? [activeImagePath]
          : []
        : sourceImages.map((s) => s.path);
    if (paths.length === 0) return;

    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await exportGridSamples(paths, out, gridConfig, workerThreads);
      setOutputSampleCount(res.total_images_in_dir);
      onSampleDirChange(res.output_dir);
      setNotice(
        t("extract.exportedNotice", {
          n: res.saved.length,
          total: res.total_images_in_dir,
        }),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  };

  // 键盘快捷键（仅在当前页激活且焦点不在输入框内时触发）
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTypingElement(document.activeElement)) {
        e.preventDefault();
        setSpacePan(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        if (!isTypingElement(document.activeElement) && extractMode === "freeform") {
          e.preventDefault();
          handleUndo();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (extractMode === "freeform" && pendingRegions.length > 0 && outputDir.trim()) {
          handleExportFreeform();
        }
        return;
      }
      if (isTypingElement(document.activeElement)) return;
      if (extractMode !== "freeform") return;

      const k = e.key.toLowerCase();
      if (k === "d") setToolMode("draw");
      else if (k === "v") setToolMode("select");
      else if (k === "h") setToolMode("pan");
      else if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
        e.preventDefault();
        handleDeleteRegion(selectedId);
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
  }, [
    active,
    extractMode,
    handleUndo,
    handleExportFreeform,
    handleDeleteRegion,
    pendingRegions.length,
    outputDir,
    selectedId,
  ]);

  const activeIdx = sourceImages.findIndex((s) => s.path === activeImagePath);
  const gridPreview = useMemo(() => {
    if (!loadedImage) return null;
    return computeGridBoxes(loadedImage.width, loadedImage.height, gridConfig);
  }, [loadedImage, gridConfig]);

  const canAdvance = Boolean(outputDir.trim()) && outputSampleCount > 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t("extract.title")}</h1>
          <p className="page-desc">{t("extract.desc")}</p>
        </div>
        <div className="toolbar">
          {extractMode === "freeform" && (
            <button
              className="btn btn-primary"
              disabled={exporting || pendingRegions.length === 0 || !outputDir.trim()}
              onClick={handleExportFreeform}
            >
              <Save size={15} />
              {exporting
                ? t("extract.exporting")
                : t("extract.exportPending", { n: pendingRegions.length })}
            </button>
          )}
          <button
            className="btn"
            disabled={!canAdvance}
            title={!canAdvance ? t("extract.advanceHint") : undefined}
            onClick={() => onGoToTrainingPatches(outputDir.trim())}
          >
            {t("extract.goToTrainingPatches")}
            <ArrowRight size={14} />
          </button>
          <button
            className="btn"
            disabled={!canAdvance}
            title={!canAdvance ? t("extract.advanceHint") : undefined}
            onClick={() => onGoToAnalysis(outputDir.trim())}
          >
            {t("extract.goToAnalysis")}
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}
      {notice && <div className="alert-ok">{notice}</div>}

      {/* 顶部控制栏：原图来源 + 样本输出目录 + 模式切换 */}
      <div className="card" style={{ padding: "14px 16px" }}>
        <div className="grid-2" style={{ gap: 14, marginBottom: 12 }}>
          <div className="field">
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>{t("extract.sourceImages")}</span>
              {sourceImages.length > 0 && (
                <span className="badge badge-info">
                  {t("extract.loadedCount", { n: sourceImages.length })}
                </span>
              )}
            </label>
            <div className="path-row">
              <input
                type="text"
                value={sourceDir}
                readOnly
                placeholder={t("extract.sourcePlaceholder")}
              />
              <button className="btn btn-sm" onClick={handleBrowseSourceFolder}>
                <FolderOpen size={14} /> {t("extract.browseFolder")}
              </button>
              <button className="btn btn-sm" onClick={handlePickSourceFiles}>
                <Images size={14} /> {t("extract.pickImages")}
              </button>
            </div>
          </div>

          <div className="field">
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>{t("extract.targetDir")}</span>
              <span className={`badge ${outputSampleCount > 0 ? "badge-ok" : "badge-warn"}`}>
                {outputSampleCount > 0
                  ? t("extract.readyBadge", { n: outputSampleCount })
                  : t("extract.emptyDirBadge")}
              </span>
            </label>
            <div className="path-row">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => {
                  setOutputDir(e.target.value);
                  onSampleDirChange(e.target.value);
                }}
                onBlur={() => refreshOutputCount(outputDir)}
                placeholder="/path/to/cropped_samples"
              />
              <button className="btn btn-sm" onClick={handleBrowseOutputDir}>
                <FolderOpen size={14} /> {t("common.browse")}
              </button>
            </div>
          </div>
        </div>

        {/* 模式切换 + 工具栏 */}
        <div
          className="toolbar"
          style={{
            justifyContent: "space-between",
            paddingTop: 10,
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <div className="toolbar">
            <div className="segmented">
              <button
                className={`segmented-btn ${extractMode === "freeform" ? "active" : ""}`}
                onClick={() => setExtractMode("freeform")}
              >
                <Scissors size={13} /> {t("extract.mode.freeform")}
              </button>
              <button
                className={`segmented-btn ${extractMode === "grid" ? "active" : ""}`}
                onClick={() => setExtractMode("grid")}
              >
                <Grid2x2 size={13} /> {t("extract.mode.grid")}
              </button>
            </div>

            {extractMode === "freeform" && (
              <div className="segmented">
                <button
                  className={`segmented-btn ${toolMode === "draw" ? "active" : ""}`}
                  onClick={() => setToolMode("draw")}
                >
                  <Scissors size={13} /> {t("crop.tool.draw")}
                </button>
                <button
                  className={`segmented-btn ${toolMode === "select" ? "active" : ""}`}
                  onClick={() => setToolMode("select")}
                >
                  <MousePointer2 size={13} /> {t("crop.tool.select")}
                </button>
                <button
                  className={`segmented-btn ${toolMode === "pan" ? "active" : ""}`}
                  onClick={() => setToolMode("pan")}
                >
                  <Hand size={13} /> {t("crop.tool.pan")}
                </button>
              </div>
            )}
          </div>

          <div className="toolbar">
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "out" }))}
              title="Zoom Out"
            >
              <ZoomOut size={14} />
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "in" }))}
              title="Zoom In"
            >
              <ZoomIn size={14} />
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "fit" }))}
            >
              <Maximize2 size={13} /> {t("common.fit")}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "one" }))}
            >
              1:1
            </button>
            {extractMode === "freeform" && (
              <>
                <button className="btn btn-sm" onClick={() => setShowSaved((s) => !s)}>
                  {showSaved ? <Eye size={14} /> : <EyeOff size={14} />}
                  {t("crop.showSaved")}
                </button>
                <button
                  className="btn btn-sm"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                >
                  <Undo2 size={14} /> {t("common.undo")}
                </button>
              </>
            )}
          </div>
        </div>

        {/* 规则网格参数栏（仅在 grid 模式显示） */}
        {extractMode === "grid" && (
          <div className="extract-grid-bar">
            <div className="extract-grid-inputs">
              <label className="extract-mini-field">
                <span>{t("toolbox.cols")}</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={gridConfig.cols}
                  onChange={(e) =>
                    setGridConfig((g) => ({ ...g, cols: Math.max(1, Number(e.target.value) || 1) }))
                  }
                />
              </label>
              <label className="extract-mini-field">
                <span>{t("toolbox.rows")}</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={gridConfig.rows}
                  onChange={(e) =>
                    setGridConfig((g) => ({ ...g, rows: Math.max(1, Number(e.target.value) || 1) }))
                  }
                />
              </label>
              <label className="extract-mini-field">
                <span>{t("extract.outerTop")}</span>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={gridConfig.outer_top}
                  onChange={(e) =>
                    setGridConfig((g) => ({ ...g, outer_top: Math.max(0, Number(e.target.value) || 0) }))
                  }
                />
              </label>
              <label className="extract-mini-field">
                <span>{t("extract.outerRight")}</span>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={gridConfig.outer_right}
                  onChange={(e) =>
                    setGridConfig((g) => ({
                      ...g,
                      outer_right: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                />
              </label>
              <label className="extract-mini-field">
                <span>{t("extract.outerBottom")}</span>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={gridConfig.outer_bottom}
                  onChange={(e) =>
                    setGridConfig((g) => ({
                      ...g,
                      outer_bottom: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                />
              </label>
              <label className="extract-mini-field">
                <span>{t("extract.outerLeft")}</span>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={gridConfig.outer_left}
                  onChange={(e) =>
                    setGridConfig((g) => ({
                      ...g,
                      outer_left: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                />
              </label>
              <label className="extract-mini-field">
                <span>{t("extract.cellPadding")}</span>
                <input
                  type="number"
                  min={0}
                  step={5}
                  value={gridConfig.cell_padding}
                  onChange={(e) =>
                    setGridConfig((g) => ({
                      ...g,
                      cell_padding: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                />
              </label>
              <label className="extract-mini-field" style={{ minWidth: 120 }}>
                <span>{t("toolbox.order")}</span>
                <select
                  value={gridConfig.num_order}
                  onChange={(e) =>
                    setGridConfig((g) => ({
                      ...g,
                      num_order: e.target.value === "right" ? "right" : "bottom",
                    }))
                  }
                >
                  <option value="bottom">{t("toolbox.order.bottom")}</option>
                  <option value="right">{t("toolbox.order.right")}</option>
                </select>
              </label>
            </div>

            <div className="toolbar" style={{ marginTop: 10 }}>
              <button
                className="btn btn-sm"
                disabled={!loadedImage || !gridPreview?.valid}
                onClick={handleConvertGridToBoxes}
              >
                <Wand2 size={14} /> {t("extract.convertToBoxes")}
              </button>
              <button
                className="btn btn-sm"
                disabled={exporting || !activeImagePath || !outputDir.trim() || !gridPreview?.valid}
                onClick={() => handleExportGrid("current")}
              >
                <Scissors size={14} /> {t("extract.splitCurrent")}
              </button>
              <button
                className="btn btn-primary btn-sm"
                disabled={
                  exporting || sourceImages.length === 0 || !outputDir.trim() || !gridPreview?.valid
                }
                onClick={() => handleExportGrid("all")}
              >
                <Layers size={14} />
                {exporting
                  ? t("extract.exporting")
                  : t("extract.splitAll", { n: sourceImages.length })}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 主工作区：左侧交互画布 + 原图切换条，右侧样本框/网格摘要 */}
      <div className="crop-workspace">
        <div className="crop-canvas-col">
          {!activeImagePath ? (
            <div className="crop-empty-stage">
              <Scissors size={32} style={{ color: "var(--accent)", opacity: 0.75 }} />
              <div style={{ fontWeight: 600, fontSize: 15 }}>{t("extract.emptyTitle")}</div>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)", maxWidth: 460 }}>
                {t("extract.emptyHint")}
              </div>
              <div className="toolbar" style={{ marginTop: 6 }}>
                <button className="btn btn-primary btn-sm" onClick={handleBrowseSourceFolder}>
                  <FolderOpen size={14} /> {t("extract.browseFolder")}
                </button>
                <button className="btn btn-sm" onClick={handlePickSourceFiles}>
                  <Images size={14} /> {t("extract.pickImages")}
                </button>
              </div>
            </div>
          ) : loadingImage || !loadedImage ? (
            <div className="crop-empty-stage">
              <div style={{ fontSize: 13.5, color: "var(--text-muted)" }}>
                {t("crop.loadingImage")}
              </div>
            </div>
          ) : (
            <ExtractCanvas
              imageWidth={loadedImage.width}
              imageHeight={loadedImage.height}
              previewJpegB64={loadedImage.preview_jpeg_b64}
              extractMode={extractMode}
              regions={currentImageRegions}
              selectedId={selectedId}
              toolMode={toolMode}
              spacePan={spacePan}
              showSaved={showSaved}
              gridConfig={gridConfig}
              zoomCommand={zoomCmd}
              onAddRegion={handleAddRegion}
              onSelectRegion={setSelectedId}
              onUpdateRegion={handleUpdateRegion}
            />
          )}

          {sourceImages.length > 0 && (
            <div className="card" style={{ padding: "8px 12px", marginBottom: 0 }}>
              <div className="toolbar" style={{ justifyContent: "space-between", flexWrap: "nowrap" }}>
                <button
                  className="btn btn-sm"
                  disabled={activeIdx <= 0}
                  onClick={() => activeIdx > 0 && setActiveImagePath(sourceImages[activeIdx - 1].path)}
                >
                  <ChevronLeft size={14} />
                </button>
                <div className="crop-filmstrip">
                  {sourceImages.map((img) => {
                    const count = boxCountBySource.get(img.path) || 0;
                    return (
                      <button
                        key={img.path}
                        className={`crop-thumb-pill ${img.path === activeImagePath ? "active" : ""}`}
                        onClick={() => setActiveImagePath(img.path)}
                        title={img.path}
                      >
                        <span className="truncate">{img.file_name}</span>
                        {count > 0 && <span className="crop-thumb-badge">{count}</span>}
                      </button>
                    );
                  })}
                </div>
                <button
                  className="btn btn-sm"
                  disabled={activeIdx < 0 || activeIdx >= sourceImages.length - 1}
                  onClick={() =>
                    activeIdx >= 0 &&
                    activeIdx < sourceImages.length - 1 &&
                    setActiveImagePath(sourceImages[activeIdx + 1].path)
                  }
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>

        <aside className="crop-inspector">
          <div className="card" style={{ padding: 14, marginBottom: 0 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
              }}
            >
              <span style={{ fontWeight: 600, fontSize: 13 }}>{t("extract.outputStatus")}</span>
              {outputSampleCount > 0 ? (
                <span className="badge badge-ok" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                  <CheckCircle2 size={12} /> {t("extract.readyBadge", { n: outputSampleCount })}
                </span>
              ) : (
                <span className="badge badge-warn">{t("extract.emptyDirBadge")}</span>
              )}
            </div>
            <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.55 }}>
              {t("extract.dpiNote")}
            </p>
          </div>

          {extractMode === "freeform" ? (
            <div
              className="card"
              style={{
                padding: 14,
                marginBottom: 0,
                display: "flex",
                flexDirection: "column",
                flex: 1,
                minHeight: 260,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 10,
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 13 }}>
                  {t("extract.boxesTitle", { n: displayedRegions.length })}
                </span>
                <div className="segmented">
                  <button
                    className={`segmented-btn ${listScope === "current" ? "active" : ""}`}
                    onClick={() => setListScope("current")}
                  >
                    {t("crop.scope.current")}
                  </button>
                  <button
                    className={`segmented-btn ${listScope === "all" ? "active" : ""}`}
                    onClick={() => setListScope("all")}
                  >
                    {t("crop.scope.all")}
                  </button>
                </div>
              </div>

              {displayedRegions.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "12px 0" }}>
                  {t("extract.noBoxesYet")}
                </div>
              ) : (
                <div className="crop-region-list">
                  {displayedRegions.map((r, idx) => {
                    const bw = r.x1 - r.x0 + 1;
                    const bh = r.y1 - r.y0 + 1;
                    return (
                      <div
                        key={r.id}
                        className={`extract-box-row ${r.id === selectedId ? "selected" : ""}`}
                        onClick={() => {
                          setSelectedId(r.id);
                          if (r.sourcePath !== activeImagePath) {
                            setActiveImagePath(r.sourcePath);
                          }
                        }}
                      >
                        <div className="extract-box-row-top">
                          <span className="mono" style={{ fontSize: 11.5, fontWeight: 600 }}>
                            #{idx + 1}
                          </span>
                          <input
                            type="text"
                            className="extract-name-input"
                            value={r.sampleName}
                            disabled={r.saved}
                            placeholder={`${stemFromFileName(r.sourceFileName)}_s${String(idx + 1).padStart(2, "0")}`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => handleUpdateSampleName(r.id, e.target.value)}
                          />
                          {!r.saved && (
                            <button
                              className="icon-btn"
                              title={t("extract.deleteBox")}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteRegion(r.id);
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                        <div className="extract-box-row-meta">
                          <span className="mono">
                            {bw}×{bh} px
                          </span>
                          <span className={`badge ${r.saved ? "badge-ok" : "badge-info"}`}>
                            {r.saved ? t("extract.savedTag") : t("extract.pendingTag")}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="card" style={{ padding: 14, marginBottom: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10 }}>
                {t("extract.gridSummaryTitle")}
              </div>
              {gridPreview && gridPreview.valid && gridPreview.active ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "var(--text-muted)" }}>{t("extract.gridActiveArea")}</span>
                    <span className="mono">
                      {gridPreview.active.x1 - gridPreview.active.x0 + 1}×
                      {gridPreview.active.y1 - gridPreview.active.y0 + 1} px
                    </span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "var(--text-muted)" }}>{t("extract.gridPerImage")}</span>
                    <span className="mono">{gridPreview.boxes.length}</span>
                  </div>
                  {gridPreview.boxes[0] && (
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span style={{ color: "var(--text-muted)" }}>{t("extract.gridTileSize")}</span>
                      <span className="mono">
                        ~{gridPreview.boxes[0].x1 - gridPreview.boxes[0].x0 + 1}×
                        {gridPreview.boxes[0].y1 - gridPreview.boxes[0].y0 + 1} px
                      </span>
                    </div>
                  )}
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "var(--text-muted)" }}>{t("extract.gridTotalBatch")}</span>
                    <span className="mono" style={{ fontWeight: 600, color: "var(--accent)" }}>
                      {sourceImages.length * gridPreview.boxes.length}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="alert-err" style={{ marginBottom: 0 }}>
                  {loadedImage ? t("extract.gridInvalidMargins") : t("extract.gridLoadHint")}
                </div>
              )}
              <p style={{ margin: "12px 0 0", fontSize: 12, color: "var(--text-muted)", lineHeight: 1.55 }}>
                {t("extract.gridTip")}
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
