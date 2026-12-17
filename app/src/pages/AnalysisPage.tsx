import React, { useEffect, useState } from "react";
import { ArrowRight, FileCode2, FolderOpen, Play } from "lucide-react";
import {
  onAnalysisProgress,
  pickFolder,
  pickModelFile,
  runAnalysis,
  type AnalysisBatchResult,
  type AnalysisConfig,
  type AnalysisProgress,
} from "../lib/tauri";

interface Props {
  initialModelPath: string;
  recommendedThreads: number;
  maxCores: number;
  onAnalysisFinished: (resultDir: string) => void;
  onOpenEdit: (resultDir: string) => void;
}

export const AnalysisPage: React.FC<Props> = ({
  initialModelPath,
  recommendedThreads,
  maxCores,
  onAnalysisFinished,
  onOpenEdit,
}) => {
  const [modelPath, setModelPath] = useState(initialModelPath);
  const [imagesDir, setImagesDir] = useState("");
  const [outputDir, setOutputDir] = useState("");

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

  const [threads, setThreads] = useState(recommendedThreads);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisBatchResult | null>(null);

  useEffect(() => {
    if (initialModelPath) setModelPath(initialModelPath);
  }, [initialModelPath]);

  useEffect(() => {
    setThreads(recommendedThreads);
  }, [recommendedThreads]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    onAnalysisProgress((p) => setProgress(p)).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleRun = async () => {
    if (!modelPath || !imagesDir || !outputDir) return;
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
      parallel_threads: threads,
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

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Analysis</h1>
          <p className="page-desc">
            Batch segment leaves and lesions using a trained model with native Rust multi-threading.
          </p>
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}

      <div className="card">
        <div className="card-title">Input &amp; Output Paths</div>
        <div className="grid-3">
          <div className="field">
            <label>Trained Model (.leaftool.json)</label>
            <div className="path-row">
              <input
                type="text"
                value={modelPath}
                onChange={(e) => setModelPath(e.target.value)}
                placeholder="/path/to/learning.leaftool.json"
              />
              <button
                className="btn"
                onClick={async () => {
                  const p = await pickModelFile("Select Trained Model (.leaftool.json)");
                  if (p) setModelPath(p);
                }}
              >
                <FileCode2 size={15} />
              </button>
            </div>
          </div>

          <div className="field">
            <label>Samples Images Folder</label>
            <div className="path-row">
              <input
                type="text"
                value={imagesDir}
                onChange={(e) => setImagesDir(e.target.value)}
                placeholder="/path/to/samples"
              />
              <button
                className="btn"
                onClick={async () => {
                  const p = await pickFolder("Select Sample Images Folder");
                  if (p) setImagesDir(p);
                }}
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>

          <div className="field">
            <label>Output Results Folder</label>
            <div className="path-row">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="/path/to/results"
              />
              <button
                className="btn"
                onClick={async () => {
                  const p = await pickFolder("Select Output Results Folder");
                  if (p) setOutputDir(p);
                }}
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-3">
        <div className="card">
          <div className="card-title">Image &amp; Parallelism</div>
          <div className="field" style={{ marginBottom: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input
                type="checkbox"
                checked={useBlur}
                onChange={(e) => setUseBlur(e.target.checked)}
              />
              Apply median blur on leaf crop
            </label>
            {useBlur && (
              <input
                type="number"
                min={1}
                max={21}
                step={2}
                value={blurDiameter}
                onChange={(e) => setBlurDiameter(Number(e.target.value))}
              />
            )}
          </div>
          <div className="field" style={{ marginBottom: 10 }}>
            <label>Composite Output Layout</label>
            <select value={outPosition} onChange={(e) => setOutPosition(e.target.value)}>
              <option value="right">Side-by-side (Right)</option>
              <option value="bottum">Stacked (Bottom)</option>
            </select>
          </div>
          <div className="field">
            <label>Worker Threads ({threads} / {maxCores} cores)</label>
            <input
              type="range"
              min={1}
              max={maxCores}
              value={threads}
              onChange={(e) => setThreads(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="card">
          <div className="card-title">Leaf Parameters</div>
          <div className="grid-2" style={{ marginBottom: 10 }}>
            <div className="field">
              <label>Min Leaf Area (px)</label>
              <input
                type="number"
                min={1}
                value={leafAreaMin}
                onChange={(e) => setLeafAreaMin(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Leaf Border (odd px)</label>
              <input
                type="number"
                min={1}
                step={2}
                value={leafBorder}
                onChange={(e) => setLeafBorder(Number(e.target.value))}
              />
            </div>
          </div>
          <div className="field" style={{ marginBottom: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input
                type="checkbox"
                checked={useWsLeaf}
                onChange={(e) => setUseWsLeaf(e.target.checked)}
              />
              Watershed split touching leaves
            </label>
            {useWsLeaf && (
              <input
                type="number"
                min={1}
                step={2}
                value={wsLeafExt}
                onChange={(e) => setWsLeafExt(Number(e.target.value))}
              />
            )}
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Border RGBA</label>
              <input
                type="text"
                className="mono"
                value={leafColorBorder}
                onChange={(e) => setLeafColorBorder(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Body RGBA</label>
              <input
                type="text"
                className="mono"
                value={leafColorBodies}
                onChange={(e) => setLeafColorBodies(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-title">Lesion Parameters</div>
          <div className="grid-2" style={{ marginBottom: 8 }}>
            <div className="field">
              <label>Min Area (px)</label>
              <input
                type="number"
                min={0}
                value={lesionAreaMin}
                onChange={(e) => setLesionAreaMin(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Max Area (px)</label>
              <input
                type="number"
                min={1}
                value={lesionAreaMax}
                onChange={(e) => setLesionAreaMax(Number(e.target.value))}
              />
            </div>
          </div>
          <div className="grid-3" style={{ marginBottom: 8 }}>
            <div className="field">
              <label>Border (px)</label>
              <input
                type="number"
                min={1}
                step={2}
                value={lesionBorder}
                onChange={(e) => setLesionBorder(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Ecc Min</label>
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
              <label>Ecc Max</label>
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
          <div className="field" style={{ marginBottom: 8 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input
                type="checkbox"
                checked={useWsLesion}
                onChange={(e) => setUseWsLesion(e.target.checked)}
              />
              Watershed split touching lesions
            </label>
            {useWsLesion && (
              <input
                type="number"
                min={1}
                step={2}
                value={wsLesionExt}
                onChange={(e) => setWsLesionExt(Number(e.target.value))}
              />
            )}
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Border RGBA</label>
              <input
                type="text"
                className="mono"
                value={lesionColorBorder}
                onChange={(e) => setLesionColorBorder(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Body RGBA</label>
              <input
                type="text"
                className="mono"
                value={lesionColorBodies}
                onChange={(e) => setLesionColorBodies(e.target.value)}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="toolbar" style={{ justifyContent: "space-between" }}>
          <button
            className="btn btn-primary"
            disabled={running || !modelPath || !imagesDir || !outputDir}
            onClick={handleRun}
          >
            <Play size={15} /> {running ? "Running Analysis..." : "Run Analysis"}
          </button>
          {result && (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => onOpenEdit(outputDir)}
            >
              Open in Edit Workbench <ArrowRight size={14} />
            </button>
          )}
        </div>
        {running && progress && (
          <div style={{ marginTop: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
              <span>Processed: {progress.current_sample}</span>
              <span className="mono">{progress.completed} / {progress.total} ({pct}%)</span>
            </div>
            <div className="progress-track">
              <div className="progress-bar" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}
      </div>

      {result && (
        <div className="card">
          <div className="card-title">
            <span>Batch Results</span>
            <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              {result.merge_resume_path}
            </span>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Sample</th>
                  <th>Status</th>
                  <th>Leaves</th>
                  <th>Lesions</th>
                  <th>Message</th>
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
      )}
    </div>
  );
};
