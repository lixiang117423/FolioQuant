use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use leaftool_core::classifier::ClassifierMethod;
use leaftool_core::color::{ColorModel, PixelTransform};
use leaftool_core::edit_state::{
    inspect_training_folder, list_edit_samples, load_edit_sample, save_edit_sample,
    EditLeafMaskMeta, SaveEditRequest, SaveEditResponse, TrainingFolderPreview,
};
use leaftool_core::pipeline::{
    analyse_images_with_progress, train_folder, AnalysisBatchResult, AnalysisConfig,
    LeafSummaryRow, LesionRow, TrainingConfig, TrainingResult,
};
use leaftool_core::toolbox::{resize_image_directory, split_images, SplitConfig};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{Emitter, Window};

#[derive(Debug, Serialize)]
struct SystemInfo {
    cpu_cores: usize,
    recommended_threads: usize,
    version: String,
}

#[derive(Debug, Deserialize)]
struct TrainRequest {
    path_training: String,
    method: String,
    colormodel: String,
    seed: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct SplitRequest {
    input_dir: String,
    split_vertical: usize,
    split_horizontal: usize,
    margin_top: usize,
    margin_right: usize,
    margin_bottom: usize,
    margin_left: usize,
    num_order: String,
}

#[derive(Debug, Serialize)]
struct LeafMaskPayload {
    meta: EditLeafMaskMeta,
    /// 小端 u32 数组经 base64 编码，前端直接解成 Uint32Array 用于 60fps Canvas 渲染与命中检测
    labels_b64: String,
}

#[derive(Debug, Serialize)]
struct EditSamplePayload {
    sample_name: String,
    image_width: usize,
    image_height: usize,
    out_position: String,
    original_jpeg_b64: String,
    leaf_mask_b64: String,
    leaves: Vec<LeafMaskPayload>,
    all_lesions: Vec<LesionRow>,
    leaf_summary: Vec<LeafSummaryRow>,
    batch_resume: Vec<LeafSummaryRow>,
}

fn encode_u32_le_b64(slice: &[u32]) -> String {
    let mut raw = Vec::with_capacity(slice.len() * 4);
    for &v in slice {
        raw.extend_from_slice(&v.to_le_bytes());
    }
    B64.encode(raw)
}

#[tauri::command]
fn get_system_info() -> SystemInfo {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    SystemInfo {
        cpu_cores: cores,
        recommended_threads: cores.saturating_sub(2).max(1),
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
async fn inspect_training_dir(path: String) -> Result<TrainingFolderPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        inspect_training_folder(&PathBuf::from(path)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_training(req: TrainRequest) -> Result<TrainingResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let method = ClassifierMethod::from_str_ci(&req.method).map_err(|e| e.to_string())?;
        let colormodel = ColorModel::from_str_ci(&req.colormodel).map_err(|e| e.to_string())?;
        let cfg = TrainingConfig {
            path_training: PathBuf::from(req.path_training),
            method,
            colormodel,
            transform: PixelTransform::None,
            model_out: None,
            seed: req.seed,
        };
        train_folder(&cfg).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_analysis(window: Window, cfg: AnalysisConfig) -> Result<AnalysisBatchResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        analyse_images_with_progress(&cfg, |prog| {
            let _ = window.emit("analysis-progress", prog);
        })
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_edit_samples_cmd(result_dir: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        list_edit_samples(&PathBuf::from(result_dir)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_edit_sample_cmd(
    result_dir: String,
    sample_name: String,
) -> Result<EditSamplePayload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let loaded =
            load_edit_sample(&PathBuf::from(result_dir), &sample_name).map_err(|e| e.to_string())?;
        let leaves = loaded
            .leaves
            .into_iter()
            .map(|lm| LeafMaskPayload {
                meta: lm.meta,
                labels_b64: encode_u32_le_b64(&lm.labels),
            })
            .collect();
        Ok(EditSamplePayload {
            sample_name: loaded.meta.sample_name,
            image_width: loaded.meta.image_width,
            image_height: loaded.meta.image_height,
            out_position: loaded.meta.out_position,
            original_jpeg_b64: B64.encode(&loaded.original_jpeg_bytes),
            leaf_mask_b64: encode_u32_le_b64(&loaded.leaf_mask),
            leaves,
            all_lesions: loaded.all_lesions,
            leaf_summary: loaded.leaf_summary,
            batch_resume: loaded.batch_resume,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_edit_sample_cmd(
    result_dir: String,
    req: SaveEditRequest,
) -> Result<SaveEditResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_edit_sample(&PathBuf::from(result_dir), &req).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_resize(input_dir: String, factor: f64) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        resize_image_directory(&PathBuf::from(input_dir), factor)
            .map(|p| p.to_string_lossy().into_owned())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_split(req: SplitRequest) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = SplitConfig {
            split_vertical: req.split_vertical,
            split_horizontal: req.split_horizontal,
            margin_top: req.margin_top,
            margin_right: req.margin_right,
            margin_bottom: req.margin_bottom,
            margin_left: req.margin_left,
            num_order: req.num_order,
        };
        split_images(&PathBuf::from(req.input_dir), &cfg)
            .map(|p| p.to_string_lossy().into_owned())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_system_info,
            inspect_training_dir,
            run_training,
            run_analysis,
            list_edit_samples_cmd,
            load_edit_sample_cmd,
            save_edit_sample_cmd,
            run_resize,
            run_split,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LeAFtool desktop application");
}
