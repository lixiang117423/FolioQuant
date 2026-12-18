# Changelog

All notable changes to `LeAFtool-rs` will be documented in this file.

## [1.0.0] - 2026-12-18 11:59

### Fixed
- **Step 01 Sample Split Canvas & High-Res Preview Stability**:
  - Defined missing `.crop-stage`, `.crop-inspector`, `.crop-filmstrip`, `.crop-hud-pill`, `.kpi-tile`, and `.badge-info` layout styles in `app/src/styles/tokens.css`, and isolated `ExtractCanvas` sizing with `position: absolute; inset: 0` plus `ResizeObserver` initial `fitView()` trigger so Step 01 Sample Split renders reliably on first load.
  - Capped Step 01 / Step 02 preview JPEG encoding long edge to `2400 px` in `crates/leaftool-core/src/crop.rs` while preserving full-resolution coordinates and lossless PNG exports, preventing WebKit canvas memory issues on 30MP+ DSLR scans.

### Changed / Rebranded
- **GitHub Repository & Bilingual Documentation**:
  - Renamed GitHub repository to `lixiang117423/FolioQuant` (`https://github.com/lixiang117423/FolioQuant`).
  - Added full bilingual READMEs: English [`README.md`](README.md) (default landing page) and Simplified Chinese [`README_ZH.md`](README_ZH.md), cross-linked with the `FolioQuant` vector logo header.
- **Complete 5-Step Scientific Workflow (`01 Sample Split → 02 Training Patches → 03 Model Training → 04 Batch Analysis → 05 Edit Workbench`)**:
  - Added **Step 01 Sample Split (`leaftool_core::crop::{export_sample_crops, export_grid_samples, compute_grid_boxes}` + `ExtractCanvas` + `ExtractPage`)**: supports both Freeform ROI extraction (custom sample names, 4-corner resize, multi-image batch lossless PNG export with race-free case-insensitive collision-free naming) and Visual Grid Split (outer margins Top/Right/Bottom/Left + cell inset + live canvas preview + convert-to-editable-boxes + multi-threaded batch split).
  - Auto-linked Step 01's exported sample directory (`activeSampleDir`) downstream into **Step 02 Training Patches** (`initialSourceDir`) and **Step 04 Batch Analysis** (`initialImagesDir`), plus added "Use as Sample Dir" linkage in `ToolboxPage`.
  - Added 3 unit tests (`test_export_sample_crops_lossless_and_collision_free`, `test_export_grid_samples_outer_margins_and_order`, `test_export_grid_samples_rejects_excessive_margins`).
