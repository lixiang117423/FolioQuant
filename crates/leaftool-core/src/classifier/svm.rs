use crate::error::{LeAFtoolError, Result};
use serde::{Deserialize, Serialize};
use std::ffi::{c_char, c_double, c_int, CStr};
use std::ptr;

#[repr(C)]
struct SvmNode {
    index: c_int,
    value: c_double,
}

#[repr(C)]
struct SvmProblem {
    l: c_int,
    y: *mut c_double,
    x: *mut *mut SvmNode,
}

#[repr(C)]
struct SvmParameter {
    svm_type: c_int,
    kernel_type: c_int,
    degree: c_int,
    gamma: c_double,
    coef0: c_double,
    cache_size: c_double,
    eps: c_double,
    c: c_double,
    nr_weight: c_int,
    weight_label: *mut c_int,
    weight: *mut c_double,
    nu: c_double,
    p: c_double,
    shrinking: c_int,
    probability: c_int,
}

#[repr(C)]
struct SvmModelRaw {
    param: SvmParameter,
    nr_class: c_int,
    l: c_int,
    sv: *mut *mut SvmNode,
    sv_coef: *mut *mut c_double,
    rho: *mut c_double,
    prob_a: *mut c_double,
    prob_b: *mut c_double,
    prob_density_marks: *mut c_double,
    sv_indices: *mut c_int,
    label: *mut c_int,
    n_sv: *mut c_int,
    free_sv: c_int,
}

extern "C" {
    fn svm_train(prob: *const SvmProblem, param: *const SvmParameter) -> *mut SvmModelRaw;
    fn svm_check_parameter(prob: *const SvmProblem, param: *const SvmParameter) -> *const c_char;
    fn svm_free_and_destroy_model(model_ptr_ptr: *mut *mut SvmModelRaw);
    fn svm_set_print_string_function(print_func: Option<extern "C" fn(*const c_char)>);
}

extern "C" fn silent_libsvm_print(_msg: *const c_char) {}

/// 纯 Rust 可序列化表示的 RBF C-SVC 模型（由官方 C++ libsvm 训练，纯 Rust 高速预测）
/// 与 R `e1071::svm(..., kernel="radial", gamma=10, cost=1.8, scale=TRUE)` 逐位一致
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SvmModel {
    pub num_classes: usize,
    pub gamma: f64,
    pub cost: f64,
    /// 训练特征均值（e1071 scale=TRUE）
    pub feature_mean: [f64; 3],
    /// 训练特征样本标准差（n-1 分母，e1071 scale=TRUE）
    pub feature_sd: [f64; 3],
    /// libsvm 内部类别顺序（值为原始 0-based class index）
    pub labels: Vec<usize>,
    /// 各类别支持向量个数
    pub n_sv: Vec<usize>,
    /// 支持向量（已标准化坐标），长度 = tot_n_sv
    pub support_vectors: Vec<[f64; 3]>,
    /// sv_coef[i][sv_idx]，外层长度 = num_classes - 1，内层长度 = tot_n_sv
    pub sv_coef: Vec<Vec<f64>>,
    /// 决策函数偏置项，长度 = num_classes * (num_classes - 1) / 2
    pub rho: Vec<f64>,
}

