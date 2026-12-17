# Changelog

All notable changes to `LeAFtool-rs` will be documented in this file.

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
