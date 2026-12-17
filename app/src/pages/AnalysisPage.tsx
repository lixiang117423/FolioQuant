import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Cpu,
  FileCode2,
  FolderOpen,
  Play,
  Ruler,
} from "lucide-react";
import {
  formatCm2,
  onAnalysisProgress,
  pickFolder,
  pickModelFile,
  runAnalysis,
  type AnalysisBatchResult,
  type AnalysisConfig,
  type AnalysisProgress,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";
import { RulerCalibrateModal } from "../components/RulerCalibrateModal";

interface Props {
  initialModelPath: string;
  initialImagesDir: string;
  workerThreads: number;
  maxCores: number;
  onWorkerThreadsChange: (n: number) => void;
  onAnalysisFinished: (resultDir: string) => void;
  onOpenEdit: (resultDir: string) => void;
}

type ScaleMode = "none" | "dpi" | "ruler";

function hex8ToRgb6(hex8: string, fallback: string): string {
  const clean = hex8.replace("#", "");
  if (clean.length >= 6) return `#${clean.slice(0, 6)}`;
  return fallback;
}

function replaceRgb6InHex8(hex8: string, rgb6: string): string {
  const cleanOld = hex8.replace("#", "").padEnd(8, "FF");
  const alpha = cleanOld.slice(6, 8);
  const cleanNew = rgb6.replace("#", "").slice(0, 6).padEnd(6, "0");
  return `#${cleanNew.toUpperCase()}${alpha.toUpperCase()}`;
}

export const AnalysisPage: React.FC<Props> = ({
  initialModelPath,
  initialImagesDir,
  workerThreads,
  maxCores,
  onWorkerThreadsChange,
  onAnalysisFinished,
  onOpenEdit,
}) => {
  const { t } = useI18n();
  const [modelPath, setModelPath] = useState(initialModelPath);
  const [imagesDir, setImagesDir] = useState(initialImagesDir);
  const [outputDir, setOutputDir] = useState("");
  const lastSyncedImagesDirRef = useRef(initialImagesDir);

  // 面积单位（cm²）比例尺设置
  const [scaleMode, setScaleMode] = useState<ScaleMode>("none");
  const [dpi, setDpi] = useState(300);
  const [resizeFactor, setResizeFactor] = useState(1);
  const [customPxPerCm, setCustomPxPerCm] = useState(118.1102);
  const [rulerOpen, setRulerOpen] = useState(false);

  const [useBlur, setUseBlur] = useState(false);
  const [blurDiameter, setBlurDiameter] = useState(3);
  const [outPosition, setOutPosition] = useState("right");

  const [leafAreaMin, setLeafAreaMin] = useState(1000);
  const [leafBorder, setLeafBorder] = useState(5);
  const [useWsLeaf, setUseWsLeaf] = useState(false);
  const [wsLeafExt, setWsLeafExt] = useState(1);
  const [leafColorBorder, setLeafColorBorder] = useState("#FF000000");
  const [leafColorBodies, setLeafColorBodies] = useState("#FF000000");

  const [lesionAreaMin, setLesionAreaMin] = useState(10);
  const [lesionAreaMax, setLesionAreaMax] = useState(120000);
  const [lesionBorder, setLesionBorder] = useState(3);
  const [useWsLesion, setUseWsLesion] = useState(false);
  const [wsLesionExt, setWsLesionExt] = useState(1);
  const [eccMin, setEccMin] = useState(0);
  const [eccMax, setEccMax] = useState(1);
  const [lesionColorBorder, setLesionColorBorder] = useState("#0000FFCC");
  const [lesionColorBodies, setLesionColorBodies] = useState("#FE8E0000");

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisBatchResult | null>(null);

  useEffect(() => {
    if (initialModelPath) setModelPath(initialModelPath);
  }, [initialModelPath]);

  useEffect(() => {
    const trimmed = initialImagesDir.trim();
    if (trimmed && trimmed !== lastSyncedImagesDirRef.current) {
      lastSyncedImagesDirRef.current = trimmed;
      setImagesDir(trimmed);
    }
  }, [initialImagesDir]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    onAnalysisProgress((p) => setProgress(p)).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const effectivePxPerCm: number | null =
    scaleMode === "none"
      ? null
      : scaleMode === "dpi"
        ? dpi > 0 && resizeFactor > 0
          ? dpi / resizeFactor / 2.54
          : null
        : customPxPerCm > 0
          ? customPxPerCm
          : null;

  const scaleInvalid = scaleMode !== "none" && effectivePxPerCm === null;

  const handleRun = async () => {
    if (!modelPath || !imagesDir || !outputDir || scaleInvalid) return;
    setRunning(true);
    setError(null);
    setProgress(null);
    const cfg: AnalysisConfig = {
      model_path: modelPath,
      path_images: imagesDir,
      path_result: outputDir,
      file_images: null,
      leaf_area_min: leafAreaMin,
      leaf_border: leafBorder,
      lesion_border: lesionBorder,
      lesion_area_min: lesionAreaMin,
      lesion_area_max: lesionAreaMax,
      lesion_eccentricity_min: eccMin,
      lesion_eccentricity_max: eccMax,
      lesion_color_border: lesionColorBorder,
      lesion_color_bodies: lesionColorBodies,
      leaf_color_border: leafColorBorder,
      leaf_color_bodies: leafColorBodies,
      blur_diameter: useBlur ? blurDiameter : 0,
      watershed_leaf_ext: useWsLeaf ? wsLeafExt : 0,
      watershed_lesion_ext: useWsLesion ? wsLesionExt : 0,
      out_position: outPosition,
      parallel_threads: workerThreads,
      px_per_cm: effectivePxPerCm,
    };
    try {
      const res = await runAnalysis(cfg);
      setResult(res);
      onAnalysisFinished(outputDir);
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  const totalLeaves = result ? result.samples.reduce((a, s) => a + s.leaves_found, 0) : 0;
  const totalLesions = result ? result.samples.reduce((a, s) => a + s.lesions_found, 0) : 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t("analysis.title")}</h1>
          <p className="page-desc">{t("analysis.desc")}</p>
        </div>
        <div className="toolbar">
          <button
            className="btn btn-primary"
            disabled={running || !modelPath || !imagesDir || !outputDir || scaleInvalid}
            onClick={handleRun}
          >
            <Play size={15} /> {running ? t("analysis.running") : t("analysis.run")}
          </button>
          {result && (
            <button className="btn" onClick={() => onOpenEdit(outputDir)}>
              {t("analysis.openEdit")} <ArrowRight size={14} />
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}

      <div className="card">
        <div className="card-title">{t("analysis.pathsTitle")}</div>
        <div className="grid-3">
          <div className="field">
            <label>{t("analysis.modelLabel")}</label>
            <div className="path-row">
              <input
                type="text"
                value={modelPath}
                onChange={(e) => setModelPath(e.target.value)}
                placeholder="/path/to/learning.leaftool.json"
              />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const p = await pickModelFile(t("analysis.modelLabel"));
                  if (p) setModelPath(p);
                }}
              >
                <FileCode2 size={15} />
              </button>
            </div>
          </div>

          <div className="field">
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <span>{t("analysis.imagesLabel")}</span>
              {initialImagesDir.trim() && imagesDir === initialImagesDir.trim() ? (
                <span className="badge badge-ok">{t("analysis.linkedStep1")}</span>
              ) : initialImagesDir.trim() ? (
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setImagesDir(initialImagesDir.trim())}
                >
                  {t("analysis.useStep1")}
                </button>
              ) : null}
            </label>
            <div className="path-row">
              <input
                type="text"
                value={imagesDir}
                onChange={(e) => setImagesDir(e.target.value)}
                placeholder="/path/to/samples"
              />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const p = await pickFolder(t("analysis.imagesLabel"));
                  if (p) setImagesDir(p);
                }}
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>

          <div className="field">
            <label>{t("analysis.outputLabel")}</label>
            <div className="path-row">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="/path/to/results"
              />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const p = await pickFolder(t("analysis.outputLabel"));
                  if (p) setOutputDir(p);
                }}
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        {/* 面积单位（cm²）与比例尺校准 */}
        <div className="card">
          <div className="card-title">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Ruler size={15} /> {t("analysis.scaleTitle")}
            </span>
            <div className="segmented">
              <button
                className={`segmented-btn ${scaleMode === "none" ? "active" : ""}`}
                onClick={() => setScaleMode("none")}
              >
                {t("analysis.scale.none")}
              </button>
              <button
                className={`segmented-btn ${scaleMode === "dpi" ? "active" : ""}`}
                onClick={() => setScaleMode("dpi")}
              >
                {t("analysis.scale.dpi")}
              </button>
              <button
                className={`segmented-btn ${scaleMode === "ruler" ? "active" : ""}`}
                onClick={() => setScaleMode("ruler")}
              >
                {t("analysis.scale.ruler")}
              </button>
            </div>
          </div>

          {scaleMode === "none" && (
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              {t("analysis.scale.noneDesc")}
            </div>
          )}

          {scaleMode === "dpi" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="grid-2">
                <div className="field">
                  <label>{t("analysis.scale.dpiLabel")}</label>
                  <input
                    type="number"
                    min="1"
                    step="10"
                    value={dpi}
                    onChange={(e) => setDpi(Number(e.target.value))}
                  />
                  <div className="toolbar" style={{ gap: 5, marginTop: 2 }}>
                    {[150, 300, 600].map((v) => (
                      <button
                        key={v}
                        className={`chip-btn ${dpi === v ? "active" : ""}`}
                        onClick={() => setDpi(v)}
                      >
                        {v} DPI
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label>{t("analysis.scale.resizeFactor")}</label>
                  <input
                    type="number"
                    min="0.1"
                    step="0.5"
                    value={resizeFactor}
                    onChange={(e) => setResizeFactor(Number(e.target.value))}
                  />
                  <div className="toolbar" style={{ gap: 5, marginTop: 2 }}>
                    {[1, 2, 4].map((v) => (
                      <button
                        key={v}
                        className={`chip-btn ${resizeFactor === v ? "active" : ""}`}
                        onClick={() => setResizeFactor(v)}
                      >
                        {v}×
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {scaleMode === "ruler" && (
            <div className="toolbar" style={{ alignItems: "flex-end" }}>
              <div className="field" style={{ flex: 1, minWidth: 160 }}>
                <label>{t("analysis.scale.pxPerCm")}</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.1"
                  value={customPxPerCm}
                  onChange={(e) => setCustomPxPerCm(Number(e.target.value))}
                />
              </div>
              <button className="btn" onClick={() => setRulerOpen(true)}>
                <Ruler size={14} /> {t("analysis.scale.measureRuler")}
              </button>
            </div>
          )}

          {scaleMode !== "none" && (
            <div style={{ marginTop: 10 }}>
              {effectivePxPerCm ? (
                <span className="badge badge-ok">
                  {t("analysis.scale.activeSummary", {
                    pxcm: effectivePxPerCm.toFixed(2),
                    pxcm2: (effectivePxPerCm * effectivePxPerCm).toFixed(1),
                  })}
                </span>
              ) : (
                <span className="badge badge-err">{t("analysis.scale.invalid")}</span>
              )}
            </div>
          )}
        </div>

        {/* 并行计算与输出布局 */}
        <div className="card">
          <div className="card-title">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Cpu size={15} /> {t("analysis.execTitle")}
            </span>
          </div>
          <div className="field" style={{ marginBottom: 12 }}>
            <label>
              <span>{t("analysis.threads")}</span>
              <span className="field-hint" style={{ color: "var(--accent)", fontWeight: 600 }}>
                {t("dock.threadsUnit", { n: workerThreads, max: maxCores })}
              </span>
            </label>
            <input
              type="range"
              min={1}
              max={maxCores}
              value={workerThreads}
              onChange={(e) => onWorkerThreadsChange(Number(e.target.value))}
            />
            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              {t("analysis.threadsHint")}
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>{t("analysis.layout")}</label>
              <select value={outPosition} onChange={(e) => setOutPosition(e.target.value)}>
                <option value="right">{t("analysis.layout.right")}</option>
                <option value="bottum">{t("analysis.layout.bottom")}</option>
              </select>
            </div>
            <div className="field">
              <label className="check-label" style={{ marginTop: 2 }}>
                <input
                  type="checkbox"
                  checked={useBlur}
                  onChange={(e) => setUseBlur(e.target.checked)}
                />
                {t("analysis.blur")}
              </label>
              {useBlur && (
                <input
                  type="number"
                  min={1}
                  max={21}
                  step={2}
                  value={blurDiameter}
                  onChange={(e) => setBlurDiameter(Number(e.target.value))}
                  placeholder={t("analysis.blurDiameter")}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 叶片与病斑形态学分割参数 */}
      <div className="card">
        <div className="card-title">{t("analysis.morphTitle")}</div>
        <div className="grid-2">
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 10 }}>
              {t("analysis.leafSection")}
            </div>
            <div className="grid-2" style={{ marginBottom: 10 }}>
              <div className="field">
                <label>
                  <span>{t("analysis.leafAreaMin")}</span>
                  {effectivePxPerCm && (
                    <span className="field-hint">
                      ≈ {formatCm2(leafAreaMin, effectivePxPerCm, 3)} cm²
                    </span>
                  )}
                </label>
                <input
                  type="number"
                  min={1}
                  value={leafAreaMin}
                  onChange={(e) => setLeafAreaMin(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label>{t("analysis.leafBorder")}</label>
                <input
                  type="number"
                  min={1}
                  step={2}
                  value={leafBorder}
                  onChange={(e) => setLeafBorder(Number(e.target.value))}
                />
              </div>
            </div>
            <div className="toolbar">
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={useWsLeaf}
                  onChange={(e) => setUseWsLeaf(e.target.checked)}
                />
                {t("analysis.wsLeaf")}
              </label>
              {useWsLeaf && (
                <input
                  type="number"
                  min={1}
                  step={2}
                  style={{ width: 84 }}
                  value={wsLeafExt}
                  onChange={(e) => setWsLeafExt(Number(e.target.value))}
                />
              )}
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 10 }}>
              {t("analysis.lesionSection")}
            </div>
            <div className="grid-2" style={{ marginBottom: 10 }}>
              <div className="field">
                <label>
                  <span>{t("analysis.lesionAreaMin")}</span>
                  {effectivePxPerCm && (
                    <span className="field-hint">
                      ≈ {formatCm2(lesionAreaMin, effectivePxPerCm, 4)} cm²
                    </span>
                  )}
                </label>
                <input
                  type="number"
                  min={0}
                  value={lesionAreaMin}
                  onChange={(e) => setLesionAreaMin(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label>
                  <span>{t("analysis.lesionAreaMax")}</span>
                  {effectivePxPerCm && (
                    <span className="field-hint">
                      ≈ {formatCm2(lesionAreaMax, effectivePxPerCm, 2)} cm²
                    </span>
                  )}
                </label>
                <input
                  type="number"
                  min={1}
                  value={lesionAreaMax}
                  onChange={(e) => setLesionAreaMax(Number(e.target.value))}
                />
              </div>
            </div>
            <div className="grid-3" style={{ marginBottom: 10 }}>
              <div className="field">
                <label>{t("analysis.lesionBorder")}</label>
                <input
                  type="number"
                  min={1}
                  step={2}
                  value={lesionBorder}
                  onChange={(e) => setLesionBorder(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label>{t("analysis.eccMin")}</label>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={eccMin}
                  onChange={(e) => setEccMin(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label>{t("analysis.eccMax")}</label>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={eccMax}
                  onChange={(e) => setEccMax(Number(e.target.value))}
                />
              </div>
            </div>
            <div className="toolbar">
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={useWsLesion}
                  onChange={(e) => setUseWsLesion(e.target.checked)}
                />
                {t("analysis.wsLesion")}
              </label>
              {useWsLesion && (
                <input
                  type="number"
                  min={1}
                  step={2}
                  style={{ width: 84 }}
                  value={wsLesionExt}
                  onChange={(e) => setWsLesionExt(Number(e.target.value))}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 可折叠高级配色设置，保持主界面简洁 */}
      <details className="collapse-card">
        <summary>
          <span>{t("analysis.advancedColors")}</span>
          <ChevronDown size={15} style={{ color: "var(--text-muted)" }} />
        </summary>
        <div className="grid-4" style={{ marginTop: 14 }}>
          <div className="field">
            <label>{t("analysis.lesionBorderColor")}</label>
            <div className="path-row">
              <input
                type="color"
                value={hex8ToRgb6(lesionColorBorder, "#0000FF")}
                onChange={(e) => setLesionColorBorder(replaceRgb6InHex8(lesionColorBorder, e.target.value))}
              />
              <input
                type="text"
                className="mono"
                value={lesionColorBorder}
                onChange={(e) => setLesionColorBorder(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label>{t("analysis.lesionBodyColor")}</label>
            <div className="path-row">
              <input
                type="color"
                value={hex8ToRgb6(lesionColorBodies, "#FE8E00")}
                onChange={(e) => setLesionColorBodies(replaceRgb6InHex8(lesionColorBodies, e.target.value))}
              />
              <input
                type="text"
                className="mono"
                value={lesionColorBodies}
                onChange={(e) => setLesionColorBodies(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label>{t("analysis.leafBorderColor")}</label>
            <div className="path-row">
              <input
                type="color"
                value={hex8ToRgb6(leafColorBorder, "#FF0000")}
                onChange={(e) => setLeafColorBorder(replaceRgb6InHex8(leafColorBorder, e.target.value))}
              />
              <input
                type="text"
                className="mono"
                value={leafColorBorder}
                onChange={(e) => setLeafColorBorder(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label>{t("analysis.leafBodyColor")}</label>
            <div className="path-row">
              <input
                type="color"
                value={hex8ToRgb6(leafColorBodies, "#FF0000")}
                onChange={(e) => setLeafColorBodies(replaceRgb6InHex8(leafColorBodies, e.target.value))}
              />
              <input
                type="text"
                className="mono"
                value={leafColorBodies}
                onChange={(e) => setLeafColorBodies(e.target.value)}
              />
            </div>
          </div>
        </div>
      </details>

      {running && progress && (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 6 }}>
            <span>{t("analysis.processed", { name: progress.current_sample })}</span>
            <span className="mono">
              {progress.completed} / {progress.total} ({pct}%)
            </span>
          </div>
          <div className="progress-track">
            <div className="progress-bar" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {result && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">{t("analysis.kpi.samples")}</div>
              <div className="kpi-value">{result.samples.length}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t("analysis.kpi.leaves")}</div>
              <div className="kpi-value">{totalLeaves}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t("analysis.kpi.lesions")}</div>
              <div className="kpi-value accent">{totalLesions}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t("analysis.kpi.unit")}</div>
              <div className="kpi-value">
                {effectivePxPerCm ? "px + cm²" : "px"}
              </div>
              {effectivePxPerCm && (
                <div className="kpi-sub">{effectivePxPerCm.toFixed(2)} px/cm</div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <span>{t("analysis.resultsTitle")}</span>
              <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                {result.merge_resume_path}
              </span>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("analysis.col.sample")}</th>
                    <th>{t("analysis.col.status")}</th>
                    <th>{t("analysis.col.leaves")}</th>
                    <th>{t("analysis.col.lesions")}</th>
                    <th>{t("analysis.col.message")}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.samples.map((s) => (
                    <tr key={s.leaf_name}>
                      <td className="mono">{s.leaf_name}</td>
                      <td>
                        <span className={`badge ${s.status === "finish" ? "badge-ok" : "badge-err"}`}>
                          {s.status}
                        </span>
                      </td>
                      <td>{s.leaves_found}</td>
                      <td>{s.lesions_found}</td>
                      <td>{s.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <RulerCalibrateModal
        open={rulerOpen}
        initialImagesDir={imagesDir}
        onClose={() => setRulerOpen(false)}
        onApply={(pxPerCm) => {
          setCustomPxPerCm(pxPerCm);
          setScaleMode("ruler");
        }}
      />
    </div>
  );
};
