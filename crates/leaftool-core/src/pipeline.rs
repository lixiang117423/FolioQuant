use crate::classifier::lda::LdaModel;
use crate::classifier::qda::QdaModel;
use crate::classifier::svm::SvmModel;
use crate::classifier::{
    ClassMapping, ClassifierMethod, ClassifierPayload, SuperClass, TrainedModel,
};
use crate::color::{pixel_to_features, ColorModel, PixelTransform, RgbaColor};
use crate::edit_state::{write_compressed_labels, EditLeafMaskMeta, EditSessionMeta};
use crate::error::{LeAFtoolError, Result};
use crate::features::compute_shape_and_moments;
use crate::image_io::{list_image_files, read_rgb_image, write_jpeg_quality, RgbImageF64};
use crate::morphology::{
    bwlabel, dilate_binary, distmap_euclidean, erode_binary, fill_hull, median_filter_rgb,
    watershed, DiscBrush,
};
use crate::render::{composite_side_by_side, paint_objects};
use rand::rngs::StdRng;
use rand::seq::SliceRandom;
use rand::SeedableRng;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct TrainingConfig {
    pub path_training: PathBuf,
    pub method: ClassifierMethod,
    pub colormodel: ColorModel,
    pub transform: PixelTransform,
    /// 可选自定义模型输出路径；为 None 时默认输出到 `<path_training>/<basename>.leaftool.json`
    pub model_out: Option<PathBuf>,
    pub seed: Option<u64>,
    /// 并发线程数（<=1 为单线程，>1 使用独立 rayon 线程池加速图像读取与 SVM 评估）
    pub parallel_threads: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LdScatterPoint {
    pub ld1: f64,
    pub ld2: f64,
    pub ld3: Option<f64>,
    pub group: String,
    pub class: SuperClass,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrainingResult {
    pub model_path: PathBuf,
    pub groups: Vec<String>,
    pub confusion_matrix: Vec<Vec<usize>>,
    pub error_rate_percent: f64,
    pub total_pixels: usize,
    pub ld_points: Vec<LdScatterPoint>,
}

fn discover_subclasses(parent: &Path, super_name: &str) -> Result<Vec<String>> {
    let sub_root = parent.join(super_name);
    if !sub_root.is_dir() {
        return Err(LeAFtoolError::Training(format!(
            "Required training subfolder '{}' not found in '{}'",
            super_name,
            parent.display()
        )));
    }
    let mut subdirs = Vec::new();
    for entry in std::fs::read_dir(&sub_root)? {
        let entry = entry?;
        let p = entry.path();
        if p.is_dir() {
            if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                if !name.starts_with('.') {
                    subdirs.push(format!("{super_name}/{name}"));
                }
            }
        }
    }
    subdirs.sort();
    if subdirs.is_empty() {
        Ok(vec![super_name.to_string()])
    } else {
        Ok(subdirs)
    }
}

/// 训练像素分类器（与 `R/training_functions_V6.r::training()` 对齐）
pub fn train_folder(cfg: &TrainingConfig) -> Result<TrainingResult> {
    if !cfg.path_training.is_dir() {
        return Err(LeAFtoolError::Training(format!(
            "Training directory '{}' does not exist",
            cfg.path_training.display()
        )));
    }

    let bg_dirs = discover_subclasses(&cfg.path_training, "background")?;
    let limb_dirs = discover_subclasses(&cfg.path_training, "limb")?;
    let lesion_dirs = discover_subclasses(&cfg.path_training, "lesion")?;

    let mut groups = Vec::new();
    let mut classes = Vec::new();
    for g in bg_dirs {
        groups.push(g.clone());
        classes.push(ClassMapping {
            class: SuperClass::Background,
            subclass: g,
        });
    }
    for g in limb_dirs {
        groups.push(g.clone());
        classes.push(ClassMapping {
            class: SuperClass::Limb,
            subclass: g,
        });
    }
    for g in lesion_dirs {
        groups.push(g.clone());
        classes.push(ClassMapping {
            class: SuperClass::Lesion,
            subclass: g,
        });
    }

    let num_classes = groups.len();
    let mut group_files: Vec<(usize, Vec<PathBuf>)> = Vec::with_capacity(num_classes);
    for (cls_idx, group) in groups.iter().enumerate() {
        let dir = cfg.path_training.join(group);
        let files = list_image_files(&dir)?;
        if files.is_empty() {
            return Err(LeAFtoolError::Training(format!(
                "No supported images found in training subfolder '{}'",
                dir.display()
            )));
        }
        group_files.push((cls_idx, files));
    }

    // 读取各训练补丁像素（多核模式下按图像并行解码，再按确定顺序合并以保证随机种子完全复现）
    let read_group = |files: &[PathBuf]| -> Result<Vec<[f64; 3]>> {
        let mut out = Vec::new();
        for file in files {
            let img = read_rgb_image(file)?;
            out.reserve(img.len());
            for i in 0..img.len() {
                out.push(pixel_to_features(
                    img.r[i],
                    img.g[i],
                    img.b[i],
                    cfg.colormodel,
                    cfg.transform,
                ));
            }
        }
        Ok(out)
    };

    let per_group_feats: Vec<Vec<[f64; 3]>> = if cfg.parallel_threads <= 1 {
        group_files
            .iter()
            .map(|(_, files)| read_group(files))
            .collect::<Result<Vec<_>>>()?
    } else {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(cfg.parallel_threads)
            .build()
            .map_err(|e| LeAFtoolError::Training(format!("Failed to build thread pool: {e}")))?;
        pool.install(|| {
            group_files
                .par_iter()
                .map(|(_, files)| read_group(files))
                .collect::<Result<Vec<_>>>()
        })?
    };

    let total_est: usize = per_group_feats.iter().map(|v| v.len()).sum();
    let mut features: Vec<[f64; 3]> = Vec::with_capacity(total_est);
    let mut labels: Vec<usize> = Vec::with_capacity(total_est);
    for ((cls_idx, _), g_feats) in group_files.into_iter().zip(per_group_feats.into_iter()) {
        labels.resize(labels.len() + g_feats.len(), cls_idx);
        features.extend(g_feats);
    }

    let n = features.len();
    // 50/50 划分训练/测试集用于评估混淆矩阵
    let mut indices: Vec<usize> = (0..n).collect();
    let mut rng = match cfg.seed {
        Some(s) => StdRng::seed_from_u64(s),
        None => StdRng::from_entropy(),
    };
    indices.shuffle(&mut rng);
    let half = n / 2;
    let test_idx = &indices[..half];
    let train_idx = &indices[half..];

    let train_feats: Vec<[f64; 3]> = train_idx.iter().map(|&i| features[i]).collect();
    let train_labels: Vec<usize> = train_idx.iter().map(|&i| labels[i]).collect();

    // 始终用全量数据计算 LDA 可视化投影（与原版一致）
    let lda_viz = LdaModel::fit(&features, &labels, num_classes)?;

    // 训练全量模型（用于推理）与半量模型（用于混淆矩阵）
    let (classifier, eval_preds): (ClassifierPayload, Vec<usize>) = match cfg.method {
        ClassifierMethod::Lda => {
            let eval_m = LdaModel::fit(&train_feats, &train_labels, num_classes)?;
            let preds = test_idx
                .iter()
                .map(|&i| eval_m.predict_one(features[i]))
                .collect();
            (ClassifierPayload::Lda(lda_viz.clone()), preds)
        }
        ClassifierMethod::Qda => {
            let full_m = QdaModel::fit(&features, &labels, num_classes)?;
            let eval_m = QdaModel::fit(&train_feats, &train_labels, num_classes)?;
            let preds = test_idx
                .iter()
                .map(|&i| eval_m.predict_one(features[i]))
                .collect();
            (ClassifierPayload::Qda(full_m), preds)
        }
        ClassifierMethod::Svm => {
            // 与原版 e1071::svm(..., kernel="radial", gamma=10, cost=1.8) 完全一致
            let full_m = SvmModel::fit(&features, &labels, num_classes, 10.0, 1.8)?;
            let eval_m = SvmModel::fit(&train_feats, &train_labels, num_classes, 10.0, 1.8)?;
            let preds = if cfg.parallel_threads <= 1 {
                test_idx
                    .iter()
                    .map(|&i| eval_m.predict_one(features[i]))
                    .collect()
            } else {
                let pool = rayon::ThreadPoolBuilder::new()
                    .num_threads(cfg.parallel_threads)
                    .build()
                    .map_err(|e| LeAFtoolError::Training(format!("Failed to build thread pool: {e}")))?;
                pool.install(|| {
                    test_idx
                        .par_iter()
                        .map(|&i| eval_m.predict_one(features[i]))
                        .collect()
                })
            };
            (ClassifierPayload::Svm(full_m), preds)
        }
    };

    let mut conf = vec![vec![0usize; num_classes]; num_classes];
    let mut correct = 0usize;
    for (&i, &pred) in test_idx.iter().zip(eval_preds.iter()) {
        let truth = labels[i];
        conf[truth][pred] += 1;
        if truth == pred {
            correct += 1;
        }
    }
    let error_rate_percent = if test_idx.is_empty() {
        0.0
    } else {
        ((1.0 - correct as f64 / test_idx.len() as f64) * 100.0 * 100.0).round() / 100.0
    };

    let model = TrainedModel {
        schema_version: 1,
        leaftool_version: env!("CARGO_PKG_VERSION").to_string(),
        method: cfg.method,
        colormodel: cfg.colormodel,
        transform: cfg.transform,
        groups: groups.clone(),
        classes,
        classifier,
        lda_viz,
        confusion_matrix: conf.clone(),
        error_rate_percent,
    };

    let model_path = match &cfg.model_out {
        Some(p) => {
            if let Some(parent) = p.parent() {
                std::fs::create_dir_all(parent)?;
            }
            p.clone()
        }
        None => {
            let base = cfg
                .path_training
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("training");
            cfg.path_training.join(format!("{base}.leaftool.json"))
        }
    };
    let json = serde_json::to_string_pretty(&model)?;
    std::fs::write(&model_path, json)?;

    // 按类别分层抽样最多 ~3000 点用于前端交互式 LD 散点图展示
    let max_per_class = (3000 / num_classes.max(1)).max(100);
    let mut by_class: Vec<Vec<usize>> = vec![Vec::new(); num_classes];
    for (idx, &cls) in labels.iter().enumerate() {
        by_class[cls].push(idx);
    }
    let mut ld_points = Vec::new();
    for (cls, idxs) in by_class.iter().enumerate() {
        let step = (idxs.len() / max_per_class).max(1);
        for &i in idxs.iter().step_by(step).take(max_per_class) {
            let proj = model.lda_viz.project(features[i]);
            ld_points.push(LdScatterPoint {
                ld1: *proj.first().unwrap_or(&0.0),
                ld2: *proj.get(1).unwrap_or(&0.0),
                ld3: proj.get(2).copied(),
                group: groups[cls].clone(),
                class: model.classes[cls].class,
            });
        }
    }

    Ok(TrainingResult {
        model_path,
        groups,
        confusion_matrix: conf,
        error_rate_percent,
        total_pixels: n,
        ld_points,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalysisConfig {
    pub model_path: PathBuf,
    pub path_images: PathBuf,
    pub path_result: PathBuf,
    pub file_images: Option<Vec<String>>,
    pub leaf_area_min: usize,
    pub leaf_border: usize,
    pub lesion_border: usize,
    pub lesion_area_min: usize,
    pub lesion_area_max: usize,
    pub lesion_eccentricity_min: f64,
    pub lesion_eccentricity_max: f64,
    pub lesion_color_border: String,
    pub lesion_color_bodies: String,
    pub leaf_color_border: String,
    pub leaf_color_bodies: String,
    pub blur_diameter: usize,
    pub watershed_leaf_ext: usize,
    pub watershed_lesion_ext: usize,
    pub out_position: String,
    pub parallel_threads: usize,
    /// 可选物理比例尺（像素/厘米，px/cm）；设置后 TSV 自动附加 cm² 面积与 cm 周长列
    #[serde(default)]
    pub px_per_cm: Option<f64>,
}

impl AnalysisConfig {
    pub fn default_with_paths(model_path: PathBuf, path_images: PathBuf, path_result: PathBuf) -> Self {
        Self {
            model_path,
            path_images,
            path_result,
            file_images: None,
            leaf_area_min: 1000,
            leaf_border: 5,
            lesion_border: 3,
            lesion_area_min: 10,
            lesion_area_max: 120000,
            lesion_eccentricity_min: 0.0,
            lesion_eccentricity_max: 1.0,
            lesion_color_border: "#0000FF11".into(),
            lesion_color_bodies: "#FE8E0000".into(),
            leaf_color_border: "#FF000000".into(),
            leaf_color_bodies: "#FF000000".into(),
            blur_diameter: 0,
            watershed_leaf_ext: 0,
            watershed_lesion_ext: 0,
            out_position: "right".into(),
            parallel_threads: 1,
            px_per_cm: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LesionRow {
    pub image: String,
    pub leaf_number: usize,
    pub leaf_surface: usize,
    pub lesion_status: String,
    pub lesion_number: u32,
    pub lesion_surface: usize,
    pub lesion_perimeter: usize,
    pub lesion_radius_mean: f64,
    pub lesion_radius_sd: f64,
    pub lesion_radius_min: f64,
    pub lesion_radius_max: f64,
    pub m_cx: f64,
    pub m_cy: f64,
    pub m_majoraxis: f64,
    pub m_eccentricity: f64,
    pub m_theta: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LeafSummaryRow {
    pub image: String,
    pub leaf_number: usize,
    pub leaf_surface: usize,
    pub lesion_nb: usize,
    pub lesion_surface: usize,
    pub pourcent_lesions: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SampleStatus {
    pub leaf_name: String,
    pub status: String,
    pub message: String,
    pub leaves_found: usize,
    pub lesions_found: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalysisBatchResult {
    pub samples: Vec<SampleStatus>,
    pub merge_resume_path: PathBuf,
}

fn adjust_odd(v: usize) -> usize {
    if v != 0 && v % 2 == 0 {
        v + 1
    } else {
        v
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalysisProgress {
    pub completed: usize,
    pub total: usize,
    pub current_sample: String,
}

/// 批量分析图像目录（与 `R/analysis_functions_v6.r::analyseImages()` 逐步骤对齐）
pub fn analyse_images(cfg: &AnalysisConfig) -> Result<AnalysisBatchResult> {
    analyse_images_with_progress(cfg, |_| {})
}

/// 带实时进度回调的批量分析（供桌面端发射进度事件）
pub fn analyse_images_with_progress<F>(
    cfg: &AnalysisConfig,
    on_progress: F,
) -> Result<AnalysisBatchResult>
where
    F: Fn(AnalysisProgress) + Send + Sync,
{
    if !cfg.model_path.is_file() {
        return Err(LeAFtoolError::Analysis(format!(
            "Model file '{}' not found",
            cfg.model_path.display()
        )));
    }
    if !cfg.path_images.is_dir() {
        return Err(LeAFtoolError::Analysis(format!(
            "Images directory '{}' not found",
            cfg.path_images.display()
        )));
    }
    if let Some(p) = cfg.px_per_cm {
        if !p.is_finite() || p <= 0.0 {
            return Err(LeAFtoolError::InvalidParameter {
                param: "px_per_cm".into(),
                message: format!("Invalid scale px_per_cm: {p}; expected a positive finite number"),
            });
        }
    }
    std::fs::create_dir_all(&cfg.path_result)?;

    let model: TrainedModel = serde_json::from_str(&std::fs::read_to_string(&cfg.model_path)?)?;

    // 解析并校验颜色
    let lesion_border_col = RgbaColor::parse(&cfg.lesion_color_border)?;
    let lesion_bodies_col = RgbaColor::parse(&cfg.lesion_color_bodies)?;
    let leaf_border_col = RgbaColor::parse(&cfg.leaf_color_border)?;
    let leaf_bodies_col = RgbaColor::parse(&cfg.leaf_color_bodies)?;

    let leaf_border = adjust_odd(cfg.leaf_border);
    let lesion_border = adjust_odd(cfg.lesion_border);
    let blur_diameter = adjust_odd(cfg.blur_diameter);
    let ws_leaf_ext = adjust_odd(cfg.watershed_leaf_ext);
    let ws_lesion_ext = adjust_odd(cfg.watershed_lesion_ext);

    let image_paths: Vec<PathBuf> = match &cfg.file_images {
        Some(names) => names.iter().map(|n| cfg.path_images.join(n)).collect(),
        None => list_image_files(&cfg.path_images)?,
    };
    if image_paths.is_empty() {
        return Err(LeAFtoolError::Analysis(format!(
            "No supported images found in '{}'",
            cfg.path_images.display()
        )));
    }

    // 写出参数留痕文件 LeAFtool-parameters-input.txt
    let scale_line = match cfg.px_per_cm {
        Some(p) => format!("px_per_cm: {:.6} (px_per_cm2: {:.6})\n", p, p * p),
        None => String::new(),
    };
    let param_txt = format!(
        "Model file: {}\nSamples folder: {}\nOutput folder: {}\nleaf area min: {}\nLeaf border size: {}\nlesion border size: {}\nlesion area min: {}\nlesion area max: {}\nlesion eccentricity: min {}\tmax {}\nlesion color border: {}\nlesion color bodies: {}\nleaf color border: {}\nleaf color bodies: {}\nblur diameter: {}\nwatershed Leaf Ext: {}\nwatershed Lesion Ext: {}\nout position: {}\nparallelMode: {}\n{}",
        cfg.model_path.display(),
        cfg.path_images.display(),
        cfg.path_result.display(),
        cfg.leaf_area_min,
        leaf_border,
        lesion_border,
        cfg.lesion_area_min,
        cfg.lesion_area_max,
        cfg.lesion_eccentricity_min,
        cfg.lesion_eccentricity_max,
        cfg.lesion_color_border,
        cfg.lesion_color_bodies,
        cfg.leaf_color_border,
        cfg.leaf_color_bodies,
        blur_diameter,
        ws_leaf_ext,
        ws_lesion_ext,
        cfg.out_position,
        cfg.parallel_threads,
        scale_line,
    );
    std::fs::write(cfg.path_result.join("LeAFtool-parameters-input.txt"), param_txt)?;

    let total = image_paths.len();
    let done_counter = std::sync::atomic::AtomicUsize::new(0);
    let run_one = |img_path: &PathBuf| -> Result<(SampleStatus, Vec<LeafSummaryRow>)> {
        let res = analyse_single_image(
            img_path,
            &model,
            cfg,
            leaf_border,
            lesion_border,
            blur_diameter,
            ws_leaf_ext,
            ws_lesion_ext,
            lesion_border_col,
            lesion_bodies_col,
            leaf_border_col,
            leaf_bodies_col,
        )?;
        let done = done_counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        on_progress(AnalysisProgress {
            completed: done,
            total,
            current_sample: res.0.leaf_name.clone(),
        });
        Ok(res)
    };

    let per_image: Vec<Result<(SampleStatus, Vec<LeafSummaryRow>)>> = if cfg.parallel_threads <= 1 {
        image_paths.iter().map(run_one).collect()
    } else {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(cfg.parallel_threads)
            .build()
            .map_err(|e| LeAFtoolError::Analysis(format!("Failed to build thread pool: {e}")))?;
        pool.install(|| image_paths.par_iter().map(run_one).collect())
    };

    let mut statuses = Vec::with_capacity(image_paths.len());
    let mut all_merged: Vec<LeafSummaryRow> = Vec::new();
    for item in per_image {
        let (st, rows) = item?;
        statuses.push(st);
        all_merged.extend(rows);
    }

    let merge_resume_path = cfg.path_result.join("merge_ResumeCount.csv");
    write_merge_tsv(&merge_resume_path, &all_merged, cfg.px_per_cm)?;

    Ok(AnalysisBatchResult {
        samples: statuses,
        merge_resume_path,
    })
}

#[allow(clippy::too_many_arguments)]
fn analyse_single_image(
    img_path: &Path,
    model: &TrainedModel,
    cfg: &AnalysisConfig,
    leaf_border: usize,
    lesion_border: usize,
    blur_diameter: usize,
    ws_leaf_ext: usize,
    ws_lesion_ext: usize,
    lesion_border_col: RgbaColor,
    lesion_bodies_col: RgbaColor,
    leaf_border_col: RgbaColor,
    leaf_bodies_col: RgbaColor,
) -> Result<(SampleStatus, Vec<LeafSummaryRow>)> {
    let file_name = img_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("sample");
    let stem = file_name.split('.').next().unwrap_or(file_name).to_string();

    let image = read_rgb_image(img_path)?;
    let w = image.width;
    let h = image.height;
    let n = image.len();

    // Step 1: 全图像素预测 -> 叶片掩膜（非 background）
    let preds = model.predict_image(&image);
    let mut leaf_bin = vec![0u8; n];
    for i in 0..n {
        if model.superclass_of(preds[i] as usize) != SuperClass::Background {
            leaf_bin[i] = 1;
        }
    }

    // fillHull -> 可选 watershed -> erode -> bwlabel
    let mut leaf_bin = fill_hull(&leaf_bin, w, h);
    if ws_leaf_ext >= 1 {
        let dm = distmap_euclidean(&leaf_bin, w, h);
        let ws = watershed(&dm, w, h, 1.0, ws_leaf_ext);
        for i in 0..n {
            leaf_bin[i] = if ws[i] != 0 { 1 } else { 0 };
        }
    }
    let leaf_brush = DiscBrush::new(leaf_border);
    leaf_bin = erode_binary(&leaf_bin, w, h, &leaf_brush);
    let mut mask_leaf = bwlabel(&leaf_bin, w, h);

    // 计算叶片面积并过滤 <= leaf_area_min
    let (leaf_shapes, _) = compute_shape_and_moments(&mask_leaf, w, h);
    let mut valid_leaves: Vec<(u32, usize)> = Vec::new();
    let mut drop_set: HashSet<u32> = HashSet::new();
    for (&lbl, sh) in &leaf_shapes {
        if sh.s_area <= cfg.leaf_area_min {
            drop_set.insert(lbl);
        } else {
            valid_leaves.push((lbl, sh.s_area));
        }
    }
    if !drop_set.is_empty() {
        for lbl in &mut mask_leaf {
            if *lbl != 0 && drop_set.contains(lbl) {
                *lbl = 0;
            }
        }
    }

    if valid_leaves.is_empty() {
        return Ok((
            SampleStatus {
                leaf_name: stem,
                status: "ERROR".into(),
                message: "No leaf found for image".into(),
                leaves_found: 0,
                lesions_found: 0,
            },
            Vec::new(),
        ));
    }

    // 预计算每个有效叶片的外接矩形
    let mut bboxes: BTreeMap<u32, (usize, usize, usize, usize)> = BTreeMap::new();
    for y in 0..h {
        let row_off = y * w;
        for x in 0..w {
            let lbl = mask_leaf[row_off + x];
            if lbl != 0 {
                bboxes
                    .entry(lbl)
                    .and_modify(|bb| {
                        bb.0 = bb.0.min(x);
                        bb.1 = bb.1.max(x);
                        bb.2 = bb.2.min(y);
                        bb.3 = bb.3.max(y);
                    })
                    .or_insert((x, x, y, y));
            }
        }
    }

    // 生成输出标注图（先绘制叶片轮廓）
    let mut annotated = paint_objects(
        &image,
        &mask_leaf,
        w,
        h,
        leaf_border_col,
        leaf_bodies_col,
        true,
    );

    let mut all_lesion_rows: Vec<LesionRow> = Vec::new();
    let mut merge_rows: Vec<LeafSummaryRow> = Vec::new();
    let mut edit_leaves: Vec<EditLeafMaskMeta> = Vec::new();
    let mut total_lesions_found = 0usize;

    let lesion_brush = DiscBrush::new(lesion_border);
    let edit_dir = cfg.path_result.join(format!(".{stem}_edit"));
    std::fs::create_dir_all(&edit_dir)?;

    // 逐叶片分析病斑
    for (idx_0, &(orig_lbl, leaf_surface)) in valid_leaves.iter().enumerate() {
        let leaf_num = idx_0 + 1;
        let (x_min, x_max, y_min, y_max) = bboxes[&orig_lbl];
        let lw = x_max - x_min + 1;
        let lh = y_max - y_min + 1;
        let ln = lw * lh;

        // 裁切单叶并将非本叶像素置黑 (0, 0, 0)
        let mut leaf_img = RgbImageF64::new(lw, lh);
        for dy in 0..lh {
            let sy = y_min + dy;
            for dx in 0..lw {
                let sx = x_min + dx;
                let g_idx = sx + sy * w;
                let l_idx = dx + dy * lw;
                if mask_leaf[g_idx] == orig_lbl {
                    leaf_img.r[l_idx] = image.r[g_idx];
                    leaf_img.g[l_idx] = image.g[g_idx];
                    leaf_img.b[l_idx] = image.b[g_idx];
                }
            }
        }

        // 将黑色背景替换为预测为 limb 像素的 RGB 均值（与 analysis_functions_v6.r 第 333-343 行完全一致）
        let leaf_preds_1 = model.predict_image(&leaf_img);
        let mut sum_r = 0.0;
        let mut sum_g = 0.0;
        let mut sum_b = 0.0;
        let mut cnt_limb = 0usize;
        let mut is_black = vec![false; ln];
        for i in 0..ln {
            let black = (leaf_img.r[i] + leaf_img.g[i] + leaf_img.b[i]) == 0.0;
            is_black[i] = black;
            if !black && model.superclass_of(leaf_preds_1[i] as usize) == SuperClass::Limb {
                sum_r += leaf_img.r[i];
                sum_g += leaf_img.g[i];
                sum_b += leaf_img.b[i];
                cnt_limb += 1;
            }
        }
        if cnt_limb > 0 {
            let mr = sum_r / cnt_limb as f64;
            let mg = sum_g / cnt_limb as f64;
            let mb = sum_b / cnt_limb as f64;
            for i in 0..ln {
                if is_black[i] {
                    leaf_img.r[i] = mr;
                    leaf_img.g[i] = mg;
                    leaf_img.b[i] = mb;
                }
            }
        }

        // 可选中值滤波
        if blur_diameter >= 1 {
            let radius = blur_diameter / 2;
            if radius > 0 {
                leaf_img = median_filter_rgb(&leaf_img, radius);
            }
        }

        // 预测病斑掩膜
        let leaf_preds_2 = model.predict_image(&leaf_img);
        let mut patch = vec![0u8; ln];
        for i in 0..ln {
            if model.superclass_of(leaf_preds_2[i] as usize) == SuperClass::Lesion {
                patch[i] = 1;
            }
        }

        // dilate -> fillHull -> erode -> bwlabel -> 可选 watershed
        patch = dilate_binary(&patch, lw, lh, &lesion_brush);
        patch = fill_hull(&patch, lw, lh);
        patch = erode_binary(&patch, lw, lh, &lesion_brush);
        let mut mask_lesion = bwlabel(&patch, lw, lh);
        if ws_lesion_ext >= 1 {
            let dm_l = distmap_euclidean(&patch, lw, lh);
            mask_lesion = watershed(&dm_l, lw, lh, 1.0, ws_lesion_ext);
        }

        // 计算特征并按面积、偏心率过滤（注意原版为 <= 和 >=）
        let (sh_map, mo_map) = compute_shape_and_moments(&mask_lesion, lw, lh);
        let mut drop_lesions: HashSet<u32> = HashSet::new();
        for (&lbl, sh) in &sh_map {
            let mo = &mo_map[&lbl];
            if sh.s_area <= cfg.lesion_area_min
                || sh.s_area >= cfg.lesion_area_max
                || mo.m_eccentricity <= cfg.lesion_eccentricity_min
                || mo.m_eccentricity >= cfg.lesion_eccentricity_max
            {
                drop_lesions.insert(lbl);
            }
        }
        if !drop_lesions.is_empty() {
            for lbl in &mut mask_lesion {
                if *lbl != 0 && drop_lesions.contains(lbl) {
                    *lbl = 0;
                }
            }
        }

        // 收集保留病斑（坐标映射回全图 1-based 坐标系）
        let mut kept_rows: Vec<LesionRow> = Vec::new();
        for (&lbl, sh) in &sh_map {
            if drop_lesions.contains(&lbl) {
                continue;
            }
            let mo = &mo_map[&lbl];
            kept_rows.push(LesionRow {
                image: stem.clone(),
                leaf_number: leaf_num,
                leaf_surface,
                lesion_status: "keep".into(),
                lesion_number: lbl,
                lesion_surface: sh.s_area,
                lesion_perimeter: sh.s_perimeter,
                lesion_radius_mean: sh.s_radius_mean,
                lesion_radius_sd: sh.s_radius_sd,
                lesion_radius_min: sh.s_radius_min,
                lesion_radius_max: sh.s_radius_max,
                m_cx: mo.m_cx + x_min as f64,
                m_cy: mo.m_cy + y_min as f64,
                m_majoraxis: mo.m_majoraxis,
                m_eccentricity: mo.m_eccentricity,
                m_theta: mo.m_theta,
            });
        }

        let lesion_nb = kept_rows.len();
        let lesion_surf_sum: usize = kept_rows.iter().map(|r| r.lesion_surface).sum();
        total_lesions_found += lesion_nb;

        if kept_rows.is_empty() {
            all_lesion_rows.push(LesionRow {
                image: stem.clone(),
                leaf_number: leaf_num,
                leaf_surface,
                lesion_status: "keep".into(),
                lesion_number: 0,
                lesion_surface: 0,
                lesion_perimeter: 0,
                lesion_radius_mean: 0.0,
                lesion_radius_sd: 0.0,
                lesion_radius_min: 0.0,
                lesion_radius_max: 0.0,
                m_cx: 0.0,
                m_cy: 0.0,
                m_majoraxis: 0.0,
                m_eccentricity: 0.0,
                m_theta: 0.0,
            });
        } else {
            all_lesion_rows.extend(kept_rows);
        }

        merge_rows.push(LeafSummaryRow {
            image: stem.clone(),
            leaf_number: leaf_num,
            leaf_surface,
            lesion_nb: if lesion_surf_sum == 0 { 0 } else { lesion_nb },
            lesion_surface: lesion_surf_sum,
            pourcent_lesions: (lesion_surf_sum as f64 / leaf_surface as f64) * 100.0,
        });

        // 在标注图对应裁切区叠画病斑
        let sub_base = annotated.crop(x_min, y_min, x_max, y_max);
        let sub_painted = paint_objects(
            &sub_base,
            &mask_lesion,
            lw,
            lh,
            lesion_border_col,
            lesion_bodies_col,
            true,
        );
        for dy in 0..lh {
            let sy = y_min + dy;
            let dst_off = sy * w + x_min;
            let src_off = dy * lw;
            annotated.r[dst_off..dst_off + lw]
                .copy_from_slice(&sub_painted.r[src_off..src_off + lw]);
            annotated.g[dst_off..dst_off + lw]
                .copy_from_slice(&sub_painted.g[src_off..src_off + lw]);
            annotated.b[dst_off..dst_off + lw]
                .copy_from_slice(&sub_painted.b[src_off..src_off + lw]);
        }

        // 保存压缩病斑掩膜（供 Phase 2 交互编辑页瞬时读取）
        let lesion_mask_name = format!("leaf_{leaf_num}_lesions.bin.z");
        write_compressed_labels(&edit_dir.join(&lesion_mask_name), &mask_lesion)?;
        edit_leaves.push(EditLeafMaskMeta {
            leaf_number: leaf_num,
            leaf_surface,
            x_min,
            x_max,
            y_min,
            y_max,
            mask_width: lw,
            mask_height: lh,
            lesion_mask_file: lesion_mask_name,
        });
    }

    // 保存压缩叶片掩膜与开放编辑元数据
    let leaf_mask_name = "leaf_mask.bin.z".to_string();
    write_compressed_labels(&edit_dir.join(&leaf_mask_name), &mask_leaf)?;
    let edit_meta = EditSessionMeta {
        schema_version: 1,
        sample_name: stem.clone(),
        original_image_path: img_path
            .canonicalize()
            .unwrap_or_else(|_| img_path.to_path_buf())
            .to_string_lossy()
            .into_owned(),
        image_width: w,
        image_height: h,
        out_position: cfg.out_position.clone(),
        px_per_cm: cfg.px_per_cm,
        leaf_mask_file: leaf_mask_name,
        leaves: edit_leaves,
    };
    std::fs::write(
        cfg.path_result.join(format!(".{stem}.leaftool-edit.json")),
        serde_json::to_string_pretty(&edit_meta)?,
    )?;

    // 输出图像与 TSV
    write_jpeg_quality(
        &annotated,
        &cfg.path_result.join(format!("{stem}_lesion.jpeg")),
        92,
    )?;
    let both = composite_side_by_side(&image, &annotated, &cfg.out_position);
    write_jpeg_quality(
        &both,
        &cfg.path_result.join(format!("{stem}_both.jpeg")),
        92,
    )?;

    write_all_lesions_tsv(
        &cfg.path_result.join(format!("{stem}_All_lesions.csv")),
        &all_lesion_rows,
        cfg.px_per_cm,
    )?;
    write_merge_tsv(
        &cfg.path_result.join(format!("{stem}_Merge_lesions.csv")),
        &merge_rows,
        cfg.px_per_cm,
    )?;

    Ok((
        SampleStatus {
            leaf_name: stem,
            status: "finish".into(),
            message: String::new(),
            leaves_found: valid_leaves.len(),
            lesions_found: total_lesions_found,
        },
        merge_rows,
    ))
}

pub(crate) fn write_all_lesions_tsv(
    path: &Path,
    rows: &[LesionRow],
    px_per_cm: Option<f64>,
) -> Result<()> {
    let mut f = File::create(path)?;
    let scale = px_per_cm.filter(|&p| p.is_finite() && p > 0.0);
    if scale.is_some() {
        writeln!(
            f,
            "image\tleaf.number\tleaf.surface\tlesion.status\tlesion.number\tlesion.surface\tlesion.perimeter\tlesion.radius.mean\tlesion.radius.sd\tlesion.radius.min\tlesion.radius.max\tm.cx\tm.cy\tm.majoraxis\tm.eccentricity\tm.theta\tleaf.surface.cm2\tlesion.surface.cm2\tlesion.perimeter.cm"
        )?;
    } else {
        writeln!(
            f,
            "image\tleaf.number\tleaf.surface\tlesion.status\tlesion.number\tlesion.surface\tlesion.perimeter\tlesion.radius.mean\tlesion.radius.sd\tlesion.radius.min\tlesion.radius.max\tm.cx\tm.cy\tm.majoraxis\tm.eccentricity\tm.theta"
        )?;
    }
    for r in rows {
        if let Some(p) = scale {
            let div = p * p;
            writeln!(
                f,
                "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.6}\t{:.6}\t{:.6}",
                r.image,
                r.leaf_number,
                r.leaf_surface,
                r.lesion_status,
                r.lesion_number,
                r.lesion_surface,
                r.lesion_perimeter,
                r.lesion_radius_mean,
                r.lesion_radius_sd,
                r.lesion_radius_min,
                r.lesion_radius_max,
                r.m_cx,
                r.m_cy,
                r.m_majoraxis,
                r.m_eccentricity,
                r.m_theta,
                r.leaf_surface as f64 / div,
                r.lesion_surface as f64 / div,
                r.lesion_perimeter as f64 / p,
            )?;
        } else {
            writeln!(
                f,
                "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}\t{:.8}",
                r.image,
                r.leaf_number,
                r.leaf_surface,
                r.lesion_status,
                r.lesion_number,
                r.lesion_surface,
                r.lesion_perimeter,
                r.lesion_radius_mean,
                r.lesion_radius_sd,
                r.lesion_radius_min,
                r.lesion_radius_max,
                r.m_cx,
                r.m_cy,
                r.m_majoraxis,
                r.m_eccentricity,
                r.m_theta,
            )?;
        }
    }
    Ok(())
}

pub(crate) fn write_merge_tsv(
    path: &Path,
    rows: &[LeafSummaryRow],
    px_per_cm: Option<f64>,
) -> Result<()> {
    let mut f = File::create(path)?;
    let scale = px_per_cm.filter(|&p| p.is_finite() && p > 0.0);
    if scale.is_some() {
        writeln!(
            f,
            "image\tleaf.number\tleaf.surface\tlesion.nb\tlesion.surface\tpourcent.lesions\tleaf.surface.cm2\tlesion.surface.cm2"
        )?;
    } else {
        writeln!(
            f,
            "image\tleaf.number\tleaf.surface\tlesion.nb\tlesion.surface\tpourcent.lesions"
        )?;
    }
    for r in rows {
        if let Some(p) = scale {
            let div = p * p;
            writeln!(
                f,
                "{}\t{}\t{}\t{}\t{}\t{:.8}\t{:.6}\t{:.6}",
                r.image,
                r.leaf_number,
                r.leaf_surface,
                r.lesion_nb,
                r.lesion_surface,
                r.pourcent_lesions,
                r.leaf_surface as f64 / div,
                r.lesion_surface as f64 / div,
            )?;
        } else {
            writeln!(
                f,
                "{}\t{}\t{}\t{}\t{}\t{:.8}",
                r.image,
                r.leaf_number,
                r.leaf_surface,
                r.lesion_nb,
                r.lesion_surface,
                r.pourcent_lesions,
            )?;
        }
    }
    Ok(())
}
