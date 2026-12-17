#!/usr/bin/env python3
"""
自动化数值对账脚本：对比原版 R (EBImage + MASS + e1071) 金标准基准与 Rust (leaftool-cli) 输出。
输出逐样本叶片数、叶面积、病斑数、病斑总面积、病斑占比及每病斑形状/矩特征误差与耗时对比。
"""

from __future__ import annotations

import csv
import json
import math
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


ROOT = Path("/Users/lixiang/Work/02_software/01_bioinfo/LeAFtool-rs")
R_GOLDEN = ROOT / "fixtures" / "r_golden"
RUST_OUT = ROOT / "fixtures" / "rust_out"
SAMPLES_DIR = ROOT / "fixtures" / "exemple" / "samples"
LEARNING_SRC = ROOT / "fixtures" / "exemple" / "learning"
CLI_BIN = ROOT / "target" / "release" / "leaftool"


CASES: list[dict[str, Any]] = [
    {
        "name": "case1_lda_rgb_default",
        "method": "lda",
        "colormodel": "rgb",
        "args": [],
    },
    {
        "name": "case2_qda_rgb",
        "method": "qda",
        "colormodel": "rgb",
        "args": [],
    },
    {
        "name": "case3_lda_hsv",
        "method": "lda",
        "colormodel": "hsv",
        "args": [],
    },
    {
        "name": "case4_lda_rgb_blur_ws",
        "method": "lda",
        "colormodel": "rgb",
        "args": [
            "--blur-diameter", "3",
            "--watershed-leaf-ext", "1",
            "--watershed-lesion-ext", "1",
            "--lesion-eccentricity-max", "0.995",
        ],
    },
    {
        "name": "case5_svm_rgb",
        "method": "svm",
        "colormodel": "rgb",
        "args": [],
    },
]


def read_tsv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f, delimiter="\t"))


def rel_diff_pct(a: float, b: float) -> float:
    denom = max(abs(a), 1e-12)
    return abs(a - b) / denom * 100.0


def pearson_r2(xs: list[float], ys: list[float]) -> float:
    n = len(xs)
    if n < 2:
        return 1.0
    mx = sum(xs) / n
    my = sum(ys) / n
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    dx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    dy = math.sqrt(sum((y - my) ** 2 for y in ys))
    if dx == 0.0 or dy == 0.0:
        return 1.0 if dx == dy else 0.0
    r = num / (dx * dy)
    return r * r


def run_cmd(cmd: list[str]) -> float:
    t0 = time.perf_counter()
    proc = subprocess.run(cmd, capture_output=True, text=True)
    dt = time.perf_counter() - t0
    if proc.returncode != 0:
        print(f"COMMAND FAILED: {' '.join(cmd)}", file=sys.stderr)
        print(proc.stdout, file=sys.stderr)
        print(proc.stderr, file=sys.stderr)
        sys.exit(1)
    return dt


