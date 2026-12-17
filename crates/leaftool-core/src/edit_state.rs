use crate::classifier::SuperClass;
use crate::color::RgbaColor;
use crate::error::{LeAFtoolError, Result};
use crate::image_io::{list_image_files, read_rgb_image, write_jpeg_quality, RgbImageF64};
use crate::pipeline::{write_all_lesions_tsv, write_merge_tsv, LeafSummaryRow, LesionRow};
use crate::render::{composite_side_by_side, paint_objects};
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::io::{Cursor, Read, Write};
use std::path::Path;

/// 开放的交互编辑会话元数据（替代原版 .<sample>.RData，供 Canvas 编辑页瞬时加载）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditSessionMeta {
    pub schema_version: u32,
    pub sample_name: String,
    #[serde(default)]
    pub original_image_path: String,
    pub image_width: usize,
    pub image_height: usize,
    pub out_position: String,
    #[serde(default)]
    pub px_per_cm: Option<f64>,
    pub leaf_mask_file: String,
    pub leaves: Vec<EditLeafMaskMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditLeafMaskMeta {
    pub leaf_number: usize,
    pub leaf_surface: usize,
    /// 0-based inclusive bounding box in full image coordinates
    pub x_min: usize,
    pub x_max: usize,
    pub y_min: usize,
    pub y_max: usize,
    pub mask_width: usize,
    pub mask_height: usize,
    pub lesion_mask_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubclassPreview {
    pub class: SuperClass,
    pub subclass: String,
    pub image_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrainingFolderPreview {
    pub valid: bool,
    pub has_background: bool,
    pub has_limb: bool,
    pub has_lesion: bool,
    pub subclasses: Vec<SubclassPreview>,
    pub total_images: usize,
}

/// 预检训练目录结构（返回子类及图片数）
pub fn inspect_training_folder(path: &Path) -> Result<TrainingFolderPreview> {
    let has_background = path.join("background").is_dir();
    let has_limb = path.join("limb").is_dir();
    let has_lesion = path.join("lesion").is_dir();
    let mut subclasses = Vec::new();
    let mut total_images = 0usize;

    for (name, super_cls, exists) in [
        ("background", SuperClass::Background, has_background),
        ("limb", SuperClass::Limb, has_limb),
        ("lesion", SuperClass::Lesion, has_lesion),
    ] {
        if !exists {
            continue;
        }
        let sub_root = path.join(name);
        let mut subdirs = Vec::new();
        for entry in std::fs::read_dir(&sub_root)? {
            let entry = entry?;
            let p = entry.path();
            if p.is_dir() {
                if let Some(sub) = p.file_name().and_then(|s| s.to_str()) {
                    if !sub.starts_with('.') {
                        subdirs.push(format!("{name}/{sub}"));
                    }
                }
            }
        }
        subdirs.sort();
        let groups = if subdirs.is_empty() {
            vec![name.to_string()]
        } else {
            subdirs
        };
        for g in groups {
            let count = list_image_files(&path.join(&g))?.len();
            total_images += count;
            subclasses.push(SubclassPreview {
                class: super_cls,
                subclass: g,
                image_count: count,
            });
        }
    }

    let valid = has_background
        && has_limb
        && has_lesion
        && !subclasses.is_empty()
        && subclasses.iter().all(|s| s.image_count > 0);

    Ok(TrainingFolderPreview {
        valid,
        has_background,
        has_limb,
        has_lesion,
        subclasses,
        total_images,
    })
}

/// 将 u32 标签数组按小端序 zlib 压缩写入磁盘（无损、极小体积、毫秒级解码）
pub fn write_compressed_labels(path: &Path, labels: &[u32]) -> Result<()> {
    let mut raw = Vec::with_capacity(labels.len() * 4);
    for &v in labels {
        raw.extend_from_slice(&v.to_le_bytes());
    }
    let file = std::fs::File::create(path)?;
    let mut enc = ZlibEncoder::new(file, Compression::fast());
    enc.write_all(&raw)?;
    enc.finish()?;
    Ok(())
}

pub fn read_compressed_labels(path: &Path) -> Result<Vec<u32>> {
    let file = std::fs::File::open(path)?;
    let mut dec = ZlibDecoder::new(file);
    let mut raw = Vec::new();
    dec.read_to_end(&mut raw)?;
    let mut out = Vec::with_capacity(raw.len() / 4);
    for chunk in raw.chunks_exact(4) {
        out.push(u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    Ok(out)
}

/// 列出结果目录中可编辑的样本名（包含 `.<stem>.leaftool-edit.json`）
pub fn list_edit_samples(result_dir: &Path) -> Result<Vec<String>> {
    if !result_dir.is_dir() {
        return Err(LeAFtoolError::Analysis(format!(
            "Result directory '{}' does not exist",
            result_dir.display()
        )));
    }
    let mut samples = Vec::new();
    for entry in std::fs::read_dir(result_dir)? {
        let entry = entry?;
        if let Some(name) = entry.file_name().to_str() {
            if let Some(rest) = name.strip_prefix('.') {
                if let Some(stem) = rest.strip_suffix(".leaftool-edit.json") {
                    samples.push(stem.to_string());
                }
            }
        }
    }
    samples.sort();
    Ok(samples)
}

#[derive(Debug, Clone)]
pub struct LoadedLeafMask {
    pub meta: EditLeafMaskMeta,
    pub labels: Vec<u32>,
}

#[derive(Debug, Clone)]
pub struct LoadedEditSample {
    pub meta: EditSessionMeta,
    pub original_jpeg_bytes: Vec<u8>,
    pub leaf_mask: Vec<u32>,
    pub leaves: Vec<LoadedLeafMask>,
    pub all_lesions: Vec<LesionRow>,
    pub leaf_summary: Vec<LeafSummaryRow>,
    pub batch_resume: Vec<LeafSummaryRow>,
}

fn load_original_rgb(result_dir: &Path, meta: &EditSessionMeta) -> Result<RgbImageF64> {
    if !meta.original_image_path.is_empty() {
        let orig = Path::new(&meta.original_image_path);
        if orig.is_file() {
            return read_rgb_image(orig);
        }
    }
    // 回退：从 <sample>_both.jpeg 截取原图半幅
    let both_path = result_dir.join(format!("{}_both.jpeg", meta.sample_name));
    let both = read_rgb_image(&both_path)?;
    Ok(both.crop(0, 0, meta.image_width - 1, meta.image_height - 1))
}

fn encode_jpeg_bytes(img: &RgbImageF64, quality: u8) -> Result<Vec<u8>> {
    let rgb = img.to_rgb8();
    let mut buf = Vec::new();
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(Cursor::new(&mut buf), quality);
    encoder.encode(
        rgb.as_raw(),
        img.width as u32,
        img.height as u32,
        image::ExtendedColorType::Rgb8,
    )?;
    Ok(buf)
}

pub fn read_all_lesions_tsv(path: &Path) -> Result<Vec<LesionRow>> {
    let text = std::fs::read_to_string(path)?;
    let mut rows = Vec::new();
    for line in text.lines().skip(1) {
        if line.trim().is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 16 {
            continue;
        }
        rows.push(LesionRow {
            image: cols[0].to_string(),
            leaf_number: cols[1].parse().unwrap_or(0),
            leaf_surface: cols[2].parse().unwrap_or(0),
            lesion_status: cols[3].to_string(),
            lesion_number: cols[4].parse().unwrap_or(0),
            lesion_surface: cols[5].parse().unwrap_or(0),
            lesion_perimeter: cols[6].parse().unwrap_or(0),
            lesion_radius_mean: cols[7].parse().unwrap_or(0.0),
            lesion_radius_sd: cols[8].parse().unwrap_or(0.0),
            lesion_radius_min: cols[9].parse().unwrap_or(0.0),
            lesion_radius_max: cols[10].parse().unwrap_or(0.0),
            m_cx: cols[11].parse().unwrap_or(0.0),
            m_cy: cols[12].parse().unwrap_or(0.0),
            m_majoraxis: cols[13].parse().unwrap_or(0.0),
            m_eccentricity: cols[14].parse().unwrap_or(0.0),
            m_theta: cols[15].parse().unwrap_or(0.0),
        });
    }
    Ok(rows)
}

pub fn read_merge_tsv(path: &Path) -> Result<Vec<LeafSummaryRow>> {
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let text = std::fs::read_to_string(path)?;
    let mut rows = Vec::new();
    for line in text.lines().skip(1) {
        if line.trim().is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 6 {
            continue;
        }
        rows.push(LeafSummaryRow {
            image: cols[0].to_string(),
            leaf_number: cols[1].parse().unwrap_or(0),
            leaf_surface: cols[2].parse().unwrap_or(0),
            lesion_nb: cols[3].parse().unwrap_or(0),
            lesion_surface: cols[4].parse().unwrap_or(0),
            pourcent_lesions: cols[5].parse().unwrap_or(0.0),
        });
    }
    Ok(rows)
}

/// 加载单个样本的完整交互编辑数据（原图 + 叶片/病斑掩膜 + 全部表格）
pub fn load_edit_sample(result_dir: &Path, sample_name: &str) -> Result<LoadedEditSample> {
    let meta_path = result_dir.join(format!(".{sample_name}.leaftool-edit.json"));
    let meta: EditSessionMeta = serde_json::from_str(&std::fs::read_to_string(&meta_path)?)?;
    let edit_dir = result_dir.join(format!(".{sample_name}_edit"));

    let leaf_mask = read_compressed_labels(&edit_dir.join(&meta.leaf_mask_file))?;
    let mut leaves = Vec::with_capacity(meta.leaves.len());
    for lm in &meta.leaves {
        let labels = read_compressed_labels(&edit_dir.join(&lm.lesion_mask_file))?;
        leaves.push(LoadedLeafMask {
            meta: lm.clone(),
            labels,
        });
    }

    let orig_img = load_original_rgb(result_dir, &meta)?;
    let original_jpeg_bytes = encode_jpeg_bytes(&orig_img, 92)?;

    let all_lesions = read_all_lesions_tsv(&result_dir.join(format!("{sample_name}_All_lesions.csv")))?;
    let leaf_summary = read_merge_tsv(&result_dir.join(format!("{sample_name}_Merge_lesions.csv")))?;
    let batch_resume = read_merge_tsv(&result_dir.join("merge_ResumeCount.csv"))?;

    Ok(LoadedEditSample {
        meta,
        original_jpeg_bytes,
        leaf_mask,
        leaves,
        all_lesions,
        leaf_summary,
        batch_resume,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveEditRequest {
    pub sample_name: String,
    pub lesion_rows: Vec<LesionRow>,
    pub lesion_color_border: String,
    pub lesion_color_bodies: String,
    pub leaf_color_border: String,
    pub leaf_color_bodies: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveEditResponse {
    pub leaf_summary: Vec<LeafSummaryRow>,
    pub batch_resume: Vec<LeafSummaryRow>,
}

/// 汇总单张图每片叶的保留病斑统计
pub fn summarize_lesions_by_leaf(rows: &[LesionRow]) -> Vec<LeafSummaryRow> {
    // 先记录每片叶子的 (image, leaf_surface)
    let mut leaves: BTreeMap<usize, (String, usize, usize, usize)> = BTreeMap::new();
    for r in rows {
        let entry = leaves
            .entry(r.leaf_number)
            .or_insert_with(|| (r.image.clone(), r.leaf_surface, 0, 0));
        if r.lesion_status != "remove" && r.lesion_surface > 0 {
            entry.2 += 1;
            entry.3 += r.lesion_surface;
        }
    }
    leaves
        .into_iter()
        .map(|(leaf_number, (image, leaf_surface, lesion_nb, lesion_surface))| {
            let pct = if leaf_surface > 0 {
                (lesion_surface as f64 / leaf_surface as f64) * 100.0
            } else {
                0.0
            };
            LeafSummaryRow {
                image,
                leaf_number,
                leaf_surface,
                lesion_nb,
                lesion_surface,
                pourcent_lesions: pct,
            }
        })
        .collect()
}

/// 保存人工校正后的病斑状态，重算单图与批处理汇总 TSV 并更新标注图
pub fn save_edit_sample(result_dir: &Path, req: &SaveEditRequest) -> Result<SaveEditResponse> {
    let sample = &req.sample_name;
    let meta_path = result_dir.join(format!(".{sample}.leaftool-edit.json"));
    let meta: EditSessionMeta = serde_json::from_str(&std::fs::read_to_string(&meta_path)?)?;
    let edit_dir = result_dir.join(format!(".{sample}_edit"));

    let lesion_border_col = RgbaColor::parse(&req.lesion_color_border)?;
    let lesion_bodies_col = RgbaColor::parse(&req.lesion_color_bodies)?;
    let leaf_border_col = RgbaColor::parse(&req.leaf_color_border)?;
    let leaf_bodies_col = RgbaColor::parse(&req.leaf_color_bodies)?;

    // 1. 写回 <sample>_All_lesions.csv
    write_all_lesions_tsv(
        &result_dir.join(format!("{sample}_All_lesions.csv")),
        &req.lesion_rows,
        meta.px_per_cm,
    )?;

    // 2. 重算并写回 <sample>_Merge_lesions.csv
    let leaf_summary = summarize_lesions_by_leaf(&req.lesion_rows);
    write_merge_tsv(
        &result_dir.join(format!("{sample}_Merge_lesions.csv")),
        &leaf_summary,
        meta.px_per_cm,
    )?;

    // 3. 重新合并目录下全部 *_Merge_lesions.csv -> merge_ResumeCount.csv
    let mut merge_files = Vec::new();
    for entry in std::fs::read_dir(result_dir)? {
        let entry = entry?;
        let path = entry.path();
        if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
            if name.ends_with("_Merge_lesions.csv") {
                merge_files.push(path);
            }
        }
    }
    merge_files.sort();
    let mut batch_resume = Vec::new();
    for mf in merge_files {
        batch_resume.extend(read_merge_tsv(&mf)?);
    }
    write_merge_tsv(
        &result_dir.join("merge_ResumeCount.csv"),
        &batch_resume,
        meta.px_per_cm,
    )?;

    // 4. 重绘 <sample>_lesion.jpeg 与 <sample>_both.jpeg
    let orig_img = load_original_rgb(result_dir, &meta)?;
    let leaf_mask = read_compressed_labels(&edit_dir.join(&meta.leaf_mask_file))?;
    let mut annotated = paint_objects(
        &orig_img,
        &leaf_mask,
        meta.image_width,
        meta.image_height,
        leaf_border_col,
        leaf_bodies_col,
        true,
    );

    let removed_border = RgbaColor {
        r: 1.0,
        g: 0.0,
        b: 0.0,
        a: 0.3,
    };
    let transparent = RgbaColor {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 0.0,
    };

    for lm in &meta.leaves {
        let full_mask = read_compressed_labels(&edit_dir.join(&lm.lesion_mask_file))?;
        let keep_set: HashSet<u32> = req
            .lesion_rows
            .iter()
            .filter(|r| r.leaf_number == lm.leaf_number && r.lesion_status == "keep")
            .map(|r| r.lesion_number)
            .collect();
        let remove_set: HashSet<u32> = req
            .lesion_rows
            .iter()
            .filter(|r| r.leaf_number == lm.leaf_number && r.lesion_status == "remove")
            .map(|r| r.lesion_number)
            .collect();

        let keep_mask: Vec<u32> = full_mask
            .iter()
            .map(|&v| if keep_set.contains(&v) { v } else { 0 })
            .collect();
        let remove_mask: Vec<u32> = full_mask
            .iter()
            .map(|&v| if remove_set.contains(&v) { v } else { 0 })
            .collect();

        let sub = annotated.crop(lm.x_min, lm.y_min, lm.x_max, lm.y_max);
        let sub = paint_objects(
            &sub,
            &keep_mask,
            lm.mask_width,
            lm.mask_height,
            lesion_border_col,
            lesion_bodies_col,
            true,
        );
        let sub = paint_objects(
            &sub,
            &remove_mask,
            lm.mask_width,
            lm.mask_height,
            removed_border,
            transparent,
            true,
        );
        for dy in 0..lm.mask_height {
            let sy = lm.y_min + dy;
            let dst_off = sy * meta.image_width + lm.x_min;
            let src_off = dy * lm.mask_width;
            annotated.r[dst_off..dst_off + lm.mask_width]
                .copy_from_slice(&sub.r[src_off..src_off + lm.mask_width]);
            annotated.g[dst_off..dst_off + lm.mask_width]
                .copy_from_slice(&sub.g[src_off..src_off + lm.mask_width]);
            annotated.b[dst_off..dst_off + lm.mask_width]
                .copy_from_slice(&sub.b[src_off..src_off + lm.mask_width]);
        }
    }

    write_jpeg_quality(
        &annotated,
        &result_dir.join(format!("{sample}_lesion.jpeg")),
        92,
    )?;
    let both = composite_side_by_side(&orig_img, &annotated, &meta.out_position);
    write_jpeg_quality(
        &both,
        &result_dir.join(format!("{sample}_both.jpeg")),
        92,
    )?;

    Ok(SaveEditResponse {
        leaf_summary,
        batch_resume,
    })
}
