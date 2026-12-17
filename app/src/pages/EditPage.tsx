import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Columns2,
  FolderOpen,
  Hand,
  Maximize2,
  MousePointerClick,
  Redo2,
  Save,
  SquareDashedMousePointer,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  decodeU32LeBase64,
  formatCm2,
  listEditSamples,
  loadEditSample,
  pickFolder,
  saveEditSample,
  type EditSamplePayload,
  type LeafSummaryRow,
  type LesionRow,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";
import {
  LesionCanvas,
  lesionKey,
  type DecodedLeafMask,
  type InteractionMode,
} from "../components/LesionCanvas";

interface Props {
  initialResultDir: string;
}

function rgbAlphaToHex8(hex6: string, alpha01: number): string {
  const clean = hex6.replace("#", "").slice(0, 6).padEnd(6, "0");
  const a = Math.round(Math.max(0, Math.min(1, alpha01)) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `#${clean.toUpperCase()}${a}`;
}

export const EditPage: React.FC<Props> = ({ initialResultDir }) => {
  const { t } = useI18n();
  const [resultDir, setResultDir] = useState(initialResultDir);
  const [samples, setSamples] = useState<string[]>([]);
  const [activeSample, setActiveSample] = useState("");
  const [loaded, setLoaded] = useState<EditSamplePayload | null>(null);
  const [leafMask, setLeafMask] = useState<Uint32Array>(new Uint32Array());
  const [decodedLeaves, setDecodedLeaves] = useState<DecodedLeafMask[]>([]);
  const [scaleInput, setScaleInput] = useState("");

  // 编辑状态 + Undo / Redo 栈
  const [lesions, setLesions] = useState<LesionRow[]>([]);
  const [undoStack, setUndoStack] = useState<LesionRow[][]>([]);
  const [redoStack, setRedoStack] = useState<LesionRow[][]>([]);
  const [dirty, setDirty] = useState(false);
  const [batchResume, setBatchResume] = useState<LeafSummaryRow[]>([]);

  // 交互与渲染设置
  const [mode, setMode] = useState<InteractionMode>("click");
  const [splitView, setSplitView] = useState(true);
  const [showIds, setShowIds] = useState(false);
  const [hideRemoved, setHideRemoved] = useState(false);
  const [lesionBorderHex, setLesionBorderHex] = useState("#0066FF");
  const [lesionBorderAlpha, setLesionBorderAlpha] = useState(0.85);
  const [lesionBodyHex, setLesionBodyHex] = useState("#FE8E00");
  const [lesionBodyAlpha, setLesionBodyAlpha] = useState(0.0);
  const [leafBorderHex, setLeafBorderHex] = useState("#0F6E51");
  const [leafBorderAlpha, setLeafBorderAlpha] = useState(0.0);
  const [zoomCmd, setZoomCmd] = useState<{ seq: number; kind: "in" | "out" | "fit" | "one" }>({
    seq: 0,
    kind: "fit",
  });

  // 表格筛选与选中
  const [statusFilter, setStatusFilter] = useState<"all" | "keep" | "remove">("all");
  const [minAreaFilter, setMinAreaFilter] = useState("");
  const [maxEccFilter, setMaxEccFilter] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const openDir = useCallback(async (dir: string) => {
    setResultDir(dir);
    setError(null);
    setNotice(null);
    try {
      const list = await listEditSamples(dir);
      setSamples(list);
      if (list.length > 0) {
        setActiveSample(list[0]);
      } else {
        setActiveSample("");
        setLoaded(null);
      }
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    if (initialResultDir) {
      openDir(initialResultDir);
    }
  }, [initialResultDir, openDir]);

  useEffect(() => {
    if (!resultDir || !activeSample) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotice(null);
    loadEditSample(resultDir, activeSample)
      .then((payload) => {
        if (cancelled) return;
        setLoaded(payload);
        setScaleInput(payload.px_per_cm ? String(Number(payload.px_per_cm.toFixed(4))) : "");
        setLeafMask(decodeU32LeBase64(payload.leaf_mask_b64));
        setDecodedLeaves(
          payload.leaves.map((lf) => ({
            meta: lf.meta,
            labels: decodeU32LeBase64(lf.labels_b64),
          })),
        );
        setLesions(payload.all_lesions);
        setBatchResume(payload.batch_resume);
        setUndoStack([]);
        setRedoStack([]);
        setSelectedKeys(new Set());
        setDirty(false);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resultDir, activeSample]);

  const activePxPerCm = useMemo(() => {
    const parsed = Number(scaleInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [scaleInput]);

  const applyLesionMutation = useCallback((mutator: (prev: LesionRow[]) => LesionRow[]) => {
    setLesions((prev) => {
      const next = mutator(prev);
      setUndoStack((u) => [...u.slice(-49), prev]);
      setRedoStack([]);
      setDirty(true);
      return next;
    });
  }, []);

  const handleToggleKeys = useCallback(
    (keys: string[]) => {
      const keySet = new Set(keys);
      applyLesionMutation((prev) =>
        prev.map((r) =>
          keySet.has(lesionKey(r.leaf_number, r.lesion_number))
            ? { ...r, lesion_status: r.lesion_status === "keep" ? "remove" : "keep" }
            : r,
        ),
      );
    },
    [applyLesionMutation],
  );

  const handleSetStatus = useCallback(
    (keys: Set<string>, target: "keep" | "remove") => {
      applyLesionMutation((prev) =>
        prev.map((r) =>
          keys.has(lesionKey(r.leaf_number, r.lesion_number))
            ? { ...r, lesion_status: target }
            : r,
        ),
      );
    },
    [applyLesionMutation],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const last = u[u.length - 1];
      setLesions((curr) => {
        setRedoStack((r) => [...r, curr]);
        return last;
      });
      setDirty(true);
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setLesions((curr) => {
        setUndoStack((u) => [...u, curr]);
        return next;
      });
      setDirty(true);
      return r.slice(0, -1);
    });
  }, []);

  const handleSave = useCallback(async () => {
    if (!resultDir || !activeSample || !loaded) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await saveEditSample(resultDir, {
        sample_name: activeSample,
        lesion_rows: lesions,
        lesion_color_border: rgbAlphaToHex8(lesionBorderHex, lesionBorderAlpha),
        lesion_color_bodies: rgbAlphaToHex8(lesionBodyHex, lesionBodyAlpha),
        leaf_color_border: rgbAlphaToHex8(leafBorderHex, leafBorderAlpha),
        leaf_color_bodies: "#FF000000",
      });
      setBatchResume(res.batch_resume);
      setDirty(false);
      setNotice(t("edit.savedNotice", { sample: activeSample }));
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }, [
    resultDir,
    activeSample,
    loaded,
    lesions,
    lesionBorderHex,
    lesionBorderAlpha,
    lesionBodyHex,
    lesionBodyAlpha,
    leafBorderHex,
    leafBorderAlpha,
    t,
  ]);

  // 键盘快捷键: Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Cmd/Ctrl+S
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleUndo, handleRedo, handleSave]);

  const liveLeafSummary = useMemo(() => {
    const map = new Map<number, LeafSummaryRow>();
    for (const r of lesions) {
      let cur = map.get(r.leaf_number);
      if (!cur) {
        cur = {
          image: r.image,
          leaf_number: r.leaf_number,
          leaf_surface: r.leaf_surface,
          lesion_nb: 0,
          lesion_surface: 0,
          pourcent_lesions: 0,
        };
        map.set(r.leaf_number, cur);
      }
      if (r.lesion_status !== "remove" && r.lesion_surface > 0) {
        cur.lesion_nb += 1;
        cur.lesion_surface += r.lesion_surface;
      }
    }
    const list = Array.from(map.values()).sort((a, b) => a.leaf_number - b.leaf_number);
    for (const item of list) {
      item.pourcent_lesions =
        item.leaf_surface > 0 ? (item.lesion_surface / item.leaf_surface) * 100 : 0;
    }
    return list;
  }, [lesions]);

  const filteredLesions = useMemo(() => {
    const minA = minAreaFilter.trim() === "" ? null : Number(minAreaFilter);
    const maxE = maxEccFilter.trim() === "" ? null : Number(maxEccFilter);
    return lesions.filter((r) => {
      if (r.lesion_number === 0) return false;
      if (statusFilter !== "all" && r.lesion_status !== statusFilter) return false;
      if (minA !== null && Number.isFinite(minA) && r.lesion_surface < minA) return false;
      if (maxE !== null && Number.isFinite(maxE) && r.m_eccentricity > maxE) return false;
      return true;
    });
  }, [lesions, statusFilter, minAreaFilter, maxEccFilter]);

  const totalLeafPx = useMemo(
    () => liveLeafSummary.reduce((acc, r) => acc + r.leaf_surface, 0),
    [liveLeafSummary],
  );
  const totalLesionPx = useMemo(
    () => liveLeafSummary.reduce((acc, r) => acc + r.lesion_surface, 0),
    [liveLeafSummary],
  );
  const meanSeverity = totalLeafPx > 0 ? (totalLesionPx / totalLeafPx) * 100 : 0;
  const keepCount = useMemo(
    () => lesions.filter((r) => r.lesion_number > 0 && r.lesion_status === "keep").length,
    [lesions],
  );
  const removeCount = useMemo(
    () => lesions.filter((r) => r.lesion_number > 0 && r.lesion_status === "remove").length,
    [lesions],
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t("edit.title")}</h1>
          <p className="page-desc">{t("edit.desc")}</p>
        </div>
        <div className="toolbar">
          {dirty && <span className="badge badge-warn">{t("edit.unsaved")}</span>}
          <button
            className="btn btn-primary"
            disabled={!loaded || saving}
            onClick={handleSave}
          >
            <Save size={15} /> {saving ? t("edit.saving") : `${t("edit.saveChanges")} (⌘S)`}
          </button>
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}
      {notice && <div className="alert-ok">{notice}</div>}

      {loaded && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">{t("edit.kpi.leafArea")}</div>
            <div className="kpi-value">
              {activePxPerCm
                ? `${formatCm2(totalLeafPx, activePxPerCm, 3)} cm²`
                : `${totalLeafPx.toLocaleString()} px`}
            </div>
            {activePxPerCm && <div className="kpi-sub">{totalLeafPx.toLocaleString()} px</div>}
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{t("edit.kpi.lesionArea")}</div>
            <div className="kpi-value accent">
              {activePxPerCm
                ? `${formatCm2(totalLesionPx, activePxPerCm, 4)} cm²`
                : `${totalLesionPx.toLocaleString()} px`}
            </div>
            {activePxPerCm && <div className="kpi-sub">{totalLesionPx.toLocaleString()} px</div>}
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{t("edit.kpi.severity")}</div>
            <div className="kpi-value">{meanSeverity.toFixed(3)}%</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{t("edit.kpi.lesionCount")}</div>
            <div className="kpi-value">{keepCount}</div>
            <div className="kpi-sub">
              {keepCount} keep / {removeCount} remove
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <div className="toolbar" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <div className="toolbar" style={{ flex: 1 }}>
            <button
              className="btn btn-sm"
              onClick={async () => {
                const p = await pickFolder(t("edit.openDir"));
                if (p) openDir(p);
              }}
            >
              <FolderOpen size={14} /> {t("edit.openDir")}
            </button>
            <select
              style={{ maxWidth: 220 }}
              value={activeSample}
              onChange={(e) => setActiveSample(e.target.value)}
              disabled={samples.length === 0}
            >
              {samples.length === 0 ? (
                <option value="">—</option>
              ) : (
                samples.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))
              )}
            </select>
            <div className="toolbar" style={{ gap: 6 }}>
              <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {t("edit.displayScale")}:
              </label>
              <input
                type="number"
                min="0"
                step="0.1"
                style={{ width: 96, padding: "5px 8px", fontSize: 12 }}
                value={scaleInput}
                onChange={(e) => setScaleInput(e.target.value)}
                placeholder="px/cm"
              />
            </div>
          </div>

          <div className="toolbar">
            <div className="segmented">
              <button
                className={`segmented-btn ${mode === "click" ? "active" : ""}`}
                onClick={() => setMode("click")}
              >
                <MousePointerClick size={13} /> {t("edit.tool.click")}
              </button>
              <button
                className={`segmented-btn ${mode === "box" ? "active" : ""}`}
                onClick={() => setMode("box")}
              >
                <SquareDashedMousePointer size={13} /> {t("edit.tool.box")}
              </button>
              <button
                className={`segmented-btn ${mode === "pan" ? "active" : ""}`}
                onClick={() => setMode("pan")}
              >
                <Hand size={13} /> {t("edit.tool.pan")}
              </button>
            </div>

            <div className="divider-v" />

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
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "in" }))}
            >
              <ZoomIn size={14} />
            </button>
            <button
              className={`btn btn-sm ${splitView ? "btn-active" : ""}`}
              onClick={() => setSplitView((v) => !v)}
            >
              <Columns2 size={14} /> {t("edit.split")}
            </button>

            <div className="divider-v" />

            <button
              className="btn btn-sm"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title={t("common.undo")}
            >
              <Undo2 size={14} /> ({undoStack.length})
            </button>
            <button
              className="btn btn-sm"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title={t("common.redo")}
            >
              <Redo2 size={14} />
            </button>
          </div>
        </div>

        <div className="toolbar" style={{ fontSize: 12, marginBottom: 12 }}>
          <label className="check-label">
            <input type="checkbox" checked={showIds} onChange={(e) => setShowIds(e.target.checked)} />
            {t("edit.showIds")}
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              checked={hideRemoved}
              onChange={(e) => setHideRemoved(e.target.checked)}
            />
            {t("edit.hideRemoved")}
          </label>
          <div className="divider-v" />
          <label className="check-label">
            {t("edit.lesionBorder")}
            <input
              type="color"
              value={lesionBorderHex}
              onChange={(e) => setLesionBorderHex(e.target.value)}
            />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              style={{ width: 64 }}
              value={lesionBorderAlpha}
              onChange={(e) => setLesionBorderAlpha(Number(e.target.value))}
            />
          </label>
          <label className="check-label">
            {t("edit.lesionFill")}
            <input
              type="color"
              value={lesionBodyHex}
              onChange={(e) => setLesionBodyHex(e.target.value)}
            />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              style={{ width: 64 }}
              value={lesionBodyAlpha}
              onChange={(e) => setLesionBodyAlpha(Number(e.target.value))}
            />
          </label>
          <label className="check-label">
            {t("edit.leafBorder")}
            <input
              type="color"
              value={leafBorderHex}
              onChange={(e) => setLeafBorderHex(e.target.value)}
            />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              style={{ width: 64 }}
              value={leafBorderAlpha}
              onChange={(e) => setLeafBorderAlpha(Number(e.target.value))}
            />
          </label>
        </div>

        {loading && (
          <div style={{ padding: 48, textAlign: "center", color: "var(--text-muted)" }}>
            {t("edit.loadingMasks")}
          </div>
        )}

        {!loading && !loaded && (
          <div style={{ padding: 48, textAlign: "center", color: "var(--text-muted)" }}>
            {t("edit.emptyHint")}
          </div>
        )}

        {!loading && loaded && (
          <LesionCanvas
            imageWidth={loaded.image_width}
            imageHeight={loaded.image_height}
            originalJpegB64={loaded.original_jpeg_b64}
            leafMask={leafMask}
            leaves={decodedLeaves}
            lesions={lesions}
            selectedKeys={selectedKeys}
            mode={mode}
            splitView={splitView}
            showIds={showIds}
            hideRemoved={hideRemoved}
            lesionBorderHex={lesionBorderHex}
            lesionBorderAlpha={lesionBorderAlpha}
            lesionBodyHex={lesionBodyHex}
            lesionBodyAlpha={lesionBodyAlpha}
            leafBorderHex={leafBorderHex}
            leafBorderAlpha={leafBorderAlpha}
            zoomCommand={zoomCmd}
            onToggleLesions={handleToggleKeys}
          />
        )}
      </div>

      {loaded && (
        <>
          <div className="card">
            <div className="card-title">
              <span>{t("edit.allLesionsTitle", { n: filteredLesions.length })}</span>
              <div className="toolbar">
                <select
                  style={{ width: 118 }}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | "keep" | "remove")}
                >
                  <option value="all">{t("edit.filter.all")}</option>
                  <option value="keep">{t("edit.filter.keep")}</option>
                  <option value="remove">{t("edit.filter.remove")}</option>
                </select>
                <input
                  type="number"
                  placeholder={t("edit.filter.minArea")}
                  style={{ width: 96 }}
                  value={minAreaFilter}
                  onChange={(e) => setMinAreaFilter(e.target.value)}
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder={t("edit.filter.maxEcc")}
                  style={{ width: 96 }}
                  value={maxEccFilter}
                  onChange={(e) => setMaxEccFilter(e.target.value)}
                />
                <button
                  className="btn btn-sm"
                  disabled={selectedKeys.size === 0}
                  onClick={() => handleSetStatus(selectedKeys, "remove")}
                >
                  {t("edit.removeSelected")}
                </button>
                <button
                  className="btn btn-sm"
                  disabled={selectedKeys.size === 0}
                  onClick={() => handleSetStatus(selectedKeys, "keep")}
                >
                  {t("edit.keepSelected")}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    const shown = new Set(
                      filteredLesions.map((r) => lesionKey(r.leaf_number, r.lesion_number)),
                    );
                    const outside = new Set(
                      lesions
                        .filter(
                          (r) =>
                            r.lesion_number > 0 &&
                            !shown.has(lesionKey(r.leaf_number, r.lesion_number)),
                        )
                        .map((r) => lesionKey(r.leaf_number, r.lesion_number)),
                    );
                    if (outside.size > 0) handleSetStatus(outside, "remove");
                  }}
                >
                  {t("edit.removeFiltered")}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    handleSetStatus(
                      new Set(
                        lesions
                          .filter((r) => r.lesion_number > 0)
                          .map((r) => lesionKey(r.leaf_number, r.lesion_number)),
                      ),
                      "keep",
                    )
                  }
                >
                  {t("edit.keepAll")}
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  onClick={() =>
                    handleSetStatus(
                      new Set(
                        lesions
                          .filter((r) => r.lesion_number > 0)
                          .map((r) => lesionKey(r.leaf_number, r.lesion_number)),
                      ),
                      "remove",
                    )
                  }
                >
                  {t("edit.removeAll")}
                </button>
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("edit.col.leaf")}</th>
                    <th>{t("edit.col.lesionNo")}</th>
                    <th>{t("edit.col.status")}</th>
                    <th>{t("edit.col.areaPx")}</th>
                    {activePxPerCm && <th>{t("edit.col.areaCm2")}</th>}
                    <th>{t("edit.col.perimeter")}</th>
                    <th>{t("edit.col.radius")}</th>
                    <th>Cx</th>
                    <th>Cy</th>
                    <th>{t("edit.col.ecc")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLesions.map((r) => {
                    const k = lesionKey(r.leaf_number, r.lesion_number);
                    const sel = selectedKeys.has(k);
                    return (
                      <tr
                        key={k}
                        className={sel ? "row-selected" : undefined}
                        onClick={() =>
                          setSelectedKeys((prev) => {
                            const next = new Set(prev);
                            if (next.has(k)) next.delete(k);
                            else next.add(k);
                            return next;
                          })
                        }
                        onDoubleClick={() => handleToggleKeys([k])}
                      >
                        <td>{r.leaf_number}</td>
                        <td>{r.lesion_number}</td>
                        <td>
                          <span
                            className={`badge ${r.lesion_status === "keep" ? "badge-ok" : "badge-err"}`}
                          >
                            {r.lesion_status}
                          </span>
                        </td>
                        <td>{r.lesion_surface}</td>
                        {activePxPerCm && <td>{formatCm2(r.lesion_surface, activePxPerCm, 4)}</td>}
                        <td>{r.lesion_perimeter}</td>
                        <td>{r.lesion_radius_mean.toFixed(2)}</td>
                        <td>{r.m_cx.toFixed(1)}</td>
                        <td>{r.m_cy.toFixed(1)}</td>
                        <td>{r.m_eccentricity.toFixed(4)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-title">{t("edit.currentSummary")}</div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t("edit.col.image")}</th>
                      <th>{t("edit.col.leaf")}</th>
                      <th>{t("edit.col.leafAreaPx")}</th>
                      {activePxPerCm && <th>{t("edit.col.leafAreaCm2")}</th>}
                      <th>{t("edit.col.lesionNb")}</th>
                      <th>{t("edit.col.lesionAreaPx")}</th>
                      {activePxPerCm && <th>{t("edit.col.lesionAreaCm2")}</th>}
                      <th>{t("edit.col.lesionPct")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveLeafSummary.map((r) => (
                      <tr key={`${r.image}-${r.leaf_number}`}>
                        <td className="mono">{r.image}</td>
                        <td>{r.leaf_number}</td>
                        <td>{r.leaf_surface}</td>
                        {activePxPerCm && <td>{formatCm2(r.leaf_surface, activePxPerCm, 3)}</td>}
                        <td>{r.lesion_nb}</td>
                        <td>{r.lesion_surface}</td>
                        {activePxPerCm && <td>{formatCm2(r.lesion_surface, activePxPerCm, 4)}</td>}
                        <td>{r.pourcent_lesions.toFixed(3)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <div className="card-title">{t("edit.batchResume")}</div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t("edit.col.image")}</th>
                      <th>{t("edit.col.leaf")}</th>
                      <th>{t("edit.col.leafAreaPx")}</th>
                      {activePxPerCm && <th>{t("edit.col.leafAreaCm2")}</th>}
                      <th>{t("edit.col.lesionNb")}</th>
                      <th>{t("edit.col.lesionAreaPx")}</th>
                      {activePxPerCm && <th>{t("edit.col.lesionAreaCm2")}</th>}
                      <th>{t("edit.col.lesionPct")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchResume.map((r) => (
                      <tr key={`${r.image}-${r.leaf_number}`}>
                        <td className="mono">{r.image}</td>
                        <td>{r.leaf_number}</td>
                        <td>{r.leaf_surface}</td>
                        {activePxPerCm && <td>{formatCm2(r.leaf_surface, activePxPerCm, 3)}</td>}
                        <td>{r.lesion_nb}</td>
                        <td>{r.lesion_surface}</td>
                        {activePxPerCm && <td>{formatCm2(r.lesion_surface, activePxPerCm, 4)}</td>}
                        <td>{r.pourcent_lesions.toFixed(3)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
