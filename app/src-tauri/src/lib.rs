use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use leaftool_core::classifier::ClassifierMethod;
use leaftool_core::color::{ColorModel, PixelTransform};
use leaftool_core::crop::{
    export_grid_samples, export_sample_crops, export_training_crops, list_source_images,
    load_source_image_preview, CropRegionSpec, ExportCropsResult, ExportSampleCropsResult,
    GridExtractConfig, SampleCropSpec, SourceImageEntry,
};
use leaftool_core::edit_state::{
    inspect_training_folder, list_edit_samples, load_edit_sample, save_edit_sample,
    EditLeafMaskMeta, SaveEditRequest, SaveEditResponse, TrainingFolderPreview,
};
use leaftool_core::pipeline::{
    analyse_images_with_progress, train_folder, AnalysisBatchResult, AnalysisConfig,
    LeafSummaryRow, LesionRow, TrainingConfig, TrainingResult,
};
use leaftool_core::toolbox::{
    resize_image_directory_with_threads, split_images_with_threads, SplitConfig,
};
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
    #[serde(default)]
    parallel_threads: Option<usize>,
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
    #[serde(default)]
    parallel_threads: Option<usize>,
}

#[derive(Debug, Serialize)]
struct SourceImagePayload {
    path: String,
    file_name: String,
    stem: String,
    width: usize,
    height: usize,
    preview_jpeg_b64: String,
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
    px_per_cm: Option<f64>,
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
            parallel_threads: req.parallel_threads.unwrap_or(1),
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
            px_per_cm: loaded.meta.px_per_cm,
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
async fn list_source_images_cmd(dir: String) -> Result<Vec<SourceImageEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        list_source_images(&PathBuf::from(dir)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_source_image_cmd(path: String) -> Result<SourceImagePayload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let loaded = load_source_image_preview(&PathBuf::from(path)).map_err(|e| e.to_string())?;
        Ok(SourceImagePayload {
            path: loaded.path,
            file_name: loaded.file_name,
            stem: loaded.stem,
            width: loaded.width,
            height: loaded.height,
            preview_jpeg_b64: B64.encode(&loaded.preview_jpeg_bytes),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_training_crops_cmd(
    output_dir: String,
    regions: Vec<CropRegionSpec>,
) -> Result<ExportCropsResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        export_training_crops(&PathBuf::from(output_dir), &regions).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_sample_crops_cmd(
    output_dir: String,
    regions: Vec<SampleCropSpec>,
    parallel_threads: Option<usize>,
) -> Result<ExportSampleCropsResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        export_sample_crops(
            &PathBuf::from(output_dir),
            &regions,
            parallel_threads.unwrap_or(0),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_grid_samples_cmd(
    source_paths: Vec<String>,
    output_dir: String,
    config: GridExtractConfig,
    parallel_threads: Option<usize>,
) -> Result<ExportSampleCropsResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let paths: Vec<PathBuf> = source_paths.into_iter().map(PathBuf::from).collect();
        export_grid_samples(
            &paths,
            &PathBuf::from(output_dir),
            &config,
            parallel_threads.unwrap_or(0),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_resize(
    input_dir: String,
    factor: f64,
    parallel_threads: Option<usize>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        resize_image_directory_with_threads(
            &PathBuf::from(input_dir),
            factor,
            parallel_threads.unwrap_or(0),
        )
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
        split_images_with_threads(
            &PathBuf::from(req.input_dir),
            &cfg,
            req.parallel_threads.unwrap_or(0),
        )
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
            list_source_images_cmd,
            load_source_image_cmd,
            export_training_crops_cmd,
            export_sample_crops_cmd,
            export_grid_samples_cmd,
            run_resize,
            run_split,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FolioQuant desktop application");
}
