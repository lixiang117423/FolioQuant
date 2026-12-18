use crate::classifier::SuperClass;
use crate::edit_state::{inspect_training_folder, TrainingFolderPreview};
use crate::error::{LeAFtoolError, Result};
use crate::image_io::{list_image_files, read_rgb_image, write_rgb_image};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceImageEntry {
    pub path: String,
    pub file_name: String,
    pub stem: String,
}

#[derive(Debug, Clone)]
pub struct LoadedSourceImage {
    pub path: String,
    pub file_name: String,
    pub stem: String,
    pub width: usize,
    pub height: usize,
    pub preview_jpeg_bytes: Vec<u8>,
}

/// 0-based 闭区间像素裁剪框（x0 <= x1 < width, y0 <= y1 < height，与 RgbImageF64::crop 一致）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CropRegionSpec {
    pub id: String,
    pub source_path: String,
    pub class: SuperClass,
    /// 可选子类名；空或 None 表示直接保存到 <output_dir>/<class>/，非空则保存到 <output_dir>/<class>/<subclass>/
    #[serde(default)]
    pub subclass: Option<String>,
    pub x0: usize,
    pub y0: usize,
    pub x1: usize,
    pub y1: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedCropItem {
    pub id: String,
    pub saved_path: String,
    pub class: SuperClass,
    pub subclass: Option<String>,
    pub width: usize,
    pub height: usize,
    pub pixels: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportCropsResult {
    pub output_dir: String,
    pub saved: Vec<SavedCropItem>,
    pub folder_preview: TrainingFolderPreview,
}

pub fn super_class_dir_name(c: SuperClass) -> &'static str {
    match c {
        SuperClass::Background => "background",
        SuperClass::Limb => "limb",
        SuperClass::Lesion => "lesion",
    }
}

/// 校验并清理子类目录名，禁止路径穿越与非法文件名字符
pub fn sanitize_subclass(raw: Option<&str>) -> Result<Option<String>> {
    let Some(s) = raw else {
        return Ok(None);
    };
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.starts_with('.') || trimmed.contains("..") {
        return Err(LeAFtoolError::InvalidParameter {
            param: "subclass".into(),
            message: format!("Invalid subclass name '{trimmed}': cannot start with '.' or contain '..'"),
        });
    }
    if trimmed.chars().any(|ch| {
        ch.is_control()
            || matches!(
                ch,
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
            )
    }) {
        return Err(LeAFtoolError::InvalidParameter {
            param: "subclass".into(),
            message: format!(
                "Invalid subclass name '{trimmed}': contains forbidden path characters"
            ),
        });
    }
    Ok(Some(trimmed.to_string()))
}

fn sanitize_file_stem(stem: &str) -> String {
    let cleaned: String = stem
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    if trimmed.is_empty() {
        "crop".to_string()
    } else {
        trimmed.to_string()
    }
}

/// 列出源目录中所有支持的原始图像文件
pub fn list_source_images(dir: &Path) -> Result<Vec<SourceImageEntry>> {
    if !dir.is_dir() {
        return Err(LeAFtoolError::InvalidParameter {
            param: "dir".into(),
            message: format!("Source image directory '{}' does not exist", dir.display()),
        });
    }
    let files = list_image_files(dir)?;
    Ok(files
        .into_iter()
        .map(|p| {
            let file_name = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("image")
                .to_string();
            let stem = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("image")
                .to_string();
            SourceImageEntry {
                path: p.to_string_lossy().into_owned(),
                file_name,
                stem,
            }
        })
        .collect())
}

/// 读取原始图像并编码高质量 JPEG 预览（支持 TIFF / 16-bit PNG 等 WebView 无法直读格式）
pub fn load_source_image_preview(path: &Path) -> Result<LoadedSourceImage> {
    if !path.is_file() {
        return Err(LeAFtoolError::InvalidParameter {
            param: "path".into(),
            message: format!("Source image file '{}' does not exist", path.display()),
        });
    }
    let img = read_rgb_image(path)?;
    // 超高分辨率原图（如 30MP+ 单反图）仅在预览编码时限制长边 2400px，
    // 仍返回真实原始宽高，所有框选坐标与无损导出均基于全分辨率原图。
    const MAX_PREVIEW_EDGE: usize = 2400;
    let preview_img = if img.width.max(img.height) > MAX_PREVIEW_EDGE {
        let scale = (MAX_PREVIEW_EDGE as f64) / (img.width.max(img.height) as f64);
        let pw = ((img.width as f64) * scale).round().max(1.0) as usize;
        let ph = ((img.height as f64) * scale).round().max(1.0) as usize;
        crate::toolbox::resize_bilinear(&img, pw, ph)
    } else {
        img.clone()
    };
    let rgb = preview_img.to_rgb8();
    let mut preview_jpeg_bytes = Vec::new();
    let mut encoder =
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut preview_jpeg_bytes, 90);
    encoder.encode(
        rgb.as_raw(),
        preview_img.width as u32,
        preview_img.height as u32,
        image::ExtendedColorType::Rgb8,
    )?;

    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("image")
        .to_string();
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("image")
        .to_string();

    Ok(LoadedSourceImage {
        path: path.to_string_lossy().into_owned(),
        file_name,
        stem,
        width: img.width,
        height: img.height,
        preview_jpeg_bytes,
    })
}

