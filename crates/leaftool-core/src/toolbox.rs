use crate::error::{LeAFtoolError, Result};
use crate::image_io::{list_image_files, read_rgb_image, write_rgb_image, RgbImageF64};
use rayon::prelude::*;
use std::path::{Path, PathBuf};

/// 双线性缩放（与 `EBImage::resize(img, w = dim[1]/factor)` 保持比例与尺寸一致）
pub fn resize_bilinear(img: &RgbImageF64, new_w: usize, new_h: usize) -> RgbImageF64 {
    let mut out = RgbImageF64::new(new_w, new_h);
    let sw = img.width as f64;
    let sh = img.height as f64;
    let dw = new_w as f64;
    let dh = new_h as f64;

    for y in 0..new_h {
        let src_y = ((y as f64 + 0.5) * sh / dh - 0.5).clamp(0.0, sh - 1.0);
        let y0 = src_y.floor() as usize;
        let y1 = (y0 + 1).min(img.height - 1);
        let fy = src_y - y0 as f64;

        for x in 0..new_w {
            let src_x = ((x as f64 + 0.5) * sw / dw - 0.5).clamp(0.0, sw - 1.0);
            let x0 = src_x.floor() as usize;
            let x1 = (x0 + 1).min(img.width - 1);
            let fx = src_x - x0 as f64;

            let i00 = x0 + y0 * img.width;
            let i10 = x1 + y0 * img.width;
            let i01 = x0 + y1 * img.width;
            let i11 = x1 + y1 * img.width;

            let w00 = (1.0 - fx) * (1.0 - fy);
            let w10 = fx * (1.0 - fy);
            let w01 = (1.0 - fx) * fy;
            let w11 = fx * fy;

            let dst = x + y * new_w;
            out.r[dst] = img.r[i00] * w00 + img.r[i10] * w10 + img.r[i01] * w01 + img.r[i11] * w11;
            out.g[dst] = img.g[i00] * w00 + img.g[i10] * w10 + img.g[i01] * w01 + img.g[i11] * w11;
            out.b[dst] = img.b[i00] * w00 + img.b[i10] * w10 + img.b[i01] * w01 + img.b[i11] * w11;
        }
    }
    out
}

/// 批量按比例缩小目录内所有图像（与 `R/toolbox.R::resizeImageDirectory` 一致）
pub fn resize_image_directory(path: &Path, factor: f64) -> Result<PathBuf> {
    resize_image_directory_with_threads(path, factor, 0)
}

/// 支持自定义并发线程数的批量缩放（0 表示使用默认并行度，1 为单线程）
pub fn resize_image_directory_with_threads(
    path: &Path,
    factor: f64,
    parallel_threads: usize,
) -> Result<PathBuf> {
    if !path.is_dir() {
        return Err(LeAFtoolError::InvalidParameter {
            param: "path".into(),
            message: format!("Directory '{}' not found", path.display()),
        });
    }
    if !factor.is_finite() || factor <= 0.0 {
        return Err(LeAFtoolError::InvalidParameter {
            param: "factor".into(),
            message: format!("Invalid resize factor: {factor}"),
        });
    }
    let factor_str = format!("_{}", factor.to_string().replace('.', "_"));
    let new_path = PathBuf::from(format!("{}{}", path.display(), factor_str));
    std::fs::create_dir_all(&new_path)?;

    let files = list_image_files(path)?;
    let work = |file: &PathBuf| -> Result<()> {
        let img = read_rgb_image(file)?;
        let new_w = ((img.width as f64) / factor).round().max(1.0) as usize;
        let new_h = ((img.height as f64) * (new_w as f64) / (img.width as f64))
            .round()
            .max(1.0) as usize;
        let resized = resize_bilinear(&img, new_w, new_h);

        let stem = file.file_stem().and_then(|s| s.to_str()).unwrap_or("image");
        let ext = file.extension().and_then(|s| s.to_str()).unwrap_or("jpg");
        let out_file = new_path.join(format!("{stem}{factor_str}.{ext}"));
        write_rgb_image(&resized, &out_file)
    };

    if parallel_threads == 1 {
        files.iter().try_for_each(work)?;
    } else if parallel_threads > 1 {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(parallel_threads)
            .build()
            .map_err(|e| LeAFtoolError::Analysis(format!("Failed to build thread pool: {e}")))?;
        pool.install(|| files.par_iter().try_for_each(work))?;
    } else {
        files.par_iter().try_for_each(work)?;
    }

    Ok(new_path)
}