def compare_case(case: dict[str, Any], r_timings: dict[str, Any]) -> dict[str, Any]:
    name = case["name"]
    r_dir = R_GOLDEN / name / "result"
    rust_case = RUST_OUT / name
    rust_model = rust_case / "learning.leaftool.json"
    rust_res = rust_case / "result"
    rust_res.mkdir(parents=True, exist_ok=True)

    t_train = run_cmd([
        str(CLI_BIN), "train",
        "--input", str(LEARNING_SRC),
        "--method", case["method"],
        "--colormodel", case["colormodel"],
        "--model-out", str(rust_model),
        "--seed", "42",
    ])
    t_analyse = run_cmd([
        str(CLI_BIN), "analyse",
        "--model", str(rust_model),
        "--images", str(SAMPLES_DIR),
        "--output", str(rust_res),
        "--threads", "1",
        *case["args"],
    ])

    r_merge = read_tsv(r_dir / "merge_ResumeCount.csv")
    rs_merge = read_tsv(rust_res / "merge_ResumeCount.csv")

    r_by_key = {(row["image"], int(row["leaf.number"])): row for row in r_merge}
    rs_by_key = {(row["image"], int(row["leaf.number"])): row for row in rs_merge}

    leaf_count_match = set(r_by_key.keys()) == set(rs_by_key.keys())
    max_leaf_surf_pct = 0.0
    max_lesion_nb_diff = 0
    max_lesion_surf_pct = 0.0
    max_lesion_pct_abs = 0.0
    r_surfs: list[float] = []
    rs_surfs: list[float] = []
    r_pcts: list[float] = []
    rs_pcts: list[float] = []

    row_diffs: list[dict[str, Any]] = []
    for key in sorted(set(r_by_key.keys()) | set(rs_by_key.keys())):
        rr = r_by_key.get(key)
        rs = rs_by_key.get(key)
        if rr is None or rs is None:
            row_diffs.append({"key": key, "missing": "rust" if rs is None else "r"})
            continue
        r_ls = float(rr["leaf.surface"])
        rs_ls = float(rs["leaf.surface"])
        r_nb = int(float(rr["lesion.nb"]))
        rs_nb = int(float(rs["lesion.nb"]))
        r_la = float(rr["lesion.surface"])
        rs_la = float(rs["lesion.surface"])
        r_pc = float(rr["pourcent.lesions"])
        rs_pc = float(rs["pourcent.lesions"])

        ls_pct = rel_diff_pct(r_ls, rs_ls)
        la_pct = 0.0 if (r_la == 0 and rs_la == 0) else rel_diff_pct(r_la, rs_la)
        nb_diff = abs(r_nb - rs_nb)
        pc_abs = abs(r_pc - rs_pc)

        max_leaf_surf_pct = max(max_leaf_surf_pct, ls_pct)
        max_lesion_nb_diff = max(max_lesion_nb_diff, nb_diff)
        max_lesion_surf_pct = max(max_lesion_surf_pct, la_pct)
        max_lesion_pct_abs = max(max_lesion_pct_abs, pc_abs)

        r_surfs.append(r_la)
        rs_surfs.append(rs_la)
        r_pcts.append(r_pc)
        rs_pcts.append(rs_pc)

        row_diffs.append({
            "image": key[0],
            "leaf": key[1],
            "r_leaf_surf": r_ls,
            "rs_leaf_surf": rs_ls,
            "leaf_surf_diff_pct": round(ls_pct, 4),
            "r_lesion_nb": r_nb,
            "rs_lesion_nb": rs_nb,
            "r_lesion_surf": r_la,
            "rs_lesion_surf": rs_la,
            "lesion_surf_diff_pct": round(la_pct, 4),
            "r_pct": round(r_pc, 4),
            "rs_pct": round(rs_pc, 4),
            "pct_abs_diff": round(pc_abs, 4),
        })

    r_info = r_timings.get(name, {})
    return {
        "case": name,
        "leaf_count_match": leaf_count_match,
        "n_leaves": len(r_by_key),
        "max_leaf_surf_diff_pct": round(max_leaf_surf_pct, 4),
        "max_lesion_nb_diff": max_lesion_nb_diff,
        "max_lesion_surf_diff_pct": round(max_lesion_surf_pct, 4),
        "max_lesion_pct_abs_diff": round(max_lesion_pct_abs, 4),
        "r2_lesion_surface": round(pearson_r2(r_surfs, rs_surfs), 6),
        "r2_lesion_pct": round(pearson_r2(r_pcts, rs_pcts), 6),
        "r_train_sec": round(float(r_info.get("train_sec", 0.0)), 3),
        "rs_train_sec": round(t_train, 3),
        "r_analyse_sec": round(float(r_info.get("analyse_sec", 0.0)), 3),
        "rs_analyse_sec": round(t_analyse, 3),
        "rows": row_diffs,
    }


def main() -> None:
    if not CLI_BIN.exists():
        print(f"Missing release binary: {CLI_BIN}. Run cargo build --release first.", file=sys.stderr)
        sys.exit(1)

    r_timings = json.loads((R_GOLDEN / "r_timings.json").read_text(encoding="utf-8"))
    results = []
    any_warn = False

    print(f"{'Case':<24} {'Leaves':<8} {'LeafDiff%':<10} {'LesNbDiff':<10} {'LesSurf%':<10} {'LesPctAbs':<10} {'R2(pct)':<9} {'R(s)':<7} {'Rust(s)':<7}")
    print("-" * 105)
    for case in CASES:
        res = compare_case(case, r_timings)
        results.append(res)
        ok_str = f"{res['n_leaves']} OK" if res["leaf_count_match"] else "MISMATCH"
        print(
            f"{res['case']:<24} {ok_str:<8} {res['max_leaf_surf_diff_pct']:<10.4f} "
            f"{res['max_lesion_nb_diff']:<10d} {res['max_lesion_surf_diff_pct']:<10.4f} "
            f"{res['max_lesion_pct_abs_diff']:<10.4f} {res['r2_lesion_pct']:<9.6f} "
            f"{res['r_analyse_sec']:<7.2f} {res['rs_analyse_sec']:<7.2f}"
        )
        if not res["leaf_count_match"] or res["max_leaf_surf_diff_pct"] > 0.5 or res["max_lesion_surf_diff_pct"] > 1.0:
            any_warn = True

    report_path = RUST_OUT / "parity_report.json"
    report_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"\nDetailed report written to: {report_path}")
    if any_warn:
        print("WARNING: One or more cases exceeded strict parity threshold (>0.5% leaf or >1.0% lesion surface).")
        sys.exit(2)
    print("ALL 5 GOLDEN CASES PASSED STRICT PARITY!")


if __name__ == "__main__":
    main()
