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
  listEditSamples,
  loadEditSample,
  pickFolder,
  saveEditSample,
  type EditSamplePayload,
  type LeafSummaryRow,
  type LesionRow,
} from "../lib/tauri";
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
  const [resultDir, setResultDir] = useState(initialResultDir);
  const [samples, setSamples] = useState<string[]>([]);
  const [activeSample, setActiveSample] = useState("");
  const [loaded, setLoaded] = useState<EditSamplePayload | null>(null);
  const [leafMask, setLeafMask] = useState<Uint32Array>(new Uint32Array());
  const [decodedLeaves, setDecodedLeaves] = useState<DecodedLeafMask[]>([]);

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
  const [leafBorderHex, setLeafBorderHex] = useState("#14664B");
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
      setNotice("Saved TSV tables and updated annotated JPEG images.");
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
  ]);

  // 键盘快捷键: Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Cmd/Ctrl+S
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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

  // 实时计算每片叶的汇总表（0 延迟同步更新）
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
          <h1 className="page-title">Edit Workbench</h1>
          <p className="page-desc">
            Real-time 60fps HTML5 Canvas lesion curation with click/box toggle, instant color preview, and Undo/Redo.
          </p>
        </div>
        <div className="toolbar">
          {dirty && <span className="badge badge-warn">Unsaved Changes</span>}
          <button
            className="btn btn-primary"
            disabled={!loaded || saving}
            onClick={handleSave}
          >
            <Save size={15} /> {saving ? "Saving..." : "Save Changes (⌘S)"}
          </button>
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}
      {notice && (
        <div
          style={{
            padding: "8px 12px",
            borderRadius: 6,
            background: "var(--accent-soft)",
            color: "var(--accent)",
            marginBottom: 12,
            fontSize: 12.5,
          }}
        >
          {notice}
        </div>
      )}

      <div className="card">
        <div className="toolbar" style={{ justifyContent: "space-between", marginBottom: 10 }}>
          <div className="toolbar" style={{ flex: 1 }}>
            <button
              className="btn btn-sm"
              onClick={async () => {
                const p = await pickFolder("Select Analysis Results Folder");
                if (p) openDir(p);
              }}
            >
              <FolderOpen size={14} /> Open Results Folder
            </button>
            <select
              style={{ maxWidth: 220 }}
              value={activeSample}
              onChange={(e) => setActiveSample(e.target.value)}
              disabled={samples.length === 0}
            >
              {samples.length === 0 ? (
                <option value="">No editable samples found</option>
              ) : (
                samples.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))
              )}
            </select>
            {loaded && (
              <>
                <span className="badge badge-ok">Keep: {keepCount}</span>
                <span className="badge badge-err">Removed: {removeCount}</span>
              </>
            )}
          </div>

          <div className="toolbar">
            <button
              className={`btn btn-sm ${mode === "click" ? "btn-active" : ""}`}
              onClick={() => setMode("click")}
              title="Click a lesion to toggle Keep/Remove"
            >
              <MousePointerClick size={14} /> Click
            </button>
            <button
              className={`btn btn-sm ${mode === "box" ? "btn-active" : ""}`}
              onClick={() => setMode("box")}
              title="Drag rectangle to toggle lesions inside"
            >
              <SquareDashedMousePointer size={14} /> Box
            </button>
            <button
              className={`btn btn-sm ${mode === "pan" ? "btn-active" : ""}`}
              onClick={() => setMode("pan")}
              title="Drag to pan canvas"
            >
              <Hand size={14} /> Pan
            </button>

            <div className="divider-v" />

            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "out" }))}
              title="Zoom Out"
            >
              <ZoomOut size={14} />
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "fit" }))}
              title="Fit to View"
            >
              <Maximize2 size={14} /> Fit
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setZoomCmd((z) => ({ seq: z.seq + 1, kind: "in" }))}
              title="Zoom In"
            >
              <ZoomIn size={14} />
            </button>
            <button
              className={`btn btn-sm ${splitView ? "btn-active" : ""}`}
              onClick={() => setSplitView((v) => !v)}
              title="Toggle Side-by-Side Original vs Annotated"
            >
              <Columns2 size={14} /> Split
            </button>

            <div className="divider-v" />

            <button
              className="btn btn-sm"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="Undo (Cmd+Z)"
            >
              <Undo2 size={14} /> ({undoStack.length})
            </button>
            <button
              className="btn btn-sm"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="Redo (Cmd+Shift+Z)"
            >
              <Redo2 size={14} />
            </button>
          </div>
        </div>

        <div className="toolbar" style={{ fontSize: 12, marginBottom: 10 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <input type="checkbox" checked={showIds} onChange={(e) => setShowIds(e.target.checked)} />
            Show IDs
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <input
              type="checkbox"
              checked={hideRemoved}
              onChange={(e) => setHideRemoved(e.target.checked)}
            />
            Hide Removed
          </label>
          <div className="divider-v" />
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            Lesion Border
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
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            Lesion Fill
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
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            Leaf Border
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
          <div style={{ padding: 40, textAlign: "center", color: "var(--text-muted)" }}>
            Loading lossless masks and image...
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
              <span>All Lesions ({filteredLesions.length} shown)</span>
              <div className="toolbar">
                <select
                  style={{ width: 110 }}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | "keep" | "remove")}
                >
                  <option value="all">All Status</option>
                  <option value="keep">Keep Only</option>
                  <option value="remove">Removed Only</option>
                </select>
                <input
                  type="number"
                  placeholder="Min Area"
                  style={{ width: 96 }}
                  value={minAreaFilter}
                  onChange={(e) => setMinAreaFilter(e.target.value)}
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Max Ecc"
                  style={{ width: 92 }}
                  value={maxEccFilter}
                  onChange={(e) => setMaxEccFilter(e.target.value)}
                />
                <button
                  className="btn btn-sm"
                  disabled={selectedKeys.size === 0}
                  onClick={() => handleSetStatus(selectedKeys, "remove")}
                >
                  Remove Selected
                </button>
                <button
                  className="btn btn-sm"
                  disabled={selectedKeys.size === 0}
                  onClick={() => handleSetStatus(selectedKeys, "keep")}
                >
                  Keep Selected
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
                  Remove Filtered Out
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
                  Keep All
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
                  Remove All
                </button>
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Leaf</th>
                    <th>Lesion #</th>
                    <th>Status</th>
                    <th>Area (px)</th>
                    <th>Perimeter</th>
                    <th>Radius Mean</th>
                    <th>Cx</th>
                    <th>Cy</th>
                    <th>Eccentricity</th>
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
              <div className="card-title">Current Sample Leaf Summary (Live)</div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Image</th>
                      <th>Leaf</th>
                      <th>Leaf Area</th>
                      <th>Lesions</th>
                      <th>Lesion Area</th>
                      <th>Lesion %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveLeafSummary.map((r) => (
                      <tr key={`${r.image}-${r.leaf_number}`}>
                        <td className="mono">{r.image}</td>
                        <td>{r.leaf_number}</td>
                        <td>{r.leaf_surface}</td>
                        <td>{r.lesion_nb}</td>
                        <td>{r.lesion_surface}</td>
                        <td>{r.pourcent_lesions.toFixed(3)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <div className="card-title">All Samples Resume (merge_ResumeCount.csv)</div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Image</th>
                      <th>Leaf</th>
                      <th>Leaf Area</th>
                      <th>Lesions</th>
                      <th>Lesion Area</th>
                      <th>Lesion %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchResume.map((r) => (
                      <tr key={`${r.image}-${r.leaf_number}`}>
                        <td className="mono">{r.image}</td>
                        <td>{r.leaf_number}</td>
                        <td>{r.leaf_surface}</td>
                        <td>{r.lesion_nb}</td>
                        <td>{r.lesion_surface}</td>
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
