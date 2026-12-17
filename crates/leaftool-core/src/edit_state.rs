use crate::error::Result;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::Path;

/// 开放的交互编辑会话元数据（替代原版 .<sample>.RData，供 Phase 2 Canvas 编辑页瞬时加载）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditSessionMeta {
    pub schema_version: u32,
    pub sample_name: String,
    pub image_width: usize,
    pub image_height: usize,
    pub out_position: String,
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
