import React, { useState } from "react";
import { ArrowRight, CheckCircle2, FolderOpen, Play, AlertCircle } from "lucide-react";
import {
  inspectTrainingDir,
  pickFolder,
  runTraining,
  type TrainingFolderPreview,
  type TrainingResult,
} from "../lib/tauri";
import { LdScatterPlot } from "../components/LdScatterPlot";

interface Props {
  onModelTrained: (modelPath: string) => void;
  onGoToAnalysis: (modelPath: string) => void;
}

export const TrainingPage: React.FC<Props> = ({ onModelTrained, onGoToAnalysis }) => {
  const [dirPath, setDirPath] = useState("");
  const [preview, setPreview] = useState<TrainingFolderPreview | null>(null);
  const [method, setMethod] = useState("lda");
  const [colormodel, setColormodel] = useState("rgb");
  const [seedText, setSeedText] = useState("42");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TrainingResult | null>(null);

  const handleBrowse = async () => {
    const selected = await pickFolder("Select Training Folder (background / limb / lesion)");
    if (!selected) return;
    setDirPath(selected);
    setError(null);
    try {
      const info = await inspectTrainingDir(selected);
      setPreview(info);
    } catch (err) {
      setPreview(null);
      setError(String(err));
    }
  };

  const handleRun = async () => {
    if (!dirPath) return;
    setRunning(true);
    setError(null);
    try {
      const seed = seedText.trim() === "" ? null : Number(seedText);
      const res = await runTraining({
        path_training: dirPath,
        method,
        colormodel,
        seed: seed !== null && Number.isFinite(seed) ? Math.floor(seed) : null,
      });
      setResult(res);
      onModelTrained(res.model_path);
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Training</h1>
          <p className="page-desc">
            Train supervised pixel classifiers (LDA / QDA / SVM) from sampled background, limb, and lesion images.
          </p>
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}

      <div className="card">
        <div className="card-title">Training Dataset &amp; Model Configuration</div>
        <div className="field" style={{ marginBottom: 12 }}>
          <label>Training Directory (must contain background/, limb/, lesion/)</label>
          <div className="path-row">
            <input
              type="text"
              value={dirPath}
              onChange={(e) => setDirPath(e.target.value)}
              placeholder="/path/to/learning"
            />
            <button className="btn" onClick={handleBrowse}>
              <FolderOpen size={15} /> Browse
            </button>
          </div>
        </div>

        {preview && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: "var(--bg-subtle)",
              marginBottom: 14,
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              alignItems: "center",
            }}
          >
            {preview.valid ? (
              <span className="badge badge-ok">
                <CheckCircle2 size={13} /> Valid ({preview.total_images} images)
              </span>
            ) : (
              <span className="badge badge-err">
                <AlertCircle size={13} /> Missing required subfolders or images
              </span>
            )}
            {preview.subclasses.map((s) => (
              <span key={s.subclass} className="badge" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
                {s.subclass}: {s.image_count}
              </span>
            ))}
          </div>
        )}

        <div className="grid-3" style={{ marginBottom: 14 }}>
          <div className="field">
            <label>Classification Method</label>
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="lda">LDA — Linear Discriminant Analysis</option>
              <option value="qda">QDA — Quadratic Discriminant Analysis</option>
              <option value="svm">SVM — RBF Support Vector Machine (libsvm)</option>
            </select>
          </div>
          <div className="field">
            <label>Color Space</label>
            <select value={colormodel} onChange={(e) => setColormodel(e.target.value)}>
              <option value="rgb">RGB (Red / Green / Blue)</option>
              <option value="hsv">HSV (Hue / Saturation / Value)</option>
            </select>
          </div>
          <div className="field">
            <label>Random Seed (50/50 CV split)</label>
            <input
              type="number"
              value={seedText}
              onChange={(e) => setSeedText(e.target.value)}
              placeholder="42"
            />
          </div>
        </div>

        <button
          className="btn btn-primary"
          disabled={running || !dirPath || (preview !== null && !preview.valid)}
          onClick={handleRun}
        >
          <Play size={15} /> {running ? "Training model..." : "Run Training"}
        </button>
      </div>

      {result && (
        <>
          <div className="card">
            <div className="card-title">
              <span>Training Summary</span>
              <div className="toolbar">
                <span className="badge badge-ok">Error Rate: {result.error_rate_percent.toFixed(2)}%</span>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => onGoToAnalysis(result.model_path)}
                >
                  Use Model in Analysis <ArrowRight size={14} />
                </button>
              </div>
            </div>
            <div style={{ marginBottom: 10, fontSize: 12.5 }}>
              Model saved to: <span className="mono">{result.model_path}</span> ({result.total_pixels.toLocaleString()} pixels)
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Truth \ Predict</th>
                    {result.groups.map((g) => (
                      <th key={g}>{g}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.groups.map((g, rIdx) => (
                    <tr key={g}>
                      <td style={{ fontWeight: 600 }}>{g}</td>
                      {result.confusion_matrix[rIdx].map((val, cIdx) => (
                        <td
                          key={cIdx}
                          style={{
                            fontWeight: rIdx === cIdx ? 700 : 400,
                            color: rIdx === cIdx ? "var(--accent)" : undefined,
                          }}
                        >
                          {val.toLocaleString()}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-title">Discriminant Space Projection</div>
            <LdScatterPlot points={result.ld_points} groups={result.groups} />
          </div>
        </>
      )}
    </div>
  );
};
