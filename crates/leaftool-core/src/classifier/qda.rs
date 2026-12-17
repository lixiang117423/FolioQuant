use crate::error::{LeAFtoolError, Result};
use nalgebra::{Matrix3, Vector3};
use serde::{Deserialize, Serialize};

/// 复刻 R `MASS::qda`（等先验、moment 估计、3 维特征空间）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QdaModel {
    pub num_classes: usize,
    pub counts: Vec<usize>,
    pub priors: Vec<f64>,
    pub means: Vec<[f64; 3]>,
    /// 每类协方差逆矩阵（按行平铺 9 元素）
    pub inv_covs: Vec<[f64; 9]>,
    /// 每类 log(det(Sigma_k))（MASS::qda 中 ldet = sum(log(diag(R)))*2，对应 ln|Sigma_k|）
    pub log_dets: Vec<f64>,
}

impl QdaModel {
    pub fn fit(features: &[[f64; 3]], labels: &[usize], num_classes: usize) -> Result<Self> {
        let n = features.len();
        if n == 0 || labels.len() != n || num_classes < 2 {
            return Err(LeAFtoolError::Training(
                "QDA requires non-empty data and at least 2 classes".into(),
            ));
        }

        let mut counts = vec![0usize; num_classes];
        let mut sums = vec![[0.0f64; 3]; num_classes];
        for (feat, &cls) in features.iter().zip(labels.iter()) {
            counts[cls] += 1;
            sums[cls][0] += feat[0];
            sums[cls][1] += feat[1];
            sums[cls][2] += feat[2];
        }
        for (c, &cnt) in counts.iter().enumerate() {
            if cnt <= 3 {
                return Err(LeAFtoolError::Training(format!(
                    "QDA class index {c} has too few samples ({cnt}, need > 3)"
                )));
            }
        }

        let means: Vec<[f64; 3]> = (0..num_classes)
            .map(|c| {
                let inv = 1.0 / counts[c] as f64;
                [sums[c][0] * inv, sums[c][1] * inv, sums[c][2] * inv]
            })
            .collect();

        let mut covs = vec![Matrix3::<f64>::zeros(); num_classes];
        for (feat, &cls) in features.iter().zip(labels.iter()) {
            let d = Vector3::new(
                feat[0] - means[cls][0],
                feat[1] - means[cls][1],
                feat[2] - means[cls][2],
            );
            covs[cls] += d * d.transpose();
        }

        let mut inv_covs = Vec::with_capacity(num_classes);
        let mut log_dets = Vec::with_capacity(num_classes);
        for c in 0..num_classes {
            let sigma = covs[c] / (counts[c] - 1) as f64;
            let det = sigma.determinant();
            if det <= 1e-30 {
                return Err(LeAFtoolError::Training(format!(
                    "QDA covariance matrix for class {c} is singular (det={det})"
                )));
            }
            let inv = sigma.try_inverse().ok_or_else(|| {
                LeAFtoolError::Training(format!("QDA covariance inversion failed for class {c}"))
            })?;
            let mut flat = [0.0f64; 9];
            for r in 0..3 {
                for col in 0..3 {
                    flat[r * 3 + col] = inv[(r, col)];
                }
            }
            inv_covs.push(flat);
            log_dets.push(det.ln());
        }

        let priors = vec![1.0 / num_classes as f64; num_classes];
        Ok(Self {
            num_classes,
            counts,
            priors,
            means,
            inv_covs,
            log_dets,
        })
    }

    /// 预测单个像素类别：最小化 0.5 * (x - mu_k)^T Sigma_k^{-1} (x - mu_k) + 0.5 * ln|Sigma_k| - ln(prior_k)
    #[inline]
    pub fn predict_one(&self, x: [f64; 3]) -> usize {
        let mut best_cls = 0usize;
        let mut best_score = f64::INFINITY;
        for c in 0..self.num_classes {
            let mu = &self.means[c];
            let d0 = x[0] - mu[0];
            let d1 = x[1] - mu[1];
            let d2 = x[2] - mu[2];
            let m = &self.inv_covs[c];
            let quad = d0 * (m[0] * d0 + m[1] * d1 + m[2] * d2)
                + d1 * (m[3] * d0 + m[4] * d1 + m[5] * d2)
                + d2 * (m[6] * d0 + m[7] * d1 + m[8] * d2);
            let score = 0.5 * (quad + self.log_dets[c]) - self.priors[c].ln();
            if score < best_score {
                best_score = score;
                best_cls = c;
            }
        }
        best_cls
    }
}
