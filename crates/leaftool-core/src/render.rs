use crate::color::RgbaColor;
use crate::image_io::RgbImageF64;

/// 绘制连通域外轮廓与内部着色（与 `EBImage::paintObjects(..., thick=TRUE)` 行为对齐）
pub fn paint_objects(
    base: &RgbImageF64,
    labels: &[u32],
    width: usize,
    height: usize,
    border: RgbaColor,
    body: RgbaColor,
    thick: bool,
) -> RgbImageF64 {
    let mut out = base.clone();
    if border.a <= 0.0 && body.a <= 0.0 {
        return out;
    }

    // 标记边缘像素（对象内部且与非本对象像素相邻；thick=TRUE 时向内加粗 1 像素）
    let mut is_border = vec![false; width * height];
    for y in 0..height {
        for x in 0..width {
            let idx = x + y * width;
            let lbl = labels[idx];
            if lbl == 0 {
                continue;
            }
            let edge = x == 0
                || y == 0
                || x + 1 == width
                || y + 1 == height
                || labels[(x - 1) + y * width] != lbl
                || labels[(x + 1) + y * width] != lbl
                || labels[x + (y - 1) * width] != lbl
                || labels[x + (y + 1) * width] != lbl;
            if edge {
                is_border[idx] = true;
            }
        }
    }

    if thick {
        let orig = is_border.clone();
        for y in 0..height {
            for x in 0..width {
                let idx = x + y * width;
                let lbl = labels[idx];
                if lbl == 0 || orig[idx] {
                    continue;
                }
                let near_border = (x > 0 && orig[(x - 1) + y * width] && labels[(x - 1) + y * width] == lbl)
                    || (x + 1 < width && orig[(x + 1) + y * width] && labels[(x + 1) + y * width] == lbl)
                    || (y > 0 && orig[x + (y - 1) * width] && labels[x + (y - 1) * width] == lbl)
                    || (y + 1 < height && orig[x + (y + 1) * width] && labels[x + (y + 1) * width] == lbl);
                if near_border {
                    is_border[idx] = true;
                }
            }
        }
    }

    for i in 0..(width * height) {
        if labels[i] == 0 {
            continue;
        }
        if is_border[i] {
            if border.a > 0.0 {
                let a = border.a;
                let inv = 1.0 - a;
                out.r[i] = border.r * a + out.r[i] * inv;
                out.g[i] = border.g * a + out.g[i] * inv;
                out.b[i] = border.b * a + out.b[i] * inv;
            }
        } else if body.a > 0.0 {
            let a = body.a;
            let inv = 1.0 - a;
            out.r[i] = body.r * a + out.r[i] * inv;
            out.g[i] = body.g * a + out.g[i] * inv;
            out.b[i] = body.b * a + out.b[i] * inv;
        }
    }
    out
}

/// 将原图与标注图左右拼接（right）或上下拼接（bottum / bottom）
pub fn composite_side_by_side(
    original: &RgbImageF64,
    annotated: &RgbImageF64,
    out_position: &str,
) -> RgbImageF64 {
    let w = original.width;
    let h = original.height;
    let is_bottom = matches!(
        out_position.to_ascii_lowercase().as_str(),
        "bottum" | "bottom"
    );
    if is_bottom {
        let mut out = RgbImageF64::new(w, h * 2);
        let half = w * h;
        out.r[0..half].copy_from_slice(&original.r);
        out.g[0..half].copy_from_slice(&original.g);
        out.b[0..half].copy_from_slice(&original.b);
        out.r[half..].copy_from_slice(&annotated.r);
        out.g[half..].copy_from_slice(&annotated.g);
        out.b[half..].copy_from_slice(&annotated.b);
        out
    } else {
        let mut out = RgbImageF64::new(w * 2, h);
        for y in 0..h {
            let src = y * w;
            let dst_left = y * (w * 2);
            let dst_right = dst_left + w;
            out.r[dst_left..dst_left + w].copy_from_slice(&original.r[src..src + w]);
            out.g[dst_left..dst_left + w].copy_from_slice(&original.g[src..src + w]);
            out.b[dst_left..dst_left + w].copy_from_slice(&original.b[src..src + w]);
            out.r[dst_right..dst_right + w].copy_from_slice(&annotated.r[src..src + w]);
            out.g[dst_right..dst_right + w].copy_from_slice(&annotated.g[src..src + w]);
            out.b[dst_right..dst_right + w].copy_from_slice(&annotated.b[src..src + w]);
        }
        out
    }
}
