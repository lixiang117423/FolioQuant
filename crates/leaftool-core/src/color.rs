use crate::error::{LeAFtoolError, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ColorModel {
    Rgb,
    Hsv,
}

impl ColorModel {
    pub fn from_str_ci(s: &str) -> Result<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "rgb" => Ok(Self::Rgb),
            "hsv" => Ok(Self::Hsv),
            other => Err(LeAFtoolError::InvalidParameter {
                param: "colormodel".into(),
                message: format!("'{other}' is not valid; expected 'rgb' or 'hsv'"),
            }),
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Rgb => "rgb",
            Self::Hsv => "hsv",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PixelTransform {
    #[default]
    None,
    Sqrt,
    Log1p,
    AsinScaled,
    SinScaled,
}

impl PixelTransform {
    #[inline]
    pub fn apply(self, x: f64) -> f64 {
        match self {
            Self::None => x,
            Self::Sqrt => x.max(0.0).sqrt(),
            Self::Log1p => x.ln_1p(),
            Self::AsinScaled => (2.0 * x - 1.0).clamp(-1.0, 1.0).asin() / std::f64::consts::PI + 0.5,
            Self::SinScaled => ((std::f64::consts::PI * (x - 0.5)).sin() + 1.0) * 0.5,
        }
    }
}

/// 与 R `grDevices::rgb2hsv` 完全一致的 RGB [0,1] -> HSV [0,1] 转换
#[inline]
pub fn rgb_to_hsv(r: f64, g: f64, b: f64) -> [f64; 3] {
    let max_v = r.max(g).max(b);
    let min_v = r.min(g).min(b);
    let delta = max_v - min_v;
    let v = max_v;
    let s = if max_v == 0.0 { 0.0 } else { delta / max_v };
    let h = if delta == 0.0 {
        0.0
    } else {
        let mut raw = if (max_v - r).abs() == 0.0 {
            (g - b) / delta
        } else if (max_v - g).abs() == 0.0 {
            2.0 + (b - r) / delta
        } else {
            4.0 + (r - g) / delta
        };
        raw /= 6.0;
        if raw < 0.0 {
            raw += 1.0;
        }
        raw
    };
    [h, s, v]
}

#[inline]
pub fn pixel_to_features(r: f64, g: f64, b: f64, model: ColorModel, tf: PixelTransform) -> [f64; 3] {
    let base = match model {
        ColorModel::Rgb => [r, g, b],
        ColorModel::Hsv => rgb_to_hsv(r, g, b),
    };
    match tf {
        PixelTransform::None => base,
        _ => [tf.apply(base[0]), tf.apply(base[1]), tf.apply(base[2])],
    }
}

/// RGBA 颜色（各通道 [0, 1]）
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct RgbaColor {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

impl RgbaColor {
    /// 解析十六进制颜色 (#RRGGBB / #RRGGBBAA) 或常见 R 命名色
    pub fn parse(spec: &str) -> Result<Self> {
        let s = spec.trim();
        let lower = s.to_ascii_lowercase();
        let hex = match lower.as_str() {
            "blue" => "#0000FFFF",
            "red" => "#FF0000FF",
            "green" => "#00FF00FF",
            "yellow" => "#FFFF00FF",
            "white" => "#FFFFFFFF",
            "black" => "#000000FF",
            "cyan" => "#00FFFFFF",
            "magenta" => "#FF00FFFF",
            "orange" => "#FFA500FF",
            "transparent" => "#00000000",
            _ => s,
        };
        if let Some(body) = hex.strip_prefix('#') {
            if body.len() == 6 || body.len() == 8 {
                let r = u8::from_str_radix(&body[0..2], 16).map_err(|_| bad_color(spec))?;
                let g = u8::from_str_radix(&body[2..4], 16).map_err(|_| bad_color(spec))?;
                let b = u8::from_str_radix(&body[4..6], 16).map_err(|_| bad_color(spec))?;
                let a = if body.len() == 8 {
                    u8::from_str_radix(&body[6..8], 16).map_err(|_| bad_color(spec))?
                } else {
                    255
                };
                return Ok(Self {
                    r: r as f64 / 255.0,
                    g: g as f64 / 255.0,
                    b: b as f64 / 255.0,
                    a: a as f64 / 255.0,
                });
            }
        }
        Err(bad_color(spec))
    }
}

fn bad_color(spec: &str) -> LeAFtoolError {
    LeAFtoolError::InvalidParameter {
        param: "color".into(),
        message: format!("'{spec}' is not a valid hex (#RRGGBB or #RRGGBBAA) or named color"),
    }
}
