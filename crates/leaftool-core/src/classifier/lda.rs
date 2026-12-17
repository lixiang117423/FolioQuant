use crate::error::{LeAFtoolError, Result};
use nalgebra::{DMatrix, Matrix3, Vector3};
use serde::{Deserialize, Serialize};

/// 复刻 R `MASS::lda`（等先验、moment 估计、3 维特征空间）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LdaModel {
    pub num_classes: usize,
    pub counts: Vec<usize>,
    pub priors: Vec<f64>,
    /// 各类均值 [num_classes][3]
    pub means: Vec<[f64; 3]>,
    /// 判别投影矩阵，按列存储：scaling_cols[ld_idx] = [w0, w1, w2]，最多 min(3, K-1) 列
    pub scaling_cols: Vec<[f64; 3]>,
    /// 投影后的类中心 [num_classes][rank]
    pub projected_means: Vec<Vec<f64>>,
    /// 总均值 [3]（用于居中后做 LD 投影可视化）
    pub grand_mean: [f64; 3],
}

impl LdaModel {
    /// 与 `MASS::lda(x, grouping, prior = rep(1/K, K), method = "moment")` 完全一致
    pub fn fit(features: &[[f64; 3]], labels: &[usize], num_classes: usize) -> Result<Self> {
        let n = features.len();
        if n == 0 || labels.len() != n || num_classes < 2 {
            return Err(LeAFtoolError::Training(
                "LDA requires non-empty data and at least 2 classes".into(),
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
            if cnt == 0 {
                return Err(LeAFtoolError::Training(format!(
                    "LDA class index {c} has 0 samples"
                )));
            }
        }
        let means: Vec<[f64; 3]> = (0..num_classes)
            .map(|c| {
                let inv = 1.0 / counts[c] as f64;
                [sums[c][0] * inv, sums[c][1] * inv, sums[c][2] * inv]
            })
            .collect();

        let priors = vec![1.0 / num_classes as f64; num_classes];

        // 类内协方差矩阵 S_W = sum_i (x_i - mu_{y_i})(x_i - mu_{y_i})^T / (N - K)
        let mut sw = Matrix3::<f64>::zeros();
        for (feat, &cls) in features.iter().zip(labels.iter()) {
            let d = Vector3::new(
                feat[0] - means[cls][0],
                feat[1] - means[cls][1],
                feat[2] - means[cls][2],
            );
            sw += d * d.transpose();
        }
        let dof = (n - num_classes) as f64;
        if dof <= 0.0 {
            return Err(LeAFtoolError::Training(
                "Insufficient samples for LDA degrees of freedom".into(),
            ));
        }
        sw /= dof;

        // 对称特征分解白化 S_W = U D U^T -> W_sphere = U D^{-1/2}
        let eig = sw.symmetric_eigen();
        let tol = 1e-12;
        let mut sphere_cols = Vec::new();
        for j in 0..3 {
            let val = eig.eigenvalues[j];
            if val > tol {
                let col = eig.eigenvectors.column(j) / val.sqrt();
                sphere_cols.push(col);
            }
        }
        let p_eff = sphere_cols.len();
        if p_eff == 0 {
            return Err(LeAFtoolError::Training(
                "Within-class covariance is singular (zero rank)".into(),
            ));
        }
        let mut w_sphere = DMatrix::<f64>::zeros(3, p_eff);
        for (j, col) in sphere_cols.iter().enumerate() {
            w_sphere.set_column(j, col);
        }

        // 等先验总均值 grand_mean = sum_k prior_k * mu_k
        let mut grand_mean = [0.0f64; 3];
        for c in 0..num_classes {
            for j in 0..3 {
                grand_mean[j] += priors[c] * means[c][j];
            }
        }

        // 类间矩阵（按 MASS::lda 定义）：M_k = sqrt(prior_k) * (mu_k - grand_mean) * W_sphere
        let fac = 1.0 / (num_classes - 1) as f64;
        let mut m_between = DMatrix::<f64>::zeros(num_classes, p_eff);
        for c in 0..num_classes {
            let diff = DMatrix::from_row_slice(
                1,
                3,
                &[
                    means[c][0] - grand_mean[0],
                    means[c][1] - grand_mean[1],
                    means[c][2] - grand_mean[2],
                ],
            );
            let proj = diff * &w_sphere;
            let weight = (n as f64 * priors[c] * fac).sqrt();
            for j in 0..p_eff {
                m_between[(c, j)] = proj[(0, j)] * weight;
            }
        }

        let svd = m_between.svd(false, true);
        let v_t = svd
            .v_t
            .ok_or_else(|| LeAFtoolError::Training("SVD failed in LDA".into()))?;
        let max_s = svd.singular_values[0];
        let rank = svd
            .singular_values
            .iter()
            .take(p_eff.min(num_classes - 1))
            .filter(|&&s| s > 1e-4 * max_s)
            .count()
            .max(1);

        // scaling = W_sphere * V[:, 0..rank]（使类内投影协方差为单位阵）
        let mut scaling_cols = Vec::with_capacity(rank);
        for r in 0..rank {
            let v_col = v_t.row(r).transpose();
            let s_vec = &w_sphere * v_col;
            scaling_cols.push([s_vec[0], s_vec[1], s_vec[2]]);
        }

        let projected_means: Vec<Vec<f64>> = means
            .iter()
            .map(|mu| {
                scaling_cols
                    .iter()
                    .map(|col| mu[0] * col[0] + mu[1] * col[1] + mu[2] * col[2])
                    .collect()
            })
            .collect();

        Ok(Self {
            num_classes,
            counts,
            priors,
            means,
            scaling_cols,
            projected_means,
            grand_mean,
        })
    }

    /// 投影到线性判别轴（与 `as.matrix(df2[2:4]) %*% lda1$scaling` 一致）
    #[inline]
    pub fn project(&self, x: [f64; 3]) -> Vec<f64> {
        self.scaling_cols
            .iter()
            .map(|col| x[0] * col[0] + x[1] * col[1] + x[2] * col[2])
            .collect()
    }

    /// 预测单个像素类别（与 `MASS:::predict.lda` 等先验规则一致：在 LD 空间取最近类中心）
    #[inline]
    pub fn predict_one(&self, x: [f64; 3]) -> usize {
        let rank = self.scaling_cols.len();
        let mut z = [0.0f64; 3];
        for r in 0..rank {
            let col = &self.scaling_cols[r];
            z[r] = x[0] * col[0] + x[1] * col[1] + x[2] * col[2];
        }
        let mut best_cls = 0usize;
        let mut best_dist = f64::INFINITY;
        for c in 0..self.num_classes {
            let pm = &self.projected_means[c];
            let mut d2 = 0.0;
            for r in 0..rank {
                let diff = z[r] - pm[r];
                d2 += diff * diff;
            }
            // 等先验时 -2*log(prior_c) 为常数；保留通用公式
            let score = 0.5 * d2 - self.priors[c].ln();
            if score < best_dist {
                best_dist = score;
                best_cls = c;
            }
        }
        best_cls
    }
}
