import React, { useState } from "react";
import { Cpu, FolderOpen, Minimize2, Scissors } from "lucide-react";
import { pickFolder, runResize, runSplit } from "../lib/tauri";
import { useI18n } from "../lib/i18n";

interface Props {
  workerThreads: number;
  maxCores: number;
  onWorkerThreadsChange: (n: number) => void;
  onUseAsSampleDir?: (dir: string) => void;
}

export const ToolboxPage: React.FC<Props> = ({
  workerThreads,
  maxCores,
  onWorkerThreadsChange,
  onUseAsSampleDir,
}) => {
  const { t } = useI18n();
  const [resizeDir, setResizeDir] = useState("");
  const [factor, setFactor] = useState(2);
  const [resizeOut, setResizeOut] = useState<string | null>(null);
  const [resizing, setResizing] = useState(false);

  const [splitDir, setSplitDir] = useState("");
  const [splitV, setSplitV] = useState(2);
  const [splitH, setSplitH] = useState(2);
  const [mTop, setMTop] = useState(0);
  const [mRight, setMRight] = useState(0);
  const [mBottom, setMBottom] = useState(0);
  const [mLeft, setMLeft] = useState(0);
  const [numOrder, setNumOrder] = useState("bottum");
  const [splitOut, setSplitOut] = useState<string | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleResize = async () => {
    if (!resizeDir) return;
    setResizing(true);
    setError(null);
    try {
      const out = await runResize(resizeDir, factor, workerThreads);
      setResizeOut(out);
    } catch (e) {
      setError(String(e));
    } finally {
      setResizing(false);
    }
  };

  const handleSplit = async () => {
    if (!splitDir) return;
    setSplitting(true);
    setError(null);
    try {
      const out = await runSplit({
        input_dir: splitDir,
        split_vertical: splitV,
        split_horizontal: splitH,
        margin_top: mTop,
        margin_right: mRight,
        margin_bottom: mBottom,
        margin_left: mLeft,
        num_order: numOrder,
        parallel_threads: workerThreads,
      });
      setSplitOut(out);
    } catch (e) {
      setError(String(e));
    } finally {
      setSplitting(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t("toolbox.title")}</h1>
          <p className="page-desc">{t("toolbox.desc")}</p>
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}

      <div className="card" style={{ padding: "12px 18px" }}>
        <div className="toolbar" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
            <Cpu size={15} style={{ color: "var(--accent)" }} />
            <span>{t("toolbox.threadsNote", { n: workerThreads, max: maxCores })}</span>
          </div>
          <div style={{ width: 180 }}>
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

      <div className="grid-2">
        <div className="card">
          <div className="card-title">{t("toolbox.resizeTitle")}</div>
          <p className="section-sub">{t("toolbox.resizeDesc")}</p>
          <div className="field" style={{ marginBottom: 14 }}>
            <label>{t("toolbox.imagesDir")}</label>
            <div className="path-row">
              <input
                type="text"
                value={resizeDir}
                onChange={(e) => setResizeDir(e.target.value)}
                placeholder="/path/to/images"
              />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const p = await pickFolder(t("toolbox.resizeTitle"));
                  if (p) setResizeDir(p);
                }}
              >
                <FolderOpen size={15} /> {t("common.browse")}
              </button>
            </div>
          </div>
          <div className="field" style={{ marginBottom: 16, maxWidth: 220 }}>
            <label>{t("toolbox.factor")}</label>
            <input
              type="number"
              step="0.5"
              min="1"
              value={factor}
              onChange={(e) => setFactor(Number(e.target.value))}
            />
          </div>
          <button
            className="btn btn-primary"
            disabled={!resizeDir || resizing}
            onClick={handleResize}
          >
            <Minimize2 size={15} /> {resizing ? t("toolbox.resizing") : t("toolbox.runResize")}
          </button>
          {resizeOut && (
            <div className="alert-ok" style={{ marginTop: 14, marginBottom: 0 }}>
              <div>
                {t("toolbox.output")} <span className="mono">{resizeOut}</span>
              </div>
              {onUseAsSampleDir && (
                <button
                  className="btn btn-sm"
                  style={{ marginTop: 8 }}
                  onClick={() => onUseAsSampleDir(resizeOut)}
                >
                  {t("toolbox.useAsSamples")}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-title">{t("toolbox.splitTitle")}</div>
          <p className="section-sub">{t("toolbox.splitDesc")}</p>
          <div className="field" style={{ marginBottom: 14 }}>
            <label>{t("toolbox.imagesDir")}</label>
            <div className="path-row">
              <input
                type="text"
                value={splitDir}
                onChange={(e) => setSplitDir(e.target.value)}
                placeholder="/path/to/images"
              />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const p = await pickFolder(t("toolbox.splitTitle"));
                  if (p) setSplitDir(p);
                }}
              >
                <FolderOpen size={15} /> {t("common.browse")}
              </button>
            </div>
          </div>

          <div className="grid-3" style={{ marginBottom: 12 }}>
            <div className="field">
              <label>{t("toolbox.cols")}</label>
              <input type="number" min="1" value={splitV} onChange={(e) => setSplitV(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>{t("toolbox.rows")}</label>
              <input type="number" min="1" value={splitH} onChange={(e) => setSplitH(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>{t("toolbox.order")}</label>
              <select value={numOrder} onChange={(e) => setNumOrder(e.target.value)}>
                <option value="bottum">{t("toolbox.order.bottom")}</option>
                <option value="right">{t("toolbox.order.right")}</option>
              </select>
            </div>
          </div>

          <div className="grid-4" style={{ marginBottom: 16 }}>
            <div className="field">
              <label>{t("toolbox.mTop")}</label>
              <input type="number" min="0" value={mTop} onChange={(e) => setMTop(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>{t("toolbox.mRight")}</label>
              <input type="number" min="0" value={mRight} onChange={(e) => setMRight(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>{t("toolbox.mBottom")}</label>
              <input type="number" min="0" value={mBottom} onChange={(e) => setMBottom(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>{t("toolbox.mLeft")}</label>
              <input type="number" min="0" value={mLeft} onChange={(e) => setMLeft(Number(e.target.value))} />
            </div>
          </div>

          <button
            className="btn btn-primary"
            disabled={!splitDir || splitting}
            onClick={handleSplit}
          >
            <Scissors size={15} /> {splitting ? t("toolbox.splitting") : t("toolbox.runSplit")}
          </button>
          {splitOut && (
            <div className="alert-ok" style={{ marginTop: 14, marginBottom: 0 }}>
              <div>
                {t("toolbox.output")} <span className="mono">{splitOut}</span>
              </div>
              {onUseAsSampleDir && (
                <button
                  className="btn btn-sm"
                  style={{ marginTop: 8 }}
                  onClick={() => onUseAsSampleDir(splitOut)}
                >
                  {t("toolbox.useAsSamples")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