- **Rebranded Desktop Application to `FolioQuant`**:
  - Updated Tauri product identity (`productName`: `FolioQuant`, `identifier`: `org.folioquant.desktop`, window title: `FolioQuant — Quantitative Foliar Lesion Workbench`), sidebar brand header (`BrandLogo` + `FolioQuant`), HTML title/favicon, CI artifact & release names (`folioquant-macos-arm64` / `folioquant-windows-x64`), `README.md`, and `THIRD-PARTY-NOTICES.md`.
  - Replaced upstream icon with a custom Apple HIG geometric vector icon set (`app/src-tauri/icons/folioquant-icon.svg`, regenerated `icon.icns`, `icon.ico`, `32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, and `app/public/favicon.svg`).
  - Preserved Rust crates (`leaftool-core`, `leaftool-cli`), CLI binary (`leaftool`), `.leaftool.json` / `.leaftool-edit.json` format compatibility, and GPL-3.0 upstream attributions.

### Added
- **In-App Sample Cropper (`leaftool_core::crop` + `CropPage` + `CropCanvas`)**: lossless full-resolution PNG training patch extraction with automatic `background/` / `limb/` / `lesion/` directory creation, collision-free incremental naming, subclass hierarchy conflict guards, 24× pixel-sharp zoom, and one-click handoff to `TrainingPage`.
- **Physical Area Calibration in cm² (`px_per_cm`)**:
  - Added optional `px_per_cm` to `AnalysisConfig`, `EditSessionMeta`, `EditSamplePayload`, and CLI `--px-per-cm` / `--dpi`.
  - Strictly preserves original 6-column / 16-column R-compatible TSVs when unset; appends `leaf.surface.cm2`, `lesion.surface.cm2`, and `lesion.perimeter.cm` when calibrated.
  - Added **Scanner DPI** (with resize factor), custom `px/cm`, and interactive **RulerCalibrateModal** (measure a ruler directly on any sample image) in `AnalysisPage`, plus live `cm²` KPIs & table columns in `EditPage`.
- **Unified Multi-Threading Control**:
  - Added configurable `parallel_threads` to `TrainingConfig`, `resize_image_directory_with_threads`, `split_images_with_threads`, CLI flags, and a global synchronized CPU thread slider in the sidebar dock + Training / Analysis / Toolbox pages.
- **Bilingual Chinese / English UI (`i18n.tsx`) & Apple HIG Visual Redesign (`tokens.css`)**:
  - Added live `中文 / EN` segmented switcher (auto-detects locale, persisted in `localStorage`) covering all 5 pages, canvases, and dialogs.
  - Redesigned the desktop UI with macOS vibrancy sidebar, numbered workflow steps (`01`–`04`), KPI metric tiles, segmented controls, custom sliders, collapsible advanced color settings, and refined light/dark surface hierarchy.

### Verified
- `cargo test --workspace`: 11/11 tests passing (0 warnings), including end-to-end crop -> PNG pixel parity -> `train_folder()`, subclass guard tests, and `cm²` TSV output & backwards-compatibility tests.
- `pnpm --dir app exec tsc --noEmit && pnpm --dir app build`: 0 errors.
- `cargo check --manifest-path app/src-tauri/Cargo.toml`: 0 warnings.

## [0.2.0] - 2026-12-17 23:28

### Added
- Extended `leaftool-core` with GUI & real-time Edit APIs: `inspect_training_folder`, `list_edit_samples`, `load_edit_sample`, `save_edit_sample`, `analyse_images_with_progress`, and stratified `ld_points` in `TrainingResult`.
- Built Tauri v2 + React 19 + TypeScript desktop application (`app/` & `app/src-tauri/`):
  - Apple HIG-inspired light/dark scientific workbench (`TrainingPage`, `AnalysisPage`, `EditPage`, `ToolboxPage`).
  - Interactive SVG `LdScatterPlot` (`LD1-LD2` / `LD1-LD3` / `LD2-LD3`).
  - 60fps HTML5 Canvas `LesionCanvas` Edit Workbench with wheel zoom, pan, side-by-side Original vs Annotated split view, pixel-level click & box-select toggle, instant client-side RGBA recoloring, live summary tables, and Undo/Redo (`Cmd+Z` / `Cmd+Shift+Z` / `Cmd+S`).
- Added GitHub Actions workflow `.github/workflows/build-desktop.yml` for cross-platform macOS arm64 & Windows x64 Tauri v2 builds.
- Added `README.md` documenting architecture, parity benchmark table, and build commands.

### Verified
- `cargo test --workspace`: 8/8 tests passing (0 warnings).
- `pnpm --dir app exec tsc --noEmit && pnpm --dir app build`: 0 errors.
- `pnpm --dir app tauri build`: produced native macOS `LeAFtool.app` (13.57 MiB) and `LeAFtool_0.1.0_aarch64.dmg` (4.92 MiB).
- Re-ran `scripts/verify_parity.py`: all 5 golden cases passed strict R parity with zero regressions.

## [0.1.0] - 2026-12-17 23:15

### Added
- Initialized standalone `LeAFtool-rs` Cargo workspace (`crates/leaftool-core`, `crates/leaftool-cli`) under GPL-3.0 with upstream CIRAD-INRA / EBImage / LIBSVM notices.
- Implemented `leaftool-core`:
  - RGB/HSV conversion (`grDevices::rgb2hsv` parity) and pixel transforms.
  - Classifiers: `LdaModel` (`MASS::lda` parity), `QdaModel` (`MASS::qda` parity), `SvmModel` (vendored official C++ `libsvm` v3.35 with `e1071` z-score scaling and pure-Rust parallel prediction; fixes original R HSV+SVM bug and R 4.x factor bug).
  - Morphology & features aligned against `EBImage 4.52.0` probe: `DiscBrush`, 4-connected `bwlabel` & `fill_hull`, OOB-ignoring `erode`/`dilate`, Meijster `distmap_euclidean`, `watershed`, `median_filter_rgb`, `compute_shape_and_moments` (contour-mean radii & exact moments).
  - Open JSON model format (`*.leaftool.json`), compressed lossless Edit mask artifacts (`*.leaftool-edit.json` + `.bin.z`), R-compatible TSV outputs, and `toolbox` (`resize`, `split`).
- Implemented `leaftool-cli` (`train`, `analyse`, `resize`, `split`).
- Added R reference scripts (`scripts/ebimage_semantics_probe.R`, `scripts/run_r_reference.R`) and automated parity verifier (`scripts/verify_parity.py`).

### Verified
- `cargo test --workspace`: 7/7 unit tests passing (0 warnings).
- Automated R (`EBImage 4.52.0` + `MASS` + `e1071`) vs Rust parity on official `exemple` dataset (4 images, 5 cases):
  - `case1_lda_rgb_default`: 0.0000% leaf/lesion diff, 0 lesion count diff, R²=1.000000 (R 21.33s vs Rust 1-thread 5.69s).
  - `case2_qda_rgb`: 0.0000% leaf/lesion diff, 0 lesion count diff, R²=1.000000 (R 20.30s vs Rust 1-thread 5.67s).
  - `case3_lda_hsv`: 0.0000% leaf/lesion diff, 0 lesion count diff, R²=1.000000 (R 24.24s vs Rust 1-thread 5.47s).
  - `case4_lda_rgb_blur_ws`: 0.0000% leaf diff, 0.0616% lesion surface diff, 0.0033% abs lesion % diff, R²=1.000000 (R 86.41s vs Rust 1-thread 6.48s, 13.3x faster).
  - `case5_svm_rgb`: 0.0000% leaf/lesion diff, 0 lesion count diff, R²=1.000000 (R 60.61s vs Rust 1-thread 10.26s).