fn list_non_hidden_subdirs(dir: &Path) -> Result<Vec<String>> {
    let mut subdirs = Vec::new();
    if !dir.is_dir() {
        return Ok(subdirs);
    }
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let p = entry.path();
        if p.is_dir() {
            if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                if !name.starts_with('.') {
                    subdirs.push(name.to_string());
                }
            }
        }
    }
    subdirs.sort();
    Ok(subdirs)
}

fn next_collision_free_png_path(target_dir: &Path, stem: &str, tag: &str) -> PathBuf {
    let safe_stem = sanitize_file_stem(stem);
    let safe_tag = sanitize_file_stem(tag);
    let mut seq = 1usize;
    loop {
        let candidate = target_dir.join(format!("{safe_stem}_{safe_tag}_{seq:04}.png"));
        if !candidate.exists() {
            return candidate;
        }
        seq += 1;
    }
}

/// 将用户标注的矩形裁剪框从原始全分辨率图像无损裁切并导出为 PNG 训练集补丁
pub fn export_training_crops(
    output_dir: &Path,
    regions: &[CropRegionSpec],
) -> Result<ExportCropsResult> {
    if regions.is_empty() {
        return Err(LeAFtoolError::InvalidParameter {
            param: "regions".into(),
            message: "No crop regions provided to export".into(),
        });
    }

    struct NormalizedRegion<'a> {
        orig_idx: usize,
        spec: &'a CropRegionSpec,
        subclass: Option<String>,
    }

    let mut normalized = Vec::with_capacity(regions.len());
    // 记录每个大类在当前批次中是否使用了子类（用于禁止混用根目录与子目录）
    let mut batch_has_root: HashMap<&'static str, bool> = HashMap::new();
    let mut batch_has_sub: HashMap<&'static str, bool> = HashMap::new();

    for (orig_idx, spec) in regions.iter().enumerate() {
        let subclass = sanitize_subclass(spec.subclass.as_deref())?;
        if spec.x0 > spec.x1 || spec.y0 > spec.y1 {
            return Err(LeAFtoolError::InvalidParameter {
                param: "region".into(),
                message: format!(
                    "Invalid crop bounds ({}, {})..=({}, {}) for region '{}'",
                    spec.x0, spec.y0, spec.x1, spec.y1, spec.id
                ),
            });
        }
        let src = Path::new(&spec.source_path);
        if !src.is_file() {
            return Err(LeAFtoolError::InvalidParameter {
                param: "source_path".into(),
                message: format!("Source image '{}' does not exist", spec.source_path),
            });
        }

        let cls_name = super_class_dir_name(spec.class);
        if subclass.is_some() {
            batch_has_sub.insert(cls_name, true);
        } else {
            batch_has_root.insert(cls_name, true);
        }
        normalized.push(NormalizedRegion {
            orig_idx,
            spec,
            subclass,
        });
    }

    // 校验批次内与磁盘上的 LeAFtool 子类层级一致性（避免 train_folder 静默忽略根目录图片）
    for cls_name in ["background", "limb", "lesion"] {
        let req_root = *batch_has_root.get(cls_name).unwrap_or(&false);
        let req_sub = *batch_has_sub.get(cls_name).unwrap_or(&false);
        if !req_root && !req_sub {
            continue;
        }
        if req_root && req_sub {
            return Err(LeAFtoolError::InvalidParameter {
                param: "subclass".into(),
                message: format!(
                    "Cannot mix root-level crops and subclass folders under '{cls_name}/' in the same export batch."
                ),
            });
        }
        let cls_dir = output_dir.join(cls_name);
        if cls_dir.is_dir() {
            let existing_subdirs = list_non_hidden_subdirs(&cls_dir)?;
            let existing_root_imgs = list_image_files(&cls_dir)?;
            if !existing_subdirs.is_empty() && req_root {
                return Err(LeAFtoolError::InvalidParameter {
                    param: "subclass".into(),
                    message: format!(
                        "Folder '{cls_name}/' already contains subclass folders ({}). Please select or enter a subclass name so training does not ignore root-level files.",
                        existing_subdirs.join(", ")
                    ),
                });
            }
            if !existing_root_imgs.is_empty() && req_sub {
                return Err(LeAFtoolError::InvalidParameter {
                    param: "subclass".into(),
                    message: format!(
                        "Folder '{cls_name}/' already contains {} root-level image(s). Leave subclass empty or organize existing images into a subclass folder first so training includes all patches.",
                        existing_root_imgs.len()
                    ),
                });
            }
        }
    }

    // 确保标准三类目录存在
    std::fs::create_dir_all(output_dir.join("background"))?;
    std::fs::create_dir_all(output_dir.join("limb"))?;
    std::fs::create_dir_all(output_dir.join("lesion"))?;

    // 按源图像路径分组，每张高分辨率原图仅解码一次
    let mut grouped: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (idx, nr) in normalized.iter().enumerate() {
        grouped
            .entry(nr.spec.source_path.clone())
            .or_default()
            .push(idx);
    }

    let mut saved_slots: Vec<Option<SavedCropItem>> = vec![None; normalized.len()];

    for (src_path_str, indices) in grouped {
        let src_path = Path::new(&src_path_str);
        let img = read_rgb_image(src_path)?;
        let stem = src_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("image");

        for nr_idx in indices {
            let nr = &normalized[nr_idx];
            if nr.spec.x1 >= img.width || nr.spec.y1 >= img.height {
                return Err(LeAFtoolError::InvalidParameter {
                    param: "region".into(),
                    message: format!(
                        "Crop bounds ({}, {})..=({}, {}) exceed image dimensions {}x{} for '{}'",
                        nr.spec.x0,
                        nr.spec.y0,
                        nr.spec.x1,
                        nr.spec.y1,
                        img.width,
                        img.height,
                        src_path_str
                    ),
                });
            }

            let cls_name = super_class_dir_name(nr.spec.class);
            let target_dir = match &nr.subclass {
                Some(sub) => output_dir.join(cls_name).join(sub),
                None => output_dir.join(cls_name),
            };
            std::fs::create_dir_all(&target_dir)?;

            let tag = nr.subclass.as_deref().unwrap_or(cls_name);
            let out_path = next_collision_free_png_path(&target_dir, stem, tag);
            let sub_img = img.crop(nr.spec.x0, nr.spec.y0, nr.spec.x1, nr.spec.y1);
            write_rgb_image(&sub_img, &out_path)?;

            saved_slots[nr.orig_idx] = Some(SavedCropItem {
                id: nr.spec.id.clone(),
                saved_path: out_path.to_string_lossy().into_owned(),
                class: nr.spec.class,
                subclass: nr.subclass.clone(),
                width: sub_img.width,
                height: sub_img.height,
                pixels: sub_img.len(),
            });
        }
    }

    let saved: Vec<SavedCropItem> = saved_slots.into_iter().flatten().collect();
    let folder_preview = inspect_training_folder(output_dir)?;

    Ok(ExportCropsResult {
        output_dir: output_dir.to_string_lossy().into_owned(),
        saved,
        folder_preview,
    })
}

