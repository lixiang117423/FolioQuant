import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  EyeOff,
  FolderOpen,
  Hand,
  Images,
  Maximize2,
  MousePointer2,
  Save,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  exportTrainingCrops,
  inspectTrainingDir,
  listSourceImages,
  loadSourceImage,
  pickFolder,
  pickImageFiles,
  type SourceImageEntry,
  type SourceImagePayload,
  type SuperClassName,
  type TrainingFolderPreview,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";
import {
  CLASS_META,
  CropCanvas,
  type CropBoxItem,
  type CropToolMode,
} from "../components/CropCanvas";

interface Props {
  active: boolean;
  initialSourceDir: string;
  initialTrainingDir: string;
  onTrainingDirChange: (dir: string) => void;
  onGoToTraining: (dir: string) => void;
}

const CLASSES: SuperClassName[] = ["background", "limb", "lesion"];

function fileNameFromPath(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function stemFromFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function makeRegionId(): string {
  return `roi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export const CropPage: React.FC<Props> = ({
  active,
  initialSourceDir,
  initialTrainingDir,
  onTrainingDirChange,
  onGoToTraining,
}) => {
  const { t } = useI18n();
  const [sourceDir, setSourceDir] = useState("");
  const [sourceImages, setSourceImages] = useState<SourceImageEntry[]>([]);
  const [activeImagePath, setActiveImagePath] = useState("");
  const [loadedImage, setLoadedImage] = useState<SourceImagePayload | null>(null);
  const [loadingImage, setLoadingImage] = useState(false);

  const [outputDir, setOutputDir] = useState(initialTrainingDir);
  const [folderPreview, setFolderPreview] = useState<TrainingFolderPreview | null>(null);

  const [activeClass, setActiveClass] = useState<SuperClassName>("background");
  const [subclassByClass, setSubclassByClass] = useState<Record<SuperClassName, string>>({
    background: "",
    limb: "",
    lesion: "",
  });

  const [toolMode, setToolMode] = useState<CropToolMode>("draw");
  const [spacePan, setSpacePan] = useState(false);
  const [showSaved, setShowSaved] = useState(true);
  const [zoomCmd, setZoomCmd] = useState<{ seq: number; kind: "in" | "out" | "fit" | "one" }>({
    seq: 0,
    kind: "fit",
  });

  const [regions, setRegions] = useState<CropBoxItem[]>([]);
  const [undoStack, setUndoStack] = useState<CropBoxItem[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listScope, setListScope] = useState<"current" | "all">("current");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeImageRef = useRef(activeImagePath);
  activeImageRef.current = activeImagePath;
  const lastSyncedSourceDirRef = useRef("");

  const loadSourceDirectory = useCallback(async (dir: string) => {
    const trimmed = dir.trim();
    if (!trimmed) return;
    try {
      const list = await listSourceImages(trimmed);
      setSourceDir(trimmed);
      setSourceImages(list);
      setActiveImagePath(list.length > 0 ? list[0].path : "");
    } catch {
      /* 第 01 步尚未写出图片时静默忽略 */
    }
  }, []);

  useEffect(() => {
    const trimmed = initialSourceDir.trim();
    if (trimmed && trimmed !== lastSyncedSourceDirRef.current) {
      lastSyncedSourceDirRef.current = trimmed;
      loadSourceDirectory(trimmed);
    }
  }, [initialSourceDir, loadSourceDirectory]);

  const refreshOutputPreview = useCallback(async (dir: string) => {
    const trimmed = dir.trim();
    if (!trimmed) {
      setFolderPreview(null);
      return;
    }
    try {
      const info = await inspectTrainingDir(trimmed);
      setFolderPreview(info);
    } catch {
      setFolderPreview(null);
    }
  }, []);

  useEffect(() => {
    if (initialTrainingDir && initialTrainingDir !== outputDir) {
      setOutputDir(initialTrainingDir);
      refreshOutputPreview(initialTrainingDir);
    }
  }, [initialTrainingDir, outputDir, refreshOutputPreview]);

  const diskHierarchy = useMemo(() => {
    const info: Record<
      SuperClassName,
      { hasRootImages: boolean; nestedSubclasses: string[]; savedImageCount: number }
    > = {
      background: { hasRootImages: false, nestedSubclasses: [], savedImageCount: 0 },
      limb: { hasRootImages: false, nestedSubclasses: [], savedImageCount: 0 },
      lesion: { hasRootImages: false, nestedSubclasses: [], savedImageCount: 0 },
    };
    if (!folderPreview) return info;
    for (const s of folderPreview.subclasses) {
      const entry = info[s.class];
      entry.savedImageCount += s.image_count;
      if (s.subclass === s.class) {
        if (s.image_count > 0) entry.hasRootImages = true;
      } else if (s.subclass.startsWith(`${s.class}/`)) {
        entry.nestedSubclasses.push(s.subclass.slice(s.class.length + 1));
      }
    }
    return info;
  }, [folderPreview]);

  useEffect(() => {
    setSubclassByClass((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const cls of CLASSES) {
        const subs = diskHierarchy[cls].nestedSubclasses;
        if (subs.length > 0 && !next[cls].trim()) {
          next[cls] = subs[0];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [diskHierarchy]);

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

  const mutateRegions = useCallback((mutator: (prev: CropBoxItem[]) => CropBoxItem[]) => {
    setRegions((prev) => {
      const next = mutator(prev);
      setUndoStack((u) => [...u.slice(-39), prev]);
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const last = u[u.length - 1];
      setRegions(last);
      setSelectedId(null);
      return u.slice(0, -1);
    });
  }, []);

  const handleDeleteRegion = useCallback(
    (id: string) => {
      mutateRegions((prev) => prev.filter((r) => !(r.id === id && !r.saved)));
      setSelectedId((cur) => (cur === id ? null : cur));
    },
    [mutateRegions],
  );

  const activeImageIndex = useMemo(
    () => sourceImages.findIndex((img) => img.path === activeImagePath),
    [sourceImages, activeImagePath],
  );

  const stepImage = useCallback(
    (delta: number) => {
      if (sourceImages.length === 0) return;
      const idx = activeImageIndex < 0 ? 0 : activeImageIndex;
      const nextIdx = (idx + delta + sourceImages.length) % sourceImages.length;
      setActiveImagePath(sourceImages[nextIdx].path);
      setSelectedId(null);
    },
    [sourceImages, activeImageIndex],
  );

  useEffect(() => {
    if (!active) {
      setSpacePan(false);
      return;
    }
    const isTypingTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === "Space") {
        e.preventDefault();
        setSpacePan(true);
      } else if (e.key === "1") {
        setActiveClass("background");
      } else if (e.key === "2") {
        setActiveClass("limb");
      } else if (e.key === "3") {
        setActiveClass("lesion");
      } else if (e.key.toLowerCase() === "d") {
        setToolMode("draw");
      } else if (e.key.toLowerCase() === "v") {
        setToolMode("select");
      } else if (e.key.toLowerCase() === "h") {
        setToolMode("pan");
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedId) {
          e.preventDefault();
          handleDeleteRegion(selectedId);
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepImage(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepImage(1);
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
  }, [active, handleUndo, handleDeleteRegion, selectedId, stepImage]);

  const handleBrowseSourceDir = async () => {
    const dir = await pickFolder(t("crop.browseFolder"));
    if (!dir) return;
    setError(null);
    setNotice(null);
    try {
      const list = await listSourceImages(dir);
      setSourceDir(dir);
      setSourceImages(list);
      setSelectedId(null);
      if (list.length > 0) {
        setActiveImagePath(list[0].path);
      } else {
        setActiveImagePath("");
        setLoadedImage(null);
        setError(t("crop.noImagesFound"));
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const handlePickFiles = async () => {
    const files = await pickImageFiles(t("crop.pickImages"));
    if (files.length === 0) return;
    setError(null);
    setNotice(null);
    const entries: SourceImageEntry[] = files.map((p) => {
      const file_name = fileNameFromPath(p);
      return { path: p, file_name, stem: stemFromFileName(file_name) };
    });
    setSourceDir("");
    setSourceImages((prev) => {
      const map = new Map<string, SourceImageEntry>();
      for (const item of prev) map.set(item.path, item);
      for (const item of entries) map.set(item.path, item);
      return Array.from(map.values());
    });
    setActiveImagePath(entries[0].path);
    setSelectedId(null);
  };

  const handleBrowseOutputDir = async () => {
    const dir = await pickFolder(t("crop.targetDir"));
    if (!dir) return;
    setOutputDir(dir);
    onTrainingDirChange(dir);
    setError(null);
    await refreshOutputPreview(dir);
  };

  const handleAddRegion = useCallback(
    (bounds: { x0: number; y0: number; x1: number; y1: number }) => {
      if (!loadedImage) return;
      const newItem: CropBoxItem = {
        id: makeRegionId(),
        sourcePath: loadedImage.path,
        sourceFileName: loadedImage.file_name,
        class: activeClass,
        subclass: subclassByClass[activeClass].trim(),
        x0: bounds.x0,
        y0: bounds.y0,
        x1: bounds.x1,
        y1: bounds.y1,
        saved: false,
      };
      mutateRegions((prev) => [...prev, newItem]);
      setSelectedId(newItem.id);
      setNotice(null);
    },
    [loadedImage, activeClass, subclassByClass, mutateRegions],
  );

  const handleUpdateRegion = useCallback(
    (id: string, bounds: { x0: number; y0: number; x1: number; y1: number }) => {
      mutateRegions((prev) =>
        prev.map((r) => (r.id === id && !r.saved ? { ...r, ...bounds } : r)),
      );
    },
    [mutateRegions],
  );

  const handleSavePending = async () => {
    const pending = regions.filter((r) => !r.saved);
    if (pending.length === 0) return;

    let targetDir = outputDir.trim();
    if (!targetDir) {
      const picked = await pickFolder(t("crop.targetDir"));
      if (!picked) return;
      targetDir = picked;
      setOutputDir(picked);
      onTrainingDirChange(picked);
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await exportTrainingCrops(
        targetDir,
        pending.map((r) => ({
          id: r.id,
          source_path: r.sourcePath,
          class: r.class,
          subclass: r.subclass.trim() || null,
          x0: r.x0,
          y0: r.y0,
          x1: r.x1,
          y1: r.y1,
        })),
      );
      const savedMap = new Map(res.saved.map((item) => [item.id, item.saved_path]));
      setRegions((prev) =>
        prev.map((r) =>
          savedMap.has(r.id) ? { ...r, saved: true, savedPath: savedMap.get(r.id) } : r,
        ),
      );
      setUndoStack([]);
      setSelectedId(null);
      setFolderPreview(res.folder_preview);
      onTrainingDirChange(targetDir);
      const totalPx = res.saved.reduce((acc, s) => acc + s.pixels, 0);
      setNotice(
        t("crop.savedNotice", {
          count: res.saved.length,
          px: totalPx.toLocaleString(),
          dir: res.output_dir,
        }),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  const currentRegions = useMemo(
    () => regions.filter((r) => r.sourcePath === activeImagePath),
    [regions, activeImagePath],
  );

  const pendingRegions = useMemo(() => regions.filter((r) => !r.saved), [regions]);

  const perImageCounts = useMemo(() => {
    const map = new Map<string, { pending: number; saved: number }>();
    for (const r of regions) {
      const cur = map.get(r.sourcePath) ?? { pending: 0, saved: 0 };
      if (r.saved) cur.saved += 1;
      else cur.pending += 1;
      map.set(r.sourcePath, cur);
    }
    return map;
  }, [regions]);

  const classStats = useMemo(() => {
    const out: Record<SuperClassName, { pendingCount: number; pendingPixels: number }> = {
      background: { pendingCount: 0, pendingPixels: 0 },
      limb: { pendingCount: 0, pendingPixels: 0 },
      lesion: { pendingCount: 0, pendingPixels: 0 },
    };
    for (const r of pendingRegions) {
      const px = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
      out[r.class].pendingCount += 1;
      out[r.class].pendingPixels += px;
    }
    return out;
  }, [pendingRegions]);

  const hasLargePendingClass = CLASSES.some((c) => classStats[c].pendingPixels > 50_000);
  const displayedList = listScope === "current" ? currentRegions : regions;

  const activeDisk = diskHierarchy[activeClass];
  const activeSubclassVal = subclassByClass[activeClass];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t("crop.title")}</h1>
          <p className="page-desc">{t("crop.desc")}</p>
        </div>
        <div className="toolbar">
          <button
            className="btn btn-primary"
            disabled={saving || pendingRegions.length === 0}
            onClick={handleSavePending}
          >
            <Save size={15} />
            {saving ? t("crop.saving") : t("crop.savePending", { n: pendingRegions.length })}
          </button>
          <button
            className="btn"
            disabled={!outputDir.trim() || !folderPreview?.valid}
            onClick={() => onGoToTraining(outputDir.trim())}
            title={folderPreview?.valid ? t("crop.goToTraining") : t("crop.goToTrainingHint")}
          >
            {t("crop.goToTraining")} <ArrowRight size={14} />
          </button>
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}
      {notice && <div className="alert-ok">{notice}</div>}

      <div className="card" style={{ padding: "14px 18px" }}>
        <div className="grid-2">
          <div className="field">
            <label>
              <span>{t("crop.sourceImages")}</span>
              {initialSourceDir.trim() && sourceDir === initialSourceDir.trim() && (
                <span className="badge badge-ok" style={{ marginLeft: 8 }}>
                  {t("crop.linkedStep1")}
                </span>
              )}
              {sourceImages.length > 0 && (
                <span className="field-hint">
                  {t("crop.loadedCount", { n: sourceImages.length })}
                </span>
              )}
            </label>
            <div className="toolbar">
              <button className="btn btn-sm" onClick={handleBrowseSourceDir}>
                <FolderOpen size={14} /> {t("crop.browseFolder")}
              </button>
              <button className="btn btn-sm" onClick={handlePickFiles}>
                <Images size={14} /> {t("crop.pickImages")}
              </button>
              {initialSourceDir.trim() && sourceDir !== initialSourceDir.trim() && (
                <button
                  className="btn btn-sm"
                  onClick={() => loadSourceDirectory(initialSourceDir)}
                >
                  {t("crop.loadStep1")}
                </button>
              )}
              {sourceImages.length > 0 && (
                <>
                  <button
                    className="btn btn-sm"
                    onClick={() => stepImage(-1)}
                    disabled={sourceImages.length <= 1}
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <select
                    style={{ flex: 1, minWidth: 160 }}
                    value={activeImagePath}
                    onChange={(e) => {
                      setActiveImagePath(e.target.value);
                      setSelectedId(null);
                    }}
                  >
                    {sourceImages.map((img, i) => {
                      const c = perImageCounts.get(img.path);
                      const tag = c ? ` ${t("crop.imgTag", { p: c.pending, s: c.saved })}` : "";
                      return (
                        <option key={img.path} value={img.path}>
                          {i + 1}/{sourceImages.length} · {img.file_name}
                          {tag}
                        </option>
                      );
                    })}
                  </select>
                  <button
                    className="btn btn-sm"
                    onClick={() => stepImage(1)}
                    disabled={sourceImages.length <= 1}
                  >
                    <ChevronRight size={14} />
                  </button>
                </>
              )}
            </div>
            {sourceDir && (
              <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                {sourceDir}
              </div>
            )}
          </div>

          <div className="field">
            <label>{t("crop.targetDir")}</label>
            <div className="path-row">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => {
                  setOutputDir(e.target.value);
                  onTrainingDirChange(e.target.value);
                }}
                onBlur={() => refreshOutputPreview(outputDir)}
                placeholder={t("crop.targetPlaceholder")}
              />
              <button className="btn btn-sm" onClick={handleBrowseOutputDir}>
                <FolderOpen size={14} /> {t("common.browse")}
              </button>
            </div>
            {folderPreview && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 2 }}>
                {folderPreview.valid ? (
                  <span className="badge badge-ok">
                    <CheckCircle2 size={12} /> {t("crop.readyBadge", { n: folderPreview.total_images })}
                  </span>
                ) : (
                  <span className="badge badge-warn">
                    <AlertCircle size={12} /> {t("crop.incompleteBadge")}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="crop-workspace">
        <div className="card" style={{ padding: 16, marginBottom: 0 }}>
          <div className="toolbar" style={{ marginBottom: 12, justifyContent: "space-between" }}>
            <div className="toolbar">
              {CLASSES.map((cls) => {
                const meta = CLASS_META[cls];
                const isActive = activeClass === cls;
                return (
                  <button
                    key={cls}
                    className={`class-pill ${isActive ? "active" : ""}`}
                    style={
                      isActive
                        ? { borderColor: meta.color, background: meta.fill, color: "var(--text-primary)" }
                        : undefined
                    }
                    onClick={() => setActiveClass(cls)}
                  >
                    <span className="class-dot" style={{ background: meta.color }} />
                    <span>
                      [{meta.keyHint}] {t(`class.${cls}`)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="toolbar" style={{ gap: 6 }}>
              <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {t("crop.subclass")}
              </label>
              <input
                type="text"
                style={{ width: 145, padding: "5px 8px", fontSize: 12 }}
                value={activeSubclassVal}
                disabled={activeDisk.hasRootImages}
                onChange={(e) =>
                  setSubclassByClass((prev) => ({ ...prev, [activeClass]: e.target.value }))
                }
                placeholder={
                  activeDisk.hasRootImages ? t("crop.subclassRootLocked") : t("crop.subclassOptional")
                }
              />
              {activeDisk.nestedSubclasses.length > 0 && (
                <select
                  style={{ width: 120, padding: "5px 6px", fontSize: 12 }}
                  value={
                    activeDisk.nestedSubclasses.includes(activeSubclassVal.trim())
                      ? activeSubclassVal.trim()
                      : ""
                  }
                  onChange={(e) => {
                    if (e.target.value) {
                      setSubclassByClass((prev) => ({
                        ...prev,
                        [activeClass]: e.target.value,
                      }));
                    }
                  }}
                >
                  <option value="">{t("crop.subclassExisting")}</option>
                  {activeDisk.nestedSubclasses.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {activeDisk.hasRootImages && (
            <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 8 }}>
              {t("crop.rootLockedHint", { cls: activeClass })}
            </div>
          )}
          {activeDisk.nestedSubclasses.length > 0 && !activeSubclassVal.trim() && (
            <div className="alert-warn" style={{ marginBottom: 8, padding: "6px 10px" }}>
              {t("crop.nestedWarn", {
                cls: activeClass,
                subs: activeDisk.nestedSubclasses.join(", "),
              })}
            </div>
          )}

          <div className="toolbar" style={{ marginBottom: 12 }}>
            <div className="segmented">
              <button
                className={`segmented-btn ${toolMode === "draw" ? "active" : ""}`}
                onClick={() => setToolMode("draw")}
              >
                <Crop size={13} /> {t("crop.tool.draw")}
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

            <span className="divider-v" />

            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "in" }))}
            >
              <ZoomIn size={14} />
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "out" }))}
            >
              <ZoomOut size={14} />
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "fit" }))}
            >
              <Maximize2 size={14} /> {t("common.fit")}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "one" }))}
            >
              1:1
            </button>

            <span className="divider-v" />

            <button
              className="btn btn-sm"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
            >
              <Undo2 size={14} /> {t("common.undo")}
            </button>
            <button
              className={`btn btn-sm ${showSaved ? "btn-active" : ""}`}
              onClick={() => setShowSaved((s) => !s)}
            >
              {showSaved ? <Eye size={14} /> : <EyeOff size={14} />} {t("crop.showSaved")}
            </button>

            {loadedImage && (
              <span
                className="mono"
                style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--text-muted)" }}
              >
                {loadedImage.width} × {loadedImage.height} px
              </span>
            )}
          </div>

          {loadedImage ? (
            <CropCanvas
              imageWidth={loadedImage.width}
              imageHeight={loadedImage.height}
              previewJpegB64={loadedImage.preview_jpeg_b64}
              regions={currentRegions}
              selectedId={selectedId}
              activeClass={activeClass}
              activeSubclass={activeSubclassVal}
              mode={toolMode}
              spacePan={spacePan}
              showSaved={showSaved}
              zoomCommand={zoomCmd}
              onAddRegion={handleAddRegion}
              onSelectRegion={setSelectedId}
              onUpdateRegion={handleUpdateRegion}
            />
          ) : (
            <div
              className="canvas-stage"
              style={{
                height: 540,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                color: "#9aa2b1",
                padding: 24,
                textAlign: "center",
              }}
            >
              {loadingImage ? (
                <div>{t("crop.loadingImage")}</div>
              ) : (
                <>
                  <Crop size={34} style={{ opacity: 0.55 }} />
                  <div style={{ fontSize: 15, color: "#f0f2f5", fontWeight: 600 }}>
                    {t("crop.emptyTitle")}
                  </div>
                  <div style={{ fontSize: 12.5, maxWidth: 440, lineHeight: 1.6 }}>
                    {t("crop.emptyHint")}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="card" style={{ padding: 16, marginBottom: 0 }}>
            <div className="card-title" style={{ marginBottom: 10 }}>
              <span>{t("crop.readiness")}</span>
              {folderPreview?.valid ? (
                <span className="badge badge-ok">{t("crop.ready")}</span>
              ) : (
                <span className="badge badge-warn">{t("crop.incomplete")}</span>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {CLASSES.map((cls) => {
                const meta = CLASS_META[cls];
                const disk = diskHierarchy[cls];
                const pend = classStats[cls];
                return (
                  <div
                    key={cls}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "8px 10px",
                      borderRadius: "var(--radius-sm)",
                      background: "var(--bg-subtle)",
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                      <span className="class-dot" style={{ background: meta.color }} />
                      <span style={{ fontWeight: 600 }}>{t(`class.short.${cls}`)}</span>
                    </div>
                    <div className="mono" style={{ textAlign: "right", fontSize: 11.5 }}>
                      <div>{t("crop.savedCount", { n: disk.savedImageCount })}</div>
                      {pend.pendingCount > 0 && (
                        <div style={{ color: "var(--accent)" }}>
                          +{pend.pendingCount} ({pend.pendingPixels.toLocaleString()} px)
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {hasLargePendingClass && (
              <div className="alert-warn" style={{ marginTop: 10, marginBottom: 0, fontSize: 11.5 }}>
                {t("crop.largePendingWarn")}
              </div>
            )}
          </div>

          <div className="card" style={{ padding: 16, marginBottom: 0 }}>
            <div className="card-title" style={{ marginBottom: 10 }}>
              <span>{t("crop.regionsTitle", { n: displayedList.length })}</span>
              <div className="toolbar" style={{ gap: 6 }}>
                <div className="segmented">
                  <button
                    className={`segmented-btn ${listScope === "current" ? "active" : ""}`}
                    style={{ padding: "3px 8px", fontSize: 11 }}
                    onClick={() => setListScope("current")}
                  >
                    {t("crop.scope.current")}
                  </button>
                  <button
                    className={`segmented-btn ${listScope === "all" ? "active" : ""}`}
                    style={{ padding: "3px 8px", fontSize: 11 }}
                    onClick={() => setListScope("all")}
                  >
                    {t("crop.scope.all")}
                  </button>
                </div>
                <button
                  className="btn btn-sm"
                  style={{ padding: "4px 6px" }}
                  disabled={currentRegions.every((r) => r.saved)}
                  onClick={() => {
                    mutateRegions((prev) =>
                      prev.filter((r) => r.sourcePath !== activeImagePath || r.saved),
                    );
                    setSelectedId(null);
                  }}
                  title={t("crop.clearPending")}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>

            <div style={{ maxHeight: 330, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
              {displayedList.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "12px 4px" }}>
                  {t("crop.noRegions")}
                </div>
              ) : (
                displayedList.map((r) => {
                  const meta = CLASS_META[r.class];
                  const w = r.x1 - r.x0 + 1;
                  const h = r.y1 - r.y0 + 1;
                  const px = w * h;
                  const isSel = r.id === selectedId;
                  return (
                    <div
                      key={r.id}
                      className={`crop-list-item ${isSel ? "selected" : ""}`}
                      onClick={() => {
                        if (r.sourcePath !== activeImagePath) {
                          setActiveImagePath(r.sourcePath);
                        }
                        if (!r.saved) setSelectedId(r.id);
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span className="class-dot" style={{ background: meta.color }} />
                          <span style={{ fontWeight: 600, fontSize: 12 }}>
                            {t(`class.short.${r.class}`)}
                            {r.subclass ? `/${r.subclass}` : ""}
                          </span>
                          {r.saved ? (
                            <span className="badge badge-ok" style={{ fontSize: 10, padding: "1px 6px" }}>
                              {t("crop.status.saved")}
                            </span>
                          ) : (
                            <span className="badge badge-warn" style={{ fontSize: 10, padding: "1px 6px" }}>
                              {t("crop.status.pending")}
                            </span>
                          )}
                        </div>
                        <div
                          className="mono"
                          style={{
                            fontSize: 11,
                            color: "var(--text-muted)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {w}×{h} ({px.toLocaleString()} px)
                          {listScope === "all" ? ` · ${r.sourceFileName}` : ""}
                        </div>
                      </div>

                      {!r.saved && (
                        <button
                          className="btn btn-sm"
                          style={{ padding: "2px 5px" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteRegion(r.id);
                          }}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
