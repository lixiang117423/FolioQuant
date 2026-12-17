# LeAFtool-rs — Lesion Area Finding Workbench (Rust + Tauri v2)

`LeAFtool-rs` 是植物叶片病斑图像分析工具 [LeAFtool](https://github.com/sravel/LeAFtool_R)（CIRAD-INRA）的 **Rust 核心引擎 + Tauri v2 桌面端重构版**：

- **零运行环境依赖**：免装 R / Bioconductor / EBImage / Python，macOS & Windows 原生单包分发。
- **严格数值对齐**：与原版 R（`EBImage 4.52.0` + `MASS` + `e1071`）在官方 `exemple` 4 张叶片样本、5 组测试场景下逐项定量对账（LDA / QDA / HSV / SVM 误差 `0.0000%`，Blur+Watershed 误差 `0.0616%`，$R^2 = 1.000000$）。
- **数量级性能提升**：原生 Rust + `rayon` 共享内存多线程，端到端分析提速 **4×–20×**，且修复了原版 R 4.x 下 SVM 因子报错及 HSV+SVM 硬编码列名 Bug。
- **60fps 实时 Canvas 交互编辑台**：取代原版 Shiny 每次点击重写硬盘 JPEG 的卡顿模式，支持平滑滚轮缩放、点击/框选切换、分屏原图对照、即时调色与撤销/重做（`⌘Z` / `⌘⇧Z` / `⌘S`）。

---

## R 原版 vs Rust 重构版定量对账（官方 `exemple` 4 张样本图）

| 测试场景 | 叶片数 | 叶面积最大误差 | 病斑数差 | 病斑总面积误差 | 病斑占比绝对误差 | $R^2$ | R 耗时 (1T) | Rust 耗时 (1T / 4T) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `case1_lda_rgb_default` | 4 / 4 | **0.0000%** | 0 | **0.0000%** | **0.0000%** | 1.000000 | 21.33 s | 5.69 s / 4.31 s |
| `case2_qda_rgb` | 4 / 4 | **0.0000%** | 0 | **0.0000%** | **0.0000%** | 1.000000 | 20.30 s | 5.67 s |
| `case3_lda_hsv` | 4 / 4 | **0.0000%** | 0 | **0.0000%** | **0.0000%** | 1.000000 | 24.24 s | 5.47 s |
| `case4_lda_rgb_blur_ws` | 4 / 4 | **0.0000%** | 4 | **0.0616%** | **0.0033%** | 1.000000 | 86.41 s | 6.48 s / **4.38 s (~20×)** |
| `case5_svm_rgb` (`libsvm`) | 4 / 4 | **0.0000%** | 0 | **0.0000%** | **0.0000%** | 1.000000 | 60.61 s | 10.26 s |

---

## 仓库结构

```text
LeAFtool-rs/
├── crates/
│   ├── leaftool-core/   # 核心库：RGB/HSV、LDA/QDA/SVM(libsvm)、EBImage 形态学/分水岭/特征、开放编辑会话、Toolbox
│   └── leaftool-cli/    # 命令行工具：leaftool train / analyse / resize / split
├── app/                 # Tauri v2 + React 19 + TypeScript 桌面端（含 60fps Canvas Edit Workbench）
├── scripts/             # R 金标准生成脚本与自动化数值对账脚本
└── fixtures/exemple/    # 官方示例数据集（只读）
```

## 快速构建与运行

```bash
# 1. 运行核心单元测试
cargo test -p leaftool-core -p leaftool-cli

# 2. 构建 CLI
cargo build --release -p leaftool-cli
./target/release/leaftool --help

# 3. 构建桌面应用（macOS .app/.dmg 或 Windows .exe/.msi）
pnpm --dir app install
pnpm --dir app tauri build
```

## 许可证与致谢

本项目采用 **GNU General Public License v3.0 (GPL-3.0)**，详见 `LICENSE` 与 `THIRD-PARTY-NOTICES.md`。原始算法与桌面工作流致谢 CIRAD-INRA LeAFtool 作者（S. Ravel, F. Bonnot, E. Fournier, S. Ali）、Bioconductor `EBImage` 与 `LIBSVM`。
