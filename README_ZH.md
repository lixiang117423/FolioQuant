<div align="center">
  <img src="app/src-tauri/icons/folioquant-icon.svg" width="96" height="96" alt="FolioQuant Logo" />
  <h1>FolioQuant</h1>
  <p><strong>植物叶片病斑定量表型分析工作台 — Rust + Tauri v2</strong></p>
  <p>
    <a href="README.md">English</a> | <strong>简体中文</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Core-Rust-0F6E51?style=flat-square" alt="Rust" />
    <img src="https://img.shields.io/badge/Desktop-Tauri%20v2-0D5E45?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-2563EB?style=flat-square" alt="macOS & Windows" />
    <img src="https://img.shields.io/badge/License-GPL--3.0-F97316?style=flat-square" alt="GPL-3.0" />
  </p>
</div>

---

**FolioQuant** 是一款基于 **Rust 核心引擎 + Tauri v2** 构建的植物叶片病斑定量表型分析桌面与命令行工作台，算法口径严格兼容原版 [LeAFtool](https://github.com/sravel/LeAFtool_R)（CIRAD-INRA）：

- **零运行环境依赖**：免装 R / Bioconductor / `EBImage` / Python，提供 macOS（`arm64`）与 Windows（`x64`）原生单包安装程序。
- **严格数值对齐**：与原版 R（`EBImage 4.52.0` + `MASS` + `e1071`）在官方 `exemple` 4 张叶片样本、5 组测试场景下逐项定量对账（LDA / QDA / HSV / SVM 误差 `0.0000%`，Blur + Watershed 误差 `0.0616%`，$R^2 = 1.000000$）。
- **4×–20× 性能提升与全局多线程控制**：原生 Rust + `rayon` 共享内存多线程，支持在界面或 CLI 统一调节并发线程数，覆盖样本拆裁、模型训练、批量分析、缩放与切分，并修复了原版 R 4.x 下 SVM 因子报错及 HSV + SVM 硬编码列名 Bug。
- **完整五步科研闭环工作流（01 → 05）**：
  1. **01 样本拆裁（Sample Split）**：针对含无效边缘（扫描仪黑边、标尺、标签）或多样品合拍的扫描大图，支持**自由框选拆分**与带实时画布预览的**规则网格批量切分**（整图四边外裁边、格间内缩、一键转为自由框微调），无损导出独立 PNG 样本图（保持原始扫描 DPI 与 `px/cm` 比例尺不变），并自动关联为第 02 步源图与第 04 步输入目录。
  2. **02 训练取样（Training Patches）**：自动载入第 01 步拆裁好的独立样本图（也支持手动选图），最高 24× 像素级缩放框选 `background`（背景）、`limb`（健康叶片/非病斑）与 `lesion`（病斑，支持多子类），无损导出标准训练目录。
  3. **03 模型训练（Model Training）**：支持 RGB / HSV 色彩空间下的 LDA、QDA 与内嵌官方 `LIBSVM` RBF-SVM 分类器训练，附带交互式 LD 散点图。
  4. **04 批量分析（Batch Analysis）**：自动预填第 03 步训练模型与第 01 步拆裁样本目录；支持**平方厘米（$\text{cm}^2$）面积校准**（扫描仪 DPI + 缩放因子、自定义 `px/cm` 或在原图上直接拉标尺线校准），未校准时严格保持原版 6 列 / 16 列 TSV 兼容格式。
  5. **05 交互校对（Edit Workbench）**：60fps HTML5 Canvas 实时交互校对，取代原版 Shiny 每次点击重写硬盘 JPEG 的卡顿模式，支持平滑滚轮缩放、点击/框选切换、分屏原图对照、即时调色、实时 $\text{cm}^2$ 汇总与撤销/重做（`⌘Z` / `⌘⇧Z` / `⌘S`）。
- **原生 Apple HIG 中英双语桌面界面**：自适应浅色 / 深色模式，支持 **中文 / EN** 一键切换。

---

## R 原版 vs. FolioQuant 定量对账（官方 `exemple` 4 张样本图）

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
FolioQuant/
├── crates/
│   ├── leaftool-core/   # 核心引擎：RGB/HSV、LDA/QDA/SVM(LIBSVM)、EBImage 形态学/分水岭/特征、样本与补丁裁剪、编辑会话、Toolbox
│   └── leaftool-cli/    # 命令行工具：leaftool train / analyse / resize / split
├── app/                 # Tauri v2 + React 19 + TypeScript 桌面端（5 步 Apple HIG 工作台）
├── scripts/             # R 金标准生成脚本与自动化数值对账脚本
└── fixtures/exemple/    # 官方示例数据集（只读）
```

---

## 快速构建与运行

```bash
git clone https://github.com/lixiang117423/FolioQuant.git
cd FolioQuant

# 1. 运行核心单元测试
cargo test --workspace

# 2. 构建 CLI 命令行工具
cargo build --release -p leaftool-cli
./target/release/leaftool --help

# 3. 构建桌面应用（macOS FolioQuant.app / .dmg 或 Windows .exe / .msi）
pnpm --dir app install
pnpm --dir app tauri build
```

---

## 许可证与致谢

本项目采用 **GNU General Public License v3.0 (GPL-3.0)**，详见 [`LICENSE`](LICENSE) 与 [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)。

原始算法与桌面工作流致谢 CIRAD-INRA **LeAFtool** 作者（S. Ravel, F. Bonnot, E. Fournier, S. Ali）、Bioconductor **`EBImage`** 与 **`LIBSVM`**（C.-C. Chang & C.-J. Lin）。
