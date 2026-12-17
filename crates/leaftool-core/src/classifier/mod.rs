pub mod lda;
pub mod qda;
pub mod svm;

use crate::color::{pixel_to_features, ColorModel, PixelTransform};
use crate::error::{LeAFtoolError, Result};
use crate::image_io::RgbImageF64;
use lda::LdaModel;
use qda::QdaModel;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use svm::SvmModel;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ClassifierMethod {
    Lda,
    Qda,
    Svm,
}

impl ClassifierMethod {
    pub fn from_str_ci(s: &str) -> Result<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "lda" => Ok(Self::Lda),
            "qda" => Ok(Self::Qda),
            "svm" => Ok(Self::Svm),
            other => Err(LeAFtoolError::InvalidParameter {
                param: "method".into(),
                message: format!("'{other}' is not valid; expected 'lda', 'qda', or 'svm'"),
            }),
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Lda => "lda",
            Self::Qda => "qda",
            Self::Svm => "svm",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SuperClass {
    Background,
    Limb,
    Lesion,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClassMapping {
    pub class: SuperClass,
    pub subclass: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ClassifierPayload {
    Lda(LdaModel),
    Qda(QdaModel),
    Svm(SvmModel),
}

/// 开放、自描述的训练模型文件结构（替代原版 .RData）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrainedModel {
    pub schema_version: u32,
    pub leaftool_version: String,
    pub method: ClassifierMethod,
    pub colormodel: ColorModel,
    pub transform: PixelTransform,
    /// 与 R `groups = c(backgroundDir, limbDir, lesionDir)` 顺序一致
    pub groups: Vec<String>,
    pub classes: Vec<ClassMapping>,
    pub classifier: ClassifierPayload,
    /// 始终保留 LDA 投影模型用于训练散点图展示（与原版一致）
    pub lda_viz: LdaModel,
    /// 50/50 划分交叉验证混淆矩阵（行=真实，列=预测）
    pub confusion_matrix: Vec<Vec<usize>>,
    pub error_rate_percent: f64,
}

impl TrainedModel {
    pub fn superclass_of(&self, group_idx: usize) -> SuperClass {
        self.classes[group_idx].class
    }

    #[inline]
    pub fn predict_pixel(&self, r: f64, g: f64, b: f64) -> usize {
        let feat = pixel_to_features(r, g, b, self.colormodel, self.transform);
        match &self.classifier {
            ClassifierPayload::Lda(m) => m.predict_one(feat),
            ClassifierPayload::Qda(m) => m.predict_one(feat),
            ClassifierPayload::Svm(m) => m.predict_one(feat),
        }
    }

    /// 并行预测整张图像的每个像素所属 group 索引
    pub fn predict_image(&self, img: &RgbImageF64) -> Vec<u16> {
        let n = img.len();
        let mut out = vec![0u16; n];
        out.par_iter_mut().enumerate().for_each(|(i, slot)| {
            *slot = self.predict_pixel(img.r[i], img.g[i], img.b[i]) as u16;
        });
        out
    }
}
