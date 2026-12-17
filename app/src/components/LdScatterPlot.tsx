import React, { useMemo, useState } from "react";
import type { LdScatterPoint } from "../lib/tauri";

interface Props {
  points: LdScatterPoint[];
  groups: string[];
}

const PALETTE: Record<string, string[]> = {
  background: ["#0072B2", "#56B4E9", "#1E7FCB", "#0095B6", "#1034A6"],
  limb: ["#14664B", "#3FA97E", "#009E73", "#66A61E", "#2E8B57"],
  lesion: ["#D55E00", "#CC0044", "#E69F00", "#CC79A7", "#B82010"],
};

type AxisPair = "12" | "13" | "23";

export const LdScatterPlot: React.FC<Props> = ({ points, groups }) => {
  const hasLd3 = useMemo(() => points.some((p) => p.ld3 !== null), [points]);
  const [pair, setPair] = useState<AxisPair>("12");

  const colorMap = useMemo(() => {
    const idxByClass: Record<string, number> = { background: 0, limb: 0, lesion: 0 };
    const map: Record<string, string> = {};
    for (const g of groups) {
      const cls = g.startsWith("background")
        ? "background"
        : g.startsWith("limb")
          ? "limb"
          : "lesion";
      const pal = PALETTE[cls];
      const idx = idxByClass[cls] ?? 0;
      map[g] = pal[idx % pal.length];
      idxByClass[cls] = idx + 1;
    }
    return map;
  }, [groups]);

  const coords = useMemo(() => {
    const getX = (p: LdScatterPoint) => (pair === "23" ? p.ld2 : p.ld1);
    const getY = (p: LdScatterPoint) => (pair === "12" ? p.ld2 : (p.ld3 ?? 0));
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      const x = getX(p);
      const y = getY(p);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!Number.isFinite(minX)) {
      minX = -1;
      maxX = 1;
      minY = -1;
      maxY = 1;
    }
    const padX = (maxX - minX) * 0.08 || 1;
    const padY = (maxY - minY) * 0.08 || 1;
    return {
      minX: minX - padX,
      maxX: maxX + padX,
      minY: minY - padY,
      maxY: maxY + padY,
      getX,
      getY,
    };
  }, [points, pair]);

  const W = 580;
  const H = 340;
  const pad = { top: 18, right: 20, bottom: 38, left: 48 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const sx = (v: number) =>
    pad.left + ((v - coords.minX) / (coords.maxX - coords.minX)) * plotW;
  const sy = (v: number) =>
    pad.top + (1 - (v - coords.minY) / (coords.maxY - coords.minY)) * plotH;

  const xLabel = pair === "23" ? "LD2" : "LD1";
  const yLabel = pair === "12" ? "LD2" : "LD3";

  return (
    <div>
      <div className="toolbar" style={{ marginBottom: 10, justifyContent: "space-between" }}>
        <div className="toolbar">
          {groups.map((g) => (
            <span key={g} className="badge" style={{ background: "var(--bg-subtle)", color: "var(--text-primary)" }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: colorMap[g],
                  display: "inline-block",
                }}
              />
              {g}
            </span>
          ))}
        </div>
        {hasLd3 && (
          <div className="toolbar">
            {(["12", "13", "23"] as AxisPair[]).map((p) => (
              <button
                key={p}
                className={`btn btn-sm ${pair === p ? "btn-active" : ""}`}
                onClick={() => setPair(p)}
              >
                LD{p[0]} vs LD{p[1]}
              </button>
            ))}
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{
          width: "100%",
          maxWidth: 680,
          height: "auto",
          background: "var(--bg-app)",
          borderRadius: 8,
          border: "1px solid var(--border-subtle)",
        }}
      >
        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          fill="var(--bg-surface)"
          stroke="var(--border)"
          strokeWidth={1}
        />
        {points.map((p, i) => (
          <circle
            key={i}
            cx={sx(coords.getX(p))}
            cy={sy(coords.getY(p))}
            r={2.1}
            fill={colorMap[p.group] ?? "#888"}
            fillOpacity={0.62}
          />
        ))}
        <text
          x={pad.left + plotW / 2}
          y={H - 10}
          textAnchor="middle"
          fill="var(--text-secondary)"
          fontSize={12}
          fontWeight={600}
        >
          {xLabel}
        </text>
        <text
          x={14}
          y={pad.top + plotH / 2}
          textAnchor="middle"
          fill="var(--text-secondary)"
          fontSize={12}
          fontWeight={600}
          transform={`rotate(-90, 14, ${pad.top + plotH / 2})`}
        >
          {yLabel}
        </text>
      </svg>
    </div>
  );
};
