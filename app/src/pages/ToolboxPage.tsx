import React, { useState } from "react";
import { FolderOpen, Minimize2, Scissors } from "lucide-react";
import { pickFolder, runResize, runSplit } from "../lib/tauri";

export const ToolboxPage: React.FC = () => {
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
      const out = await runResize(resizeDir, factor);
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
          <h1 className="page-title">Toolbox</h1>
          <p className="page-desc">
            Multi-threaded batch image resizing and grid splitting before training or analysis.
          </p>
        </div>
      </div>

      {error && <div className="alert-err">{error}</div>}

      <div className="grid-2">
        <div className="card">
          <div className="card-title">Batch Resize Images</div>
          <div className="field" style={{ marginBottom: 12 }}>
            <label>Images Folder</label>
            <div className="path-row">
              <input
                type="text"
                value={resizeDir}
                onChange={(e) => setResizeDir(e.target.value)}
                placeholder="/path/to/images"
              />
              <button
                className="btn"
                onClick={async () => {
                  const p = await pickFolder("Select Folder to Resize");
                  if (p) setResizeDir(p);
                }}
              >
                <FolderOpen size={15} /> Browse
              </button>
            </div>
          </div>
          <div className="field" style={{ marginBottom: 14, maxWidth: 180 }}>
            <label>Downscale Factor (e.g. 2 = half width)</label>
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
            <Minimize2 size={15} /> {resizing ? "Resizing..." : "Resize Directory"}
          </button>
          {resizeOut && (
            <div style={{ marginTop: 12, fontSize: 12 }}>
              Output: <span className="mono">{resizeOut}</span>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-title">Batch Split Images</div>
          <div className="field" style={{ marginBottom: 12 }}>
            <label>Images Folder</label>
            <div className="path-row">
              <input
                type="text"
                value={splitDir}
                onChange={(e) => setSplitDir(e.target.value)}
                placeholder="/path/to/images"
              />
              <button
                className="btn"
                onClick={async () => {
                  const p = await pickFolder("Select Folder to Split");
                  if (p) setSplitDir(p);
                }}
              >
                <FolderOpen size={15} /> Browse
              </button>
            </div>
          </div>

          <div className="grid-3" style={{ marginBottom: 10 }}>
            <div className="field">
              <label>Vertical Parts (Cols)</label>
              <input type="number" min="1" value={splitV} onChange={(e) => setSplitV(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Horizontal Parts (Rows)</label>
              <input type="number" min="1" value={splitH} onChange={(e) => setSplitH(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Numbering Order</label>
              <select value={numOrder} onChange={(e) => setNumOrder(e.target.value)}>
                <option value="bottum">Top to Bottom</option>
                <option value="right">Left to Right</option>
              </select>
            </div>
          </div>

          <div className="grid-4" style={{ marginBottom: 14 }}>
            <div className="field">
              <label>Margin Top</label>
              <input type="number" min="0" value={mTop} onChange={(e) => setMTop(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Margin Right</label>
              <input type="number" min="0" value={mRight} onChange={(e) => setMRight(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Margin Bottom</label>
              <input type="number" min="0" value={mBottom} onChange={(e) => setMBottom(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Margin Left</label>
              <input type="number" min="0" value={mLeft} onChange={(e) => setMLeft(Number(e.target.value))} />
            </div>
          </div>

          <button
            className="btn btn-primary"
            disabled={!splitDir || splitting}
            onClick={handleSplit}
          >
            <Scissors size={15} /> {splitting ? "Splitting..." : "Split Directory"}
          </button>
          {splitOut && (
            <div style={{ marginTop: 12, fontSize: 12 }}>
              Output: <span className="mono">{splitOut}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
