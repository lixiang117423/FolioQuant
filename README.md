<div align="center">
  <img src="app/src-tauri/icons/folioquant-icon.svg" width="96" height="96" alt="FolioQuant Logo" />
  <h1>FolioQuant</h1>
  <p><strong>Quantitative Foliar Lesion Phenotyping Workbench — Rust + Tauri v2</strong></p>
  <p>
    <strong>English</strong> | <a href="README_ZH.md">简体中文</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Core-Rust-0F6E51?style=flat-square" alt="Rust" />
    <img src="https://img.shields.io/badge/Desktop-Tauri%20v2-0D5E45?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-2563EB?style=flat-square" alt="macOS & Windows" />
    <img src="https://img.shields.io/badge/License-GPL--3.0-F97316?style=flat-square" alt="GPL-3.0" />
  </p>
</div>

---

**FolioQuant** is a fast, standalone desktop and CLI workbench for quantitative plant foliar lesion phenotyping built with a **native Rust core engine + Tauri v2**, preserving strict numerical compatibility with the published algorithms of [LeAFtool](https://github.com/sravel/LeAFtool_R) (CIRAD-INRA):

- **Zero Runtime Dependencies**: Native single-bundle installers for macOS (`arm64`) and Windows (`x64`) — no R, Bioconductor, `EBImage`, or Python installation required.
- **Strict Numerical Parity**: Verified against reference R (`EBImage 4.52.0` + `MASS` + `e1071`) across all 4 official `exemple` leaf scans and 5 test scenarios (`0.0000%` error on LDA / QDA / HSV / SVM; `0.0616%` on Blur + Watershed; $R^2 = 1.000000$).
- **4×–20× Faster with Global Multi-Threading**: Native Rust + `rayon` shared-memory parallelism with an interactive global CPU thread slider across Sample Split, Training, Batch Analysis, Resize, and Split — while fixing R 4.x `e1071::svm` factor issues and HSV+SVM column-name bugs.
- **Complete 5-Step Scientific Workflow (`01` → `05`)**:
  1. **01 Sample Split**: Trim unusable scan borders (rulers, labels, dark scanner edges) and separate multi-sample scans into individual lossless PNG samples via **Freeform ROI** or live-preview **Visual Grid Split** (outer margins + cell inset + convert-to-editable-boxes + multi-threaded batch split). Lossless cropping keeps scanner DPI / `px/cm` unchanged and automatically links the output folder to Step 02 and Step 04.
  2. **02 Training Patches**: Automatically loads Step 01's clean samples (or any raw photos); zoom up to 24× with pixel-sharp rendering to crop `background`, `limb` (healthy leaf), and `lesion` (with optional subclasses) directly into a ready-to-train directory.
  3. **03 Model Training**: Train LDA, QDA, or vendored `LIBSVM` RBF-SVM classifiers in RGB or HSV color space with interactive LD scatter plots.
  4. **04 Batch Analysis**: Automatically pre-fills both Step 03's trained model and Step 01's split sample directory; supports **$\text{cm}^2$ physical area calibration** (Scanner DPI + resize factor, custom `px/cm`, or interactive on-image Ruler Calibration) while preserving byte-compatible 6-column / 16-column R TSVs when uncalibrated.
  5. **05 Edit Workbench**: 60fps HTML5 Canvas interactive verification replacing disk-rewriting Shiny loops — smooth wheel zoom, click/box toggle, side-by-side Original vs. Annotated split view, instant recoloring, live $\text{cm}^2$ metrics, and Undo/Redo (`⌘Z` / `⌘⇧Z` / `⌘S`).
- **Bilingual Apple HIG Desktop UI**: Native light & dark themes with one-click **English / 中文** switching.

---

## R Reference vs. FolioQuant Rust Parity (Official `exemple` 4-Image Dataset)

| Scenario | Leaves | Max Leaf Area Diff | Lesion Count Diff | Total Lesion Area Diff | Abs. Lesion % Diff | $R^2$ | R Time (1T) | Rust Time (1T / 4T) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `case1_lda_rgb_default` | 4 / 4 | **0.0000%** | 0 | **0.0000%** | **0.0000%** | 1.000000 | 21.33 s | 5.69 s / 4.31 s |
| `case2_qda_rgb` | 4 / 4 | **0.0000%** | 0 | **0.0000%** | **0.0000%** | 1.000000 | 20.30 s | 5.67 s |
| `case3_lda_hsv` | 4 / 4 | **0.0000%** | 0 | **0.0000%** | **0.0000%** | 1.000000 | 24.24 s | 5.47 s |
| `case4_lda_rgb_blur_ws` | 4 / 4 | **0.0000%** | 4 | **0.0616%** | **0.0033%** | 1.000000 | 86.41 s | 6.48 s / **4.38 s (~20×)** |
| `case5_svm_rgb` (`libsvm`) | 4 / 4 | **0.0000%** | 0 | **0.0000%** | **0.0000%** | 1.000000 | 60.61 s | 10.26 s |

---

## Repository Structure

```text
FolioQuant/
├── crates/
│   ├── leaftool-core/   # Core engine: RGB/HSV, LDA/QDA/SVM (LIBSVM), EBImage morphology/watershed/features, sample & patch cropper, edit sessions, toolbox
│   └── leaftool-cli/    # CLI binary: leaftool train / analyse / resize / split
├── app/                 # Tauri v2 + React 19 + TypeScript desktop app (5-step Apple HIG workbench)
├── scripts/             # R golden reference scripts & automated parity verifier
└── fixtures/exemple/    # Official example dataset (read-only)
```

---

## Build & Run

```bash
git clone https://github.com/lixiang117423/FolioQuant.git
cd FolioQuant

# 1. Run core unit tests
cargo test --workspace

# 2. Build CLI binary
cargo build --release -p leaftool-cli
./target/release/leaftool --help

# 3. Build desktop installers (macOS FolioQuant.app / .dmg or Windows .exe / .msi)
pnpm --dir app install
pnpm --dir app tauri build
```

---

## License & Upstream Attributions

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [`LICENSE`](LICENSE) and [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

We gratefully acknowledge the original **LeAFtool** authors at CIRAD-INRA (S. Ravel, F. Bonnot, E. Fournier, S. Ali), Bioconductor **`EBImage`**, and **`LIBSVM`** (C.-C. Chang & C.-J. Lin) for the foundational algorithms and open-source ecosystem.