#[derive(Debug, Clone)]
pub struct SplitConfig {
    pub split_vertical: usize,
    pub split_horizontal: usize,
    pub margin_top: usize,
    pub margin_right: usize,
    pub margin_bottom: usize,
    pub margin_left: usize,
    /// `"right"` 或 `"bottum"` / `"bottom"`
    pub num_order: String,
}

/// 批量按网格切分目录内所有图像（与 `R/toolbox.R::splitImages` 一致）
pub fn split_images(path: &Path, cfg: &SplitConfig) -> Result<PathBuf> {
    split_images_with_threads(path, cfg, 0)
}

/// 支持自定义并发线程数的批量切分（0 表示使用默认并行度，1 为单线程）
pub fn split_images_with_threads(
    path: &Path,
    cfg: &SplitConfig,
    parallel_threads: usize,
) -> Result<PathBuf> {
    if !path.is_dir() {
        return Err(LeAFtoolError::InvalidParameter {
            param: "path".into(),
            message: format!("Directory '{}' not found", path.display()),
        });
    }
    if cfg.split_vertical == 0 || cfg.split_horizontal == 0 {
        return Err(LeAFtoolError::InvalidParameter {
            param: "split".into(),
            message: "split_vertical and split_horizontal must be >= 1".into(),
        });
    }
    let order = cfg.num_order.to_ascii_lowercase();
    if !matches!(order.as_str(), "right" | "bottum" | "bottom") {
        return Err(LeAFtoolError::InvalidParameter {
            param: "num_order".into(),
            message: format!("'{order}' is not valid; use 'right' or 'bottum'"),
        });
    }

    let base_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("images");
    let new_path = path.join(format!("{base_name}_split"));
    std::fs::create_dir_all(&new_path)?;

    let files = list_image_files(path)?;
    let work = |file: &PathBuf| -> Result<()> {
        let img = read_rgb_image(file)?;
        let stem = file.file_stem().and_then(|s| s.to_str()).unwrap_or("image");
        let ext = file.extension().and_then(|s| s.to_str()).unwrap_or("jpg");

        let part_w = img.width as f64 / cfg.split_vertical as f64;
        let part_h = img.height as f64 / cfg.split_horizontal as f64;

        let mut tiles: Vec<(usize, usize)> = Vec::new();
        if order == "right" {
            for row in 0..cfg.split_horizontal {
                for col in 0..cfg.split_vertical {
                    tiles.push((col, row));
                }
            }
        } else {
            for col in 0..cfg.split_vertical {
                for row in 0..cfg.split_horizontal {
                    tiles.push((col, row));
                }
            }
        }

        for (idx, (col, row)) in tiles.into_iter().enumerate() {
            let count = idx + 1;
            let x0 = ((col as f64 * part_w).floor() as usize)
                .saturating_add(cfg.margin_left)
                .min(img.width - 1);
            let x1 = ((((col + 1) as f64 * part_w).floor() as usize)
                .saturating_sub(cfg.margin_right)
                .saturating_sub(1))
            .max(x0)
            .min(img.width - 1);
            let y0 = ((row as f64 * part_h).floor() as usize)
                .saturating_add(cfg.margin_top)
                .min(img.height - 1);
            let y1 = ((((row + 1) as f64 * part_h).floor() as usize)
                .saturating_sub(cfg.margin_bottom)
                .saturating_sub(1))
            .max(y0)
            .min(img.height - 1);

            let sub = img.crop(x0, y0, x1, y1);
            let out_file = new_path.join(format!("{stem}_{count}.{ext}"));
            write_rgb_image(&sub, &out_file)?;
        }
        Ok(())
    };

    if parallel_threads == 1 {
        files.iter().try_for_each(work)?;
    } else if parallel_threads > 1 {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(parallel_threads)
            .build()
            .map_err(|e| LeAFtoolError::Analysis(format!("Failed to build thread pool: {e}")))?;
        pool.install(|| files.par_iter().try_for_each(work))?;
    } else {
        files.par_iter().try_for_each(work)?;
    }

    Ok(new_path)
}