/// 第 01 步样本拆裁：0-based 闭区间像素框，输出为独立样本 PNG
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SampleCropSpec {
    pub id: String,
    pub source_path: String,
    /// 可选自定义样本名（不含扩展名）；为空时自动按 `<原图stem>_s01.png` 无冲突编号
    #[serde(default)]
    pub sample_name: Option<String>,
    pub x0: usize,
    pub y0: usize,
    pub x1: usize,
    pub y1: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedSampleCropItem {
    pub id: String,
    pub source_path: String,
    pub saved_path: String,
    pub file_name: String,
    pub width: usize,
    pub height: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportSampleCropsResult {
    pub output_dir: String,
    pub saved: Vec<SavedSampleCropItem>,
    pub total_images_in_dir: usize,
}

/// 第 01 步规则网格拆分配置：支持先剔除整图四边无效区域，再按行列切分并内缩格边
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GridExtractConfig {
    pub cols: usize,
    pub rows: usize,
    #[serde(default)]
    pub outer_top: usize,
    #[serde(default)]
    pub outer_right: usize,
    #[serde(default)]
    pub outer_bottom: usize,
    #[serde(default)]
    pub outer_left: usize,
    #[serde(default)]
    pub cell_padding: usize,
    /// `"bottom"` / `"bottum"`（先上到下）或 `"right"`（先左到右）
    pub num_order: String,
}

/// 校验并清理自定义样本文件名，禁止路径穿越与非法字符
pub fn sanitize_sample_name(raw: Option<&str>) -> Result<Option<String>> {
    let Some(s) = raw else {
        return Ok(None);
    };
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.starts_with('.') || trimmed.contains("..") {
        return Err(LeAFtoolError::InvalidParameter {
            param: "sample_name".into(),
            message: format!(
                "Invalid sample name '{trimmed}': cannot start with '.' or contain '..'"
            ),
        });
    }
    if trimmed.chars().any(|ch| {
        ch.is_control()
            || matches!(
                ch,
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
            )
    }) {
        return Err(LeAFtoolError::InvalidParameter {
            param: "sample_name".into(),
            message: format!(
                "Invalid sample name '{trimmed}': contains forbidden filename characters"
            ),
        });
    }
    Ok(Some(trimmed.to_string()))
}

/// 按外裁边 + 网格行列 + 单元格内缩计算 0-based 闭区间裁切框列表（与前端画布预览算法 1:1 一致）
pub fn compute_grid_boxes(
    width: usize,
    height: usize,
    cfg: &GridExtractConfig,
) -> Result<Vec<(usize, usize, usize, usize)>> {
    if cfg.cols == 0 || cfg.rows == 0 {
        return Err(LeAFtoolError::InvalidParameter {
            param: "grid".into(),
            message: "cols and rows must be >= 1".into(),
        });
    }
    let order = cfg.num_order.to_ascii_lowercase();
    if !matches!(order.as_str(), "right" | "bottom" | "bottum") {
        return Err(LeAFtoolError::InvalidParameter {
            param: "num_order".into(),
            message: format!("'{order}' is not valid; use 'bottom' or 'right'"),
        });
    }
    let ax0 = cfg.outer_left;
    let ay0 = cfg.outer_top;
    let ax1_excl = width.saturating_sub(cfg.outer_right);
    let ay1_excl = height.saturating_sub(cfg.outer_bottom);
    if ax0 >= ax1_excl || ay0 >= ay1_excl {
        return Err(LeAFtoolError::InvalidParameter {
            param: "outer_margin".into(),
            message: format!(
                "Outer margins ({}/{}/{}/{}) leave no active area on {}x{} image",
                cfg.outer_top, cfg.outer_right, cfg.outer_bottom, cfg.outer_left, width, height
            ),
        });
    }

    let active_w = (ax1_excl - ax0) as f64;
    let active_h = (ay1_excl - ay0) as f64;
    let cell_w = active_w / cfg.cols as f64;
    let cell_h = active_h / cfg.rows as f64;

    let mut tiles = Vec::with_capacity(cfg.cols * cfg.rows);
    if order == "right" {
        for row in 0..cfg.rows {
            for col in 0..cfg.cols {
                tiles.push((col, row));
            }
        }
    } else {
        for col in 0..cfg.cols {
            for row in 0..cfg.rows {
                tiles.push((col, row));
            }
        }
    }

    let mut boxes = Vec::with_capacity(tiles.len());
    for (col, row) in tiles {
        let raw_x0 = ax0 + (col as f64 * cell_w).floor() as usize;
        let raw_x1_excl = ax0 + ((col + 1) as f64 * cell_w).floor() as usize;
        let x0 = raw_x0.saturating_add(cfg.cell_padding).min(ax1_excl - 1);
        let x1 = raw_x1_excl
            .saturating_sub(cfg.cell_padding)
            .saturating_sub(1)
            .max(x0)
            .min(ax1_excl - 1);

        let raw_y0 = ay0 + (row as f64 * cell_h).floor() as usize;
        let raw_y1_excl = ay0 + ((row + 1) as f64 * cell_h).floor() as usize;
        let y0 = raw_y0.saturating_add(cfg.cell_padding).min(ay1_excl - 1);
        let y1 = raw_y1_excl
            .saturating_sub(cfg.cell_padding)
            .saturating_sub(1)
            .max(y0)
            .min(ay1_excl - 1);

        boxes.push((x0, y0, x1, y1));
    }
    Ok(boxes)
}

fn seed_reserved_filenames(output_dir: &Path) -> Result<HashSet<String>> {
    let mut reserved = HashSet::new();
    if output_dir.is_dir() {
        for entry in std::fs::read_dir(output_dir)? {
            let entry = entry?;
            if let Some(name) = entry.file_name().to_str() {
                reserved.insert(name.to_ascii_lowercase());
            }
        }
    }
    Ok(reserved)
}

fn allocate_sample_png_path(
    output_dir: &Path,
    reserved_lower: &mut HashSet<String>,
    base_name: &str,
    auto_seq_tag: Option<&str>,
) -> PathBuf {
    if let Some(tag) = auto_seq_tag {
        let safe = sanitize_file_stem(base_name);
        let mut seq = 1usize;
        loop {
            let fname = format!("{safe}_{tag}{seq:02}.png");
            let lower = fname.to_ascii_lowercase();
            let candidate = output_dir.join(&fname);
            if !reserved_lower.contains(&lower) && !candidate.exists() {
                reserved_lower.insert(lower);
                return candidate;
            }
            seq += 1;
        }
    } else {
        let first = format!("{base_name}.png");
        let first_lower = first.to_ascii_lowercase();
        let first_path = output_dir.join(&first);
        if !reserved_lower.contains(&first_lower) && !first_path.exists() {
            reserved_lower.insert(first_lower);
            return first_path;
        }
        let mut seq = 2usize;
        loop {
            let fname = format!("{base_name}_{seq:02}.png");
            let lower = fname.to_ascii_lowercase();
            let candidate = output_dir.join(&fname);
            if !reserved_lower.contains(&lower) && !candidate.exists() {
                reserved_lower.insert(lower);
                return candidate;
            }
            seq += 1;
        }
    }
}

fn run_parallel_groups<T, F>(groups: Vec<T>, parallel_threads: usize, f: F) -> Result<Vec<Vec<SavedSampleCropItem>>>
where
    T: Send,
    F: Fn(T) -> Result<Vec<SavedSampleCropItem>> + Sync + Send,
{
    if parallel_threads == 1 || groups.len() <= 1 {
        groups.into_iter().map(f).collect()
    } else if parallel_threads > 1 {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(parallel_threads)
            .build()
            .map_err(|e| LeAFtoolError::Analysis(format!("Failed to build thread pool: {e}")))?;
        pool.install(|| groups.into_par_iter().map(f).collect())
    } else {
        groups.into_par_iter().map(f).collect()
    }
}

/// 将自由框选的样本区域从全分辨率原图无损裁切导出为独立 PNG 样本图（多线程无竞态命名）
pub fn export_sample_crops(
    output_dir: &Path,
    regions: &[SampleCropSpec],
    parallel_threads: usize,
) -> Result<ExportSampleCropsResult> {
    if regions.is_empty() {
        return Err(LeAFtoolError::InvalidParameter {
            param: "regions".into(),
            message: "No sample crop regions provided to export".into(),
        });
    }

    std::fs::create_dir_all(output_dir)?;
    let mut reserved_lower = seed_reserved_filenames(output_dir)?;

    struct PlannedCrop {
        orig_idx: usize,
        spec: SampleCropSpec,
        out_path: PathBuf,
    }

    let mut grouped: BTreeMap<String, Vec<PlannedCrop>> = BTreeMap::new();
    for (orig_idx, spec) in regions.iter().enumerate() {
        if spec.x0 > spec.x1 || spec.y0 > spec.y1 {
            return Err(LeAFtoolError::InvalidParameter {
                param: "region".into(),
                message: format!(
                    "Invalid sample crop bounds ({}, {})..=({}, {}) for '{}'",
                    spec.x0, spec.y0, spec.x1, spec.y1, spec.id
                ),
            });
        }
        let src = Path::new(&spec.source_path);
        if !src.is_file() {
            return Err(LeAFtoolError::InvalidParameter {
                param: "source_path".into(),
                message: format!("Source image '{}' does not exist", spec.source_path),
            });
        }
        let custom_name = sanitize_sample_name(spec.sample_name.as_deref())?;
        let stem = src
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("sample");
        let out_path = match custom_name {
            Some(name) => allocate_sample_png_path(output_dir, &mut reserved_lower, &name, None),
            None => allocate_sample_png_path(output_dir, &mut reserved_lower, stem, Some("s")),
        };
        grouped
            .entry(spec.source_path.clone())
            .or_default()
            .push(PlannedCrop {
                orig_idx,
                spec: spec.clone(),
                out_path,
            });
    }

    let groups: Vec<(String, Vec<PlannedCrop>)> = grouped.into_iter().collect();
    let per_group = run_parallel_groups(groups, parallel_threads, |(src_path_str, items)| {
        let img = read_rgb_image(Path::new(&src_path_str))?;
        let mut results = Vec::with_capacity(items.len());
        for item in items {
            if item.spec.x1 >= img.width || item.spec.y1 >= img.height {
                return Err(LeAFtoolError::InvalidParameter {
                    param: "region".into(),
                    message: format!(
                        "Sample crop bounds ({}, {})..=({}, {}) exceed {}x{} for '{}'",
                        item.spec.x0,
                        item.spec.y0,
                        item.spec.x1,
                        item.spec.y1,
                        img.width,
                        img.height,
                        src_path_str
                    ),
                });
            }
            let sub = img.crop(item.spec.x0, item.spec.y0, item.spec.x1, item.spec.y1);
            write_rgb_image(&sub, &item.out_path)?;
            let file_name = item
                .out_path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("sample.png")
                .to_string();
            results.push(SavedSampleCropItem {
                id: format!("{}::{}", item.orig_idx, item.spec.id),
                source_path: src_path_str.clone(),
                saved_path: item.out_path.to_string_lossy().into_owned(),
                file_name,
                width: sub.width,
                height: sub.height,
            });
        }
        Ok(results)
    })?;

    let mut ordered: Vec<(usize, SavedSampleCropItem)> = Vec::with_capacity(regions.len());
    for batch in per_group {
        for mut item in batch {
            if let Some((idx_str, real_id)) = item.id.split_once("::") {
                let idx = idx_str.parse::<usize>().unwrap_or(0);
                item.id = real_id.to_string();
                ordered.push((idx, item));
            }
        }
    }
    ordered.sort_by_key(|(idx, _)| *idx);
    let saved: Vec<SavedSampleCropItem> = ordered.into_iter().map(|(_, item)| item).collect();
    let total_images_in_dir = list_image_files(output_dir)?.len();

    Ok(ExportSampleCropsResult {
        output_dir: output_dir.to_string_lossy().into_owned(),
        saved,
        total_images_in_dir,
    })
}

/// 按整图外裁边 + 规则网格参数批量拆分多张原图为无损 PNG 样本图
pub fn export_grid_samples(
    source_paths: &[PathBuf],
    output_dir: &Path,
    cfg: &GridExtractConfig,
    parallel_threads: usize,
) -> Result<ExportSampleCropsResult> {
    if source_paths.is_empty() {
        return Err(LeAFtoolError::InvalidParameter {
            param: "source_paths".into(),
            message: "No source images provided for grid split".into(),
        });
    }
    if cfg.cols == 0 || cfg.rows == 0 {
        return Err(LeAFtoolError::InvalidParameter {
            param: "grid".into(),
            message: "cols and rows must be >= 1".into(),
        });
    }
    for p in source_paths {
        if !p.is_file() {
            return Err(LeAFtoolError::InvalidParameter {
                param: "source_paths".into(),
                message: format!("Source image '{}' does not exist", p.display()),
            });
        }
    }

    std::fs::create_dir_all(output_dir)?;
    let mut reserved_lower = seed_reserved_filenames(output_dir)?;
    let tiles_per_image = cfg.cols * cfg.rows;

    struct PlannedGridImage {
        src_path: PathBuf,
        out_paths: Vec<PathBuf>,
    }

    let mut plans = Vec::with_capacity(source_paths.len());
    for p in source_paths {
        let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("scan");
        let mut out_paths = Vec::with_capacity(tiles_per_image);
        for _ in 0..tiles_per_image {
            out_paths.push(allocate_sample_png_path(
                output_dir,
                &mut reserved_lower,
                stem,
                Some("g"),
            ));
        }
        plans.push(PlannedGridImage {
            src_path: p.clone(),
            out_paths,
        });
    }

    let cfg_clone = cfg.clone();
    let per_image = run_parallel_groups(plans, parallel_threads, move |plan| {
        let img = read_rgb_image(&plan.src_path)?;
        let boxes = compute_grid_boxes(img.width, img.height, &cfg_clone)?;
        let src_str = plan.src_path.to_string_lossy().into_owned();
        let mut results = Vec::with_capacity(boxes.len());
        for (idx, ((x0, y0, x1, y1), out_path)) in
            boxes.into_iter().zip(plan.out_paths.into_iter()).enumerate()
        {
            let sub = img.crop(x0, y0, x1, y1);
            write_rgb_image(&sub, &out_path)?;
            let file_name = out_path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("sample.png")
                .to_string();
            results.push(SavedSampleCropItem {
                id: format!("grid_{}", idx + 1),
                source_path: src_str.clone(),
                saved_path: out_path.to_string_lossy().into_owned(),
                file_name,
                width: sub.width,
                height: sub.height,
            });
        }
        Ok(results)
    })?;

    let saved: Vec<SavedSampleCropItem> = per_image.into_iter().flatten().collect();
    let total_images_in_dir = list_image_files(output_dir)?.len();

    Ok(ExportSampleCropsResult {
        output_dir: output_dir.to_string_lossy().into_owned(),
        saved,
        total_images_in_dir,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::classifier::ClassifierMethod;
    use crate::color::{ColorModel, PixelTransform};
    use crate::pipeline::{train_folder, TrainingConfig};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_test_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/test_tmp")
            .join(format!("crop_{tag}_{}_{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("create test_tmp dir");
        dir
    }

    #[test]
    fn test_export_crops_and_train_end_to_end() {
        let sample = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/exemple/samples/IMG_5583.jpg");
        assert!(sample.is_file(), "fixture sample missing: {}", sample.display());

        let preview = load_source_image_preview(&sample).expect("load preview");
        assert!(preview.width > 100 && preview.height > 100);
        assert!(!preview.preview_jpeg_bytes.is_empty());

        let cx = preview.width / 2;
        let cy = preview.height / 2;
        let out_dir = make_test_dir("e2e");
        let regions = vec![
            CropRegionSpec {
                id: "r1".into(),
                source_path: sample.to_string_lossy().into_owned(),
                class: SuperClass::Background,
                subclass: None,
                x0: 5,
                y0: 5,
                x1: 24,
                y1: 24,
            },
            CropRegionSpec {
                id: "r2".into(),
                source_path: sample.to_string_lossy().into_owned(),
                class: SuperClass::Limb,
                subclass: None,
                x0: cx.saturating_sub(40),
                y0: cy.saturating_sub(20),
                x1: cx.saturating_sub(16),
                y1: cy.saturating_sub(1),
            },
            CropRegionSpec {
                id: "r3".into(),
                source_path: sample.to_string_lossy().into_owned(),
                class: SuperClass::Lesion,
                subclass: Some("lesion1".into()),
                x0: cx + 10,
                y0: cy + 10,
                x1: cx + 24,
                y1: cy + 24,
            },
        ];

        let res1 = export_training_crops(&out_dir, &regions).expect("first export");
        assert_eq!(res1.saved.len(), 3);
        assert_eq!(res1.saved[0].width, 20);
        assert_eq!(res1.saved[0].height, 20);
        assert_eq!(res1.saved[0].pixels, 400);
        assert_eq!(res1.saved[1].width, 25);
        assert_eq!(res1.saved[1].height, 20);
        assert_eq!(res1.saved[2].width, 15);
        assert_eq!(res1.saved[2].height, 15);
        assert!(res1.folder_preview.valid);

        // 回读首张 PNG，验证与原图裁切尺寸与像素完全一致
        let orig = read_rgb_image(&sample).expect("read orig");
        let expected_sub = orig.crop(5, 5, 24, 24);
        let saved_img = read_rgb_image(Path::new(&res1.saved[0].saved_path)).expect("read saved");
        assert_eq!(saved_img.width, expected_sub.width);
        assert_eq!(saved_img.height, expected_sub.height);
        for i in 0..expected_sub.len() {
            assert!((saved_img.r[i] - expected_sub.r[i]).abs() < 1e-6);
            assert!((saved_img.g[i] - expected_sub.g[i]).abs() < 1e-6);
            assert!((saved_img.b[i] - expected_sub.b[i]).abs() < 1e-6);
        }

        // 第二次导出同名区域不得覆盖已有文件，自动递增编号
        let res2 = export_training_crops(&out_dir, &regions[..1]).expect("second export");
        assert_ne!(res2.saved[0].saved_path, res1.saved[0].saved_path);
        assert!(res2.saved[0].saved_path.ends_with("_0002.png"));

        // 导出的目录可直接进入 train_folder 完成模型训练
        let train_res = train_folder(&TrainingConfig {
            path_training: out_dir.clone(),
            method: ClassifierMethod::Lda,
            colormodel: ColorModel::Rgb,
            transform: PixelTransform::None,
            model_out: None,
            seed: Some(42),
            parallel_threads: 2,
        })
        .expect("train_folder should succeed on cropped dataset");
        assert!(train_res.model_path.is_file());
        assert_eq!(train_res.groups.len(), 3);
    }

    #[test]
    fn test_subclass_hierarchy_and_sanitization_guards() {
        let sample = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/exemple/samples/IMG_5583.jpg");
        let out_dir = make_test_dir("guard");

        // 路径穿越被拒绝
        let bad_sub = vec![CropRegionSpec {
            id: "bad".into(),
            source_path: sample.to_string_lossy().into_owned(),
            class: SuperClass::Lesion,
            subclass: Some("../escape".into()),
            x0: 0,
            y0: 0,
            x1: 9,
            y1: 9,
        }];
        assert!(export_training_crops(&out_dir, &bad_sub).is_err());

        // 先写入根目录图片，再尝试同一类写子类目录 -> 应拒绝
        let root_crop = vec![CropRegionSpec {
            id: "root1".into(),
            source_path: sample.to_string_lossy().into_owned(),
            class: SuperClass::Lesion,
            subclass: None,
            x0: 0,
            y0: 0,
            x1: 9,
            y1: 9,
        }];
        export_training_crops(&out_dir, &root_crop).expect("root crop ok");

        let sub_crop = vec![CropRegionSpec {
            id: "sub1".into(),
            source_path: sample.to_string_lossy().into_owned(),
            class: SuperClass::Lesion,
            subclass: Some("lesion1".into()),
            x0: 10,
            y0: 10,
            x1: 19,
            y1: 19,
        }];
        assert!(export_training_crops(&out_dir, &sub_crop).is_err());
    }

    #[test]
    fn test_export_sample_crops_lossless_and_collision_free() {
        let sample = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/exemple/samples/IMG_5583.jpg");
        let out_dir = make_test_dir("sample_crops");

        let regions = vec![
            SampleCropSpec {
                id: "s1".into(),
                source_path: sample.to_string_lossy().into_owned(),
                sample_name: Some("leaf_A".into()),
                x0: 10,
                y0: 15,
                x1: 59,
                y1: 74,
            },
            SampleCropSpec {
                id: "s2".into(),
                source_path: sample.to_string_lossy().into_owned(),
                sample_name: None,
                x0: 20,
                y0: 25,
                x1: 49,
                y1: 64,
            },
        ];

        let res1 = export_sample_crops(&out_dir, &regions, 2).expect("first sample export");
        assert_eq!(res1.saved.len(), 2);
        assert_eq!(res1.saved[0].file_name, "leaf_A.png");
        assert_eq!(res1.saved[0].width, 50);
        assert_eq!(res1.saved[0].height, 60);
        assert_eq!(res1.saved[1].file_name, "IMG_5583_s01.png");
        assert_eq!(res1.total_images_in_dir, 2);

        // 回读验证无损像素一致
        let orig = read_rgb_image(&sample).expect("read orig");
        let expected = orig.crop(10, 15, 59, 74);
        let saved_img = read_rgb_image(Path::new(&res1.saved[0].saved_path)).expect("read saved");
        assert_eq!(saved_img.width, expected.width);
        assert_eq!(saved_img.height, expected.height);
        for i in 0..expected.len() {
            assert!((saved_img.r[i] - expected.r[i]).abs() < 1e-6);
            assert!((saved_img.g[i] - expected.g[i]).abs() < 1e-6);
            assert!((saved_img.b[i] - expected.b[i]).abs() < 1e-6);
        }

        // 重复导出同名样本不得覆盖已有文件
        let res2 = export_sample_crops(&out_dir, &regions[..1], 1).expect("second sample export");
        assert_eq!(res2.saved[0].file_name, "leaf_A_02.png");
        assert_eq!(res2.total_images_in_dir, 3);
    }

    #[test]
    fn test_export_grid_samples_outer_margins_and_order() {
        let sample = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/exemple/samples/IMG_5583.jpg");
        let orig = read_rgb_image(&sample).expect("read orig");

        let cfg_bottom = GridExtractConfig {
            cols: 2,
            rows: 2,
            outer_top: 20,
            outer_right: 30,
            outer_bottom: 40,
            outer_left: 10,
            cell_padding: 5,
            num_order: "bottom".into(),
        };
        let boxes_bottom = compute_grid_boxes(orig.width, orig.height, &cfg_bottom).expect("bottom");
        assert_eq!(boxes_bottom.len(), 4);
        // bottom 顺序：第 2 格应与第 1 格同列 (col=0, row=1)，第 3 格在右列 (col=1, row=0)
        assert_eq!(boxes_bottom[0].0, boxes_bottom[1].0);
        assert!(boxes_bottom[1].1 > boxes_bottom[0].3);
        assert!(boxes_bottom[2].0 > boxes_bottom[0].2);

        let cfg_right = GridExtractConfig {
            num_order: "right".into(),
            ..cfg_bottom.clone()
        };
        let boxes_right = compute_grid_boxes(orig.width, orig.height, &cfg_right).expect("right");
        // right 顺序：第 2 格与第 1 格同行 (col=1, row=0)
        assert_eq!(boxes_right[0].1, boxes_right[1].1);
        assert!(boxes_right[1].0 > boxes_right[0].2);

        let out_dir = make_test_dir("grid_samples");
        let res = export_grid_samples(&[sample.clone()], &out_dir, &cfg_bottom, 2)
            .expect("grid export");
        assert_eq!(res.saved.len(), 4);
        assert_eq!(res.total_images_in_dir, 4);

        let (x0, y0, x1, y1) = boxes_bottom[0];
        let expected0 = orig.crop(x0, y0, x1, y1);
        let saved0 = read_rgb_image(Path::new(&res.saved[0].saved_path)).expect("read tile 0");
        assert_eq!(saved0.width, expected0.width);
        assert_eq!(saved0.height, expected0.height);
    }

    #[test]
    fn test_export_grid_samples_rejects_excessive_margins() {
        let cfg = GridExtractConfig {
            cols: 2,
            rows: 2,
            outer_top: 0,
            outer_right: 50,
            outer_bottom: 0,
            outer_left: 60,
            cell_padding: 0,
            num_order: "bottom".into(),
        };
        assert!(compute_grid_boxes(100, 100, &cfg).is_err());
    }
}
