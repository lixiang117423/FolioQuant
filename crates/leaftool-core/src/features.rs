use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 精确匹配 `EBImage::computeFeatures.shape`
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShapeFeatures {
    pub s_area: usize,
    pub s_perimeter: usize,
    pub s_radius_mean: f64,
    pub s_radius_sd: f64,
    pub s_radius_min: f64,
    pub s_radius_max: f64,
}

/// 精确匹配 `EBImage::computeFeatures.moment`（1-based 质心坐标 m.cx / m.cy）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MomentFeatures {
    pub m_cx: f64,
    pub m_cy: f64,
    pub m_majoraxis: f64,
    pub m_eccentricity: f64,
    pub m_theta: f64,
}

#[derive(Debug, Clone)]
struct ObjAccum {
    area: usize,
    sum_x: f64,
    sum_y: f64,
    sum_xx: f64,
    sum_yy: f64,
    sum_xy: f64,
    boundary_pts: Vec<(f64, f64)>,
}

impl ObjAccum {
    fn new() -> Self {
        Self {
            area: 0,
            sum_x: 0.0,
            sum_y: 0.0,
            sum_xx: 0.0,
            sum_yy: 0.0,
            sum_xy: 0.0,
            boundary_pts: Vec::new(),
        }
    }
}

/// 单遍扫描同时计算每个非零标签的 shape 与 moment 特征（精确对齐 EBImage）
pub fn compute_shape_and_moments(
    labels: &[u32],
    width: usize,
    height: usize,
) -> (BTreeMap<u32, ShapeFeatures>, BTreeMap<u32, MomentFeatures>) {
    let mut accs: BTreeMap<u32, ObjAccum> = BTreeMap::new();

    for y in 0..height {
        let yf = (y + 1) as f64; // 1-based，与 R EBImage 一致
        for x in 0..width {
            let idx = x + y * width;
            let lbl = labels[idx];
            if lbl == 0 {
                continue;
            }
            let xf = (x + 1) as f64;
            let is_boundary = x == 0
                || y == 0
                || x + 1 == width
                || y + 1 == height
                || labels[idx - 1] != lbl
                || labels[idx + 1] != lbl
                || labels[idx - width] != lbl
                || labels[idx + width] != lbl;

            let entry = accs.entry(lbl).or_insert_with(ObjAccum::new);
            entry.area += 1;
            entry.sum_x += xf;
            entry.sum_y += yf;
            entry.sum_xx += xf * xf;
            entry.sum_yy += yf * yf;
            entry.sum_xy += xf * yf;
            if is_boundary {
                entry.boundary_pts.push((xf, yf));
            }
        }
    }

    let mut shapes = BTreeMap::new();
    let mut moments = BTreeMap::new();

    for (lbl, acc) in accs {
        let area_f = acc.area as f64;
        let cx = acc.sum_x / area_f;
        let cy = acc.sum_y / area_f;

        // 二阶中心矩（总体分母 area）
        let mu20 = (acc.sum_xx / area_f - cx * cx).max(0.0);
        let mu02 = (acc.sum_yy / area_f - cy * cy).max(0.0);
        let mu11 = acc.sum_xy / area_f - cx * cy;

        let det = ((mu20 - mu02).powi(2) + 4.0 * mu11 * mu11).sqrt();
        let l1 = (0.5 * (mu20 + mu02 + det)).max(0.0);
        let l2 = (0.5 * (mu20 + mu02 - det)).max(0.0);

        let majoraxis = 4.0 * l1.sqrt();
        let eccentricity = if l1 > 0.0 {
            (1.0 - (l2 / l1).clamp(0.0, 1.0)).sqrt()
        } else {
            0.0
        };
        let theta = if mu11 == 0.0 && (mu20 - mu02) == 0.0 {
            0.0
        } else {
            0.5 * (2.0 * mu11).atan2(mu20 - mu02)
        };

        // 边界半径统计（以轮廓点均值为中心、总体标准差，精确匹配 EBImage::computeFeatures.shape）
        let perim = acc.boundary_pts.len();
        let (r_mean, r_sd, r_min, r_max) = if perim == 0 {
            (0.0, 0.0, 0.0, 0.0)
        } else {
            let cz_x = acc.boundary_pts.iter().map(|&(bx, _)| bx).sum::<f64>() / perim as f64;
            let cz_y = acc.boundary_pts.iter().map(|&(_, by)| by).sum::<f64>() / perim as f64;
            let mut sum_r = 0.0;
            let mut min_r = f64::INFINITY;
            let mut max_r = 0.0f64;
            let mut dists = Vec::with_capacity(perim);
            for &(bx, by) in &acc.boundary_pts {
                let d = ((bx - cz_x).powi(2) + (by - cz_y).powi(2)).sqrt();
                dists.push(d);
                sum_r += d;
                if d < min_r {
                    min_r = d;
                }
                if d > max_r {
                    max_r = d;
                }
            }
            let mean_r = sum_r / perim as f64;
            let var_r = dists.iter().map(|&d| (d - mean_r).powi(2)).sum::<f64>() / perim as f64;
            (mean_r, var_r.sqrt(), min_r, max_r)
        };

        shapes.insert(
            lbl,
            ShapeFeatures {
                s_area: acc.area,
                s_perimeter: perim,
                s_radius_mean: r_mean,
                s_radius_sd: r_sd,
                s_radius_min: r_min,
                s_radius_max: r_max,
            },
        );
        moments.insert(
            lbl,
            MomentFeatures {
                m_cx: cx,
                m_cy: cy,
                m_majoraxis: majoraxis,
                m_eccentricity: eccentricity,
                m_theta: theta,
            },
        );
    }

    (shapes, moments)
}