impl SvmModel {
    pub fn fit(
        features: &[[f64; 3]],
        labels: &[usize],
        num_classes: usize,
        gamma: f64,
        cost: f64,
    ) -> Result<Self> {
        let n = features.len();
        if n == 0 || labels.len() != n || num_classes < 2 {
            return Err(LeAFtoolError::Training(
                "SVM requires non-empty data and at least 2 classes".into(),
            ));
        }

        // 计算特征均值与样本标准差（与 R `scale()` 一致，分母为 n - 1）
        let mut feature_mean = [0.0f64; 3];
        for f in features {
            feature_mean[0] += f[0];
            feature_mean[1] += f[1];
            feature_mean[2] += f[2];
        }
        for m in &mut feature_mean {
            *m /= n as f64;
        }
        let mut var = [0.0f64; 3];
        for f in features {
            for j in 0..3 {
                let d = f[j] - feature_mean[j];
                var[j] += d * d;
            }
        }
        let mut feature_sd = [1.0f64; 3];
        for j in 0..3 {
            let sd = (var[j] / (n.saturating_sub(1).max(1)) as f64).sqrt();
            feature_sd[j] = if sd > 0.0 { sd } else { 1.0 };
        }

        // 构建 libsvm 输入节点（每样本 4 个节点：index 1, 2, 3, -1）
        let mut nodes: Vec<SvmNode> = Vec::with_capacity(n * 4);
        let mut y_vals: Vec<c_double> = Vec::with_capacity(n);
        for (f, &cls) in features.iter().zip(labels.iter()) {
            nodes.push(SvmNode {
                index: 1,
                value: (f[0] - feature_mean[0]) / feature_sd[0],
            });
            nodes.push(SvmNode {
                index: 2,
                value: (f[1] - feature_mean[1]) / feature_sd[1],
            });
            nodes.push(SvmNode {
                index: 3,
                value: (f[2] - feature_mean[2]) / feature_sd[2],
            });
            nodes.push(SvmNode {
                index: -1,
                value: 0.0,
            });
            y_vals.push(cls as c_double);
        }

        let mut x_ptrs: Vec<*mut SvmNode> = (0..n)
            .map(|i| unsafe { nodes.as_mut_ptr().add(i * 4) })
            .collect();

        let prob = SvmProblem {
            l: n as c_int,
            y: y_vals.as_mut_ptr(),
            x: x_ptrs.as_mut_ptr(),
        };

        // 与 e1071::svm 默认参数一致：C_SVC=0, RBF=2, cache_size=40 (e1071 默认 40 MB), eps=0.001, shrinking=1
        let param = SvmParameter {
            svm_type: 0,    // C_SVC
            kernel_type: 2, // RBF
            degree: 3,
            gamma,
            coef0: 0.0,
            cache_size: 40.0,
            eps: 0.001,
            c: cost,
            nr_weight: 0,
            weight_label: ptr::null_mut(),
            weight: ptr::null_mut(),
            nu: 0.5,
            p: 0.1,
            shrinking: 1,
            probability: 0,
        };

        unsafe {
            svm_set_print_string_function(Some(silent_libsvm_print));
            let err_ptr = svm_check_parameter(&prob, &param);
            if !err_ptr.is_null() {
                let msg = CStr::from_ptr(err_ptr).to_string_lossy().into_owned();
                return Err(LeAFtoolError::Training(format!(
                    "libsvm parameter check failed: {msg}"
                )));
            }

            let mut model_ptr = svm_train(&prob, &param);
            if model_ptr.is_null() {
                return Err(LeAFtoolError::Training("libsvm svm_train returned null".into()));
            }

            let m = &*model_ptr;
            let nr_class = m.nr_class as usize;
            let tot_sv = m.l as usize;

            let mut out_labels = Vec::with_capacity(nr_class);
            let mut out_nsv = Vec::with_capacity(nr_class);
            for c in 0..nr_class {
                out_labels.push(*m.label.add(c) as usize);
                out_nsv.push(*m.n_sv.add(c) as usize);
            }

            let mut support_vectors = Vec::with_capacity(tot_sv);
            for s in 0..tot_sv {
                let mut v = [0.0f64; 3];
                let mut node_ptr = *m.sv.add(s);
                while (*node_ptr).index != -1 {
                    let idx = (*node_ptr).index;
                    if (1..=3).contains(&idx) {
                        v[(idx - 1) as usize] = (*node_ptr).value;
                    }
                    node_ptr = node_ptr.add(1);
                }
                support_vectors.push(v);
            }

            let mut sv_coef = Vec::with_capacity(nr_class - 1);
            for r in 0..(nr_class - 1) {
                let row_ptr = *m.sv_coef.add(r);
                let slice = std::slice::from_raw_parts(row_ptr, tot_sv);
                sv_coef.push(slice.to_vec());
            }

            let n_pairs = nr_class * (nr_class - 1) / 2;
            let rho = std::slice::from_raw_parts(m.rho, n_pairs).to_vec();

            svm_free_and_destroy_model(&mut model_ptr);

            Ok(Self {
                num_classes: nr_class,
                gamma,
                cost,
                feature_mean,
                feature_sd,
                labels: out_labels,
                n_sv: out_nsv,
                support_vectors,
                sv_coef,
                rho,
            })
        }
    }

    /// 纯 Rust 实现的 libsvm RBF one-vs-one 投票预测（线程安全、无 FFI 开销、与 libsvm 逐位一致）
    #[inline]
    pub fn predict_one(&self, x: [f64; 3]) -> usize {
        let sx0 = (x[0] - self.feature_mean[0]) / self.feature_sd[0];
        let sx1 = (x[1] - self.feature_mean[1]) / self.feature_sd[1];
        let sx2 = (x[2] - self.feature_mean[2]) / self.feature_sd[2];

        let tot_sv = self.support_vectors.len();
        let neg_gamma = -self.gamma;

        // 计算所有支持向量的 RBF 核值
        let mut kvalue = vec![0.0f64; tot_sv];
        for (i, sv) in self.support_vectors.iter().enumerate() {
            let d0 = sx0 - sv[0];
            let d1 = sx1 - sv[1];
            let d2 = sx2 - sv[2];
            kvalue[i] = (neg_gamma * (d0 * d0 + d1 * d1 + d2 * d2)).exp();
        }

        let nr_class = self.num_classes;
        let mut start = vec![0usize; nr_class];
        for i in 1..nr_class {
            start[i] = start[i - 1] + self.n_sv[i - 1];
        }

        let mut vote = vec![0usize; nr_class];
        let mut p = 0usize;
        for i in 0..nr_class {
            for j in (i + 1)..nr_class {
                let mut sum = 0.0f64;
                let si = start[i];
                let sj = start[j];
                let ci = self.n_sv[i];
                let cj = self.n_sv[j];

                let coef1 = &self.sv_coef[j - 1];
                let coef2 = &self.sv_coef[i];
                for k in 0..ci {
                    sum += coef1[si + k] * kvalue[si + k];
                }
                for k in 0..cj {
                    sum += coef2[sj + k] * kvalue[sj + k];
                }
                sum -= self.rho[p];
                if sum > 0.0 {
                    vote[i] += 1;
                } else {
                    vote[j] += 1;
                }
                p += 1;
            }
        }

        let mut max_idx = 0usize;
        for i in 1..nr_class {
            if vote[i] > vote[max_idx] {
                max_idx = i;
            }
        }
        self.labels[max_idx]
    }
}
