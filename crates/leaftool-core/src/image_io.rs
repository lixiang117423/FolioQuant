use crate::error::Result;
use image::{DynamicImage, GenericImageView, ImageBuffer, Rgb};
use std::path::{Path, PathBuf};

/// 内部双精度 RGB 图像表示，按 x + y * width 存储（与 R EBImage 列主序 (x, y) 线性扫描完全一致）
#[derive(Debug, Clone)]
pub struct RgbImageF64 {
    pub width: usize,
    pub height: usize,
    pub r: Vec<f64>,
    pub g: Vec<f64>,
    pub b: Vec<f64>,
}

impl RgbImageF64 {
    pub fn new(width: usize, height: usize) -> Self {
        let len = width * height;
        Self {
            width,
            height,
            r: vec![0.0; len],
            g: vec![0.0; len],
            b: vec![0.0; len],
        }
    }

    #[inline]
    pub fn len(&self) -> usize {
        self.width * self.height
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    #[inline]
    pub fn idx(&self, x: usize, y: usize) -> usize {
        x + y * self.width
    }

    pub fn crop(&self, x_min: usize, y_min: usize, x_max: usize, y_max: usize) -> Self {
        let w = x_max - x_min + 1;
        let h = y_max - y_min + 1;
        let mut out = Self::new(w, h);
        for dy in 0..h {
            let sy = y_min + dy;
            let src_off = sy * self.width + x_min;
            let dst_off = dy * w;
            out.r[dst_off..dst_off + w].copy_from_slice(&self.r[src_off..src_off + w]);
            out.g[dst_off..dst_off + w].copy_from_slice(&self.g[src_off..src_off + w]);
            out.b[dst_off..dst_off + w].copy_from_slice(&self.b[src_off..src_off + w]);
        }
        out
    }

    pub fn to_rgb8(&self) -> ImageBuffer<Rgb<u8>, Vec<u8>> {
        let mut buf = vec![0u8; self.width * self.height * 3];
        for i in 0..self.len() {
            buf[3 * i] = (self.r[i].clamp(0.0, 1.0) * 255.0).round() as u8;
            buf[3 * i + 1] = (self.g[i].clamp(0.0, 1.0) * 255.0).round() as u8;
            buf[3 * i + 2] = (self.b[i].clamp(0.0, 1.0) * 255.0).round() as u8;
        }
        ImageBuffer::from_raw(self.width as u32, self.height as u32, buf)
            .expect("buffer size matches dimensions")
    }
}

/// 读取 JPG/PNG/TIFF 为 [0, 1] 双精度 RGB（保留 16-bit 精度，忽略 Alpha）
pub fn read_rgb_image(path: &Path) -> Result<RgbImageF64> {
    let dyn_img = image::open(path)?;
    let (w, h) = dyn_img.dimensions();
    let width = w as usize;
    let height = h as usize;
    let mut out = RgbImageF64::new(width, height);

    match dyn_img {
        DynamicImage::ImageRgb16(img) => {
            let raw = img.as_raw();
            for i in 0..(width * height) {
                out.r[i] = raw[3 * i] as f64 / 65535.0;
                out.g[i] = raw[3 * i + 1] as f64 / 65535.0;
                out.b[i] = raw[3 * i + 2] as f64 / 65535.0;
            }
        }
        DynamicImage::ImageRgba16(img) => {
            let raw = img.as_raw();
            for i in 0..(width * height) {
                out.r[i] = raw[4 * i] as f64 / 65535.0;
                out.g[i] = raw[4 * i + 1] as f64 / 65535.0;
                out.b[i] = raw[4 * i + 2] as f64 / 65535.0;
            }
        }
        other => {
            let rgb = other.to_rgb8();
            let raw = rgb.as_raw();
            for i in 0..(width * height) {
                out.r[i] = raw[3 * i] as f64 / 255.0;
                out.g[i] = raw[3 * i + 1] as f64 / 255.0;
                out.b[i] = raw[3 * i + 2] as f64 / 255.0;
            }
        }
    }
    Ok(out)
}

pub fn write_rgb_image(img: &RgbImageF64, path: &Path) -> Result<()> {
    let rgb = img.to_rgb8();
    rgb.save(path)?;
    Ok(())
}

pub fn write_jpeg_quality(img: &RgbImageF64, path: &Path, quality: u8) -> Result<()> {
    let rgb = img.to_rgb8();
    let file = std::fs::File::create(path)?;
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(file, quality);
    encoder.encode(
        rgb.as_raw(),
        img.width as u32,
        img.height as u32,
        image::ExtendedColorType::Rgb8,
    )?;
    Ok(())
}

/// 判断文件扩展名是否属于 LeAFtool 支持的图像类型（大小写不敏感）
pub fn is_supported_image_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => matches!(
            ext.to_ascii_lowercase().as_str(),
            "jpg" | "jpeg" | "png" | "tif" | "tiff"
        ),
        None => false,
    }
}

/// 列出目录下所有支持的图像文件（按文件名字典序排序，与 R `list.files` 一致）
pub fn list_image_files(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if is_supported_image_file(&path) {
            files.push(path);
        }
    }
    files.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    Ok(files)
}
