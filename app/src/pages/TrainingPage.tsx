import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Crop,
  FolderOpen,
  Play,
} from "lucide-react";
import {
  inspectTrainingDir,
  pickFolder,
  runTraining,
  type TrainingFolderPreview,
  type TrainingResult,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";
import { LdScatterPlot } from "../components/LdScatterPlot";

interface Props {
  initialTrainingDir: string;
  workerThreads: number;
  maxCores: number;
  onWorkerThreadsChange: (n: number) => void;
  onOpenCropper: (dir: string) => void;
  onModelTrained: (modelPath: string) => void;
  onGoToAnalysis: (modelPath: string) => void;
}

export const TrainingPage: React.FC<Props> = ({
  initialTrainingDir,
  workerThreads,
  maxCores,
  onWorkerThreadsChange,
  onOpenCropper,
  onModelTrained,
  onGoToAnalysis,
}) => {
  const { t } = useI18n();
  const [dirPath, setDirPath] = useState(initialTrainingDir);
  const [preview, setPreview] = useState<TrainingFolderPreview | null>(null);
  const [method, setMethod] = useState("lda");
  const [colormodel, setColormodel] = useState("rgb");
  const [seedText, setSeedText] = useState("42");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TrainingResult | null>(null);

  useEffect(() => {
    if (!initialTrainingDir) return;
    setDirPath(initialTrainingDir);
    setError(null);
    inspectTrainingDir(initialTrainingDir)
      .then(setPreview)
      .catch((err) => {
        setPreview(null);
        setError(String(err));
      });
  }, [initialTrainingDir]);

  const handleBrowse = async () => {
    const selected = await pickFolder(t("train.dirLabel"));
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
        parallel_threads: workerThreads,
      });
      setResult(res);
      onModelTrained(res.model_path);
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
    }
  };

  const accuracy = result ? Math.max(0, 100 - result.error_rate_percent) : 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t("train.title")}</h1>
          <p className="page-desc">{t("train.desc")}</p>
        </div>
        <button className="btn" onClick={() => onOpenCropper(dirPath)}>
          <Crop size={15} /> {t("train.openCropper")}
        </button>
      </div>

      {error && <div className="alert-err">{error}</div>}

      <div className="card">
        <div className="card-title">{t("train.configTitle")}</div>
        <div className="field" style={{ marginBottom: 14 }}>
          <label>{t("train.dirLabel")}</label>
          <div className="path-row">
            <input
              type="text"
              value={dirPath}
              onChange={(e) => setDirPath(e.target.value)}
              placeholder="/path/to/learning"
            />
            <button className="btn" onClick={handleBrowse}>
              <FolderOpen size={15} /> {t("common.browse")}
            </button>
          </div>
        </div>

        {preview && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: "var(--radius-sm)",
              background: "var(--bg-subtle)",
              marginBottom: 16,
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              alignItems: "center",
            }}
          >
            {preview.valid ? (
              <span className="badge badge-ok">
                <CheckCircle2 size={13} /> {t("train.validBadge", { n: preview.total_images })}
              </span>
            ) : (
              <span className="badge badge-err">
                <AlertCircle size={13} /> {t("train.invalidBadge")}
              </span>
            )}
            {preview.subclasses.map((s) => (
              <span
                key={s.subclass}
                className="badge"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              >
                {s.subclass}: {s.image_count}
              </span>
            ))}
          </div>
        )}

        <div className="grid-4" style={{ marginBottom: 16 }}>
          <div className="field">
            <label>{t("train.method")}</label>
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="lda">{t("train.method.lda")}</option>
              <option value="qda">{t("train.method.qda")}</option>
              <option value="svm">{t("train.method.svm")}</option>
            </select>
          </div>
          <div className="field">
            <label>{t("train.colorSpace")}</label>
            <select value={colormodel} onChange={(e) => setColormodel(e.target.value)}>
              <option value="rgb">{t("train.color.rgb")}</option>
              <option value="hsv">{t("train.color.hsv")}</option>
            </select>
          </div>
          <div className="field">
            <label>{t("train.seed")}</label>
            <input
              type="number"
              value={seedText}
              onChange={(e) => setSeedText(e.target.value)}
              placeholder="42"
            />
          </div>
          <div className="field">
            <label>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <Cpu size={13} /> {t("train.threads")}
              </span>
              <span className="field-hint">
                {t("dock.threadsUnit", { n: workerThreads, max: maxCores })}
              </span>
            </label>
            <div style={{ paddingTop: 9 }}>
              <input
                type="range"
                min={1}
                max={maxCores}
                value={workerThreads}
                onChange={(e) => onWorkerThreadsChange(Number(e.target.value))}
              />
            </div>
          </div>
        </div>

        <button
          className="btn btn-primary"
          disabled={running || !dirPath || (preview !== null && !preview.valid)}
          onClick={handleRun}
        >
          <Play size={15} /> {running ? t("train.running") : t("train.run")}
        </button>
      </div>

      {result && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">{t("train.kpi.accuracy")}</div>
              <div className="kpi-value accent">{accuracy.toFixed(2)}%</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t("train.kpi.errorRate")}</div>
              <div className="kpi-value">{result.error_rate_percent.toFixed(2)}%</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t("train.kpi.pixels")}</div>
              <div className="kpi-value">{result.total_pixels.toLocaleString()}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t("train.kpi.groups")}</div>
              <div className="kpi-value">{result.groups.length}</div>
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <span>{t("train.summaryTitle")}</span>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => onGoToAnalysis(result.model_path)}
              >
                {t("train.useInAnalysis")} <ArrowRight size={14} />
              </button>
            </div>
            <div style={{ marginBottom: 12, fontSize: 12.5, color: "var(--text-secondary)" }}>
              {t("train.modelSaved")} <span className="mono">{result.model_path}</span>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("train.truthPredict")}</th>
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
            <div className="card-title">{t("train.scatterTitle")}</div>
            <LdScatterPlot points={result.ld_points} groups={result.groups} />
          </div>
        </>
      )}
    </div>
  );
};
